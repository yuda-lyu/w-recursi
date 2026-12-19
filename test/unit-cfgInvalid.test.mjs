import assert from 'assert'
import fs from 'fs'
import path from 'path'
import { spawn } from 'child_process'
import _ from 'lodash-es'
import { createRsi } from '../src/index.mjs'
import { runJobs, reclaimJobDirs } from '../src/eval/runner.mjs'
import { acquireSlots, releaseSlots, slotsInUse, slotsStatus, reclaimDeadSlots, maxOfDir } from '../src/core/slots.mjs'
import { withLock } from '../src/core/lock.mjs'
import { makePaths } from '../src/core/paths.mjs'
import { makeStore, STATUS } from '../src/tree/store.mjs'
import { markerStale, generationCheck, HEARTBEAT_FILE } from '../src/loop/generation.mjs'
import { policyDevCheck } from '../src/loop/policyDev.mjs'
import { extractTurning } from '../src/search/turning.mjs'
import { makeArms } from '../src/search/arms.mjs'
import { makeRegistry } from '../src/search/operators.mjs'
import { simulate, evaluatePolicy, accept, cleanSimOpt } from '../src/sim/replay.mjs'
import { specHash } from '../src/core/canonical.mjs'
import { readJsonl } from '../src/core/jsonl.mjs'
import optNum from '../src/core/optNum.mjs'
import * as toy from './tools/toy.mjs'
import { CATALOG } from './tools/toyArms.mjs'
import { makeTmp, FD_TEST } from './tools/tmpdir.mjs'


//設定鍵之無效值處置(規則帳本〈設定鍵之無效值處置〉;CI01–CI16)
//  無效值 = 型別或值域不合之值;選配設定之無效值退回預設;刪除範圍鍵(reclaimJobDirs 之 logDir / exclude、runJobs 之 tag)嚴格拋錯
//  CI01 reclaimJobDirs 之 days:無效 ⇒ 預設 7(剛寫入之工作夾不被刪)
//  CI02 reclaimJobDirs 之 exclude / logDir / opt:無效 ⇒ 拋錯且不刪任何夾
//  CI03 runJobs 之 tag:須為 jobs 夾之下層;無效 ⇒ 拋錯(他 tag 之夾不動);未給 ⇒ 預設
//  CI04 expandMs:無效 ⇒ 5000
//  CI05 workers:無效 ⇒ 4(不得靜默一個 job 都不跑)
//  CI06 slots.timeoutMs:無效 ⇒ 1 小時(不立即逾時);slots.max 無效 ⇒ 8, 數字字串照其值
//  CI07 acquireSlots 之 minWant / waitLogMs;slots 狀態函數之 max
//  CI08 claims.staleMs / reclaimStale 之 opt.staleMs:無效 ⇒ 2 小時
//  CI09 withLock 之 staleMs / timeoutMs / waitLogMs:無效 ⇒ 300000 / 120000 / 10000
//  CI10 heartbeatStaleMs:無效 ⇒ 2 小時
//  CI11 frontier.maxRetries:無效 ⇒ 2
//  CI12 budget 之鍵:無效 ⇒ DEFAULT_BUDGET;數字字串照其值;explore 之覆寫無效 ⇒ 實例預算
//  CI13 extractTurning 之 minGain / topParents / maxProposals:未給(含 undefined)= 預設;explore 未給 cfg.turning 亦同
//  CI14 generation.ttlMs / escalateRounds、policyDev.minRounds / ttlMs
//  CI15 accept 之 margin / floor、simulate / evaluatePolicy 之模擬鍵
//  CI16 臂目錄之 maxCompose / requireReopenFor
//  起子程序或等持有者之案(CI03、CI04、CI06、CI07、CI09 系)置檔尾:快案先跑, --bail 可早停
const TOY = path.join(FD_TEST, 'tools', 'toy.mjs')
let P = (x, y) => ({ kind: 'point', x, y })
let sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let waitFor = async (cond, label, ms = 20000) => {
    let t0 = Date.now()
    for (;;) {
        if (cond()) { return }
        assert.ok(Date.now() - t0 < ms, `等待逾時:${label}`)
        await sleep(10)
    }
}
let code = (child) => new Promise((resolve) => child.on('exit', resolve))
//持鎖子程序:回傳 { mark, release, done }
let holdLock = async (dir, name, maxMs) => {
    let mark = path.join(dir, `${name}.mark`), rel = path.join(dir, `${name}.release`)
    fs.mkdirSync(dir, { recursive: true })
    let c = spawn(process.execPath, [path.join(FD_TEST, 'tools', 'lockHoldChild.mjs'), dir, name, mark, rel, String(maxMs)], { stdio: 'ignore', windowsHide: true })
    let done = code(c)
    await waitFor(() => fs.existsSync(mark), '子程序取得鎖')
    return { release: () => fs.writeFileSync(rel, '1'), done }
}
//占槽子程序:取 1 槽(max)後持 holdMs 毫秒
let holdSlot = async (dir, max, holdMs, log) => {
    let c = spawn(process.execPath, [path.join(FD_TEST, 'tools', 'slotDelayChild.mjs'), dir, String(max), '1', String(holdMs), log], { stdio: 'ignore', windowsHide: true })
    let done = code(c)
    await waitFor(() => fs.existsSync(path.join(dir, 's0', 'owner')), '子程序占槽')
    return { done, kill: () => c.kill() }
}
//暫時替換 fs.writeSync, 收集寫到 stderr 之行
let captureStderr = (fn) => {
    let orig = fs.writeSync
    let lines = []
    fs.writeSync = (fd, s, ...rest) => { if (fd === 2) { lines.push(String(s)); return String(s).length } return orig.call(fs, fd, s, ...rest) }
    try { fn() } finally { fs.writeSync = orig }
    return lines
}
let ageFile = (fp, days) => { let ts = new Date(Date.now() - days * 86400000); fs.utimesSync(fp, ts, ts) }

describe('設定鍵之無效值處置', function () {
    this.timeout(120000)
    let t
    before(() => { t = makeTmp('cfgInvalid') })
    after(() => { t.cleanup() })
    let dirs = (name) => path.join(t.dir, name)

    //一個剛寫入之夾(fresh)與一個 10 日未動之夾(old)
    let mkJobs = (name) => {
        let fdJobs = path.join(t.dir, name, 'jobs')
        for (let [n, age] of [['fresh', 0], ['old', 10]]) {
            let fd = path.join(fdJobs, n)
            fs.mkdirSync(fd, { recursive: true })
            let f = path.join(fd, 'queue_a.json')
            fs.writeFileSync(f, '[]')
            if (age) { ageFile(f, age) }
        }
        return fdJobs
    }
    let has = (fdJobs, n) => fs.existsSync(path.join(fdJobs, n))

    it('CI01 reclaimJobDirs 之 days 無效 ⇒ 預設 7:剛寫入之夾保留、10 日未動者回收', () => {
        for (let [i, days] of ['abc', NaN, '', null, -1, true, false, Infinity, {}, '0x10'].entries()) {
            let fdJobs = mkJobs(`ci01_${i}`)
            reclaimJobDirs(fdJobs, { days })
            assert.strictEqual(has(fdJobs, 'fresh'), true, `days=${String(days)}:剛寫入之夾不得刪`)
            assert.strictEqual(has(fdJobs, 'old'), false, `days=${String(days)}:逾 7 日者回收`)
        }
        //有效值照舊:數字字串照其值;未給 = 7;0 = 全部不使用中者
        let a = mkJobs('ci01_str'); reclaimJobDirs(a, { days: '30' })
        assert.deepStrictEqual([has(a, 'fresh'), has(a, 'old')], [true, true], "'30' ⇒ 30 日")
        let b = mkJobs('ci01_def'); reclaimJobDirs(b)
        assert.deepStrictEqual([has(b, 'fresh'), has(b, 'old')], [true, false])
        //0 為有效值(預設 7 會保留 1 分鐘前寫入之夾)。撥早 1 分鐘:剛寫入之檔其 mtime 可與 Date.now() 同毫秒而不算「早於現在」
        let c = mkJobs('ci01_zero'); ageFile(path.join(c, 'fresh', 'queue_a.json'), 1 / 1440); reclaimJobDirs(c, { days: 0 })
        assert.deepStrictEqual([has(c, 'fresh'), has(c, 'old')], [false, false], '0 為有效值')
    })

    it('CI02 reclaimJobDirs 之 opt / exclude / logDir 無效 ⇒ 拋錯, 任何夾都不動', () => {
        let bads = [
            ['exclude', ''], ['exclude', 0], ['exclude', false], ['exclude', 'old'], ['exclude', { a: 1 }], ['exclude', [5]], ['exclude', ['']],
            ['logDir', ''], ['logDir', 0], ['logDir', false], ['logDir', 5], ['logDir', ['x']],
        ]
        for (let [i, [k, v]] of bads.entries()) {
            let fdJobs = mkJobs(`ci02_${i}`)
            assert.throws(() => reclaimJobDirs(fdJobs, { days: 7, [k]: v }), new RegExp(`invalid opt\\.${k}`), `${k}=${JSON.stringify(v)}`)
            assert.deepStrictEqual([has(fdJobs, 'fresh'), has(fdJobs, 'old')], [true, true], `${k}=${JSON.stringify(v)}:不得刪`)
        }
        for (let [i, v] of ['abc', 5, [1], true].entries()) {
            let fdJobs = mkJobs(`ci02opt_${i}`)
            assert.throws(() => reclaimJobDirs(fdJobs, v), /invalid opt/, JSON.stringify(v))
            assert.strictEqual(has(fdJobs, 'old'), true)
        }
        //null / undefined 之 opt 與 logDir / exclude ⇒ 預設
        let d = mkJobs('ci02_null'); reclaimJobDirs(d, null)
        assert.strictEqual(has(d, 'old'), false)
        let e = mkJobs('ci02_nulls'); reclaimJobDirs(e, { logDir: null, exclude: null })
        assert.strictEqual(has(e, 'old'), false)
        //exclude 之有效值仍生效
        let f = mkJobs('ci02_ex'); reclaimJobDirs(f, { exclude: [path.join(f, 'old')] })
        assert.strictEqual(has(f, 'old'), true)
    })

    it('CI05 workers 無效 ⇒ 4(inProcess):併行度為 4 且全部 job 皆跑', async () => {
        let jobs = _.range(10).map((i) => ({ id: `j${i}`, spec: P(i, 0) }))
        let run = async (workers) => {
            let active = 0, peak = 0
            let r = await runJobs(jobs, { mode: 'inProcess', workers, evaluate: async () => { active++; peak = Math.max(peak, active); await sleep(5); active--; return {} } })
            return { peak, n: r.results.size, nW: r.nWorkers }
        }
        for (let v of ['abc', null, 0, -1, 1.5, Infinity, NaN, '', undefined, true]) {
            assert.deepStrictEqual(await run(v), { peak: 4, n: 10, nW: 4 }, `workers=${String(v)}`)
        }
        assert.deepStrictEqual(await run('2'), { peak: 2, n: 10, nW: 2 })
        assert.deepStrictEqual(await run(3), { peak: 3, n: 10, nW: 3 })
    })

    it('CI05b workers 無效 ⇒ 4(spawn):job 有結果', async () => {
        let jobs = [{ id: 'a', spec: P(1, 1) }]
        let r = await runJobs(jobs, { mode: 'spawn', evaluatorModule: TOY, workers: 'abc', tmpDir: path.join(t.dir, 'ci05b', 'tmp') })
        assert.strictEqual(r.results.get('a').ok, true, JSON.stringify(r.results.get('a')))
    })

    it('CI08 claims.staleMs / reclaimStale 之 opt.staleMs 無效 ⇒ 2 小時(只影響無 pid 之舊認領)', () => {
        let paths = makePaths(dirs('ci08'))
        paths.ensure()
        let domain = toy.makeDomain()
        let n = 0
        let claimed = (store, ageMs) => {
            let id = `c${n++}`
            store.claimNodes([{ id, spec: P(n, n) }], { round: 1, by: 'me' })
            let node = store.getNode(id)
            node.claim.pid = null; node.claim.at = new Date(Date.now() - ageMs).toISOString()
            store.putNode(node)
            return id
        }
        for (let v of [null, '', -1, -5000]) {
            let store = makeStore({ paths, domain, claims: { staleMs: v } })
            let recent = claimed(store, 60000)
            assert.ok(!store.reclaimStale().includes(recent), `staleMs=${String(v)}:近期之認領不回收`)
            assert.ok(!store.reclaimStale({ staleMs: v }).includes(recent), `opt.staleMs=${String(v)}`)
            assert.strictEqual(store.getNode(recent).status, STATUS.PLANNED)
        }
        for (let v of ['abc', NaN, Infinity, {}]) {
            let store = makeStore({ paths, domain, claims: { staleMs: v } })
            let old = claimed(store, 3 * 3600000)
            assert.ok(store.reclaimStale().includes(old), `staleMs=${String(v)}:逾 2 小時者回收`)
            let old2 = claimed(store, 3 * 3600000)
            assert.ok(store.reclaimStale({ staleMs: v }).includes(old2), `opt.staleMs=${String(v)}`)
        }
        //有效值照舊:數字字串照其值(10 分);0 為有效值(一切逾 0 毫秒之舊認領皆回收);opt.staleMs 之有效值覆寫
        let s10m = makeStore({ paths, domain, claims: { staleMs: '600000' } })
        let young = claimed(s10m, 5000)
        let aged = claimed(s10m, 700000)
        let got = s10m.reclaimStale()
        assert.ok(got.includes(aged), "staleMs='600000':逾 10 分者回收")
        assert.ok(!got.includes(young), "staleMs='600000':5 秒前之認領不回收")
        let s0 = makeStore({ paths, domain, claims: { staleMs: 0 } })
        let z = claimed(s0, 5000)
        assert.ok(s0.reclaimStale().includes(z), 'staleMs=0 為有效值')
        let z2 = claimed(s0, 5000)
        assert.ok(!s0.reclaimStale({ staleMs: 3600000 }).includes(z2), 'opt.staleMs 之有效值覆寫實例值')
    })

    it('CI10 heartbeatStaleMs 無效 ⇒ 2 小時(markerStale)', () => {
        let fd = dirs('ci10')
        fs.mkdirSync(fd, { recursive: true })
        let m = { pid: process.pid, roundDir: fd }
        let beat = (ms) => fs.writeFileSync(path.join(fd, HEARTBEAT_FILE), JSON.stringify({ pid: process.pid, beatAt: new Date(Date.now() - ms).toISOString() }))
        beat(60000)
        for (let v of [null, 0, -1, '']) { assert.strictEqual(markerStale(m, null, { alive: () => true, heartbeatStaleMs: v }), null, `heartbeatStaleMs=${String(v)}:1 分鐘前之心跳為存活`) }
        beat(3 * 3600000)
        for (let v of ['abc', NaN, Infinity, {}]) { assert.ok(markerStale(m, null, { alive: () => true, heartbeatStaleMs: v }), `heartbeatStaleMs=${String(v)}:停 3 小時者失效`) }
        assert.strictEqual(markerStale(m, null, { alive: () => true, heartbeatStaleMs: '14400000' }), null, '有效之數字字串照其值')
    })

    it('CI11 frontier.maxRetries 無效 ⇒ 2(第一次失敗維持 proposed, 第二次封鎖)', () => {
        let i = 0
        for (let v of [null, '', 'abc', -1, NaN, Infinity, 1.5, true]) {
            let paths = makePaths(dirs(`ci11_${i++}`))
            paths.ensure()
            let store = makeStore({ paths, domain: toy.makeDomain() })
            store.pushFrontier([{ specHash: 'a', spec: P(1, 1) }])
            let o = [{ specHash: 'a', status: 'error', why: 'x' }]
            assert.deepStrictEqual(store.resolveFrontier(o, { maxRetries: v }), { executed: 0, rejected: 0, retried: 1, blocked: 0 }, `maxRetries=${String(v)} 第 1 次`)
            assert.deepStrictEqual(store.resolveFrontier(o, { maxRetries: v }), { executed: 0, rejected: 0, retried: 0, blocked: 1 }, `maxRetries=${String(v)} 第 2 次`)
        }
        //有效值:'3' 與 0
        let paths = makePaths(dirs('ci11_ok'))
        paths.ensure()
        let store = makeStore({ paths, domain: toy.makeDomain() })
        store.pushFrontier([{ specHash: 'a', spec: P(1, 1) }, { specHash: 'b', spec: P(2, 2) }])
        assert.strictEqual(store.resolveFrontier([{ specHash: 'a', status: 'error' }], { maxRetries: '3' }).retried, 1)
        assert.strictEqual(store.resolveFrontier([{ specHash: 'b', status: 'error' }], { maxRetries: 0 }).blocked, 1)
    })

    it('CI12 budget 之鍵無效 ⇒ 預設;數字字串照其值;explore 之覆寫無效 ⇒ 實例預算', async () => {
        let mk = (name, budget) => createRsi({ root: dirs(name), domain: toy.makeDomain(), budget }).init()
        let bad = mk('ci12a', { arms: 'abc', novelty: -1, global: null, workers: 0, maxGlobalWorkers: NaN, rounds: 1.5 })
        assert.deepStrictEqual(_.pick(bad.budget, ['arms', 'novelty', 'global', 'workers', 'maxGlobalWorkers', 'rounds']), { arms: 8, novelty: 2, global: 0, workers: 4, maxGlobalWorkers: 8, rounds: 5 })
        let undef = mk('ci12b', { arms: undefined, novelty: undefined })
        assert.deepStrictEqual(_.pick(undef.budget, ['arms', 'novelty']), { arms: 8, novelty: 2 })
        let str = mk('ci12c', { arms: '3', novelty: '0', workers: '2', maxGlobalWorkers: '3', extra: 'keep' })
        assert.deepStrictEqual(_.pick(str.budget, ['arms', 'novelty', 'workers', 'maxGlobalWorkers', 'extra']), { arms: 3, novelty: 0, workers: 2, maxGlobalWorkers: 3, extra: 'keep' })
        //下限本身為有效值(行程數類 1、臂數類 0)
        let min = mk('ci12e', { arms: 0, novelty: 0, global: 0, rounds: 0, workers: 1, maxGlobalWorkers: 1 })
        assert.deepStrictEqual(_.pick(min.budget, ['arms', 'novelty', 'global', 'rounds', 'workers', 'maxGlobalWorkers']), { arms: 0, novelty: 0, global: 0, rounds: 0, workers: 1, maxGlobalWorkers: 1 })
        //optNum 之預設匯出 = 具名匯出(本套件之模組慣例)
        assert.deepStrictEqual(Object.keys(optNum).sort(), ['budgetOf', 'intOr', 'numOr'])
        //budgetOf 之下限本身可用於覆寫(0 覆寫非 0 之預設)
        assert.deepStrictEqual(optNum.budgetOf({ arms: 1, novelty: 1, global: 1, rounds: 1 }, { arms: 0, novelty: 0, global: 0, rounds: 0 }), { arms: 0, novelty: 0, global: 0, rounds: 0 })
        //explore 之覆寫:無效 ⇒ 實例預算(計畫與未覆寫者同)
        let rsi = mk('ci12d', { arms: 3, novelty: 2, workers: 2 })
        let first = await rsi.explore({})
        let pj = JSON.parse(fs.readFileSync(path.join(first.fd, 'plan.json'), 'utf8'))
        assert.strictEqual(pj.by, `pid${process.pid}`)
        assert.deepStrictEqual(_.pick(pj.budget, ['arms', 'novelty', 'workers']), { arms: 3, novelty: 2, workers: 2 }, '未覆寫 ⇒ 實例預算')
        let planOf = async (o) => (await rsi.explore({ dry: true, ...o })).items.map((x) => x.id)
        let base = await planOf({})
        assert.ok(base.length > 0)
        for (let [i, o] of [{ arms: undefined, novelty: undefined }, { arms: 'abc', novelty: -1 }, { arms: null, workers: 0, global: NaN }].entries()) {
            assert.deepStrictEqual(await planOf(o), base, `覆寫 ${i}`)
        }
    })

    it('CI13 extractTurning:鍵為 undefined / 無效 ⇒ 與未給同', () => {
        let reg = makeRegistry({ operators: toy.operators, validateSpec: toy.validateSpec, familyRank: toy.familyRank })
        let N = (id, spec, S, parent = 'root', op = null) => ({ id, parent, round: 1, status: 'executed', spec, specHash: specHash(spec), origin: { operator: op }, aliasOf: null, score: { S, ladder: 1 } })
        let nodes = [N('p1', P(0, 0), 80), N('c1', P(2, 0), 90, 'p1', 'P.x'), N('p2', P(0, -4), 85), N('p3', P(0, 6), 84)]
        let base = extractTurning(nodes, { registry: reg, validateSpec: toy.validateSpec })
        assert.ok(base.nProductive > 0 && base.proposals.length > 0, '前提')
        for (let v of [undefined, null, 'abc', -1, NaN, Infinity]) {
            assert.deepStrictEqual(extractTurning(nodes, { registry: reg, validateSpec: toy.validateSpec, minGain: v, topParents: v, maxProposals: v }), base, `v=${String(v)}`)
        }
        assert.deepStrictEqual(extractTurning(nodes, { registry: reg, validateSpec: toy.validateSpec, minGain: '0.05', topParents: '6', maxProposals: '10' }), base)
        //minGain 為負 = 值域外(「提升」之門檻):含退步邊(相對增益 -0.2)時不得把它算為有效轉折
        let worse = [...nodes, N('c2', P(2, -4), 68, 'p2', 'P.x')]
        let want = extractTurning(worse, { registry: reg, validateSpec: toy.validateSpec })
        assert.strictEqual(want.nProductive, base.nProductive, '前提:退步邊不算有效')
        assert.deepStrictEqual(extractTurning(worse, { registry: reg, validateSpec: toy.validateSpec, minGain: -1 }), want, 'minGain=-1 ⇒ 預設')
        //有效值 0:持平或提升即有效, 退步仍不算
        assert.strictEqual(extractTurning(worse, { registry: reg, validateSpec: toy.validateSpec, minGain: 0 }).nProductive, base.nProductive)
        //topParents 之負值 ⇒ 預設(改前 slice(0, -3) 只留一個父)
        assert.deepStrictEqual(extractTurning(nodes, { registry: reg, validateSpec: toy.validateSpec, topParents: -3 }), base, 'topParents=-3 ⇒ 預設')
        //maxProposals 預設 10(12 條有效邊各得一個外推提案)
        let many = _.range(12).flatMap((i) => [N(`p${i}`, P(0, 10 * i), 80), N(`c${i}`, P(2, 10 * i), 90, `p${i}`, 'P.x')])
        assert.strictEqual(extractTurning(many).proposals.length, 10)
    })

    it('CI13b explore 未給 cfg.turning ⇒ 以預設值提取轉折點(有效邊 > 0)', async () => {
        //S 平移(玩具領域之相對增益皆 < 預設 minGain 0.05 ⇒ 平移後分母小, 部分邊之增益逾門檻)
        let domain = toy.makeDomain()
        let score = domain.score
        domain.score = (raw, node) => { let r = score(raw, node); return { ...r, S: r.S - 95 } }
        let rsi = createRsi({ root: dirs('ci13b'), domain, budget: { arms: 8, novelty: 3, workers: 4 } }).init()
        let last = null
        for (let i = 0; i < 4; i++) { last = await rsi.explore({}) }
        assert.ok(last.turning && last.turning.nEdges > 0, '前提:有轉折邊')
        assert.ok(last.turning.nProductive > 0, `有效邊應 > 0, 得 ${JSON.stringify(_.pick(last.turning, ['nEdges', 'nProductive']))}`)
    })

    it('CI14 generation.ttlMs / escalateRounds 無效 ⇒ 預設', async () => {
        let mk = async (name, generation) => {
            let rsi = createRsi({ root: dirs(name), domain: toy.makeDomain(), budget: { arms: 2, novelty: 1 }, generation }).init()
            let ex = await rsi.explore({})
            return { rsi, ex }
        }
        let debt = { need: 2, got: 0, debt: 2 }
        for (let [i, v] of [null, '', 'abc', -1].entries()) {
            let { rsi, ex } = await mk(`ci14a_${i}`, { ttlMs: v })
            let g1 = generationCheck(rsi, ex.fd, { debt })
            assert.ok(g1 && g1.fp, '首次寫出')
            let g2 = generationCheck(rsi, ex.fd, { debt })
            assert.strictEqual(g2.fp, null, `ttlMs=${String(v)}:同一有效期內不重寫`)
        }
        for (let [i, v] of [null, '', 'abc', -1].entries()) {
            let { rsi, ex } = await mk(`ci14b_${i}`, { escalateRounds: v })
            let g = generationCheck(rsi, ex.fd, { debt, sums: [{ noveltyDebt: 1 }] })
            assert.ok(g, `escalateRounds=${String(v)}`)
            let g2 = generationCheck(rsi, ex.fd, { debt, sums: [{ noveltyDebt: 1 }] })
            assert.strictEqual(g2.escalateRounds, 3, `escalateRounds=${String(v)} ⇒ 3`)
            assert.strictEqual(g2.escalate, false)
        }
        //cfg.generation.heartbeatStaleMs:有效值照用(5 秒前之心跳於 1000 ms 門檻為失效 ⇒ 接手);無效 ⇒ 2 小時(不接手)
        for (let [i, v, replaced] of [[0, 1000, true], [1, -1, false]]) {
            let { rsi, ex } = await mk(`ci14c_${i}`, { heartbeatStaleMs: v, ttlMs: 1e12 })
            let fdOpen = path.join(path.dirname(ex.fd), 'open_round')
            fs.mkdirSync(fdOpen, { recursive: true })
            assert.ok(generationCheck(rsi, fdOpen, { debt }).fp, '前提:標記由未完成之輪寫出')
            fs.writeFileSync(path.join(fdOpen, HEARTBEAT_FILE), JSON.stringify({ pid: process.pid, beatAt: new Date(Date.now() - 5000).toISOString() }))
            let g = generationCheck(rsi, ex.fd, { debt })
            assert.strictEqual(!!g.fp, replaced, `heartbeatStaleMs=${v}`)
        }
    })

    it('CI14b policyDev.minRounds / ttlMs 無效 ⇒ 預設', async () => {
        let rsi = createRsi({ root: dirs('ci14c'), domain: toy.makeDomain(), budget: { arms: 2, novelty: 1 } }).init()
        let ex = await rsi.explore({})
        let sums = [{ at: new Date().toISOString(), ladderGe1: 1, nExecuted: 1 }]
        for (let v of [null, '', 'abc', -1]) {
            assert.strictEqual(policyDevCheck(rsi, ex.fd, sums, { minRounds: v }), null, `minRounds=${String(v)} ⇒ 3(僅 1 輪不觸發)`)
        }
        let fp = policyDevCheck(rsi, ex.fd, sums, { minRounds: 1 })
        assert.ok(fp, '前提:寫出開發請求')
        for (let v of [null, '', 'abc', -1]) {
            assert.strictEqual(policyDevCheck(rsi, ex.fd, sums, { minRounds: 1, ttlMs: v }), null, `ttlMs=${String(v)} ⇒ 24 小時內不重寫`)
        }
        //預設 ttlMs = 24 小時:23.5 小時前之請求仍有效
        let m = JSON.parse(fs.readFileSync(rsi.paths.devRequest, 'utf8'))
        fs.writeFileSync(rsi.paths.devRequest, JSON.stringify({ ...m, at: new Date(Date.now() - 23.5 * 3600000).toISOString() }))
        assert.strictEqual(policyDevCheck(rsi, ex.fd, sums, { minRounds: 1, ttlMs: null }), null, '預設 24 小時')
        //cfg.policyDev 之值照用(不經 opt)
        let r2 = createRsi({ root: dirs('ci14d'), domain: toy.makeDomain(), budget: { arms: 2, novelty: 1 }, policyDev: { minRounds: 1 } }).init()
        let ex2 = await r2.explore({})
        assert.ok(policyDevCheck(r2, ex2.fd, sums), 'cfg.policyDev.minRounds = 1 ⇒ 寫出開發請求')
    })

    it('CI15 accept 之 margin / floor 無效 ⇒ 預設;simulate / evaluatePolicy 之模擬鍵無效 ⇒ 預設', () => {
        let cur = { heldOutMean: 10, inSample: { J: 10 } }
        let cand = { heldOutMean: 10.4, inSample: { J: 10 } }
        let base = accept(cur, cand)
        assert.strictEqual(base.ok, false)
        for (let v of ['abc', null, -1, NaN, Infinity, {}]) {
            assert.deepStrictEqual(accept(cur, cand, { margin: v, floor: v }), base, `v=${String(v)}`)
        }
        assert.deepStrictEqual(accept(cur, cand, null), base, 'opt null')
        assert.strictEqual(accept(cur, cand, { margin: '0.01' }).ok, true, '數字字串照其值')
        //floor 之有效值照用:全樣本 8 低於 10 × 0.9 而高於 10 × 0.5
        let low = { heldOutMean: 11, inSample: { J: 8 } }
        assert.strictEqual(accept(cur, low).ok, false)
        assert.strictEqual(accept(cur, low, { floor: 0.5 }).ok, true, 'floor 有效值照用')
        //cleanSimOpt:計數鍵只收非負整數、數值鍵收非負有效數字;"visibleMedian" 保留
        assert.deepStrictEqual(cleanSimOpt({ rounds: 1.5, lambda: 0.5 }), { lambda: 0.5 })
        assert.deepStrictEqual(cleanSimOpt({ defaultReplays: 'visibleMedian' }), { defaultReplays: 'visibleMedian' })

        let nodes = [
            { id: 'a', status: 'executed', round: 0, spec: { x: 0 }, score: { S: 1, ladder: 1 }, cost: { replays: 10 } },
            { id: 'b', status: 'executed', round: 1, spec: { x: 1 }, score: { S: 5, ladder: 1 }, cost: { replays: 10 } },
        ]
        let env = { viewOf: (n) => n, aliasOf: () => new Map(), makeCtx: (executed) => ({ executed }) }
        let policy = () => ({ expand: [{ spec: { x: 1 } }], novelty: [] })
        let sb = evaluatePolicy(policy, nodes, env, { rounds: 2, arms: 1 })
        let mb = simulate(policy, nodes, env, { startRound: -1 })
        for (let v of [undefined, null, 'abc', -1, NaN]) {
            assert.deepStrictEqual(evaluatePolicy(policy, nodes, env, { rounds: 2, arms: 1, lambda: v, mu: v, targetLadder: v, defaultReplays: v, novelty: v, global: v, minGlobal: v }), sb, `evaluatePolicy v=${String(v)}`)
            assert.deepStrictEqual(simulate(policy, nodes, env, { startRound: -1, rounds: v, arms: v, lambda: v, mu: v }), mb, `simulate v=${String(v)}`)
        }
    })

    it('CI15b cfg.dream 之有效值照用、無效值不採用(rsi.dream)', async () => {
        let rsi = createRsi({ root: dirs('ci15b'), domain: toy.makeDomain(), budget: { arms: 3, novelty: 1 }, dream: { defaultReplays: 7, targetLadder: 'abc' } }).init()
        await rsi.explore({})
        await rsi.explore({})
        let d = await rsi.dream({})
        assert.ok(d.rows.length, '前提:有評分列')
        let row = readJsonl(rsi.paths.scores)[0]
        assert.strictEqual(row.sim.defaultReplays, 7, 'cfg.dream.defaultReplays 照用')
        assert.notStrictEqual(row.sim.targetLadder, 'abc', '無效值不採用')
    })

    it('CI16 臂目錄之 maxCompose / requireReopenFor 無效 ⇒ 預設', () => {
        let reg = makeRegistry({ operators: toy.operators, validateSpec: toy.validateSpec, familyRank: toy.familyRank })
        let mk = (defaults) => makeArms({ catalog: CATALOG, registry: reg, defaults })
        let base = mk(undefined)
        let done = base.list().find((a) => a.status === 'done' && a.selectable !== false)
        assert.ok(done, '前提:有 done 臂')
        assert.strictEqual(base.pick([done.id]).rejected.length, 1)
        for (let v of [null, 'done', 5, [1], [''], {}]) {
            assert.strictEqual(mk({ requireReopenFor: v }).pick([done.id]).rejected.length, 1, `requireReopenFor=${JSON.stringify(v)}`)
        }
        assert.strictEqual(mk({ requireReopenFor: [] }).pick([done.id]).rejected.length, 0, '空陣列為有效值')
        for (let v of [null, 'abc', -1, 1.5]) {
            assert.strictEqual(mk({ maxCompose: v }).defaults.maxCompose, 64, `maxCompose=${String(v)}`)
        }
        assert.strictEqual(mk({ maxCompose: '2' }).defaults.maxCompose, 2)
        //拒絕理由帶狀態與目錄之重啟條件
        assert.strictEqual(base.pick(['tag']).rejected[0].why, '狀態 done(做完 / 結案):須附重啟理由 reopen(目錄之重啟條件:只供別名偵測之測試)')
        //compose 之 max 無效 ⇒ defaults.maxCompose
        let two = mk({ maxCompose: 2 })
        let op = two.opsOfArm(two.get('tag'))[0]
        let childrenOf = () => _.range(4).map((i) => ({ op, spec: P(i, 0) }))
        for (let max of [undefined, null, 'abc', -1]) { assert.strictEqual(two.compose(['tag'], P(0, 9), { childrenOf, max }).specs.length, 2, `max=${String(max)}`) }
        assert.strictEqual(two.compose(['tag'], P(0, 9), { childrenOf, max: 3 }).specs.length, 3)
    })

    it('CI03 runJobs 之 tag 須為 jobs 夾之下層:無效 ⇒ 拋錯且他 tag 之夾保留;未給 / undefined ⇒ 預設', async () => {
        let jobs = [{ id: 'a', spec: P(1, 1) }]
        let bads = ['', '.', '..', 'a/../..', 'a/..', 5, null, {}]
        for (let [i, tag] of bads.entries()) {
            let tmpDir = path.join(t.dir, `ci03_${i}`, 'tmp')
            let other = path.join(tmpDir, 'jobs', 'other')
            fs.mkdirSync(other, { recursive: true })
            fs.writeFileSync(path.join(other, 'queue_a.json'), '[]')
            let r = null
            let err = null
            try { r = await runJobs(jobs, { mode: 'spawn', evaluatorModule: TOY, workers: 1, tmpDir, tag, keepDir: false, reclaimDays: 0 }) }
            catch (e) { err = e }
            if (r) { r.commit() }
            assert.ok(err && /invalid opt\.tag/.test(err.message), `tag=${JSON.stringify(tag)}:應拋錯, 得 ${err ? err.message : '成功'}`)
            assert.strictEqual(fs.existsSync(path.join(other, 'queue_a.json')), true, `tag=${JSON.stringify(tag)}:他 tag 之夾不得動`)
        }
        for (let [i, extra] of [{}, { tag: undefined }].entries()) {
            let tmpDir = path.join(t.dir, `ci03ok_${i}`, 'tmp')
            let r = await runJobs(jobs, { mode: 'spawn', evaluatorModule: TOY, workers: 1, tmpDir, ...extra })
            assert.strictEqual(r.results.get('a').ok, true)
            assert.match(path.basename(r.fd), /^run_\d+_\d+$/)
        }
        //巢狀子夾仍可(在 jobs 夾之內)
        let r = await runJobs(jobs, { mode: 'spawn', evaluatorModule: TOY, workers: 1, tmpDir: path.join(t.dir, 'ci03nest', 'tmp'), tag: 'x/y' })
        assert.strictEqual(r.results.get('a').ok, true)
    })

    it('CI04 expandMs 無效 ⇒ 5000(數字字串照其值)', async () => {
        let jobs = [{ id: 'a', spec: P(1, 1) }, { id: 'b', spec: P(2, 2) }]
        let orig = globalThis.setInterval
        let run = async (i, extra) => {
            let seen = []
            globalThis.setInterval = (fn, ms, ...rest) => { seen.push(ms); return orig(fn, ms, ...rest) }
            try {
                let slots = { dir: path.join(t.dir, `ci04_${i}`, 'slots'), max: 1 }
                let r = await runJobs(jobs, { mode: 'spawn', evaluatorModule: TOY, workers: 2, tmpDir: path.join(t.dir, `ci04_${i}`, 'tmp'), slots, ...extra })
                assert.strictEqual(r.results.get('b').ok, true)
            }
            finally { globalThis.setInterval = orig }
            return seen
        }
        for (let [i, v] of ['abc', null, 0, -1, NaN, Infinity, undefined, true].entries()) {
            let seen = await run(i, { expandMs: v })
            assert.deepStrictEqual(seen, [5000], `expandMs=${String(v)}`)
        }
        assert.deepStrictEqual(await run('def', {}), [5000])
        assert.deepStrictEqual(await run('str', { expandMs: '50' }), [50])
    })

    it('CI06 slots.timeoutMs 無效 ⇒ 不立即逾時;slots.max 無效 ⇒ 8, 數字字串照其值', async () => {
        let jobs = [{ id: 'a', spec: P(1, 1) }]
        for (let [i, v] of [-1, -100].entries()) {
            let dir = path.join(t.dir, `ci06_${i}`, 'slots')
            let h = await holdSlot(dir, 1, 600, path.join(t.dir, `ci06_${i}.log`))
            try {
                let r = await runJobs(jobs, { mode: 'spawn', evaluatorModule: TOY, workers: 1, tmpDir: path.join(t.dir, `ci06_${i}`, 'tmp'), slots: { dir, max: 1, timeoutMs: v } })
                assert.strictEqual(r.results.get('a').ok, true, `timeoutMs=${v}`)
            }
            finally { await h.done }
        }
        for (let [i, v] of ['abc', '2', 0, -1, null, 1.5].entries()) {
            let r = await runJobs(jobs, { mode: 'spawn', evaluatorModule: TOY, workers: 1, tmpDir: path.join(t.dir, `ci06max_${i}`, 'tmp'), slots: { dir: path.join(t.dir, `ci06max_${i}`, 'slots'), max: v } })
            assert.strictEqual(r.results.get('a').ok, true, `slots.max=${JSON.stringify(v)}`)
        }
    })

    it('CI07 acquireSlots 之 timeoutMs / minWant / waitLogMs 無效 ⇒ 預設;slots 狀態函數之 max 無效 ⇒ 8', async () => {
        //timeoutMs -1:槽被占時不得立即逾時
        let dir = dirs('ci07a')
        let h = await holdSlot(dir, 1, 500, path.join(t.dir, 'ci07a.log'))
        try {
            let hs = acquireSlots(dir, { want: 1, max: 1, timeoutMs: -1 })
            assert.strictEqual(hs.length, 1)
            releaseSlots(hs)
        }
        finally { await h.done }
        //minWant 無效 ⇒ 1
        for (let [i, v] of ['abc', NaN, {}].entries()) {
            let d = dirs(`ci07b_${i}`)
            let hs = acquireSlots(d, { want: 2, max: 3, minWant: v, timeoutMs: 800 })
            assert.strictEqual(hs.length, 2, `minWant=${String(v)}`)
            releaseSlots(hs)
        }
        //waitLogMs 無效 ⇒ 60000(短暫等候內不得洗版)
        for (let [i, v] of [null, 0, -1].entries()) {
            let d = dirs(`ci07c_${i}`)
            let h2 = await holdSlot(d, 1, 500, path.join(t.dir, `ci07c_${i}.log`))
            try {
                let lines = captureStderr(() => { releaseSlots(acquireSlots(d, { want: 1, max: 1, waitLogMs: v })) })
                assert.deepStrictEqual(lines.filter((s) => s.includes('等待槽位')), [], `waitLogMs=${String(v)}`)
            }
            finally { await h2.done }
        }
        //狀態函數之 max 無效 ⇒ 8
        let d = dirs('ci07d')
        let hs = acquireSlots(d, { want: 1, max: 2 })
        try {
            for (let v of [null, 'abc', -1, 1.5]) {
                assert.strictEqual(slotsInUse(d, { max: v }), 1, `slotsInUse max=${String(v)}`)
                assert.strictEqual(slotsStatus(d, { max: v }).length, 1, `slotsStatus max=${String(v)}`)
            }
        }
        finally { releaseSlots(hs) }
        let dd = dirs('ci07e')
        fs.mkdirSync(path.join(dd, 's0'), { recursive: true })
        fs.writeFileSync(path.join(dd, 's0', 'owner'), '99999999 2020-01-01T00:00:00.000Z tok')
        assert.strictEqual(reclaimDeadSlots(dd, { max: null }), 1, 'reclaimDeadSlots max=null ⇒ 8')
        //minWant 預設 1:無效值 ⇒ 要 2 格而僅 1 格可得時照取 1 格
        let dm = dirs('ci07f')
        let one = acquireSlots(dm, { want: 2, max: 1, minWant: 'abc', timeoutMs: 300 })
        assert.strictEqual(one.length, 1, 'minWant 無效 ⇒ 1')
        releaseSlots(one)
        //.max 之紀錄:正整數才採用(0 ⇒ 預設 8)
        let dmx = dirs('ci07g')
        fs.mkdirSync(dmx, { recursive: true })
        for (let [rec, want] of [['0', 8], ['1', 1], ['abc', 8]]) {
            fs.writeFileSync(path.join(dmx, '.max'), rec)
            assert.strictEqual(maxOfDir(dmx), want, `.max=${rec}`)
        }
        //slotsStatus 之 staleMs:有效值照用;無效值 ⇒ 6 小時
        let ds = dirs('ci07h')
        fs.mkdirSync(path.join(ds, 's0'), { recursive: true })
        fs.writeFileSync(path.join(ds, 's0', 'owner'), `${process.pid} 2020-01-01T00:00:00.000Z tok`)
        assert.strictEqual(slotsStatus(ds, { staleMs: 1e13 })[0].stale, false, '有效之 staleMs 照用')
        assert.strictEqual(slotsStatus(ds, { staleMs: 'abc' })[0].stale, true, 'staleMs 無效 ⇒ 6 小時')
    })

    it('CI09 withLock 之 staleMs 無效 ⇒ 不奪走存活持有者之鎖', async () => {
        for (let [i, v] of [0, null, '', -1].entries()) {
            let dir = dirs(`ci09a_${i}`)
            let h = await holdLock(dir, 'k', 15000)
            try {
                assert.throws(() => withLock(() => 1, { dir, name: 'k', staleMs: v, timeoutMs: 150 }), /逾時/, `staleMs=${String(v)}`)
            }
            finally { h.release(); await h.done }
        }
    })

    it('CI09b withLock 之 timeoutMs 無效 ⇒ 不立即逾時', async () => {
        for (let [i, v] of [-1, null].entries()) {
            let dir = dirs(`ci09b_${i}`)
            let h = await holdLock(dir, 'k', 500)
            try { assert.strictEqual(withLock(() => 7, { dir, name: 'k', timeoutMs: v }), 7, `timeoutMs=${String(v)}`) }
            finally { h.release(); await h.done }
        }
    })

    it('CI09c withLock 之 waitLogMs 無效 ⇒ 10000(短暫等候不洗版)', async () => {
        for (let [i, v] of [null, 0, -1].entries()) {
            let dir = dirs(`ci09c_${i}`)
            let h = await holdLock(dir, 'k', 500)
            try {
                let lines = captureStderr(() => { withLock(() => 1, { dir, name: 'k', waitLogMs: v }) })
                assert.deepStrictEqual(lines.filter((s) => s.includes('等待寫入鎖')), [], `waitLogMs=${String(v)}`)
            }
            finally { h.release(); await h.done }
        }
    })
})
