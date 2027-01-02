import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { spawnSync } from 'child_process'
import { createRsi, roundDirs } from '../src/index.mjs'
import { resumableRoundOf } from '../src/loop/resume.mjs'
import { makeNode, rescore } from '../src/tree/node.mjs'
import * as toy from './tools/toy.mjs'
import { CATALOG } from './tools/toyArms.mjs'
import { makeTmp } from './tools/tmpdir.mjs'


//一輪中途拋錯之後續、把關之輪號、判讀回 null(規則帳本 REC-21〈把關之輪號〉、REC-24〈中途拋錯〉、REC-25〈0 為有效值〉)
//  R1 認領之後任一處拋錯一次(gates.post、score、寫 plan.json、寫 summary.json、前緣結案、同程序評估之 createContext)⇒ 該次拋出原錯誤;
//     樹上無本行程之遺留認領;同一行程之下一輪可跑, 該批計畫項最後皆有結果, 已完成之結果不重評、不遺失
//  R2 cfg.resume 開啟時同樣之注入點(另含 reconcile 之讀檔、noteResumed 之寫檔)⇒ 同一行程之下一次 explore 接續同一輪而完成
//  R3 逐項入樹中一項拋錯 ⇒ 其餘各項照樣入樹, 拋出者為第一個錯
//  R4 把關開啟:接續第 1 輪而有第 1 輪提出之待審者 ⇒ 放行;要開第 2 輪者 ⇒ 擋下, 且未登記為持有者、狀態根檔案清單不變
//  R5 接手不成(他行程之認領存活)而將開新輪 ⇒ 以下一號問把關而擋下, 不寫任何檔
//  R8 取號之後之終檢不放行 ⇒ 刪剛建之空輪夾;刪不掉 ⇒ 錯誤附該夾之位置
//  R6 判讀回 null ⇒ explore 之收尾不拋錯, 節點為 executed 而 score 為 null
//  R7 原料之有無只看 undefined / null:0、''、false 皆為有效原料(判讀有呼叫、狀態 executed)
//  R9 接手既有之輪之前再比對擴充檔(有、無把關皆然):所選之臂已停用 ⇒ RSI_ARMS_REJECTED, 不登記為持有者、不寫任何檔;未選臂 ⇒ 以新目錄接續, 先重載後終檢
//  R10 釋放認領逐項各自處理:一項失敗不影響其餘;整批改狀態失敗 ⇒ 逐項再試;最後仍有失敗者才寫標準錯誤一行
describe('loop/explore:中途拋錯之後續、把關之輪號、判讀回 null', function () {
    this.timeout(60000)
    let t
    before(() => { t = makeTmp('exploreRecover') })
    after(() => { t.cleanup() })

    //狀態根之全部檔案與夾(相對路徑;排序)
    let treeOf = (root) => {
        let out = []
        let walk = (d, rel) => { for (let e of fs.readdirSync(d, { withFileTypes: true })) { let r = `${rel}${e.name}`; out.push(e.isDirectory() ? `${r}/` : r); if (e.isDirectory()) { walk(path.join(d, e.name), `${r}/`) } } }
        if (fs.existsSync(root)) { walk(root, '') }
        return out.sort()
    }
    let mk = (name, over = {}, cfg = {}) => {
        let evals = []
        let domain = toy.makeDomain(over)
        let ev = domain.evaluator
        domain.evaluator = { ...ev, evaluate: async (spec, ctx, pr) => { evals.push(toy.summarize(spec)); return ev.evaluate(spec, ctx, pr) } }
        let rsi = createRsi({ root: path.join(t.dir, name), domain, budget: { arms: 3, novelty: 2, workers: 1 }, ...cfg }).init()
        return { rsi, evals }
    }
    //第一次呼叫(或第 n 次)拋錯之包裝
    let once = (fn, msg, at = 1) => { let n = 0; return (...a) => { n++; if (n === at) { throw new Error(msg) } return fn(...a) } }
    let pending = (rsi) => rsi.store.listIndex().filter((r) => ['planned', 'running'].includes(r.status))
    //開關在開時每次皆拋錯之包裝(cfg.resume 下, 完成回呼拋錯者於同一次呼叫之收尾再試一次 ⇒ 只拋一次者自行補上而不拋出)
    let failing = (fn, msg) => { let f = (...a) => { if (f.on) { throw new Error(msg) } return fn(...a) }; f.on = true; return f }
    //以同名資料夾占住檔案 ⇒ 該檔讀寫皆不成
    let block = (fp) => { fs.mkdirSync(fp, { recursive: true }); return () => fs.rmdirSync(fp) }

    //各注入點:回 { over(領域), arm(rsi) }
    let POINTS = {
        'gates.post': () => ({ over: { gates: { post: once(() => ({ ok: true }), 'boom') } } }),
        score: () => ({ over: { score: once(toy.score, 'boom') } }),
        createContext: () => ({ over: { evaluator: { ...toy.makeDomain().evaluator, createContext: once(toy.createContext, 'boom') } } }),
        //寫 plan.json:計畫之 stop 只於此檔序列化
        'plan.json': () => ({ arm: (rsi) => {
            let load = rsi.loadPolicy, toJSON = once(() => null, 'boom')
            rsi.loadPolicy = async (o) => { let p = await load(o); return { ...p, fn: (...a) => ({ ...p.fn(...a), stop: { toJSON } }) } }
        } }),
        //組 summary.json:前緣結案之後才叫用之 summarize 拋錯一次
        'summary.json': () => {
            let armed = false
            return {
                over: { summarize: (s) => { if (armed) { armed = false; throw new Error('boom') } return toy.summarize(s) } },
                arm: (rsi) => { let f = rsi.store.resolveFrontier; rsi.store.resolveFrontier = (...a) => { let r = f(...a); rsi.store.resolveFrontier = f; armed = true; return r } },
            }
        },
    }

    for (let [name, make] of Object.entries(POINTS)) {
        it(`R1 ${name} 拋錯一次 ⇒ 原錯誤拋出、無遺留認領;同一行程之下一輪可跑而該批計畫項皆有結果`, async () => {
            let { over = {}, arm = null } = make()
            let { rsi, evals } = mk(`r1-${name.replace(/\W/g, '')}`, over)
            if (arm) { arm(rsi) }
            await assert.rejects(rsi.explore({ by: 'A' }), /^Error: boom$/)
            assert.deepEqual(pending(rsi), [], '無本行程之遺留認領')
            let r1 = rsi.store.listIndex()
            assert.ok(r1.length > 0, '本輪之計畫項在樹上')
            let doneBefore = r1.filter((r) => r.status === 'executed').map((r) => r.id)
            let nEval = evals.length
            let ex = await rsi.explore({ by: 'A' })
            assert.equal(ex.round, 2)
            assert.ok(ex.summary, '下一輪有收尾')
            let after = new Map(rsi.store.listIndex().map((r) => [r.id, r.status]))
            for (let r of r1) { assert.equal(after.get(r.id), 'executed', `第一輪之計畫項 ${r.id} 最後有結果`) }
            for (let id of doneBefore) { assert.equal(rsi.store.getNode(id).round, 1, '已完成者不重評') }
            assert.equal(evals.length - nEval, ex.nodes.length, '只評估本輪之計畫項')
        })
    }

    it('R1 前緣結案拋錯一次 ⇒ 已入樹之結果保留, 下一輪不重評', async () => {
        let { rsi, evals } = mk('r1-frontier')
        rsi.store.resolveFrontier = once(rsi.store.resolveFrontier, 'boom')
        await assert.rejects(rsi.explore(), /^Error: boom$/)
        let done = rsi.store.listIndex().filter((r) => r.status === 'executed').map((r) => r.id)
        assert.equal(done.length, evals.length)
        assert.ok(done.length > 0)
        let ex = await rsi.explore()
        assert.ok(ex.summary)
        assert.ok(ex.items.every((it) => !done.includes(it.id)))
    })

    it('R1 釋放之紀錄:notes.stale 帶原狀態與錯誤, 重新認領後清除', async () => {
        let { rsi } = mk('r1-notes', { gates: { post: once(() => ({ ok: true }), 'boom') } })
        await assert.rejects(rsi.explore(), /boom/)
        let st = rsi.store.listIndex().filter((r) => r.status === 'stale')
        assert.equal(st.length, 1, '只有拋錯之該項未入樹')
        let n = rsi.store.getNode(st[0].id)
        assert.equal(n.claim, null)
        assert.equal(n.notes.stale.was, 'planned')
        assert.match(n.notes.stale.error, /^輪次中途失敗:boom$/)
        await rsi.explore()
        let m = rsi.store.getNode(st[0].id)
        assert.equal(m.status, 'executed')
        assert.equal(m.notes, null)
    })

    it('R1 原計畫項已被他 session 先領而重計畫 ⇒ 補認領之項亦釋放, 他 session 之認領不動', async () => {
        let rsi = null, dry = null, raced = false, f = failing(() => ({ ok: true }), 'boom')
        f.on = false
        //過閘時(計畫已出、認領之前)由他 session 領走整批
        let pre = () => { if (dry && !raced) { raced = true; rsi.store.claimNodes(dry.items.map((it) => ({ id: it.id, spec: it.spec, specHash: it.specHash, parentId: it.parentId })), { round: 99, by: 'other' }) } return { ok: true } }
        rsi = mk('r1-replan', { gates: { pre, post: f } }).rsi
        await rsi.explore()
        dry = await rsi.explore({ dry: true })
        f.on = true
        await assert.rejects(rsi.explore({ by: 'A' }), /^Error: boom$/)
        assert.ok(raced && dry.items.length > 0, '前提:整批被先領')
        let left = pending(rsi)
        assert.deepEqual(left.map((r) => r.id).sort(), dry.items.map((it) => it.id).sort(), '只剩他 session 之認領')
        assert.ok(left.every((r) => r.claim.by === 'other'))
        assert.ok(rsi.store.listIndex().some((r) => r.status === 'stale'), '前提:重計畫有補認領之項')
    })

    it('R1 節點檔已寫而索引未寫 ⇒ 補寫索引而保留結果, 下一輪不重評', async () => {
        let { rsi, evals } = mk('r1-index')
        let put = rsi.store.putNode, hit = null
        //第一個寫入結果者:節點檔寫成後索引還原為寫入前之內容而拋錯(= 寫索引時失敗)
        rsi.store.putNode = (n, ...r) => {
            if (hit || n.status !== 'executed') { return put(n, ...r) }
            hit = n.id
            let before = fs.readFileSync(rsi.paths.index)
            put(n, ...r)
            fs.writeFileSync(rsi.paths.index, before)
            throw new Error('boom')
        }
        await assert.rejects(rsi.explore(), /^Error: boom$/)
        let row = rsi.store.listIndex().find((r) => r.id === hit)
        assert.deepEqual([row.status, row.claim], ['executed', null], '索引已補寫')
        assert.equal(rsi.store.getNode(hit).notes, null, '不記為釋放之認領')
        assert.deepEqual(pending(rsi), [])
        let n = evals.length
        let ex = await rsi.explore()
        assert.ok(ex.items.every((it) => it.id !== hit))
        assert.equal(evals.length - n, ex.nodes.length)
    })

    it('R1 釋放認領亦失敗 ⇒ 仍拋原錯誤, 標準錯誤一行指明錯誤碼', async () => {
        let { rsi } = mk('r1-release', { gates: { post: once(() => ({ ok: true }), 'boom') } })
        rsi.store.setStatus = () => { throw Object.assign(new Error('不可寫'), { code: 'EIO' }) }
        let w = fs.writeSync, out = []
        fs.writeSync = (fd, s, ...r) => { if (fd === 2) { out.push(String(s)); return String(s).length } return w(fd, s, ...r) }
        try { await assert.rejects(rsi.explore(), /^Error: boom$/) }
        finally { fs.writeSync = w }
        assert.deepEqual(out, ['[w-recursi] 本輪之認領未能釋放(EIO);本行程結束後由 reclaimStale 回收\n'])
        assert.equal(pending(rsi).length, 1, '前提:認領仍在')
    })

    //收集寫往標準錯誤之文字
    let stderrOf = async (fn) => {
        let w = fs.writeSync, out = []
        fs.writeSync = (fd, s, ...r) => { if (fd === 2) { out.push(String(s)); return String(s).length } return w(fd, s, ...r) }
        try { await fn() }
        finally { fs.writeSync = w }
        return out
    }
    const LINE_EIO = '[w-recursi] 本輪之認領未能釋放(EIO);本行程結束後由 reclaimStale 回收\n'
    let eio = () => Object.assign(new Error('不可寫'), { code: 'EIO' })

    it('R10 已完成之節點補寫索引失敗 ⇒ 其餘未入樹之認領照樣釋放, 標準錯誤恰一行', async () => {
        let { rsi } = mk('r10-done', { gates: { post: once(() => ({ ok: true }), 'boom', 2) } })
        let put = rsi.store.putNode, hit = null
        //第一個寫入結果者:節點檔寫成後索引還原為寫入前之內容而拋錯(= 寫索引時失敗);其補寫亦失敗
        rsi.store.putNode = (n, ...r) => {
            if (hit || n.status !== 'executed') { return put(n, ...r) }
            hit = n.id
            let before = fs.readFileSync(rsi.paths.index)
            put(n, ...r)
            fs.writeFileSync(rsi.paths.index, before)
            throw new Error('boom')
        }
        rsi.store.updateNode = () => { throw eio() }
        let out = await stderrOf(() => assert.rejects(rsi.explore(), /^Error: boom$/))
        let rows = rsi.store.listIndex()
        assert.equal(rows.length, 2, '前提:本輪恰兩項')
        assert.equal(rows.find((r) => r.id === hit).status, 'planned', '前提:補寫失敗者仍為認領中')
        assert.equal(rows.find((r) => r.id !== hit).status, 'stale', '另一項已釋放')
        assert.deepEqual(out, [LINE_EIO])
    })

    it('R10 整批改狀態失敗 ⇒ 逐項再試:全部成功者不寫標準錯誤;其中一項仍失敗者恰一行而其餘照樣釋放', async () => {
        for (let [name, stuck] of [['r10-all', false], ['r10-one', true]]) {
            let { rsi } = mk(name, { gates: { post: () => { throw new Error('boom') } } })
            let set = rsi.store.setStatus, bad = null, calls = []
            rsi.store.setStatus = (ids, ...r) => {
                calls.push(Array.isArray(ids) ? ids.length : 1)
                if (Array.isArray(ids) && ids.length > 1) { bad = ids[0]; throw eio() }
                if (stuck && String(ids) === bad) { throw eio() }
                return set(ids, ...r)
            }
            let out = await stderrOf(() => assert.rejects(rsi.explore(), /^Error: boom$/))
            assert.deepEqual(calls, [2, 1, 1], '整批一次, 其後逐項')
            let rows = rsi.store.listIndex()
            assert.deepEqual(rows.map((r) => (r.id === bad ? 'bad' : 'rest') + ':' + r.status).sort(), stuck ? ['bad:planned', 'rest:stale'] : ['bad:stale', 'rest:stale'])
            for (let r of rows.filter((x) => x.status === 'stale')) { assert.match(rsi.store.getNode(r.id).notes.stale.error, /^輪次中途失敗:boom$/) }
            assert.deepEqual(out, stuck ? [LINE_EIO] : [])
        }
    })

    for (let [name, fn, overOf] of [
        ['gates.post', () => ({ ok: true }), (f) => ({ gates: { post: f } })],
        ['score', toy.score, (f) => ({ score: f })],
        ['createContext', toy.createContext, (f) => ({ evaluator: { ...toy.makeDomain().evaluator, createContext: f } })],
    ]) {
        it(`R2 cfg.resume:${name} 於第一次呼叫期間拋錯 ⇒ 同一行程之下一次 explore 接續同一輪而完成`, async () => {
            let f = failing(fn, 'boom')
            let { rsi } = mk(`r2-${name.replace(/\W/g, '')}`, overOf(f), { resume: true })
            await assert.rejects(rsi.explore(), /^Error: boom$/)
            f.on = false
            assert.deepEqual(pending(rsi), [])
            assert.equal(resumableRoundOf(rsi).round, 1)
            let ex = await rsi.explore()
            assert.equal(ex.round, 1, '接續第 1 輪')
            assert.equal(roundDirs(rsi.paths).length, 1)
            assert.ok(ex.nodes.length > 0 && ex.nodes.every((n) => n.status === 'executed'))
            assert.equal(ex.nodes.length, ex.items.length)
        })
    }

    //第 1 輪因後置閘拋錯而中斷之實例(其後閘門放行)⇒ 下一次 explore 可接續第 1 輪
    let broken = async (name, cfg) => {
        let post = failing(() => ({ ok: true }), 'boom')
        let { rsi } = mk(name, { gates: { post } }, cfg)
        await assert.rejects(rsi.explore(), /^Error: boom$/)
        post.on = false
        return rsi
    }

    it('R2 cfg.resume:接手後於寫接續紀錄時拋錯 ⇒ 心跳與登記皆撤, 同一行程可再接續', async () => {
        let rsi = await broken('r2-note', { resume: true })
        let free = block(path.join(rsi.paths.fdRound(1), 'resumed.json'))
        await assert.rejects(rsi.explore())
        free()
        assert.deepEqual(pending(rsi), [])
        let ex = await rsi.explore()
        assert.equal(ex.round, 1)
        assert.ok(ex.nodes.every((n) => n.status === 'executed'))
    })

    it('R3 逐項入樹中一項拋錯 ⇒ 其餘各項照樣入樹, 拋出者為第一個錯', async () => {
        let n = 0
        let { rsi, evals } = mk('r3', { gates: { post: () => { n++; if (n === 1) { throw new Error('first') } if (n === 2) { throw new Error('second') } return { ok: true } } } }, { budget: { arms: 6, novelty: 4, workers: 1 } })
        //前三輪各只有兩項 ⇒ 先正常跑完, 第四輪才有多項
        n = 100
        for (let i = 0; i < 3; i++) { await rsi.explore() }
        n = 0
        let before = rsi.store.listIndex().filter((r) => r.status === 'executed').length
        let nEval = evals.length
        await assert.rejects(rsi.explore(), /^Error: first$/)
        let nRun = evals.length - nEval
        assert.ok(nRun >= 3, `本案須至少 3 項(${nRun})`)
        let rows = rsi.store.listIndex()
        assert.equal(rows.filter((r) => r.status === 'executed').length, before + nRun - 2)
        assert.equal(rows.filter((r) => r.status === 'stale').length, 2)
    })

    //把關之案:cfg.resume + cfg.governance.requireReview
    let govCfg = { resume: true, governance: { requireReview: true }, arms: { catalog: CATALOG } }
    let propose = (rsi, round) => rsi.governance.propose({ round, from: 'test', items: [{ kind: 'new', layer: 'P', title: 'z 步進', mechanism: '對 z 軸步進' }] })

    it('R4 把關:接續第 1 輪放行第 1 輪之待審者;開第 2 輪者擋下且不寫任何檔', async () => {
        let rsi = await broken('r4', govCfg)
        let gates = []
        let g0 = rsi.governance.gate
        rsi.governance.gate = ({ round }) => { gates.push(round); return round >= 2 ? { why: `第 ${round} 輪`, pending: [{ id: 'P1' }] } : null }
        let ex = await rsi.explore()
        assert.equal(ex.round, 1, '接續第 1 輪')
        assert.ok(gates.length >= 2 && gates.every((r) => r === 1), `把關皆以實際要跑之輪問(${gates.join(',')})`)
        //第 1 輪已完成 ⇒ 下一次為第 2 輪 ⇒ 擋
        gates = []
        let before = treeOf(rsi.paths.root)
        await assert.rejects(rsi.explore(), (e) => e.code === 'RSI_GOVERNANCE_PENDING' && /第 2 輪/.test(e.message))
        assert.deepEqual(gates, [2])
        assert.deepEqual(treeOf(rsi.paths.root), before)
        rsi.governance.gate = g0
    })

    it('R4 接手前之終檢不放行 ⇒ 未登記為持有者、心跳檔未建、檔案清單不變;放行後可接續', async () => {
        let rsi = await broken('r4b', govCfg)
        let g0 = rsi.governance.gate, n = 0
        rsi.governance.gate = () => { n++; return n >= 2 ? { why: '終檢', pending: [{ id: 'P1' }] } : null } //早檢放行、鎖內終檢擋下
        let before = treeOf(rsi.paths.root)
        let idx = fs.readFileSync(rsi.paths.index, 'utf8')
        await assert.rejects(rsi.explore(), (e) => e.code === 'RSI_GOVERNANCE_PENDING')
        assert.equal(n, 2)
        assert.deepEqual(treeOf(rsi.paths.root), before)
        assert.equal(fs.readFileSync(rsi.paths.index, 'utf8'), idx, '認領未動')
        rsi.governance.gate = g0
        assert.equal((await rsi.explore()).round, 1)
    })

    it('R5 早檢時可接續而接手不成 ⇒ 以下一號再問把關, 擋下而不寫任何檔', async () => {
        let rsi = await broken('r5', govCfg)
        //其中一件為已死行程之遺留認領:被擋之 explore 不得先回收它
        let dead = spawnSync(process.execPath, ['-e', ''], { windowsHide: true }).pid
        let idDead = rsi.store.listIndex().find((r) => r.status === 'stale').id
        rsi.store.updateNode(idDead, (n) => { n.status = 'planned'; n.claim = { by: 'gone', pid: dead, at: '2026-01-01T00:00:00.000Z', round: 1 } })
        let g0 = rsi.governance.gate, gates = [], before = null
        let fpSum = path.join(rsi.paths.fdRound(1), 'summary.json')
        rsi.governance.gate = ({ round }) => {
            gates.push(round)
            //早檢之後他 session 完成該輪(寫出 summary.json)⇒ 本次接手不成
            if (gates.length === 1) { fs.writeFileSync(fpSum, JSON.stringify({ round: 1, nExecuted: 0 })); before = treeOf(rsi.paths.root) }
            return round >= 2 ? { why: `第 ${round} 輪`, pending: [{ id: 'P1' }] } : null
        }
        await assert.rejects(rsi.explore(), (e) => e.code === 'RSI_GOVERNANCE_PENDING' && /第 2 輪/.test(e.message))
        assert.equal(gates.at(-1), 2)
        assert.deepEqual(treeOf(rsi.paths.root), before)
        assert.equal(rsi.store.getNode(idDead).status, 'planned', '遺留認領未動')
        rsi.governance.gate = g0
        //對照:放行 ⇒ 開第 2 輪而遺留認領已回收
        rsi.governance.gate = () => null
        assert.equal((await rsi.explore()).round, 2)
        assert.notEqual(rsi.store.getNode(idDead).status, 'planned')
        rsi.governance.gate = g0
    })

    it('R10 釋放紀錄之內容:時刻為釋放當時, 原因取訊息之前 200 字;拋出值不是 Error 者取其文字', async () => {
        let i = 0
        for (let [err, want] of [[new Error('m'.repeat(199) + 'xyz'), 'm'.repeat(199) + 'x'], ['只有文字', '只有文字'], [0, '0'], [null, 'unknown error'], [Object.assign(Object.create(null), { a: 1 }), '{"a":1}']]) {
            let { rsi } = mk(`r10-note-${i++}`, { gates: { post: () => { throw err } } })
            let t0 = Date.now()
            await assert.rejects(rsi.explore(), (e) => Object.is(e, err))
            let rows = rsi.store.listIndex().filter((r) => r.status === 'stale')
            assert.equal(rows.length, 2, '前提:本輪之兩項皆未入樹')
            for (let r of rows) {
                let { at, ...rest } = rsi.store.getNode(r.id).notes.stale
                assert.deepEqual(rest, { was: 'planned', error: `輪次中途失敗:${want}` })
                let ms = Date.parse(at)
                assert.ok(ms >= t0 && ms <= Date.now(), String(at))
            }
        }
    })

    it('R10 標準錯誤之說明:有錯誤碼者寫錯誤碼, 沒有者寫名稱, 兩者皆無者寫 Error', async () => {
        let i = 0
        for (let [err, want] of [[eio(), 'EIO'], [new TypeError('不可寫'), 'TypeError'], ['不可寫', 'Error'], [null, 'Error']]) {
            let { rsi } = mk(`r10-line-${i++}`, { gates: { post: () => { throw new Error('boom') } } })
            rsi.store.setStatus = () => { throw err }
            let out = await stderrOf(() => assert.rejects(rsi.explore(), /^Error: boom$/))
            assert.deepEqual(out, [LINE_EIO.replace('(EIO)', `(${want})`)])
        }
        //整批失敗後逐項再試:只有一項失敗, 或兩項之錯誤不同 ⇒ 皆列第一個
        for (let [want, ...errs] of [['EIO', eio()], ['EIO', eio(), new TypeError('不可寫')], ['TypeError', new TypeError('不可寫')], ['TypeError', new TypeError('不可寫'), new RangeError('不可寫')]]) {
            let { rsi } = mk(`r10-line-${i++}`, { gates: { post: () => { throw new Error('boom') } } })
            let set = rsi.store.setStatus, left = [...errs]
            rsi.store.setStatus = (x, ...a) => {
                if (Array.isArray(x)) { throw new Error('整批') }
                if (left.length) { throw left.shift() }
                return set(x, ...a)
            }
            let out = await stderrOf(() => assert.rejects(rsi.explore(), /^Error: boom$/))
            assert.deepEqual(out, [LINE_EIO.replace('(EIO)', `(${want})`)])
            assert.equal(rsi.store.listIndex().filter((r) => r.status === 'stale').length, 2 - errs.length)
        }
    })

    it('R11 策略所得之視圖帶本輪之輪號', async () => {
        let { rsi } = mk('r11')
        let load = rsi.loadPolicy, seen = []
        rsi.loadPolicy = async (o) => { let p = await load(o); return { ...p, fn: (view, ...a) => { seen.push(view.round); return p.fn(view, ...a) } } }
        await rsi.explore()
        await rsi.explore()
        assert.deepEqual([...new Set(seen)], [1, 2])
    })

    //起跑檢查(比對擴充檔、選臂、早檢)之後而接手之前改動狀態根:續跑之工作階段於該處取一次 runner 之選項
    let beforeTakeover = (rsi, fn) => { let opt = rsi.runnerOpt, n = 0; rsi.runnerOpt = (...a) => { n++; if (n === 1) { fn() } return opt(...a) } }
    let retirePx = (rsi) => { fs.mkdirSync(rsi.paths.governance, { recursive: true }); fs.writeFileSync(rsi.paths.govExtensions, JSON.stringify({ layers: [], arms: [{ op: 'retire', id: 'px', why: '停用' }] })) }
    for (let [name, cfg, gated] of [['r9a', govCfg, true], ['r9b', { resume: true, arms: { catalog: CATALOG } }, false]]) {
        it(`R9 接手之前所選之臂已停用(${gated ? '有' : '無'}把關)⇒ RSI_ARMS_REJECTED, 不登記為持有者、不寫任何檔;擴充檔還原後可接續`, async () => {
            let rsi = await broken(name, cfg)
            let before = null, idx = fs.readFileSync(rsi.paths.index, 'utf8')
            beforeTakeover(rsi, () => { retirePx(rsi); before = treeOf(rsi.paths.root) })
            await assert.rejects(rsi.explore({ useArms: ['px'] }), (e) => e.code === 'RSI_ARMS_REJECTED')
            assert.ok(before, '前提:擴充檔於接手之前改寫')
            assert.deepEqual(treeOf(rsi.paths.root), before)
            assert.equal(fs.readFileSync(rsi.paths.index, 'utf8'), idx, '認領未動')
            assert.equal(resumableRoundOf(rsi).round, 1, '仍可接續')
            fs.rmSync(rsi.paths.govExtensions)
            assert.equal((await rsi.explore({ useArms: ['px'] })).round, 1)
        })
        it(`R9 接手之前擴充檔已變而未選臂(${gated ? '有' : '無'}把關)⇒ 以新目錄接續同一輪${gated ? ';先重載後終檢, 皆於治理鎖內' : ', 不取治理鎖'}`, async () => {
            let rsi = await broken(`${name}2`, cfg)
            let fdLock = path.join(rsi.paths.governance, '.lock_governance'), seen = []
            let look = (who) => seen.push([who, rsi.arms.get('px').status, fs.existsSync(fdLock)])
            let gate = rsi.governance.gate, sync = rsi.syncArms
            rsi.governance.gate = (...a) => { look('gate'); return gate(...a) }
            rsi.syncArms = () => { let r = sync(); look('sync'); return r }
            beforeTakeover(rsi, () => { retirePx(rsi); seen = [] })
            let ex = await rsi.explore()
            assert.equal(ex.round, 1, '接續第 1 輪')
            assert.ok(ex.nodes.every((n) => n.status === 'executed'))
            assert.deepEqual(seen, gated ? [['sync', 'blocked', true], ['gate', 'blocked', true]] : [['sync', 'blocked', false]])
        })
    }

    it('R8 取號之後之終檢不放行 ⇒ 刪剛建之空輪夾而拋;刪不掉 ⇒ 錯誤附該夾之位置;兩次終檢皆在治理鎖內', async () => {
        for (let [name, stuck] of [['r8a', false], ['r8b', true]]) {
            let { rsi } = mk(name, {}, { ...govCfg, resume: false })
            let fdLock = path.join(rsi.paths.governance, '.lock_governance'), fd1 = rsi.paths.fdRound(1)
            let calls = [], before = treeOf(rsi.paths.root), rm = fs.rmSync
            //已建輪夾 ⇒ 取號之後
            rsi.governance.gate = () => { let made = fs.existsSync(fd1); calls.push([made, fs.existsSync(fdLock)]); return made ? { why: '取號後', pending: [{ id: 'P7' }] } : null }
            if (stuck) { fs.rmSync = (p, ...r) => { if (p === fd1) { throw Object.assign(new Error('busy'), { code: 'EBUSY' }) } return rm(p, ...r) } }
            try {
                await assert.rejects(rsi.explore(), (e) => {
                    assert.deepEqual([e.code, e.pending, e.roundDirLeft], ['RSI_GOVERNANCE_PENDING', ['P7'], stuck ? fd1 : undefined])
                    return /取號後/.test(e.message)
                })
            }
            finally { fs.rmSync = rm }
            assert.deepEqual(calls.slice(-2), [[false, true], [true, true]], '取號前後各問一次, 皆持有鎖')
            assert.equal(fs.existsSync(fd1), stuck)
            assert.deepEqual(rsi.store.listIndex(), [])
            if (!stuck) { assert.deepEqual(treeOf(rsi.paths.root).filter((x) => !x.startsWith('governance/')), before) }
        }
    })

    it('R4 真實之提案:第 1 輪提出而未審 ⇒ 接續第 1 輪放行, 開第 2 輪擋下', async () => {
        let rsi = await broken('r4c', govCfg)
        propose(rsi, 1)
        let g1 = rsi.governance.gate({ round: 1 }), g2 = rsi.governance.gate({ round: 2 })
        assert.equal(g1, null, '第 1 輪提出者於第 1 輪未逾期')
        assert.ok(g2, '第 1 輪提出者於第 2 輪已逾期')
        assert.equal((await rsi.explore()).round, 1)
        await assert.rejects(rsi.explore(), (e) => e.code === 'RSI_GOVERNANCE_PENDING')
        assert.equal(roundDirs(rsi.paths).length, 1)
    })

    it('R6 判讀回 null ⇒ 收尾不拋錯;節點 executed 而 score 為 null, 階梯計數歸 null 鍵', async () => {
        let { rsi } = mk('r6', { score: () => null })
        let ex = await rsi.explore()
        assert.ok(ex.nodes.length > 0)
        assert.ok(ex.nodes.every((n) => n.status === 'executed' && n.score === null))
        assert.equal(ex.summary.nExecuted, ex.nodes.length)
        assert.equal(ex.summary.ladderGe1, 0)
        assert.equal(ex.summary.bestS, null)
        assert.deepEqual(ex.summary.ladders, { null: ex.nodes.length })
        //未給執行者 ⇒ 以本行程之 pid 記名
        assert.equal(JSON.parse(fs.readFileSync(path.join(ex.fd, 'plan.json'), 'utf8')).by, `pid${process.pid}`)
        assert.ok(fs.existsSync(path.join(ex.fd, 'report.md')))
        assert.ok((await rsi.explore()).summary, '下一輪照跑')
        assert.equal((await rsi.status({ print: false })).nNodes, rsi.store.listIndex().length)
    })

    for (let raw of [0, '', false, NaN]) {
        it(`R7 原料為 ${JSON.stringify(raw)}(${typeof raw})⇒ 判讀有呼叫、節點 executed`, async () => {
            let got = []
            let { rsi } = mk(`r7-${typeof raw}-${String(raw) || 'empty'}`, { score: (r) => { got.push(r); return { S: 1, ladder: 1, flags: {} } }, fingerprint: null, evaluator: { mode: 'inProcess', evaluate: async () => raw } })
            let ex = await rsi.explore()
            assert.ok(ex.nodes.length > 0)
            assert.equal(got.length, ex.nodes.length)
            assert.ok(got.every((r) => Object.is(r, raw)))
            assert.ok(ex.nodes.every((n) => n.status === 'executed' && n.score.S === 1))
            assert.equal(ex.summary.ladderGe1, ex.nodes.length, '階梯恰為 1 者計入')
            assert.equal(ex.summary.bestS.S, 1)
            //全樹重算:有原料者逐一重判並計數(NaN 存檔後為 null ⇒ 沒有原料)
            let n0 = got.length, want = Number.isNaN(raw) ? 0 : ex.nodes.length
            assert.deepEqual([rsi.rescoreAll(), got.length - n0], [want, want])
        })
    }

    it('R7 節點組裝與重算:undefined、null 為沒有原料而不判讀;0、空字串、false 照常判讀且原樣保存', () => {
        for (let raw of [undefined, null, 0, '', false]) {
            let n = 0
            let domain = { score: () => { n++; return { S: n } } }
            let node = makeNode({ id: 'n1', spec: { x: 1 }, raw }, domain)
            let want = raw === undefined || raw === null ? null : { S: 1 }
            assert.deepEqual(node.score, want)
            assert.equal(node.raw, raw ?? null)
            assert.deepEqual(rescore(node, domain).score, want && { S: 2 })
        }
        //判讀回 undefined ⇒ 分數為 null(不留 undefined)
        assert.equal(makeNode({ id: 'n1', spec: { x: 1 }, raw: 1 }, { score: () => undefined }).score, null)
    })
})
