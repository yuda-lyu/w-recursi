import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { spawnSync } from 'child_process'
import { pathToFileURL } from 'url'
import { createRsi, checkDomain, lastChangeAtOf, unusedOf, validateCatalog } from '../src/index.mjs'
import policyV0, { meta as metaV0 } from '../src/search/policyV0.mjs'
import * as toy from './tools/toy.mjs'
import { CATALOG } from './tools/toyArms.mjs'
import { makeTmp, FD_PACK } from './tools/tmpdir.mjs'


//輸入之檢查與無效值之處置(規則帳本 REC-03〈節點 id〉、REC-07〈一般物件〉、REC-23、REC-25〈布林選項〉〈0 為有效值〉、REC-26)
//  I1 節點 id:claimNodes、putNode、updateNode、setStatus 對非字串或空字串之 id ⇒ 拋固定訊息, 不寫任何檔;同批之他筆亦不寫
//  I2 領域物件:非一般物件(陣列、字串、函式、類別實例、Map、Date)⇒ createRsi 拒絕而訊息指明;checkDomain 同一判定;巢狀之 gates、hooks、evaluator 等亦同
//  I3 布林選項給了而非布林 ⇒ explore、auto、dream 皆拒, 先於任何寫入;true、false、null、undefined 照收
//  I4 策略開發請求之標記毀損 ⇒ 視為不存在而重寫並告知;標記有效 ⇒ 照舊不重複;讀不到(非毀損)⇒ 照拋
//  I5 policyDevCheck 之 opt 明給 undefined、null 之鍵 ⇒ 不蓋掉 cfg.policyDev;turning 之 opt 亦同
//  I6 改版時刻:帶偏移之時刻亦收, 回原字串, 比較以時刻;不存在之日期、無時區者不收
//  I7 臂目錄之層表:給了而非一般物件 ⇒ 列為錯誤;createRsi 拒絕
//  I8 以外來之名為鍵:__proto__、constructor 為自有鍵, 不改到原型
//  I9 0 為有效值:預設策略之預算、status 之 top
//  I10 寫域守門:須新建之夾先全部判定, 任一不合即不建任何夾;已存在者不判
describe('輸入之檢查:節點 id、領域物件、布林選項、標記、設定之併合、改版時刻、層表、外來鍵、0 為有效值', function () {
    this.timeout(60000)
    let t
    before(() => { t = makeTmp('inputGuard') })
    after(() => { t.cleanup() })

    let treeOf = (root) => {
        let out = []
        let walk = (d, rel) => { for (let e of fs.readdirSync(d, { withFileTypes: true })) { let r = `${rel}${e.name}`; if (e.isDirectory()) { out.push(`${r}/`); walk(path.join(d, e.name), `${r}/`) } else { out.push(`${r}:${fs.statSync(path.join(d, e.name)).size}`) } } }
        if (fs.existsSync(root)) { walk(root, '') }
        return out.sort()
    }
    let mk = (name, over = {}, cfg = {}) => createRsi({ root: path.join(t.dir, name), domain: toy.makeDomain(over), budget: { arms: 3, novelty: 2, workers: 1 }, ...cfg })

    it('I1 節點 id 非字串或為空 ⇒ 拋固定訊息, 不寫任何檔(同批之他筆亦不寫)', () => {
        let rsi = mk('i1')
        let spec = { kind: 'point', x: 1, y: 1 }
        let bads = [undefined, null, '', 0, 12, true, {}, ['a'], NaN]
        for (let id of bads) {
            for (let [name, fn, re] of [
                ['claimNodes', () => rsi.store.claimNodes([{ id: 'ok', spec }, { id, spec }]), /^invalid items\[1\]\.id: must be a non-empty string$/],
                ['updateNode', () => rsi.store.updateNode(id, () => {}), /^invalid id: must be a non-empty string$/],
                ['setStatus', () => rsi.store.setStatus(['ok', id], 'stale'), /^invalid ids\[1\]: must be a non-empty string$/],
                ['putNode', () => rsi.store.putNode({ id, spec }), /^(putNode: 缺 id|invalid node\.id: must be a non-empty string)$/],
            ]) { assert.throws(fn, (e) => re.test(e.message), `${name} ${String(id)}`) }
        }
        assert.equal(fs.existsSync(rsi.paths.root), false, '未建任何夾或檔')
        assert.deepEqual(rsi.store.claimNodes([{ id: 'ok', spec }], { round: 1 }).claimed.map((x) => x.id), ['ok'], '合格者照寫')
        assert.deepEqual(rsi.store.setStatus('ok', 'stale'), ['ok'], '單一字串照收')
    })

    it('I2 領域物件須為一般物件:createRsi 與 checkDomain 同一判定, 訊息指明', () => {
        class D { constructor() { Object.assign(this, toy.makeDomain()) } }
        for (let [name, d] of Object.entries({ array: [], filled: [toy.makeDomain()], string: 'x', number: 1, bool: true, func: () => {}, instance: new D(), map: new Map(), date: new Date() })) {
            assert.throws(() => createRsi({ root: path.join(t.dir, 'i2'), domain: d }), /領域介面不符[\s\S]*一般物件/, name)
            let c = checkDomain(d)
            assert.equal(c.errors.length, 1, name)
            assert.match(c.errors[0], /一般物件/, name)
        }
        assert.equal(fs.existsSync(path.join(t.dir, 'i2')), false)
        //無原型之物件為一般物件
        assert.equal(checkDomain(Object.assign(Object.create(null), toy.makeDomain())).errors.length, 0)
    })

    it('I2 巢狀之物件鍵(gates、hooks、evaluator、familyRank)為類別實例或陣列 ⇒ 列為錯誤', () => {
        class G { constructor() { this.post = () => ({ ok: true }) } }
        for (let k of ['gates', 'hooks', 'evaluator', 'familyRank']) {
            for (let v of [new G(), [], new Map()]) {
                let c = checkDomain(toy.makeDomain({ [k]: v }))
                assert.equal(c.errors.length, 1, k)
                assert.ok(c.errors[0].startsWith(`domain.${k} 型別應為`), c.errors[0])
            }
            assert.equal(checkDomain(toy.makeDomain({ [k]: {} })).errors.length, 0, k)
        }
    })

    it('I3 布林選項給了而非布林 ⇒ explore、auto、dream 皆拒, 先於任何寫入', async () => {
        let rsi = mk('i3')
        let bads = ['false', 'true', '', 0, 1, {}, [], NaN]
        for (let [fn, keys] of [['explore', ['dry', 'ackPending', 'resume']], ['auto', ['dry', 'ackPending', 'resume', 'accept', 'noDream']], ['dream', ['accept', 'currentOnly']]]) {
            for (let k of keys) {
                for (let v of bads) { await assert.rejects(rsi[fn]({ [k]: v }), (e) => e.message === `invalid opt.${k}: must be a boolean`, `${fn} ${k} ${String(v)}`) }
            }
        }
        assert.equal(fs.existsSync(rsi.paths.root), false, '未建任何夾或檔')
        rsi.init()
        for (let v of [undefined, null, false]) { assert.ok((await rsi.explore({ dry: v, ackPending: v, resume: v })).summary) }
        assert.equal((await rsi.explore({ dry: true })).dry, true)
        assert.equal((await rsi.auto({ noDream: true, accept: false })).dream, null)
        assert.equal((await rsi.dream({ accept: null, currentOnly: undefined })).decision, null)
    })

    //連續兩輪無新階梯之輪次摘要 ⇒ 觸發
    let stalled = [{ at: '2026-01-01T00:00:00.000Z', ladderGe1: 0, nExecuted: 2 }, { at: '2026-01-02T00:00:00.000Z', ladderGe1: 0, nExecuted: 2 }]
    let fdOf = (rsi, n) => { let fd = rsi.paths.fdRound(n); fs.mkdirSync(fd, { recursive: true }); return fd }

    it('I4 標記毀損 ⇒ 視為不存在而重寫並告知(訊息不含檔案內容);有效標記照舊不重複', () => {
        for (let [i, text] of ['', '{', 'not json SECRET', '{"at":'].entries()) {
            let rsi = mk(`i4-${i}`).init()
            fs.writeFileSync(rsi.paths.devRequest, text)
            let err = []
            let w = fs.writeSync
            fs.writeSync = (fd, s, ...r) => (fd === 2 ? (err.push(String(s)), String(s).length) : w(fd, s, ...r))
            let fp
            try { fp = rsi.policyDevCheck(fdOf(rsi, 1), stalled) } finally { fs.writeSync = w }
            assert.ok(fp && fs.existsSync(fp), '重寫請求')
            assert.equal(JSON.parse(fs.readFileSync(rsi.paths.devRequest, 'utf8')).round, 'r001')
            assert.equal(err.length, 1)
            assert.match(err[0], /策略開發請求標記非 JSON/)
            assert.equal(err[0].includes('SECRET'), false)
            assert.equal(rsi.policyDevCheck(fdOf(rsi, 2), stalled), null, '有效標記 ⇒ 不重複')
        }
    })

    it('I4 內容為 JSON 而時刻無效 ⇒ 不視為有效標記;標記讀不到(同名資料夾)⇒ 照拋', () => {
        let rsi = mk('i4b').init()
        fs.writeFileSync(rsi.paths.devRequest, '{"at":"x"}')
        assert.ok(rsi.policyDevCheck(fdOf(rsi, 1), stalled))
        fs.rmSync(rsi.paths.devRequest)
        fs.mkdirSync(rsi.paths.devRequest)
        let err = [], w = fs.writeSync
        fs.writeSync = (fd, s, ...r) => (fd === 2 ? (err.push(String(s)), String(s).length) : w(fd, s, ...r))
        try { assert.throws(() => rsi.policyDevCheck(fdOf(rsi, 2), stalled), (e) => typeof e.code === 'string') } finally { fs.writeSync = w }
        assert.deepEqual(err, [], '讀不到 ≠ 毀損')
        assert.deepEqual(fs.readdirSync(rsi.paths.fdRound(2)), [], '拋於寫出請求之前')
    })

    it('I4 auto:標記毀損之狀態根仍可完成一輪(報告與輪摘要皆寫出)', async () => {
        let rsi = mk('i4c', {}, { policyDev: { minRounds: 0 } }).init()
        fs.writeFileSync(rsi.paths.devRequest, '{')
        let a = await rsi.auto({})
        assert.ok(a.policyDev && fs.existsSync(a.policyDev))
        assert.ok(fs.existsSync(path.join(rsi.paths.fdRound(1), 'summary.json')))
    })

    it('I5 opt 明給 undefined、null 之鍵 ⇒ 不蓋掉 cfg.policyDev', () => {
        let ok = [{ at: '2026-01-01T00:00:00.000Z', ladderGe1: 1, nExecuted: 2 }]
        for (let v of [undefined, null]) {
            let rsi = mk(`i5-${String(v)}`, {}, { policyDev: { minRounds: 1, ttlMs: 0 } }).init()
            assert.ok(rsi.policyDevCheck(fdOf(rsi, 1), ok, { minRounds: v, ttlMs: v }), '以 cfg 之 minRounds 1 觸發(預設 3 不觸發)')
            assert.ok(rsi.policyDevCheck(fdOf(rsi, 2), ok, { ttlMs: v }), '以 cfg 之 ttlMs 0 視為過期(預設 24 小時不過期)')
            assert.equal(rsi.policyDevCheck(fdOf(rsi, 3), ok, { minRounds: 5 }), null, '有給者以 opt 為準')
        }
    })

    it('I5 turning 之 opt 明給 undefined ⇒ 不蓋掉 cfg.turning;領域之各鉤子照傳', async () => {
        let hit = new Set()
        let hook = (k, f) => (...x) => { hit.add(k); return f(...x) }
        let hooks = { normSpec: (s) => s, turningParentOk: () => true, excludeParent: () => false, isAnchor: () => false, transferBlock: () => null, proposalBlock: () => null }
        for (let k of Object.keys(hooks)) { hooks[k] = hook(k, hooks[k]) }
        let a = mk('i5-t', hooks, { turning: { minGain: 0 } }).init()
        for (let i = 0; i < 5; i++) { await a.explore() }
        hit.clear()
        let n = a.turning({}).nProductive
        assert.ok(n > 0, `前提:設定值 0 有有效轉折(${n})`)
        assert.deepEqual([...hit].sort(), Object.keys(hooks).sort())
        assert.equal(a.turning({ minGain: 0.05 }).nProductive, 0, '前提:預設值 0.05 沒有')
        assert.equal(a.turning({ minGain: undefined }).nProductive, n, '明給 undefined ⇒ 照設定值')
        assert.equal(a.turning({ minGain: null }).nProductive, 0, '明給 null ⇒ 為有給(以預設值提取;同以 null 停用某鉤子之寫法)')
    })

    it('I6 改版時刻:帶偏移者亦收且回原字串;不存在之時刻與無時區者略過', () => {
        for (let iso of ['2026-09-29T01:02:03.000Z', '2026-09-29T01:02:03Z', '2026-09-29T09:02:03+08:00', '2026-09-29T09:02:03.123-05:30', '2026-09-29T01:02:03.123456Z']) { assert.equal(lastChangeAtOf(`- 2026-01-01T00:00:00Z v1\n- ${iso} v2 ← c`), iso) }
        for (let bad of ['2026-02-30T01:02:03Z', '2026-13-01T01:02:03+08:00', '2026-09-29T25:02:03Z', '2026-09-29T01:02:03', '2026-09-29 01:02:03Z', '2026-09-29T01:02Z']) { assert.equal(lastChangeAtOf(`- 2026-01-01T00:00:00Z v1\n- ${bad} v2 ← c`), '2026-01-01T00:00:00Z', bad) }
    })

    it('I6 距上次改版之輪數以時刻比較(偏移不同者字串序相反)', () => {
        let rsi = mk('i6', {}, { policyDev: { minRounds: 1 } }).init()
        //改版 2026-09-29T00:30Z(寫成 +08:00);輪次在其前 1 小時與後 1 小時
        fs.writeFileSync(rsi.paths.changelog, '- 2026-09-29T08:30:00+08:00 v1 ← c\n')
        let row = (at) => ({ at, ladderGe1: 1, nExecuted: 2 })
        assert.equal(rsi.policyDevCheck(fdOf(rsi, 1), [row('2026-09-28T23:30:00.000Z')]), null)
        assert.ok(rsi.policyDevCheck(fdOf(rsi, 2), [row('2026-09-29T01:30:00.000Z')]))
    })

    it('I7 臂目錄之層表給了而非一般物件 ⇒ 列為錯誤;createRsi 拒絕', () => {
        for (let layers of [[], ['P'], 'P', 1, true, new Map([['P', 'x']])]) {
            let c = validateCatalog({ ...CATALOG, layers })
            assert.ok(c.errors.some((e) => /layers/.test(e)), String(layers))
            assert.throws(() => mk('i7', {}, { arms: { catalog: { ...CATALOG, layers } } }), /layers/)
        }
        for (let layers of [undefined, null]) { assert.equal(validateCatalog({ ...CATALOG, layers }).errors.length, 0) }
        assert.equal(fs.existsSync(path.join(t.dir, 'i7')), false)
    })

    it('I8 以外來之名為鍵:未用格點、證據之鍵為自有鍵, 不改到原型', async () => {
        let grid = JSON.parse('{"__proto__":[1,2],"constructor":[3],"x":[1,2]}')
        let u = unusedOf({ grid, used: JSON.parse('{"x":[1]}') })
        assert.deepEqual(Object.keys(u).sort(), ['__proto__', 'constructor', 'x'])
        assert.deepEqual(Object.getOwnPropertyDescriptor(u, '__proto__').value, [1, 2])
        assert.equal(Object.getPrototypeOf(u), Object.prototype)
        let rsi = mk('i8').init()
        await rsi.explore()
        let id = rsi.store.listIndex()[0].id
        rsi.setEvidence(id, JSON.parse('{"__proto__":{"mech":true},"mech":false}'), { ref: 'r' })
        let ev = rsi.store.getNode(id).evidence
        assert.equal(Object.getPrototypeOf(ev), Object.prototype)
        assert.equal(ev.mech, false)
        assert.equal(Object.hasOwn(ev, '__proto__'), true)
        assert.equal({}.mech, undefined)
    })

    it('I9 預設策略:預算 0 為有效值(不展開、不取新區域);未給才取預設', () => {
        let nodes = Array.from({ length: 4 }, (v, i) => ({ id: `n${i}`, parent: 'root', status: 'executed', spec: { x: i }, score: { S: i, ladder: 1 }, children: [] }))
        let H = (s) => JSON.stringify(s)
        let ctx = { childrenOf: (s) => [1, 2, 3].map((d) => ({ op: 'inc', spec: { x: s.x + d * 10 }, specHash: H({ x: s.x + d * 10 }), reason: '' })), controlsFor: () => [], rankOf: () => 1, carriers: { a: { x: -1 } }, specHash: H, executed: new Set() }
        let run = (budget, ns = nodes) => { let p = policyV0({ round: 1, nodes: ns, frontier: [] }, budget, ctx); return [p.expand.length, p.novelty.length] }
        assert.deepEqual(run({ arms: 0, novelty: 0 }), [0, 0])
        assert.deepEqual(run({ arms: 4, novelty: 0 }), [4, 0])
        assert.deepEqual(run({ arms: 4, novelty: 1 }), [3, 1])
        assert.deepEqual(run({ novelty: 0 }), [8, 0], '未給 arms ⇒ 8')
        assert.deepEqual(run({ arms: 4 }), [4, 0], '未給 novelty ⇒ 0')
        assert.deepEqual(run({ arms: 0, novelty: 0 }, []), [0, 0], '冷啟動:0 ⇒ 不取載體')
        assert.deepEqual(run({}, []), [0, 1], '冷啟動:未給 ⇒ 取載體')
        assert.deepEqual(Object.keys(metaV0), ['name', 'version', 'desc'])
        assert.ok(Object.values(metaV0).every((x) => typeof x === 'string' && x.length > 0))
    })

    it('I9 status 之 top 為 0 ⇒ 不列最佳節點;未給 ⇒ 至多 8', async () => {
        let rsi = mk('i9').init()
        for (let i = 0; i < 4; i++) { await rsi.explore() }
        assert.equal((await rsi.status({ print: false, top: 0 })).top.length, 0)
        assert.equal((await rsi.status({ print: false, top: 2 })).top.length, 2)
        let n = rsi.store.listIndex().filter((r) => r.status === 'executed').length
        assert.equal((await rsi.status({ print: false })).top.length, Math.min(8, n))
        assert.equal((await rsi.status({ print: false, top: null })).top.length, Math.min(8, n))
    })

    it('I10 RSI_WRITE_ROOT:狀態根或暫存夾在允許之根外 ⇒ init、explore、status 之初始化皆拋而不建任何夾;乾跑照常;既有之狀態根照常唯讀', () => {
        let root = path.join(t.dir, 'wr', 'state'), allow = path.join(t.dir, 'wr', 'allow'), tmpOut = path.join(t.dir, 'wr', 'tmpOut')
        fs.mkdirSync(allow, { recursive: true })
        let fp = path.join(t.dir, 'wr', 'run.mjs')
        let U = (...p) => JSON.stringify(pathToFileURL(path.join(FD_PACK, ...p)).href)
        fs.writeFileSync(fp, [
            `import { createRsi } from ${U('src', 'index.mjs')}`,
            `import { makeDomain } from ${U('test', 'tools', 'toy.mjs')}`,
            'let [root, what, tmpDir] = process.argv.slice(2)',
            'let rsi = createRsi({ root, domain: makeDomain(), budget: { arms: 2, novelty: 1, workers: 1 }, ...(tmpDir ? { tmpDir } : {}) })',
            "let f = { init: () => rsi.init(), explore: () => rsi.explore(), dry: () => rsi.explore({ dry: true }), status: () => rsi.init().status({ print: false }) }[what]",
            "try { await f(); console.log('ok') } catch (e) { console.log(e.code || e.message) }",
        ].join('\n'))
        let run = (r, what, tmpDir = '') => { let x = spawnSync(process.execPath, [fp, r, what, tmpDir], { env: { ...process.env, RSI_WRITE_ROOT: allow }, encoding: 'utf8', windowsHide: true, timeout: 30000 }); return `${x.stdout}${x.stderr}`.trim() }
        for (let what of ['init', 'explore', 'status']) {
            assert.equal(run(root, what), 'ERSI_WRITE_ROOT', what)
            assert.equal(fs.existsSync(root), false, what)
        }
        assert.equal(run(root, 'dry'), 'ok')
        assert.equal(fs.existsSync(root), false, '乾跑不建夾')
        //守門未設時已建妥之狀態根:不須新建任何夾 ⇒ 唯讀用途照常, 檔案清單不變;開輪照擋
        let old = path.join(t.dir, 'wr', 'old')
        createRsi({ root: old, domain: toy.makeDomain() }).init()
        let before = treeOf(old)
        for (let what of ['init', 'status', 'dry']) { assert.equal(run(old, what), 'ok', what) }
        assert.equal(run(old, 'explore'), 'ERSI_WRITE_ROOT')
        assert.deepEqual(treeOf(old), before)
        //狀態根在內而暫存夾在外 ⇒ 任一夾不合即全部不建
        let inRoot = path.join(allow, 'state')
        assert.equal(run(inRoot, 'init', tmpOut), 'ERSI_WRITE_ROOT')
        assert.equal(fs.existsSync(inRoot), false)
        assert.equal(fs.existsSync(tmpOut), false)
        assert.equal(run(inRoot, 'init'), 'ok')
        assert.ok(treeOf(inRoot).length > 0)
    })
})
