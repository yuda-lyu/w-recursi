import assert from 'assert'
import fs from 'fs'
import path from 'path'
import util from 'util'
import zlib from 'zlib'
import { spawn } from 'child_process'
import _ from 'lodash-es'
import { makePaths } from '../src/core/paths.mjs'
import { createRsi } from '../src/index.mjs'
import { makeStore, STATUS } from '../src/tree/store.mjs'
import { makeNode } from '../src/tree/node.mjs'
import { makeDomain } from './tools/toy.mjs'
import { makeTmp, FD_TEST } from './tools/tmpdir.mjs'


let run = (args) => new Promise((resolve) => { let p = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }); let out = '', err = ''; p.stdout.on('data', (d) => { out += d }); p.stderr.on('data', (d) => { err += d }); p.on('exit', (code) => resolve({ code, out, err })) })
let P = (x, y) => ({ kind: 'point', x, y })

describe('tree/store:節點 / 認領 / 回收 / 前緣 / lore', function () {
    let t, paths, store, domain
    before(() => { t = makeTmp('store'); domain = makeDomain(); paths = makePaths(t.dir); paths.ensure(); store = makeStore({ paths, domain, claims: { staleMs: 1000 } }) })
    after(() => { t.cleanup() })

    it('putNode 同 id 覆寫, index 只有一列;getNode 回完整節點', () => {
        let n = makeNode({ id: 'a1', spec: P(1, 1), status: 'executed' }, domain)
        store.putNode(n)
        store.putNode({ ...n, notes: { k: 1 } })
        assert.equal(store.listIndex().length, 1)
        assert.deepEqual(store.getNode('a1').notes, { k: 1 })
        assert.equal(store.listIndex()[0].summary, 'P(1,1)')
        assert(store.hasNode('a1') && !store.hasNode('nope'))
    })
    it('子節點寫入時反向連結父之 children', () => {
        store.putNode(makeNode({ id: 'b1', spec: P(2, 2), parent: 'a1', status: 'executed' }, domain))
        assert.deepEqual(store.getNode('a1').children, ['b1'])
        store.putNode(makeNode({ id: 'b1', spec: P(2, 2), parent: 'a1', status: 'executed' }, domain))
        assert.deepEqual(store.getNode('a1').children, ['b1'], '不重複連結')
    })
    it('claimNodes:首次認領成功;重複認領與已執行者跳過(鎖內原子)', () => {
        let items = [{ id: 'c1', spec: P(3, 3) }, { id: 'c2', spec: P(4, 4), parentId: 'a1' }, { id: 'a1', spec: P(1, 1) }]
        let r = store.claimNodes(items, { round: 7, by: 'me' })
        assert.deepEqual(r.claimed.map((x) => x.id), ['c1', 'c2'])
        assert.equal(r.skipped[0].id, 'a1')
        let r2 = store.claimNodes(items.slice(0, 2), { round: 8, by: 'other' })
        assert.equal(r2.claimed.length, 0)
        assert.equal(r2.skipped.length, 2)
        let n = store.getNode('c1')
        assert.equal(n.status, STATUS.PLANNED); assert.equal(n.claim.by, 'me'); assert.equal(n.round, 7)
        assert.equal(store.listIndex().find((x) => x.id === 'c1').claim.by, 'me')
        assert(_.includes(store.getNode('a1').children, 'c2'), '認領存根亦反向連結父')
    })
    it('setStatus stale(清除認領)後可再認領', () => {
        store.setStatus(['c1'], STATUS.STALE)
        assert.equal(store.getNode('c1').claim, null)
        let r = store.claimNodes([{ id: 'c1', spec: P(3, 3) }], { round: 9, by: 'x' })
        assert.equal(r.claimed.length, 1)
        assert.equal(store.getNode('c1').claim.by, 'x')
    })
    it('reclaimStale:認領者行程已死者回收為 stale;存活者不論認領多久皆不動(2026-09-26);無 pid 之舊紀錄逾 staleMs 回收', () => {
        let n2 = store.getNode('c2'); n2.claim.pid = 999999; store.putNode(n2)
        let ids = store.reclaimStale()
        assert.deepEqual(ids, ['c2'])
        assert.equal(store.getNode('c2').status, STATUS.STALE)
        assert.equal(store.getNode('c1').status, STATUS.PLANNED, '活的認領不動')
        let n1 = store.getNode('c1'); n1.claim.at = new Date(Date.now() - 5000).toISOString(); store.putNode(n1)
        assert.deepEqual(store.reclaimStale(), [], '存活之認領者逾時(staleMs 1000)亦不回收 —— 原規則會使評估逾時之臂被他 session 重提而重複評估')
        let n1b = store.getNode('c1'); n1b.claim.pid = null; store.putNode(n1b)
        assert.deepEqual(store.reclaimStale(), ['c1'], '無 pid 之舊紀錄逾時回收')
        assert.equal(store.getNode('c1').notes.stale.was, STATUS.PLANNED)
    })
    it('updateNode:鎖內重讀最新節點再改(舊副本不蓋掉他方寫入);fn 回 false 放棄;節點不存在回 null;putNode 之 children 與磁碟聯集(2026-09-26)', () => {
        store.claimNodes([{ id: 'u1', spec: P(7, 7) }], { round: 1, by: 'me' })
        let old = store.getNode('u1') //本方手上之舊副本
        store.updateNode('u1', (n) => { n.notes = { ...(n.notes || {}), other: 1 } }) //他方期間之寫入
        let r = store.updateNode('u1', (n) => { n.evidence = { refs: [], mech: true } })
        assert.equal(r.id, 'u1')
        assert.equal(store.getNode('u1').notes.other, 1, '他方之 notes 保留')
        assert.equal(store.getNode('u1').evidence.mech, true)
        assert.equal(store.updateNode('u1', () => false), null, 'fn 回 false ⇒ 不寫')
        assert.equal(store.updateNode('nope', () => { throw new Error('不應呼叫') }), null)
        assert.throws(() => store.updateNode('u1', (n) => ({ ...n, id: 'x' })), /不得改 id/)
        store.claimNodes([{ id: 'u2', spec: P(8, 8), parentId: 'u1' }], { round: 1, by: 'me' }) //回連 u1.children
        assert(store.getNode('u1').children.includes('u2'))
        old.children = []; store.putNode(old) //以舊副本整筆寫回
        assert(store.getNode('u1').children.includes('u2'), 'putNode 不抹掉期間回連之子節點')
    })
    it('claimFrontier / releaseFrontier:CAS(只 proposed 可認領;只認領者可釋放);原子寫(2026-09-26)', () => {
        store.pushFrontier([{ specHash: 'f1', spec: P(9, 9) }])
        assert(store.claimFrontier('f1', 'A').ok)
        let b = store.claimFrontier('f1', 'B')
        assert(!b.ok && /status implementing/.test(b.why), b.why)
        assert(!store.releaseFrontier('f1', 'B', 'proposed').ok, '非認領者不可釋放')
        assert(store.releaseFrontier('f1', 'A', 'proposed').ok)
        let row = store.listFrontier().find((f) => f.specHash === 'f1')
        assert.equal(row.status, 'proposed'); assert.equal(row.claimBy, 'A'); assert(row.resolvedAt)
        assert(!store.claimFrontier('zz', 'A').ok)
    })
    it('releaseFrontier opt.patch:釋放時鎖內併入進度欄(只收 FRONTIER_PATCH_KEYS;他鍵拒絕且不寫);未給 patch = 舊行為(2026-09-27)', () => {
        store.pushFrontier([{ specHash: 'f2', spec: P(8, 8) }])
        assert(store.claimFrontier('f2', 'A').ok)
        let bad = store.releaseFrontier('f2', 'A', 'stopped', { patch: { status: 'executed' } })
        assert(!bad.ok && /patch 只收/.test(bad.why), bad.why)
        assert.equal(store.listFrontier().find((f) => f.specHash === 'f2').status, 'implementing', '拒絕時不寫')
        let ok = store.releaseFrontier('f2', 'A', 'stopped', { patch: { progress: '階 0 完成', stop: { why: '別名' }, refs: ['rounds/r050/report.md'] } })
        assert(ok.ok, ok.why)
        let row = store.listFrontier().find((f) => f.specHash === 'f2')
        assert.equal(row.status, 'stopped'); assert.equal(row.progress, '階 0 完成'); assert.deepEqual(row.stop, { why: '別名' }); assert.equal(row.patchedBy, 'A'); assert(row.patchedAt)
    })
    it('執行後 putNode 覆寫存根:claim 清空、status executed', async () => {
        store.claimNodes([{ id: 'd1', spec: P(5, 5) }], { round: 1, by: 'me' })
        let raw = await domain.evaluator.evaluate(P(5, 5), null)
        store.putNode(makeNode({ id: 'd1', spec: P(5, 5), round: 1, raw }, domain))
        let n = store.getNode('d1')
        assert.equal(n.status, 'executed'); assert.equal(n.claim, null); assert(_.isNumber(n.score.S))
        assert.equal(store.listIndex().find((x) => x.id === 'd1').claim, null)
    })
    it('frontier 以 specHash 去重;markFrontier 改狀態', () => {
        assert.equal(store.pushFrontier([{ specHash: 'h1', spec: P(5, 5) }, { specHash: 'h1', spec: P(5, 5) }, { specHash: 'h2', spec: P(6, 6) }]), 2)
        assert.equal(store.pushFrontier([{ specHash: 'h2', spec: P(6, 6) }]), 0)
        store.markFrontier(['h1'], 'executed')
        assert.equal(store.listFrontier().find((f) => f.specHash === 'h1').status, 'executed')
        assert.equal(store.listFrontier().find((f) => f.specHash === 'h2').status, 'proposed')
    })
    it('lore 只追加, 附 addedAt', () => {
        store.appendLore({ feature: 'f', verdict: 'v' }); store.appendLore({ feature: 'g' })
        assert.equal(store.listLore().length, 2)
        assert(store.listLore()[0].addedAt)
    })
    //收集寫到 stderr 之行(同步)
    let captureStderr = (fn) => {
        let orig = fs.writeSync
        let lines = []
        fs.writeSync = (fd, s, ...rest) => { if (fd === 2) { lines.push(String(s)); return String(s).length } return orig.call(fs, fd, s, ...rest) }
        try { fn() }
        finally { fs.writeSync = orig }
        return lines
    }
    it('ST04 lore 檔尾為前次追加中斷之半列 ⇒ 附寫前移除(stderr 恰一行而不含內容), 其後皆可讀;檔尾為完整列而缺換行 ⇒ 不截、補換行;檔尾正常 ⇒ 不動、無訊息(REC-02)', () => {
        const MARK = 'zzMARKzz'
        let mk = (name, text) => {
            let p = makePaths(path.join(t.dir, name))
            p.ensure()
            if (text !== null) { fs.writeFileSync(p.lore, text) }
            return { p, s: makeStore({ paths: p, domain }) }
        }
        let feats = (s) => s.listLore().map((r) => r.feature)
        //半列(內容帶標記;另一案切在中文字之位元組中間)
        let full = Buffer.from(`{"feature":"a"}\n{"feature":"${MARK}中`, 'utf8')
        for (let [i, tail] of [full, full.subarray(0, full.length - 1)].entries()) {
            let { p, s } = mk(`lore_torn_${i}`, tail)
            let lines = captureStderr(() => { s.appendLore({ feature: 'b' }); s.appendLore({ feature: 'c' }) })
            assert.deepStrictEqual(feats(s), ['a', 'b', 'c'], `第 ${i} 案`)
            assert.strictEqual(fs.readFileSync(p.lore, 'utf8').split('\n').length, 4, `第 ${i} 案:三列而無殘列`)
            assert.strictEqual(lines.length, 1, lines.join(''))
            assert.ok(lines[0].endsWith(`${p.lore}:檔尾殘列(前次追加中斷)已移除\n`) && !lines[0].includes(MARK), lines[0])
        }
        //全檔只有半列 ⇒ 截為空檔後附寫
        let only = mk('lore_only', '{"feature":')
        assert.strictEqual(captureStderr(() => only.s.appendLore({ feature: 'b' })).length, 1)
        assert.deepStrictEqual(feats(only.s), ['b'])
        //完整列而缺換行 ⇒ 該列保留
        let noEol = mk('lore_noeol', '{"feature":"a"}\n{"feature":"z"}')
        assert.deepStrictEqual(captureStderr(() => { noEol.s.appendLore({ feature: 'b' }); noEol.s.appendLore({ feature: 'c' }) }), [])
        assert.deepStrictEqual(feats(noEol.s), ['a', 'z', 'b', 'c'])
        //正常與無檔
        let good = mk('lore_good', '{"feature":"a"}\n')
        assert.deepStrictEqual(captureStderr(() => good.s.appendLore({ feature: 'b' })), [])
        assert.ok(fs.readFileSync(good.p.lore, 'utf8').startsWith('{"feature":"a"}\n{"feature":"b"'), '不多空行')
        let none = mk('lore_none', null)
        assert.deepStrictEqual(captureStderr(() => none.s.appendLore({ feature: 'b' })), [])
        assert.deepStrictEqual(feats(none.s), ['b'])
        //狀態根之夾尚未建 ⇒ 先建(ensure 之各夾)再附寫;寫入在 lore 鎖內(與樹鎖無關);回傳所寫之列
        let pNew = makePaths(path.join(t.dir, 'lore_new')), sNew = makeStore({ paths: pNew, domain }), locks = null
        let got = sNew.appendLore({ get feature() { locks = fs.readdirSync(pNew.tree).filter((n) => n.startsWith('.lock')); return 'b' } })
        assert.ok(fs.existsSync(pNew.nodes) && fs.existsSync(pNew.candidates), 'ensure 之各夾')
        assert.deepStrictEqual(locks, ['.lock_lore'])
        assert.deepStrictEqual(sNew.listLore(), [got])
        assert.strictEqual(got.feature, 'b')
    })
    it('ST05 setEvidence、updateNode、claimFrontier、releaseFrontier 之訊息不含給入值(全等);非此認領者之訊息只列該列所記之認領者', () => {
        const MARK = 'zzMARKzz'
        let rsi = createRsi({ root: path.join(t.dir, 'noecho'), domain: makeDomain() }).init()
        assert.throws(() => rsi.setEvidence(MARK, { mech: true }, { ref: 'x' }), { message: 'setEvidence: 無此節點' })
        let s = rsi.store
        s.claimNodes([{ id: 'n1', spec: P(1, 1) }], { round: 1, by: 'me' })
        assert.throws(() => s.updateNode('n1', (n) => ({ ...n, id: MARK })), { message: 'updateNode: fn 不得改 id' })
        s.pushFrontier([{ specHash: 'f1', spec: P(9, 9) }])
        assert.deepStrictEqual(s.claimFrontier(MARK, 'A'), { ok: false, why: '找不到此前緣條目' })
        assert.deepStrictEqual(s.releaseFrontier(MARK, 'A', 'proposed'), { ok: false, why: '找不到此前緣條目' })
        assert.deepStrictEqual(s.releaseFrontier('f1', MARK, 'proposed'), { ok: false, why: '非此認領者所認領(claimBy -)' })
        assert.ok(s.claimFrontier('f1', 'A').ok)
        assert.deepStrictEqual(s.releaseFrontier('f1', MARK, 'proposed'), { ok: false, why: '非此認領者所認領(claimBy A)' })
    })
    it('ST06 lore.jsonl 只有一列、帶 BOM 且缺結尾換行 ⇒ 附寫後該列仍在, 檔首之 BOM 照留;檔尾只有空白者附寫後可讀(規則帳本 REC-02)', () => {
        let mk = (name, text) => {
            let p = makePaths(path.join(t.dir, name))
            p.ensure()
            fs.writeFileSync(p.lore, text)
            return { p, s: makeStore({ paths: p, domain }) }
        }
        let { p, s } = mk('lore_bom', '\ufeff{"feature":"甲"}')
        assert.deepStrictEqual(s.listLore(), [{ feature: '甲' }])
        let got = s.appendLore({ feature: '乙' })
        assert.deepStrictEqual(s.listLore(), [{ feature: '甲' }, got])
        assert.strictEqual(fs.readFileSync(p.lore, 'utf8'), `\ufeff{"feature":"甲"}\n${JSON.stringify(got)}\n`)
        let w = mk('lore_blank', '{"feature":"甲"}\n \t')
        let g2 = w.s.appendLore({ feature: '乙' })
        assert.deepStrictEqual(w.s.listLore(), [{ feature: '甲' }, g2])
    })
    it('ST07 節點檔毀損 ⇒ 「<檔> 解壓失敗」與「<檔> 非 JSON」可分, 不含內容與 cause(getNode、loadNodes、updateNode);系統錯誤拋出原錯', () => {
        const MARK = 'zzMARKzz'
        let p = makePaths(path.join(t.dir, 'badnode')); p.ensure()
        let s = makeStore({ paths: p, domain })
        s.putNode(makeNode({ id: 'b1', spec: P(1, 1), status: 'executed' }, domain))
        let fp = path.join(p.nodes, 'b1.json.gz')
        let good = fs.readFileSync(fp)
        for (let [name, buf, what] of [
            ['非 gzip', Buffer.from(MARK), '解壓失敗'], ['截斷之 gzip', good.subarray(0, good.length - 12), '解壓失敗'], ['空檔', Buffer.alloc(0), '解壓失敗'],
            ['解壓後非 JSON', zlib.gzipSync(`{"id": ${MARK}`), '非 JSON'], ['解壓後為空', zlib.gzipSync(''), '非 JSON'],
        ]) {
            fs.writeFileSync(fp, buf)
            for (let [via, f] of [['getNode', () => s.getNode('b1')], ['loadNodes', () => s.loadNodes()], ['updateNode', () => s.updateNode('b1', (n) => n)]]) {
                assert.throws(f, (e) => {
                    assert.strictEqual(e.message, `${fp} ${what}`, `${name} ${via}`)
                    assert.ok(!Object.hasOwn(e, 'cause') && !util.inspect(e).includes(MARK), `${name} ${via}:${util.inspect(e)}`)
                    return true
                })
            }
            assert.ok(fs.readFileSync(fp).equals(buf), `${name}:節點檔不變`)
        }
        assert.ok(!fs.existsSync(path.join(p.tree, '.lock_tree')), '拋錯後鎖已釋放')
        fs.writeFileSync(fp, good)
        let orig = fs.readFileSync
        let busy = Object.assign(new Error('EBUSY: injected'), { code: 'EBUSY' })
        fs.readFileSync = function (f, ...rest) {
            if (f === fp) {
                throw busy
            }
            return orig.call(this, f, ...rest)
        }
        try {
            assert.throws(() => s.getNode('b1'), (e) => e === busy)
        }
        finally {
            fs.readFileSync = orig
        }
        assert.strictEqual(s.getNode('b1').id, 'b1')
        assert.strictEqual(s.getNode('none'), null)
    })
    it('ST08 appendLore 寫不進 ⇒ 訊息指名 tree/lore.jsonl 並保留 code, 不帶完整路徑;既有列不變, 鎖已釋放', () => {
        let p = makePaths(path.join(t.dir, 'loreBusy')); p.ensure()
        let s = makeStore({ paths: p, domain })
        let r1 = s.appendLore({ feature: '甲' })
        //以附寫方式開該檔時得 EBUSY(他程式占用)
        let orig = fs.openSync
        let n = 0
        fs.openSync = function (f, flag, ...rest) {
            if (f === p.lore && flag === 'a+') {
                n++
                throw Object.assign(new Error(`EBUSY: injected, open '${f}'`), { code: 'EBUSY', path: f })
            }
            return orig.call(this, f, flag, ...rest)
        }
        try {
            assert.throws(() => s.appendLore({ feature: '乙' }), (e) => {
                assert.strictEqual(e.message, 'tree/lore.jsonl 寫不進(EBUSY)')
                assert.deepStrictEqual([Object.keys(e), e.code, 'cause' in e], [['code'], 'EBUSY', false])
                return true
            })
        }
        finally {
            fs.openSync = orig
        }
        assert.strictEqual(n, 1)
        assert.deepStrictEqual(s.listLore(), [r1])
        assert.ok(!fs.existsSync(path.join(p.tree, '.lock_lore')))
    })
    it('併行 putNode(6 程序 × 5 節點)無遺失無重複', async function () {
        this.timeout(90000)
        let root = path.join(t.dir, 'par')
        let rs = await Promise.all(['p1', 'p2', 'p3', 'p4', 'p5', 'p6'].map((p) => run([path.join(FD_TEST, 'tools', 'putChild.mjs'), root, p, '5'])))
        assert.deepEqual(rs.map((r) => r.code), [0, 0, 0, 0, 0, 0], rs.map((r) => r.err).join('\n'))
        let rows = makeStore({ paths: makePaths(root), domain }).listIndex()
        assert.equal(rows.length, 30)
        assert.equal(_.uniq(rows.map((r) => r.id)).length, 30)
        assert(!fs.existsSync(path.join(root, 'tree', '.lock_tree')))
    })
    it('claims.staleMs 未給 = 2 小時:無 pid 之認領恰 2 小時不回收、多 1 ms 回收;回收保留原 notes 並記 stale { was, claim, at }(2026-12-19)', () => {
        let p2 = makePaths(path.join(t.dir, 'bound'))
        p2.ensure()
        let s = makeStore({ paths: p2, domain }) //claims.staleMs 未給 = 預設
        let realNow = Date.now
        let T = realNow()
        //認領後改為無 pid 之舊紀錄, 認領時刻 = T - ageMs
        let claimAged = (id, x, ageMs) => {
            s.claimNodes([{ id, spec: P(x, x) }], { round: 1, by: 'me' })
            let node = s.getNode(id)
            node.claim.pid = null
            node.claim.at = new Date(T - ageMs).toISOString()
            node.notes = { keep: id }
            s.putNode(node)
        }
        claimAged('e1', 21, 2 * 3600000)
        claimAged('e2', 22, 2 * 3600000 + 1)
        try {
            //只有 tree/store.mjs 之判定取凍結之時刻(年齡為精確值), 鎖之等待仍用實時
            Date.now = () => (/tree\/store\.mjs/.test(new Error().stack.split('\n')[2]) ? T : realNow())
            assert.deepStrictEqual(s.reclaimStale(), ['e2'])
        }
        finally {
            Date.now = realNow
        }
        assert.strictEqual(s.getNode('e1').status, STATUS.PLANNED)
        let n = s.getNode('e2')
        assert.strictEqual(n.status, STATUS.STALE)
        assert.strictEqual(n.claim, null)
        assert.deepStrictEqual([n.notes.keep, n.notes.stale.was, n.notes.stale.claim.by], ['e2', STATUS.PLANNED, 'me'])
        assert.ok(/^\d{4}-\d\d-\d\dT/.test(n.notes.stale.at), `stale.at=${n.notes.stale.at}`)
    })
    it('resumeClaims 之 guard 回 false ⇒ 回 { claimed: [], skipped: [], live: [], aborted: true } 且節點不動;resolveFrontier 之閘門拒絕附註接在原附註之後(字串照原文、非字串以 JSON、null / 未有 = 無)(2026-12-20)', () => {
        let p3 = makePaths(path.join(t.dir, 'noteof'))
        p3.ensure()
        let s = makeStore({ paths: p3, domain })
        //guard:store.resumeClaims 之回傳形狀(tree/store.mjs 之函數註解)
        s.claimNodes([{ id: 'g1', spec: P(31, 31) }], { round: 1, by: 'me' })
        let before = s.getNode('g1')
        assert.deepStrictEqual(s.resumeClaims(['g1'], { round: 1, guard: () => false }), { claimed: [], skipped: [], live: [], aborted: true })
        assert.deepStrictEqual(s.getNode('g1'), before)
        //附註之接續
        s.pushFrontier([{ specHash: 'n1', spec: P(1, 2), note: '原附註' }, { specHash: 'n2', spec: P(2, 3), note: { k: 1 } }, { specHash: 'n3', spec: P(3, 4), note: null }, { specHash: 'n4', spec: P(4, 5) }])
        s.resolveFrontier(['n1', 'n2', 'n3', 'n4'].map((h) => ({ specHash: h, status: STATUS.REJECTED, why: '理由' })), { round: 2 })
        let note = (h) => s.listFrontier().find((f) => f.specHash === h).note
        assert.strictEqual(note('n1'), '原附註;r002 閘門拒絕:理由')
        assert.strictEqual(note('n2'), '{"k":1};r002 閘門拒絕:理由')
        assert.strictEqual(note('n3'), 'r002 閘門拒絕:理由')
        assert.strictEqual(note('n4'), 'r002 閘門拒絕:理由')
    })
})
