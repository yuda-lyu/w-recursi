import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { pathToFileURL } from 'url'
import { createRsi, loadPolicyFile, evaluatePolicy, simulate, specHash } from '../src/index.mjs'
import { planErrorOf, scoreErrorOf } from '../src/sim/replay.mjs'
import { readJsonl } from '../src/core/jsonl.mjs'
import * as toy from './tools/toy.mjs'
import { CATALOG } from './tools/toyArms.mjs'
import { makeTmp, FD_PACK } from './tools/tmpdir.mjs'


//做夢之防護(規則帳本 REC-08〈策略所得為副本〉〈策略檔之載入〉、REC-09〈評分失敗〉〈飽和〉)
//  P1 候選回傳非計畫物件(null、字串、陣列、expand 非陣列)或拋錯 ⇒ 該列記原因、不升版;dream 與 auto 不失敗, 其他候選照評
//  P2 當前策略評分失敗 ⇒ 做夢不失敗, 該列記原因, 不因此判為飽和;合格之候選可升版
//  P3 explore 之策略回傳非計畫物件 ⇒ 拋固定訊息, 不留認領
//  P4 策略就地改寫其所得之節點、規格、預算、載體、所選之臂 ⇒ 引擎之節點、後續評分、紀錄與領域物件皆不變
//  L1 內容不變者沿用同一模組:連載同一檔 200 次, 頂層只執行一次而函數為同一個
//  L2 改本檔之內容 ⇒ 得新函數;改其相對匯入之檔(含隔一層者)⇒ 亦得新內容;改回原內容 ⇒ 沿用先前之模組
//  L3 閉包內互相匯入(環)照常;同名而內容不同之兩處策略檔互不混用;非策略之匯入照原樣(同一模組實例)
//  L4 載入失敗(頂層拋錯)後, 內容未改而外在條件已改 ⇒ 重試可得結果
//  S1 只有當前策略而其於全部時間切分皆提不出樹外之臂 ⇒ 飽和;仍有樹外之臂 ⇒ 非飽和(沒有候選時不以「相差不到 1%」判)
//  S3 有候選:與當前相差不逾 1%(含恰為 1%)⇒ 飽和;逾者 ⇒ 非飽和
//  S2 只有當前策略而飽和、accept 開啟 ⇒ 不升版、不寫策略檔
describe('sim/dream:評分失敗、策略所得為副本、策略模組之沿用、飽和判定', function () {
    this.timeout(60000)
    let t
    before(() => { t = makeTmp('dreamGuard') })
    after(() => { t.cleanup() })

    let mk = (name, over = {}, cfg = {}) => createRsi({ root: path.join(t.dir, name), domain: toy.makeDomain(over), budget: { arms: 4, novelty: 2, workers: 1 }, ...cfg }).init()
    let put = (fp, body, name = 'p') => fs.writeFileSync(fp, `export const meta = { name: '${name}' }\n${body}\n`)
    let versions = (rsi) => fs.readdirSync(rsi.paths.policies).filter((f) => /^v\d+\.mjs$/.test(f)).sort()

    //回傳值 → 訊息
    const RE_NOPLAN = /^策略未回傳計畫物件$/
    let BAD = {
        'null.mjs': ['export default () => null', RE_NOPLAN],
        'text.mjs': ["export default () => 'x'", RE_NOPLAN],
        'list.mjs': ['export default () => []', RE_NOPLAN],
        'none.mjs': ['export default () => {}', RE_NOPLAN],
        'async.mjs': ['export default async () => ({ expand: [], novelty: [] })', /^策略回傳 Promise/],
        'expand.mjs': ['export default () => ({ expand: 5, novelty: [] })', /^計畫之 expand 須為物件之陣列$/],
        'zero.mjs': ['export default () => ({ expand: 0, novelty: [] })', /^計畫之 expand 須為物件之陣列$/],
        'hole.mjs': ['export default () => ({ expand: [], novelty: new Array(1) })', /^計畫之 novelty 須為物件之陣列$/],
        'throw.mjs': ["export default () => { throw new Error('boom') }", /^boom$/],
    }

    it('P1 候選回傳非計畫物件或拋錯 ⇒ 該列記原因、不升版;dream 與 auto 不失敗', async () => {
        let rsi = mk('p1')
        await rsi.explore(); await rsi.explore()
        for (let [f, [body]] of Object.entries(BAD)) { put(path.join(rsi.paths.candidates, f), body) }
        fs.copyFileSync(path.join(FD_PACK, 'src', 'search', 'policyV0.mjs'), path.join(rsi.paths.candidates, 'zgood.mjs'))
        let d = await rsi.dream({ accept: true })
        assert.equal(d.rows.length, Object.keys(BAD).length + 2)
        for (let [f, [, re]] of Object.entries(BAD)) {
            let r = d.rows.find((x) => x.name === f)
            assert.match(r.error, re, f)
            assert.equal(r.score.inSample.J, -Infinity, f)
        }
        assert.equal(d.rows.find((x) => x.name === 'zgood.mjs').error, undefined, '其他候選照評')
        assert.equal(d.rows[0].error, undefined)
        assert.equal(d.decision.ok, false)
        assert.deepEqual(versions(rsi), ['v0.mjs'])
        let logged = readJsonl(rsi.paths.scores)
        assert.equal(logged.length, d.rows.length)
        assert.match(logged.find((x) => x.name === 'null.mjs').error, RE_NOPLAN)
        let a = await rsi.auto({ accept: true })
        assert.ok(a.dream && a.dream.rows.length >= 1)
        assert.deepEqual(versions(rsi), ['v0.mjs'])
    })

    it('P1 只有失敗之候選 ⇒ 決定為無可評分之候選, 不判為飽和', async () => {
        let rsi = mk('p1b')
        await rsi.explore(); await rsi.explore()
        put(path.join(rsi.paths.candidates, 'null.mjs'), BAD['null.mjs'][0])
        let d = await rsi.dream({ accept: true })
        assert.equal(d.saturated, false)
        assert.equal(d.decision.ok, false)
        assert.match(d.decision.why, /無可評分之候選/)
    })

    it('P1 候選可評分而不合探索保底 ⇒ 說明帶所設之下限(與無可評分者分列)', async () => {
        let rsi = mk('p1c', {}, { dream: { minGlobal: 2 } })
        await rsi.explore(); await rsi.explore()
        put(path.join(rsi.paths.candidates, 'none.mjs'), 'export default () => ({ expand: [], novelty: [] })', 'none')
        let d = await rsi.dream({ accept: true })
        assert.deepEqual(d.rows.map((x) => [x.name, x.error]), [['current(v0)', undefined], ['none.mjs', undefined]], '前提:可評分')
        assert.equal(d.decision.ok, false)
        assert.match(d.decision.why, /^無滿足探索保底\(每重放輪全域臂 ≥ 2\)/)
    })

    it('P2 當前策略評分失敗 ⇒ 做夢不失敗、不判為飽和;合格之候選可升版', async () => {
        let rsi = mk('p2')
        await rsi.explore(); await rsi.explore()
        put(path.join(rsi.paths.policies, 'bad.mjs'), BAD['null.mjs'][0], 'bad')
        fs.writeFileSync(rsi.paths.current, "export { default, meta } from './bad.mjs'\n")
        let d0 = await rsi.dream({})
        assert.match(d0.rows[0].error, RE_NOPLAN)
        assert.equal(d0.saturated, false)
        fs.copyFileSync(path.join(FD_PACK, 'src', 'search', 'policyV0.mjs'), path.join(rsi.paths.candidates, 'good.mjs'))
        let d = await rsi.dream({ accept: true })
        assert.equal(d.saturated, false)
        assert.equal(d.decision.ok, true, JSON.stringify(d.decision))
        assert.deepEqual(versions(rsi), ['v0.mjs', 'v1.mjs'])
    })

    it('P3 explore 之策略回傳非計畫物件 ⇒ 拋固定訊息, 不留認領;改正後可跑', async () => {
        let rsi = mk('p3')
        let load = rsi.loadPolicy
        for (let bad of [null, undefined, 'x', [], { expand: 5 }, { novelty: 'x' }]) {
            rsi.loadPolicy = async () => ({ fn: () => bad, meta: { name: 'bad' } })
            await assert.rejects(rsi.explore(), (e) => e.message === `explore: ${planErrorOf(bad)}`)
        }
        assert.deepEqual(rsi.store.listIndex(), [])
        rsi.loadPolicy = load
        assert.ok((await rsi.explore()).nodes.length > 0)
        for (let ok of [{}, { expand: [] }, { expand: null, novelty: undefined }]) { assert.equal(planErrorOf(ok), null) }
    })

    it('P3 計畫之 expand、novelty、global:給了而非 null 者須為陣列且元素皆為一般物件', () => {
        class Item {}
        let bads = [0, false, '', NaN, true, 5, 'x', {}, () => [], [0], [null], [undefined], ['x'], [[]], [() => ({})], [new Map()], [new Date(0)], [new Item()], [{}, []], new Array(1)]
        for (let k of ['expand', 'novelty', 'global']) {
            for (let [i, v] of bads.entries()) { assert.equal(planErrorOf({ [k]: v }), `計畫之 ${k} 須為物件之陣列`, `${k} 第 ${i} 筆`) }
            for (let v of [undefined, null, [], [{}], [{ spec: 1 }, Object.create(null)]]) { assert.equal(planErrorOf({ [k]: v }), null) }
        }
    })

    it('P4 評分:策略就地改寫節點視圖、規格與預算 ⇒ 樹上節點不變, 分數同不改寫者', async () => {
        let rsi = mk('p4')
        for (let i = 0; i < 3; i++) { await rsi.explore() }
        let nodes = rsi.store.loadNodes()
        let env = { viewOf: rsi.view.policyViewOfNode, aliasOf: rsi.view.aliasOf, makeCtx: rsi.makeCtx, costOf: null }
        let v0 = (await rsi.loadPolicy()).fn
        let seen = 0
        let dirty = (view, budget, ctx) => {
            let plan = v0(view, budget, ctx)
            for (let n of view.nodes) { seen++; n.spec.x = 999; if (n.score) { n.score.S = 1e9; n.score.ladder = 9 } n.extra = 1 }
            view.nodes.length = 0
            for (let k of Object.keys(budget)) { budget[k] = 0 }
            return plan
        }
        let text = JSON.stringify(nodes)
        let a = evaluatePolicy(v0, nodes, env, { rounds: 3, arms: 4, novelty: 2 })
        //同一節點之視圖於一次評分內共用 ⇒ 改寫者只影響其自己之後續輪;起始狀態與揭露之品質不得受影響
        let b = simulate(dirty, nodes, env, { startRound: 1, rounds: 1, arms: 4, novelty: 2 })
        let c = simulate(v0, nodes, env, { startRound: 1, rounds: 1, arms: 4, novelty: 2 })
        assert.ok(seen > 0)
        assert.ok(Number.isFinite(c.J), '前提:有評出分數')
        assert.equal(b.J, c.J)
        assert.equal(b.bestS, c.bestS)
        assert.equal(JSON.stringify(nodes), text, '樹上節點不變')
        assert.deepEqual(evaluatePolicy(v0, nodes, env, { rounds: 3, arms: 4, novelty: 2 }), a, '後續評分不受前一策略影響')
    })

    it('P4 explore:策略改寫其所得之物件 ⇒ 樹、載體與後續輪不受影響', async () => {
        let carriers = { origin: { kind: 'point', x: 0, y: 0 }, far: { kind: 'point', x: -15, y: 15 } }
        let text = JSON.stringify(carriers)
        let rsi = mk('p4b', { carriers }), ref = mk('p4c')
        let load = rsi.loadPolicy, seen = 0
        rsi.loadPolicy = async (o) => {
            let p = await load(o)
            return { ...p, fn: (view, budget, ctx) => {
                let plan = structuredClone(p.fn(view, budget, ctx))
                for (let n of view.nodes) { seen++; n.spec.x = 999; if (n.score) { n.score.S = 1e9 } }
                for (let c of Object.values(ctx.carriers)) { c.x = 999 }
                budget.arms = 0
                return plan
            } }
        }
        for (let i = 0; i < 3; i++) { await rsi.explore(); await ref.explore() }
        assert.ok(seen > 0)
        assert.equal(JSON.stringify(carriers), text)
        let rows = (r) => r.store.listIndex().map((x) => [x.id, x.parent, x.status, x.S])
        assert.deepEqual(rows(rsi), rows(ref), '與不改寫者之樹相同')
    })

    it('P4 explore:策略改寫所得之 ctx.useArms ⇒ 回傳值、plan.json、摘要與節點所記之臂不變;未選臂者仍得 null', async () => {
        let rsi = mk('p4e', {}, { arms: { catalog: CATALOG } })
        let load = rsi.loadPolicy, seen = []
        rsi.loadPolicy = async (o) => {
            let p = await load(o)
            return { ...p, fn: (view, budget, ctx) => { seen.push(structuredClone(ctx.useArms)); let plan = p.fn(view, budget, ctx); if (ctx.useArms) { ctx.useArms.length = 0 } return plan } }
        }
        let ex = await rsi.explore({ useArms: ['far'] })
        assert.deepEqual(seen, [['far']])
        assert.ok(ex.nodes.length > 0)
        let plan = JSON.parse(fs.readFileSync(path.join(ex.fd, 'plan.json'), 'utf8'))
        assert.deepEqual([ex.useArms, plan.useArms, ex.summary.useArms], [['far'], ['far'], ['far']])
        for (let n of ex.nodes) { assert.deepEqual(n.origin.arms, ['far']) }
        seen = []
        assert.equal((await rsi.explore()).useArms ?? null, null)
        assert.equal(seen[0] ?? null, null)
    })

    it('P4 explore:策略先改寫節點視圖再取子臂 ⇒ 領域之擋下鉤子所見之父與譜系仍為原值', async () => {
        let seen = []
        let S = (n) => (n && n.score ? n.score.S : null)
        let rsi = mk('p4d', { childBlock: ({ parent, byId }) => { seen.push(S(parent), ...[...byId.values()].map(S)); return null } })
        await rsi.explore()
        let load = rsi.loadPolicy, n = 0
        rsi.loadPolicy = async (o) => {
            let p = await load(o)
            return { ...p, fn: (view, budget, ctx) => {
                let own = structuredClone(view)
                for (let v of view.nodes) { if (v.score) { n++; v.score.S = 1e9 } }
                return p.fn(own, budget, ctx)
            } }
        }
        seen.length = 0
        await rsi.explore()
        assert.ok(n > 0 && seen.some((x) => Number.isFinite(x)), '前提:有改寫, 且鉤子有見到分數')
        assert.equal(seen.includes(1e9), false)
    })

    it('L1 內容不變 ⇒ 連載 200 次只匯入一次, 函數為同一個', async () => {
        let fp = path.join(t.dir, 'l1.mjs')
        let key = `__rsiL1_${process.pid}`
        globalThis[key] = 0
        put(fp, `globalThis['${key}']++\nexport default () => ({ expand: [], novelty: [] })`)
        let first = await loadPolicyFile(fp)
        assert.equal(first.error, undefined)
        for (let i = 1; i < 200; i++) { let p = await loadPolicyFile(fp); assert.equal(p.fn, first.fn) }
        assert.equal(globalThis[key], 1)
        delete globalThis[key]
    })

    it('L2 改本檔或其相對匯入之檔(含隔一層者)⇒ 得新內容;改回 ⇒ 沿用先前之模組', async () => {
        let fd = path.join(t.dir, 'l2'); fs.mkdirSync(fd)
        let W = (f, s) => fs.writeFileSync(path.join(fd, f), s)
        W('leaf.mjs', 'export const n = 1\n')
        W('mid.mjs', "export { n } from './leaf.mjs'\n")
        W('main.mjs', "import { n } from './mid.mjs'\nexport const meta = { name: 'm' }\nexport default () => n\n")
        W('cur.mjs', "export { default, meta } from './main.mjs'\n")
        let get = async () => { let p = await loadPolicyFile(path.join(fd, 'cur.mjs')); assert.equal(p.error, undefined); return p }
        let p1 = await get()
        assert.equal(p1.fn(), 1)
        W('leaf.mjs', 'export const n = 2\n')
        let p2 = await get()
        assert.equal(p2.fn(), 2, '隔一層之匯入改版')
        assert.equal(p1.fn(), 1, '先前取得之函數不變')
        W('main.mjs', "import { n } from './mid.mjs'\nexport const meta = { name: 'm' }\nexport default () => n * 10\n")
        assert.equal((await get()).fn(), 20, '本檔所轉匯出者改版')
        W('main.mjs', "import { n } from './mid.mjs'\nexport const meta = { name: 'm' }\nexport default () => n\n")
        assert.equal((await get()).fn, p2.fn, '改回原內容 ⇒ 同一模組')
    })

    it('L3 互相匯入照常;他處同名之檔不混用;套件之匯入為同一實例', async () => {
        for (let [d, n] of [['l3a', 1], ['l3b', 2]]) {
            let fd = path.join(t.dir, d); fs.mkdirSync(fd)
            fs.writeFileSync(path.join(fd, 'a.mjs'), `import size from 'lodash-es/size.js'\nimport { b } from './b.mjs'\nexport const k = ${n}\nexport const meta = { name: 'a' }\nexport default () => [b(), size]\n`)
            fs.writeFileSync(path.join(fd, 'b.mjs'), "import { k } from './a.mjs'\nexport const b = () => k\n")
        }
        let size = (await import('lodash-es/size.js')).default
        let a = await loadPolicyFile(path.join(t.dir, 'l3a', 'a.mjs')), b = await loadPolicyFile(path.join(t.dir, 'l3b', 'a.mjs'))
        assert.equal(a.error, undefined); assert.equal(b.error, undefined)
        assert.equal(a.fn()[0], 1); assert.equal(b.fn()[0], 2)
        assert.equal(a.fn()[1], size)
        //直接匯入同一檔(不經 loadPolicyFile)不受影響
        let raw = await import(pathToFileURL(path.join(t.dir, 'l3a', 'b.mjs')).href)
        assert.equal(raw.b(), 1)
    })

    it('L4 頂層拋錯 ⇒ 回錯誤;內容未改而條件已改 ⇒ 重試可得', async () => {
        for (let nFail of [1, 2]) {
            let fp = path.join(t.dir, `l4_${nFail}.mjs`)
            let key = `__rsiL4_${process.pid}_${nFail}`
            put(fp, `if (!globalThis['${key}']) { throw new Error('not ready') }\nexport default () => 7`)
            for (let i = 0; i < nFail; i++) { assert.match((await loadPolicyFile(fp)).error, /^載入失敗:.*not ready/) }
            globalThis[key] = 1
            let p = await loadPolicyFile(fp)
            assert.equal(p.error, undefined, `失敗 ${nFail} 次後`)
            assert.equal(p.fn(), 7)
            assert.equal((await loadPolicyFile(fp)).fn, p.fn)
            delete globalThis[key]
        }
    })

    //只有一個算子且一步即到界之小空間:全部規格皆在樹上後, 當前策略提不出樹外之臂
    let small = () => ({
        operators: [{ name: 'P.x', family: 'P', applies: (s) => s.x < 3, children: (s) => [{ spec: { ...s, x: s.x + 1 }, params: { x: s.x + 1 } }] }],
        carriers: { origin: { kind: 'point', x: 0, y: 0 } },
    })

    it('S1、S2 只有當前策略:空間用盡 ⇒ 飽和且不升版;未用盡 ⇒ 非飽和', async () => {
        let rsi = mk('s1', small(), { turning: { enabled: false } })
        for (let i = 0; i < 6; i++) { await rsi.explore() }
        assert.equal(rsi.store.listIndex().filter((r) => r.status === 'executed').length, 4, '空間共 4 個規格, 皆已執行')
        let d = await rsi.dream({ accept: true })
        assert.equal(d.rows.length, 1)
        assert.ok(d.rows[0].score.timeSplits.length > 0 && d.rows[0].score.timeSplits.every((x) => x.unknown === 0), '前提:全部時間切分皆無樹外之臂')
        assert.equal(d.saturated, true)
        assert.equal(d.decision.ok, false)
        assert.equal(d.decision.saturated, true)
        assert.deepEqual(versions(rsi), ['v0.mjs'])
        let open = mk('s2')
        await open.explore(); await open.explore()
        let e = await open.dream({})
        assert.equal(e.rows.length, 1)
        assert.ok(e.rows[0].score.timeSplits.some((x) => x.unknown > 0), '前提:仍有樹外之臂')
        assert.equal(e.saturated, false)
    })

    it('S3 有候選:全部候選之留出分數與當前相差不逾 1%(含恰為 1%)⇒ 飽和而不升版;逾者 ⇒ 非飽和', async () => {
        for (let [S, want] of [[99.5, true], [99, true], [98.9, false], [101, true], [101.1, false]]) {
            //不計成本與利用率 ⇒ 留出分數 = 所揭露節點之 S;兩策略皆另提一筆樹外者 ⇒ 不因「空間用盡」而飽和
            let rsi = mk(`s4_${S}`, {}, { dream: { lambda: 0, mu: 0, targetLadder: 1 } })
            let P = (x) => ({ kind: 'point', x, y: 0 })
            for (let [x, round, s] of [[0, 0, 1], [1, 1, 100], [2, 1, S]]) { rsi.store.putNode({ id: `n${x}`, parent: 'root', round, status: 'executed', spec: P(x), specHash: specHash(P(x)), raw: {}, score: { S: s, ladder: 1 } }) }
            let pol = (x) => `export default () => ({ expand: [${JSON.stringify({ spec: P(x) })}, ${JSON.stringify({ spec: P(9) })}], novelty: [] })`
            put(path.join(rsi.paths.policies, 'cur.mjs'), pol(1), 'cur')
            fs.writeFileSync(rsi.paths.current, "export { default, meta } from './cur.mjs'\n")
            put(path.join(rsi.paths.candidates, 'c.mjs'), pol(2), 'c')
            let d = await rsi.dream({ accept: true })
            assert.deepEqual(d.rows.map((r) => r.score.heldOutMean), [100, S], '前提:留出分數')
            assert.equal(d.saturated, want, String(S))
            assert.equal(d.decision.ok, false)
        }
    })

    it('S1 沒有任何時間切分(樹為空或只有一輪)⇒ 無從判定, 非飽和', async () => {
        let rsi = mk('s3', small(), { turning: { enabled: false } })
        assert.equal((await rsi.dream({})).saturated, false)
        assert.equal(scoreErrorOf({ inSample: { J: 1 }, timeSplits: [] }), null)
    })
})
