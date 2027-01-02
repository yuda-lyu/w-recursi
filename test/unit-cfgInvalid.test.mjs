import assert from 'assert'
import fs from 'fs'
import path from 'path'
import zlib from 'zlib'
import { spawn, spawnSync, execFile } from 'child_process'
import { pathToFileURL } from 'url'
import _ from 'lodash-es'
import { createRsi, checkCfg } from '../src/index.mjs'
import { runJobs, reclaimJobDirs } from '../src/eval/runner.mjs'
import { acquireSlots, tryAcquireSlots, releaseSlots, slotsInUse, slotsStatus, reclaimDeadSlots, maxOfDir } from '../src/core/slots.mjs'
import { withLock } from '../src/core/lock.mjs'
import { makePaths } from '../src/core/paths.mjs'
import { makeStore, STATUS } from '../src/tree/store.mjs'
import { markerStale, generationCheck, clearGenRequest, HEARTBEAT_FILE } from '../src/loop/generation.mjs'
import { policyDevCheck } from '../src/loop/policyDev.mjs'
import { extractTurning } from '../src/search/turning.mjs'
import { makeArms } from '../src/search/arms.mjs'
import { makeRegistry } from '../src/search/operators.mjs'
import { simulate, evaluatePolicy, accept, cleanSimOpt } from '../src/sim/replay.mjs'
import { specHash } from '../src/core/canonical.mjs'
import { readJsonl } from '../src/core/jsonl.mjs'
import { pidAlive } from '../src/core/proc.mjs'
import optNum from '../src/core/optNum.mjs'
import * as toy from './tools/toy.mjs'
import { CATALOG } from './tools/toyArms.mjs'
import { makeTmp, FD_TEST } from './tools/tmpdir.mjs'


//設定鍵之無效值處置(規則帳本〈設定鍵之無效值處置〉;CI01–CI28)
//  無效值 = 型別或值域不合之值;選配設定之無效值退回預設;刪除範圍鍵(reclaimJobDirs 之 logDir / exclude、runJobs 之 tag)嚴格拋錯;
//  決定刪除或回收時機之鍵(days、reclaimDays、staleMs、ttlMs、heartbeatStaleMs):給了而無效即拒(固定訊息、不回顯, 先於任何刪除), null / 未給 = 預設
//  含上列鍵或刪除對象之選擇鍵之 opt / cfg 節本身:給了而非一般物件(原型為 Object.prototype 或 null)即拒, 先於任何刪除;null / 未給 = 未給(CI19–CI28)
//  CI01 reclaimJobDirs 之 days:無效 ⇒ 拋錯且任何夾不動
//  CI02 reclaimJobDirs 之 exclude / logDir / opt:無效 ⇒ 拋錯且不刪任何夾
//  CI03 runJobs 之 tag:須為 jobs 夾之下層;無效 ⇒ 拋錯(他 tag 之夾不動);未給 ⇒ 預設
//  CI04 expandMs:無效 ⇒ 5000
//  CI05 workers:無效 ⇒ 4(不得靜默一個 job 都不跑)
//  CI06 slots.timeoutMs:無效 ⇒ 1 小時(不立即逾時);slots.max 之有效值(下界 1、數字字串)與 null 可執行, .max 記其值 / 8(無效值見 CI42)
//  CI07 acquireSlots 之 minWant / waitLogMs;slots 狀態函數之 max
//  CI08 claims.staleMs / reclaimStale 之 opt.staleMs:無效 ⇒ 拋錯且認領不動;null ⇒ 2 小時
//  CI09 withLock:staleMs 無效 ⇒ 拋錯(不回收殘鎖、不建鎖夾);timeoutMs / waitLogMs 無效 ⇒ 120000 / 10000
//  CI10 heartbeatStaleMs:無效 ⇒ 拋錯;null / 未給 ⇒ 2 小時
//  CI11 frontier.maxRetries:無效 ⇒ 2
//  CI12 budget 之鍵(maxGlobalWorkers 除外, 見 CI43):無效 ⇒ DEFAULT_BUDGET;數字字串照其值;explore 之覆寫無效 ⇒ 實例預算
//  CI13 extractTurning 之 minGain / topParents / maxProposals:未給(含 undefined)= 預設;explore 未給 cfg.turning 亦同
//  CI14 generation.escalateRounds、policyDev.minRounds 無效 ⇒ 預設;generation.ttlMs / heartbeatStaleMs、policyDev.ttlMs 無效 ⇒ 拋錯且標記不動
//  CI15 accept 之 margin / floor、simulate / evaluatePolicy 之模擬鍵
//  CI16 臂目錄之 maxCompose / requireReopenFor
//  CI17 決定刪除時機之 cfg 鍵:無效 ⇒ createRsi 組裝期拒絕(不建狀態根)
//  CI18 生成標記與策略請求之有效期邊界(預設 24 小時);escalateRounds 有效值照用;minRounds 預設 3
//  CI19 clearGenRequest 之第二參數非一般物件 ⇒ 拒絕且標記與殘鎖不動;只有 null / 未給 = 清除任何標記
//  CI29 clearGenRequest 之選擇物件含未知之鍵 ⇒ 拒絕;所選(round / seen)皆未給 ⇒ 不刪;CI29b debug、funLog 可給而不算對象
//  CI30 runJobs 之路徑鍵(tmpDir、logDir、slots、slots.dir)給了而無效 ⇒ reject, 先於任何寫入(置檔尾)
//  CI31 reclaimJobDirs 之 logDir / exclude 含 NUL ⇒ 拒絕且不刪
//  CI32 createRsi / checkCfg / runnerOpt 之路徑鍵(root、tmpDir、runner.logDir)
//  CI33 makePaths 之 root / opt / opt.tmp
//  CI34 withLock 之 dir / name
//  CI35 withLock 之 name 含路徑字元 ⇒ 拒絕(鎖夾不得落在 dir 之外)
//  CI36 store 之節點 id 含路徑字元 ⇒ 寫入類拒絕(節點檔不得落在節點夾之外)
//  CI37 時機鍵之存取器拋錯 ⇒ 固定之 invalid <名> 訊息(不帶原錯誤), 不動資料(2026-12-20)
//  CI38 staleMs / heartbeatStaleMs 之下界(0.5、1 照收)與接續判定之預設 2 小時(2026-12-20)
//  CI20 reclaimStale 之 opt 非一般物件 ⇒ 拒絕且認領不動
//  CI21 makeStore 之 claims 節非一般物件 ⇒ 拒絕
//  CI22 markerStale 之 opt 非一般物件 ⇒ 拒絕(有無標記皆拒)
//  CI23 policyDevCheck 之 opt / cfg.policyDev 節非一般物件 ⇒ 拒絕且請求不動
//  CI24 generationCheck 之 cfg.generation 節非一般物件 ⇒ 拒絕且標記不動
//  CI25 接手判定(lastRound / resumableRound)之 cfg.generation 節非一般物件 ⇒ 拒絕
//  CI26 withLock 之 opt 非一般物件 ⇒ 拒絕且不回收殘鎖、不建鎖夾、不執行臨界區
//  CI27 runJobs 之 opt 非一般物件 ⇒ reject 且不回收工作夾、不派工
//  CI28 cfg 之 claims / generation / policyDev / runner 節非一般物件 ⇒ createRsi 組裝期拒絕
//  CI07b acquireSlots 之 want / max / minWant 預設與下界;reclaimDeadSlots / slotsStatus 之下界;maxOfDir 之無記錄上限
//  CI41 runnerOpt() 之 slots:dir / max / timeoutMs(不帶 staleMs)
//  CI42 runJobs 之 slots.max(寫入共用紀錄之上限):給了而無效 ⇒ 三路徑(spawn、inProcess、空 job)皆 reject, 工作夾與槽位夾皆未建
//  CI43 cfg.budget.maxGlobalWorkers(經 runnerOpt() 成為 slots.max)與 cfg.budget 節本身:給了而無效 ⇒ createRsi 組裝期拒絕(不建狀態根)
//  CI44 cfg.budget 之有效值、null、未給照收;其他預算鍵無效仍取預設(行為保持)
//  起子程序或等持有者之案(CI27、CI03、CI04、CI06、CI07、CI09 系)置檔尾:快案先跑, --bail 可早停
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
//拒絕之固定訊息(逐字比對 ⇒ 亦證明不回顯給定之值)
let rejects = (name, kind) => ({ message: `invalid ${name}: must be a ${kind} number` })
//已結束之 pid(短命子程序;回驗已死)
let deadPid = () => {
    let s = spawnSync(process.execPath, ['-e', ''], { windowsHide: true })
    assert.ok(s.pid && !pidAlive(s.pid), '前提:pid 已死')
    return s.pid
}
//非負 / 正之有效數字以外之值(null / undefined 不在內:兩者 = 未給)
const BAD_NONNEG = ['abc', NaN, '', -1, true, false, Infinity, {}, [], '0x10']
const BAD_POSITIVE = [0, -1, '', 'abc', NaN, Infinity, true, {}, '0x10']
//代物件而非一般物件之值(null / undefined 不在內:兩者 = 未給;false / 0 / '' 亦非物件)
const NOT_PLAIN = [5, 86400000, 'r076', '', 0, false, true, Symbol('s'), [], new Map(), new Date(0)]
//已撤銷之 Proxy:任何讀取皆拋錯(訊息字串不得內插它)
let revoked = () => {
    let r = Proxy.revocable({}, {})
    r.revoke()
    return r.proxy
}
//帶鍵之非一般物件(函數 / 類別實例 / 陣列):按鍵讀取會取得值, 須一律拒絕(函數之 name 唯讀 ⇒ 以 defineProperties 設)
let withProps = (o, props) => Object.defineProperties(o, Object.fromEntries(Object.entries(props).map(([k, v]) => [k, { value: v, enumerable: true, configurable: true }])))
let carriers = (props) => [withProps(() => {}, props), withProps(new (class Opt {})(), props), withProps([], props)]
//整組壞值(帶 props 者置末)
let badObjs = (props) => [...NOT_PLAIN, revoked(), ...carriers(props)]
//拒絕(固定訊息、不回顯給定之值)且資料未動:先核 intact(修前紅之訊息即指出是被刪改而非僅沒拋), 再核訊息
let refuses = (fn, name, intact, label) => {
    let err = null
    try {
        fn()
    }
    catch (e) {
        err = e
    }
    if (intact) {
        assert.ok(intact(), `${label}:不得刪 / 改`)
    }
    assert.strictEqual(err && err.message, `invalid ${name}: must be a readable object`, label)
}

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

    it('CI01 reclaimJobDirs 之 days 給了而無效 ⇒ 拋固定訊息, 任何夾都不動;null / 未給 = 7', () => {
        for (let [i, days] of BAD_NONNEG.entries()) {
            let fdJobs = mkJobs(`ci01_${i}`)
            assert.throws(() => reclaimJobDirs(fdJobs, { days }), rejects('opt.days', 'non-negative'), `days=${String(days)}`)
            assert.deepStrictEqual([has(fdJobs, 'fresh'), has(fdJobs, 'old')], [true, true], `days=${String(days)}:不得刪`)
        }
        for (let [i, days] of [null, undefined].entries()) {
            let fdJobs = mkJobs(`ci01_nil_${i}`)
            reclaimJobDirs(fdJobs, { days })
            assert.deepStrictEqual([has(fdJobs, 'fresh'), has(fdJobs, 'old')], [true, false], `days=${days} ⇒ 預設 7`)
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
        for (let [i, v] of ['abc', 5, [1], true, revoked(), ...carriers({ days: 0 })].entries()) {
            let fdJobs = mkJobs(`ci02opt_${i}`)
            assert.throws(() => reclaimJobDirs(fdJobs, v), /invalid opt/, `#${i}`)
            assert.strictEqual(has(fdJobs, 'old'), true, `#${i}`)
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
        assert.deepStrictEqual(await run(1), { peak: 1, n: 10, nW: 1 }, 'workers=1 照用')
    })

    it('CI05b workers 無效 ⇒ 4(spawn):job 有結果', async () => {
        let jobs = [{ id: 'a', spec: P(1, 1) }]
        let r = await runJobs(jobs, { mode: 'spawn', evaluatorModule: TOY, workers: 'abc', tmpDir: path.join(t.dir, 'ci05b', 'tmp') })
        assert.strictEqual(r.results.get('a').ok, true, JSON.stringify(r.results.get('a')))
    })

    it('CI08 claims.staleMs / reclaimStale 之 opt.staleMs 給了而無效 ⇒ 拋固定訊息且認領不動;null = 2 小時(只影響無 pid 之舊認領)', () => {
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
        let good = makeStore({ paths, domain })
        let old = claimed(good, 3 * 3600000) //逾 2 小時:以預設回收者
        for (let v of [...BAD_NONNEG, -5000]) {
            assert.throws(() => makeStore({ paths, domain, claims: { staleMs: v } }), rejects('claims.staleMs', 'non-negative'), `claims.staleMs=${String(v)}`)
            assert.throws(() => good.reclaimStale({ staleMs: v }), rejects('opt.staleMs', 'non-negative'), `opt.staleMs=${String(v)}`)
            assert.strictEqual(good.getNode(old).status, STATUS.PLANNED, `staleMs=${String(v)}:認領不動`)
        }
        assert.ok(good.reclaimStale({ staleMs: null }).includes(old), 'opt.staleMs=null ⇒ 實例之值(預設 2 小時)')
        let sNull = makeStore({ paths, domain, claims: { staleMs: null } })
        let recent = claimed(sNull, 60000)
        let aged3 = claimed(sNull, 3 * 3600000)
        let got0 = sNull.reclaimStale()
        assert.ok(got0.includes(aged3), 'claims.staleMs=null ⇒ 2 小時:逾者回收')
        assert.ok(!got0.includes(recent), 'claims.staleMs=null ⇒ 2 小時:近期之認領不回收')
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

    it('CI10 heartbeatStaleMs 給了而無效 ⇒ 拋固定訊息(markerStale);null / 未給 = 2 小時', () => {
        let fd = dirs('ci10')
        fs.mkdirSync(fd, { recursive: true })
        let m = { pid: process.pid, roundDir: fd }
        let beat = (ms) => fs.writeFileSync(path.join(fd, HEARTBEAT_FILE), JSON.stringify({ pid: process.pid, beatAt: new Date(Date.now() - ms).toISOString() }))
        beat(3 * 3600000)
        for (let v of BAD_POSITIVE) {
            assert.throws(() => markerStale(m, null, { alive: () => true, heartbeatStaleMs: v }), rejects('opt.heartbeatStaleMs', 'positive'), `heartbeatStaleMs=${String(v)}`)
            assert.throws(() => markerStale(null, null, { heartbeatStaleMs: v }), rejects('opt.heartbeatStaleMs', 'positive'), `無標記亦拒 heartbeatStaleMs=${String(v)}`)
        }
        for (let v of [null, undefined]) {
            assert.ok(markerStale(m, null, { alive: () => true, heartbeatStaleMs: v }), `heartbeatStaleMs=${v}:停 3 小時者失效`)
        }
        beat(60000)
        for (let v of [null, undefined]) {
            assert.strictEqual(markerStale(m, null, { alive: () => true, heartbeatStaleMs: v }), null, `heartbeatStaleMs=${v}:1 分鐘前之心跳為存活`)
        }
        beat(3 * 3600000)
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
        let bad = mk('ci12a', { arms: 'abc', novelty: -1, global: null, workers: 0, rounds: 1.5 })
        assert.deepStrictEqual(_.pick(bad.budget, ['arms', 'novelty', 'global', 'workers', 'maxGlobalWorkers', 'rounds']), { arms: 8, novelty: 2, global: 0, workers: 4, maxGlobalWorkers: 8, rounds: 5 })
        //maxGlobalWorkers 寫入共用紀錄 ⇒ 不在「無效 ⇒ 預設」之列(CI43)
        assert.throws(() => mk('ci12n', { arms: 3, maxGlobalWorkers: NaN }), { message: 'createRsi: invalid cfg.budget.maxGlobalWorkers: must be a positive integer' })
        let undef = mk('ci12b', { arms: undefined, novelty: undefined })
        assert.deepStrictEqual(_.pick(undef.budget, ['arms', 'novelty']), { arms: 8, novelty: 2 })
        let str = mk('ci12c', { arms: '3', novelty: '0', workers: '2', maxGlobalWorkers: '3', extra: 'keep' })
        assert.deepStrictEqual(_.pick(str.budget, ['arms', 'novelty', 'workers', 'maxGlobalWorkers', 'extra']), { arms: 3, novelty: 0, workers: 2, maxGlobalWorkers: 3, extra: 'keep' })
        //下限本身為有效值(行程數類 1、臂數類 0)
        let min = mk('ci12e', { arms: 0, novelty: 0, global: 0, rounds: 0, workers: 1, maxGlobalWorkers: 1 })
        assert.deepStrictEqual(_.pick(min.budget, ['arms', 'novelty', 'global', 'rounds', 'workers', 'maxGlobalWorkers']), { arms: 0, novelty: 0, global: 0, rounds: 0, workers: 1, maxGlobalWorkers: 1 })
        //optNum 之預設匯出 = 具名匯出(本套件之模組慣例;只供模組間使用之 checkBools 不入, 形狀不變)
        assert.deepStrictEqual(Object.keys(optNum).sort(), ['budgetOf', 'isPathStr', 'readerOf', 'strictChildPath', 'strictPathOr'])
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

    it('CI14 generation.escalateRounds 無效 ⇒ 預設;ttlMs / heartbeatStaleMs 給了而無效 ⇒ 拋固定訊息且既有之標記不動', async () => {
        let mk = async (name, generation) => {
            let rsi = createRsi({ root: dirs(name), domain: toy.makeDomain(), budget: { arms: 2, novelty: 1 }, generation }).init()
            let ex = await rsi.explore({})
            return { rsi, ex }
        }
        let debt = { need: 2, got: 0, debt: 2 }
        {
            let { rsi, ex } = await mk('ci14a', { ttlMs: null })
            let g1 = generationCheck(rsi, ex.fd, { debt })
            assert.ok(g1 && g1.fp, '首次寫出')
            assert.strictEqual(generationCheck(rsi, ex.fd, { debt }).fp, null, 'ttlMs=null ⇒ 24 小時:有效期內不重寫')
            //標記撥成 48 小時前(逾預設之 24 小時)⇒ 有效值下會被接手改寫;無效值須拒絕而不改
            let m = JSON.parse(fs.readFileSync(rsi.paths.genRequest, 'utf8'))
            fs.writeFileSync(rsi.paths.genRequest, JSON.stringify({ ...m, at: new Date(Date.now() - 48 * 3600000).toISOString() }))
            let before = fs.readFileSync(rsi.paths.genRequest, 'utf8')
            for (let v of BAD_NONNEG) {
                rsi.cfg.generation = { ttlMs: v }
                assert.throws(() => generationCheck(rsi, ex.fd, { debt }), rejects('cfg.generation.ttlMs', 'non-negative'), `ttlMs=${String(v)}`)
                assert.strictEqual(fs.readFileSync(rsi.paths.genRequest, 'utf8'), before, `ttlMs=${String(v)}:標記不動`)
            }
            rsi.cfg.generation = { ttlMs: null }
            assert.ok(generationCheck(rsi, ex.fd, { debt }).fp, 'ttlMs=null ⇒ 48 小時前之標記已過期而接手(上列之拒絕確實擋住了改寫)')
        }
        for (let [i, v] of [null, '', 'abc', -1].entries()) {
            let { rsi, ex } = await mk(`ci14b_${i}`, { escalateRounds: v })
            let g = generationCheck(rsi, ex.fd, { debt, sums: [{ noveltyDebt: 1 }] })
            assert.ok(g, `escalateRounds=${String(v)}`)
            let g2 = generationCheck(rsi, ex.fd, { debt, sums: [{ noveltyDebt: 1 }] })
            assert.strictEqual(g2.escalateRounds, 3, `escalateRounds=${String(v)} ⇒ 3`)
            assert.strictEqual(g2.escalate, false)
        }
        //cfg.generation.heartbeatStaleMs:有效值照用(5 秒前之心跳於 1000 ms 門檻為失效 ⇒ 接手);null ⇒ 2 小時(不接手);無效 ⇒ 拋錯且標記不動
        for (let [i, v, replaced] of [[0, 1000, true], [1, null, false]]) {
            let { rsi, ex } = await mk(`ci14c_${i}`, { heartbeatStaleMs: v, ttlMs: 1e12 })
            let fdOpen = path.join(path.dirname(ex.fd), 'open_round')
            fs.mkdirSync(fdOpen, { recursive: true })
            assert.ok(generationCheck(rsi, fdOpen, { debt }).fp, '前提:標記由未完成之輪寫出')
            fs.writeFileSync(path.join(fdOpen, HEARTBEAT_FILE), JSON.stringify({ pid: process.pid, beatAt: new Date(Date.now() - 5000).toISOString() }))
            let g = generationCheck(rsi, ex.fd, { debt })
            assert.strictEqual(!!g.fp, replaced, `heartbeatStaleMs=${v}`)
        }
        {
            let { rsi, ex } = await mk('ci14d', { ttlMs: 1e12 })
            let fdOpen = path.join(path.dirname(ex.fd), 'open_round')
            fs.mkdirSync(fdOpen, { recursive: true })
            assert.ok(generationCheck(rsi, fdOpen, { debt }).fp, '前提:標記由未完成之輪寫出')
            //心跳停 3 小時(逾預設之 2 小時)⇒ 有效值下會被接手改寫;無效值須拒絕而不改
            fs.writeFileSync(path.join(fdOpen, HEARTBEAT_FILE), JSON.stringify({ pid: process.pid, beatAt: new Date(Date.now() - 3 * 3600000).toISOString() }))
            let before = fs.readFileSync(rsi.paths.genRequest, 'utf8')
            for (let v of BAD_POSITIVE) {
                rsi.cfg.generation = { ttlMs: 1e12, heartbeatStaleMs: v }
                assert.throws(() => generationCheck(rsi, ex.fd, { debt }), rejects('cfg.generation.heartbeatStaleMs', 'positive'), `heartbeatStaleMs=${String(v)}`)
                assert.strictEqual(fs.readFileSync(rsi.paths.genRequest, 'utf8'), before, `heartbeatStaleMs=${String(v)}:標記不動`)
            }
            //無欠額(generationCheck 早退回 null)時亦拒:拒絕不隨資料之狀態而異
            assert.throws(() => generationCheck(rsi, ex.fd, { debt: { debt: 0, need: 0 } }), rejects('cfg.generation.heartbeatStaleMs', 'positive'))
            rsi.cfg.generation = { ttlMs: 1e12, heartbeatStaleMs: null }
            assert.ok(generationCheck(rsi, ex.fd, { debt }).fp, 'heartbeatStaleMs=null ⇒ 2 小時:停 3 小時之標記已失效而接手')
        }
    })

    it('CI14b policyDev.minRounds 無效 ⇒ 預設;ttlMs 給了而無效 ⇒ 拋固定訊息且既有之請求不動', async () => {
        let rsi = createRsi({ root: dirs('ci14e'), domain: toy.makeDomain(), budget: { arms: 2, novelty: 1 } }).init()
        let ex = await rsi.explore({})
        let sums = [{ at: new Date().toISOString(), ladderGe1: 1, nExecuted: 1 }]
        for (let v of [null, '', 'abc', -1]) {
            assert.strictEqual(policyDevCheck(rsi, ex.fd, sums, { minRounds: v }), null, `minRounds=${String(v)} ⇒ 3(僅 1 輪不觸發)`)
        }
        let fp = policyDevCheck(rsi, ex.fd, sums, { minRounds: 1 })
        assert.ok(fp, '前提:寫出開發請求')
        let setAt = (hours) => {
            let m = JSON.parse(fs.readFileSync(rsi.paths.devRequest, 'utf8'))
            fs.writeFileSync(rsi.paths.devRequest, JSON.stringify({ ...m, at: new Date(Date.now() - hours * 3600000).toISOString() }))
            return fs.readFileSync(rsi.paths.devRequest, 'utf8')
        }
        //預設 ttlMs = 24 小時:23.5 小時前之請求仍有效
        setAt(23.5)
        assert.strictEqual(policyDevCheck(rsi, ex.fd, sums, { minRounds: 1, ttlMs: null }), null, '預設 24 小時')
        //48 小時前之請求:有效值下會被改寫;無效值須拒絕而不改(未達觸發條件者亦拒)
        let before = setAt(48)
        for (let v of BAD_NONNEG) {
            assert.throws(() => policyDevCheck(rsi, ex.fd, sums, { minRounds: 1, ttlMs: v }), rejects('opt.ttlMs', 'non-negative'), `opt.ttlMs=${String(v)}`)
            assert.throws(() => policyDevCheck(rsi, ex.fd, sums, { minRounds: 3, ttlMs: v }), rejects('opt.ttlMs', 'non-negative'), `未觸發亦拒 opt.ttlMs=${String(v)}`)
            rsi.cfg.policyDev = { ttlMs: v }
            assert.throws(() => policyDevCheck(rsi, ex.fd, sums, { minRounds: 1 }), rejects('cfg.policyDev.ttlMs', 'non-negative'), `cfg.policyDev.ttlMs=${String(v)}`)
            delete rsi.cfg.policyDev
            assert.strictEqual(fs.readFileSync(rsi.paths.devRequest, 'utf8'), before, `ttlMs=${String(v)}:請求不動`)
        }
        assert.ok(policyDevCheck(rsi, ex.fd, sums, { minRounds: 1, ttlMs: null }), 'ttlMs=null ⇒ 24 小時:48 小時前之請求已過期而改寫(上列之拒絕確實擋住了改寫)')
        //cfg.policyDev 之值照用(不經 opt)
        let r2 = createRsi({ root: dirs('ci14f'), domain: toy.makeDomain(), budget: { arms: 2, novelty: 1 }, policyDev: { minRounds: 1 } }).init()
        let ex2 = await r2.explore({})
        assert.ok(policyDevCheck(r2, ex2.fd, sums), 'cfg.policyDev.minRounds = 1 ⇒ 寫出開發請求')
    })

    it('CI17 決定刪除時機之 cfg 鍵給了而無效 ⇒ createRsi 組裝期拒絕(不建狀態根);null / 未給 / 有效值照收', () => {
        let domain = toy.makeDomain()
        let rows = [['claims', 'staleMs', 'non-negative', BAD_NONNEG], ['generation', 'ttlMs', 'non-negative', BAD_NONNEG], ['generation', 'heartbeatStaleMs', 'positive', BAD_POSITIVE], ['policyDev', 'ttlMs', 'non-negative', BAD_NONNEG], ['runner', 'reclaimDays', 'valid', ['abc', NaN, '', true, Infinity, {}, '0x5']]]
        let n = 0
        for (let [sec, key, kind, bads] of rows) {
            for (let v of bads) {
                let root = dirs(`ci17_${n++}`)
                assert.throws(() => createRsi({ root, domain, [sec]: { [key]: v } }), { message: `createRsi: invalid cfg.${sec}.${key}: must be a ${kind} number` }, `cfg.${sec}.${key}=${String(v)}`)
                assert.strictEqual(fs.existsSync(root), false, `cfg.${sec}.${key}=${String(v)}:拒絕先於建立狀態根`)
                //checkCfg(createRsi 據以拒絕)列為 fatal
                assert.deepStrictEqual(checkCfg({ [sec]: { [key]: v } }).notes.map((x) => [x.key, x.fatal]), [[`cfg.${sec}.${key}`, true]])
            }
            for (let v of [null, undefined, '5', 5, ...(kind === 'positive' ? [] : [0]), ...(kind === 'valid' ? [-1] : [])]) {
                assert.ok(createRsi({ root: dirs(`ci17_ok_${n++}`), domain, [sec]: { [key]: v } }), `cfg.${sec}.${key}=${String(v)}`)
                assert.deepStrictEqual(checkCfg({ [sec]: { [key]: v } }).notes, [], `cfg.${sec}.${key}=${String(v)}`)
            }
        }
        //多個鍵同時無效:一併列出
        assert.throws(() => createRsi({ root: dirs('ci17_multi'), domain, claims: { staleMs: -1 }, runner: { reclaimDays: 'x' } }), { message: 'createRsi: invalid cfg.claims.staleMs: must be a non-negative number\ncreateRsi: invalid cfg.runner.reclaimDays: must be a valid number' })
    })

    it('CI18 生成標記與策略請求:未給 = 恰 24 小時即過期;escalateRounds 有效值照用;policyDev.minRounds 未給 = 3', async () => {
        let day = 86400000
        //將標記之 at 設為「現在」前 age 毫秒, 固定 Date.now 後呼叫 fn(邊界以毫秒判)
        let atAge = (fp, age, fn) => {
            let real = Date.now
            let T = real()
            let m = JSON.parse(fs.readFileSync(fp, 'utf8'))
            fs.writeFileSync(fp, JSON.stringify({ ...m, at: new Date(T - age).toISOString() }))
            Date.now = () => T
            try {
                return fn()
            }
            finally {
                Date.now = real
            }
        }
        let debt = { need: 2, got: 0, debt: 2 }
        let mk = async (name, cfg) => {
            let rsi = createRsi({ root: dirs(name), domain: toy.makeDomain(), budget: { arms: 2, novelty: 1 }, ...cfg }).init()
            let ex = await rsi.explore({})
            return { rsi, ex }
        }
        {
            let { rsi, ex } = await mk('ci18a', { generation: { escalateRounds: 2 } })
            let fdOpen = path.join(path.dirname(ex.fd), 'open_round')
            fs.mkdirSync(fdOpen, { recursive: true })
            assert.ok(generationCheck(rsi, fdOpen, { debt }).fp, '前提:標記由未完成之輪寫出')
            let g1 = atAge(rsi.paths.genRequest, day - 1, () => generationCheck(rsi, ex.fd, { debt, sums: [{ noveltyDebt: 1 }] }))
            assert.strictEqual(g1.fp, null, '差 1 ms 未滿 24 小時 ⇒ 標記有效, 不改寫')
            assert.deepStrictEqual([g1.escalateRounds, g1.escalate], [2, true], 'cfg.generation.escalateRounds = 2 照用')
            assert.ok(atAge(rsi.paths.genRequest, day, () => generationCheck(rsi, ex.fd, { debt })).fp, '恰 24 小時 ⇒ 過期而接手')
        }
        {
            let { rsi, ex } = await mk('ci18b', {})
            let sumsN = (n) => Array.from({ length: n }, () => ({ at: new Date().toISOString(), ladderGe1: 1, nExecuted: 1 }))
            assert.strictEqual(policyDevCheck(rsi, ex.fd, sumsN(2)), null, '未給 minRounds ⇒ 3:2 輪不觸發')
            assert.ok(policyDevCheck(rsi, ex.fd, sumsN(3)), '未給 minRounds ⇒ 3:3 輪即觸發')
            assert.strictEqual(atAge(rsi.paths.devRequest, day - 1, () => policyDevCheck(rsi, ex.fd, sumsN(3))), null, '差 1 ms 未滿 24 小時 ⇒ 請求有效, 不改寫')
            assert.ok(atAge(rsi.paths.devRequest, day, () => policyDevCheck(rsi, ex.fd, sumsN(3))), '恰 24 小時 ⇒ 過期而改寫')
        }
    })

    it('CI19 clearGenRequest 之第二參數非一般物件 ⇒ 拒絕, 標記與殘鎖不動;只有 null / 未給 = 清除任何標記', () => {
        let rsi = createRsi({ root: dirs('ci19'), domain: toy.makeDomain() }).init()
        let fp = rsi.paths.genRequest
        let put = () => fs.writeFileSync(fp, JSON.stringify({ at: new Date().toISOString(), round: 'r001' }))
        put()
        //拒絕先於取鎖:死持有者之殘鎖於拒絕時不得被回收
        let fdLock = path.join(rsi.paths.policies, '.lock_policies')
        let dead = deadPid()
        fs.mkdirSync(fdLock, { recursive: true })
        fs.writeFileSync(path.join(fdLock, 'owner'), `${dead} ${new Date().toISOString()} tok`)
        let intact = () => fs.existsSync(fp) && fs.readFileSync(path.join(fdLock, 'owner'), 'utf8').startsWith(`${dead} `)
        //字串代 { round }:原無條件刪除標記
        refuses(() => clearGenRequest(rsi, 'r076'), 'opt', intact, 'clearGenRequest(rsi, \'r076\')')
        for (let [i, v] of badObjs({ round: 'r001' }).entries()) {
            refuses(() => rsi.clearGenRequest(v), 'opt', intact, `rsi #${i}`)
            refuses(() => clearGenRequest(rsi, v), 'opt', intact, `直呼 #${i}`)
        }
        fs.rmSync(fdLock, { recursive: true, force: true })
        for (let [i, call] of [() => rsi.clearGenRequest(), () => rsi.clearGenRequest(null), () => rsi.clearGenRequest(undefined), () => clearGenRequest(rsi), () => clearGenRequest(rsi, null), () => clearGenRequest(rsi, undefined)].entries()) {
            put()
            assert.strictEqual(call().cleared, true, `#${i}`)
            assert.strictEqual(fs.existsSync(fp), false, `#${i}`)
        }
        put()
        assert.strictEqual(rsi.clearGenRequest({ round: 'r099' }).cleared, false, '他輪之 round 不刪')
        assert.strictEqual(rsi.clearGenRequest(Object.assign(Object.create(null), { round: 'r001' })).cleared, true, '無原型之物件照讀')
    })

    it('CI29 clearGenRequest 之選擇物件:含 round / seen 以外之鍵 ⇒ 拒絕;所選皆未給 ⇒ 不刪;只選者照刪', () => {
        let rsi = createRsi({ root: dirs('ci29'), domain: toy.makeDomain() }).init()
        let fp = rsi.paths.genRequest
        let marker = { at: new Date().toISOString(), round: 'r001' }
        let put = () => fs.writeFileSync(fp, JSON.stringify(marker))
        put()
        //拒絕與「未指定」皆先於取鎖:死持有者之殘鎖不得被回收
        let fdLock = path.join(rsi.paths.policies, '.lock_policies')
        let dead = deadPid()
        fs.mkdirSync(fdLock, { recursive: true })
        fs.writeFileSync(path.join(fdLock, 'owner'), `${dead} ${new Date().toISOString()} tok`)
        let intact = () => fs.existsSync(fp) && fs.readFileSync(path.join(fdLock, 'owner'), 'utf8').startsWith(`${dead} `)
        //拼錯 / 多出之鍵(原:讀不到 round / seen ⇒ 無條件刪)
        //  訊息指名第一個未宣告之鍵(限識別字形而不逾 32 字元;其餘只列可用之鍵, 不回顯所給)
        let must = 'invalid opt: must only have keys round, seen'
        let unknown = [
            [{ Round: 'r076' }, ' (unknown key: Round)'], [{ round: 'r001', Round: 'x' }, ' (unknown key: Round)'], [{ roundName: 'r001' }, ' (unknown key: roundName)'], [{ Seen: marker }, ' (unknown key: Seen)'],
            [{ seen: marker, extra: 1 }, ' (unknown key: extra)'], [{ round: undefined, rounds: 'r001' }, ' (unknown key: rounds)'], [Object.assign(Object.create(null), { Round: 'r001' }), ' (unknown key: Round)'],
            [{ 'some/file.txt': 1 }, ''], [{ [`k${'x'.repeat(32)}`]: 1 }, ''],
        ]
        for (let [i, [v, tail]] of unknown.entries()) {
            for (let call of [() => rsi.clearGenRequest(v), () => clearGenRequest(rsi, v)]) {
                let err = null
                try {
                    call()
                }
                catch (e) {
                    err = e
                }
                assert.ok(intact(), `#${i}:不得刪 / 改`)
                assert.strictEqual(err && err.message, `${must}${tail}`, `#${i}`)
            }
        }
        //白名單內之鍵而所選皆未給(原:{ round: undefined } / {} ⇒ 無條件刪)
        let none = [{}, { round: undefined }, { round: null }, { seen: undefined }, { seen: null }, { round: undefined, seen: undefined }, { round: null, seen: null }, Object.create(null)]
        for (let [i, v] of none.entries()) {
            for (let call of [() => rsi.clearGenRequest(v), () => clearGenRequest(rsi, v)]) {
                let r = call()
                assert.ok(intact(), `#${i}:不得刪 / 改`)
                assert.strictEqual(r.cleared, false, `#${i}`)
                assert.match(r.why, /未指定刪除對象/, `#${i}`)
                assert.strictEqual(r.marker.round, 'r001', `#${i}:仍回現有之標記`)
            }
        }
        //所選皆未給時, 讀不到之標記檔亦不清(原:視為無標記而刪檔)
        fs.writeFileSync(fp, '不是 JSON')
        assert.strictEqual(rsi.clearGenRequest({ round: undefined }).cleared, false)
        assert.strictEqual(fs.existsSync(fp), true, '未指定對象 ⇒ 任何檔都不動')
        fs.rmSync(fdLock, { recursive: true, force: true })
        //只選者:explore 之形 { round, seen } 照舊;seen 單獨照舊
        put()
        assert.strictEqual(rsi.clearGenRequest({ round: 'r001', seen: null }).cleared, true, 'round 命中')
        put()
        assert.strictEqual(rsi.clearGenRequest({ round: undefined, seen: marker }).cleared, true, '與 seen 同一份')
        put()
        assert.strictEqual(rsi.clearGenRequest({ round: 'r002', seen: null }).cleared, false)
        assert.strictEqual(fs.existsSync(fp), true)
    })
    it('CI29b clearGenRequest 之 opt 可帶 debug、funLog:只給這兩鍵 ⇒ 視為未指定對象而不刪;與 round 併給 ⇒ 照 round 判', () => {
        let rsi = createRsi({ root: dirs('ci29b'), domain: toy.makeDomain() }).init()
        let fp = rsi.paths.genRequest
        let put = () => fs.writeFileSync(fp, JSON.stringify({ at: new Date().toISOString(), round: 'r001' }))
        put()
        for (let v of [{ debug: true }, { funLog: () => {} }, { debug: true, funLog: () => {} }]) {
            for (let call of [() => rsi.clearGenRequest(v), () => clearGenRequest(rsi, v)]) {
                let r = call()
                assert.deepStrictEqual([r.cleared, r.marker.round], [false, 'r001'])
                assert.match(r.why, /未指定刪除對象/)
                assert.strictEqual(fs.existsSync(fp), true)
            }
        }
        assert.strictEqual(clearGenRequest(rsi, { round: 'r002', debug: true }).cleared, false)
        assert.strictEqual(fs.existsSync(fp), true)
        assert.strictEqual(clearGenRequest(rsi, { round: 'r001', debug: true }).cleared, true)
        assert.strictEqual(fs.existsSync(fp), false)
    })

    it('CI20 reclaimStale 之 opt 非一般物件 ⇒ 拒絕且認領不動;null / 未給 = 實例值', () => {
        let paths = makePaths(dirs('ci20'))
        paths.ensure()
        let store = makeStore({ paths, domain: toy.makeDomain() })
        let n = 0
        let claimed = (ageMs) => {
            let id = `c${n++}`
            store.claimNodes([{ id, spec: P(n, n) }], { round: 1, by: 'me' })
            let node = store.getNode(id)
            node.claim.pid = null; node.claim.at = new Date(Date.now() - ageMs).toISOString()
            store.putNode(node)
            return id
        }
        let old = claimed(3 * 3600000)
        for (let [i, v] of badObjs({ staleMs: 0 }).entries()) {
            refuses(() => store.reclaimStale(v), 'opt', () => store.getNode(old).status === STATUS.PLANNED, `#${i}`)
        }
        assert.ok(store.reclaimStale(null).includes(old), 'null ⇒ 實例值(2 小時)')
        let o2 = claimed(3 * 3600000)
        assert.ok(store.reclaimStale().includes(o2), '未給 ⇒ 實例值')
        let o3 = claimed(5000)
        assert.ok(store.reclaimStale(Object.assign(Object.create(null), { staleMs: 0 })).includes(o3), '無原型之物件照讀')
    })

    it('CI21 makeStore 之 claims 節非一般物件 ⇒ 拒絕;null / 未給 / {} = 2 小時', () => {
        let paths = makePaths(dirs('ci21'))
        paths.ensure()
        let domain = toy.makeDomain()
        for (let [i, v] of badObjs({ staleMs: 0 }).entries()) {
            refuses(() => makeStore({ paths, domain, claims: v }), 'claims', null, `#${i}`)
        }
        for (let [i, v] of [null, undefined, {}].entries()) {
            let store = makeStore({ paths, domain, claims: v })
            let id = `ok${i}`
            store.claimNodes([{ id, spec: P(i, 0) }], { round: 1, by: 'me' })
            let node = store.getNode(id)
            node.claim.pid = null; node.claim.at = new Date(Date.now() - 3 * 3600000).toISOString()
            store.putNode(node)
            assert.ok(store.reclaimStale().includes(id), `#${i} ⇒ 2 小時:逾者回收`)
        }
    })

    it('CI22 markerStale 之 opt 非一般物件 ⇒ 拒絕(有無標記皆拒);null / 未給 = 預設', () => {
        let fd = dirs('ci22')
        fs.mkdirSync(fd, { recursive: true })
        let m = { pid: process.pid, roundDir: fd }
        fs.writeFileSync(path.join(fd, HEARTBEAT_FILE), JSON.stringify({ pid: process.pid, beatAt: new Date(Date.now() - 3 * 3600000).toISOString() }))
        for (let [i, v] of badObjs({ alive: () => true }).entries()) {
            refuses(() => markerStale(m, null, v), 'opt', null, `#${i}`)
            refuses(() => markerStale(null, null, v), 'opt', null, `無標記 #${i}`)
        }
        for (let [i, v] of [null, undefined, {}, Object.create(null)].entries()) {
            assert.ok(markerStale(m, null, v), `#${i} ⇒ 預設 2 小時:停 3 小時者失效`)
        }
    })

    it('CI23 policyDevCheck 之 opt 與 cfg.policyDev 節非一般物件 ⇒ 拒絕且既有請求不動', async () => {
        let rsi = createRsi({ root: dirs('ci23'), domain: toy.makeDomain(), budget: { arms: 2, novelty: 1 }, policyDev: { minRounds: 1 } }).init()
        let ex = await rsi.explore({})
        let sums = Array.from({ length: 3 }, () => ({ at: new Date().toISOString(), ladderGe1: 1, nExecuted: 1 }))
        assert.ok(policyDevCheck(rsi, ex.fd, sums), '前提:寫出開發請求')
        //48 小時前之請求:有效值下會被改寫
        let m = JSON.parse(fs.readFileSync(rsi.paths.devRequest, 'utf8'))
        fs.writeFileSync(rsi.paths.devRequest, JSON.stringify({ ...m, at: new Date(Date.now() - 48 * 3600000).toISOString() }))
        let before = fs.readFileSync(rsi.paths.devRequest, 'utf8')
        let intact = () => fs.readFileSync(rsi.paths.devRequest, 'utf8') === before
        for (let [i, v] of badObjs({ minRounds: 1 }).entries()) {
            refuses(() => policyDevCheck(rsi, ex.fd, sums, v), 'opt', intact, `直呼 #${i}`)
            refuses(() => rsi.policyDevCheck(ex.fd, sums, v), 'opt', intact, `rsi #${i}`)
        }
        for (let [i, v] of badObjs({ minRounds: 1 }).entries()) {
            rsi.cfg.policyDev = v
            refuses(() => policyDevCheck(rsi, ex.fd, sums), 'cfg.policyDev', intact, `cfg.policyDev #${i}`)
            refuses(() => policyDevCheck(rsi, ex.fd, sums, { minRounds: 1 }), 'cfg.policyDev', intact, `cfg.policyDev(給 opt)#${i}`)
        }
        rsi.cfg.policyDev = 5
        refuses(() => policyDevCheck(rsi, ex.fd, []), 'cfg.policyDev', intact, '未達觸發條件亦拒')
        rsi.cfg.policyDev = null
        assert.ok(policyDevCheck(rsi, ex.fd, sums, null), 'null ⇒ 預設 24 小時:48 小時前之請求已過期而改寫(上列之拒絕確實擋住了改寫)')
    })

    it('CI24 generationCheck 之 cfg.generation 節非一般物件 ⇒ 拒絕且既有標記不動', async () => {
        let rsi = createRsi({ root: dirs('ci24'), domain: toy.makeDomain(), budget: { arms: 2, novelty: 1 } }).init()
        let ex = await rsi.explore({})
        let debt = { need: 2, got: 0, debt: 2 }
        assert.ok(generationCheck(rsi, ex.fd, { debt }).fp, '前提:首次寫出')
        let m = JSON.parse(fs.readFileSync(rsi.paths.genRequest, 'utf8'))
        fs.writeFileSync(rsi.paths.genRequest, JSON.stringify({ ...m, at: new Date(Date.now() - 48 * 3600000).toISOString() }))
        let before = fs.readFileSync(rsi.paths.genRequest, 'utf8')
        let intact = () => fs.readFileSync(rsi.paths.genRequest, 'utf8') === before
        for (let [i, v] of badObjs({ ttlMs: 0 }).entries()) {
            rsi.cfg.generation = v
            refuses(() => generationCheck(rsi, ex.fd, { debt }), 'cfg.generation', intact, `#${i}`)
        }
        rsi.cfg.generation = 5
        refuses(() => generationCheck(rsi, ex.fd, { debt: { debt: 0, need: 0 } }), 'cfg.generation', intact, '無欠額亦拒')
        rsi.cfg.generation = null
        assert.ok(generationCheck(rsi, ex.fd, { debt }).fp, 'null ⇒ 預設 24 小時:48 小時前之標記已過期而接手(上列之拒絕確實擋住了改寫)')
    })

    it('CI25 接手判定之 cfg.generation 節非一般物件 ⇒ lastRound / resumableRound 拒絕;null = 預設', () => {
        let rsi = createRsi({ root: dirs('ci25'), domain: toy.makeDomain(), resume: true }).init()
        let fd = path.join(rsi.paths.rounds, 'r001')
        fs.mkdirSync(fd, { recursive: true })
        fs.writeFileSync(path.join(fd, 'plan.json'), JSON.stringify({ resumable: { v: 1 }, items: [] }))
        assert.strictEqual(rsi.lastRound().why, 'empty', '前提:開著之輪, 進到心跳判定之後')
        for (let [i, v] of badObjs({ heartbeatStaleMs: 1 }).entries()) {
            rsi.cfg.generation = v
            refuses(() => rsi.lastRound(), 'cfg.generation', null, `lastRound #${i}`)
            refuses(() => rsi.resumableRound(), 'cfg.generation', null, `resumableRound #${i}`)
        }
        rsi.cfg.generation = null
        assert.strictEqual(rsi.lastRound().why, 'empty')
    })

    it('CI26 withLock 之 opt 非一般物件 ⇒ 拒絕, 不回收殘鎖、不建鎖夾、不執行臨界區;null / 未給 = 缺 dir', () => {
        let dir = dirs('ci26')
        let fd = path.join(dir, '.lock_tree')
        let dead = deadPid()
        fs.mkdirSync(fd, { recursive: true })
        fs.writeFileSync(path.join(fd, 'owner'), `${dead} ${new Date().toISOString()} tok`)
        let ran = false
        let act = () => {
            ran = true
        }
        let intact = () => !ran && fs.readFileSync(path.join(fd, 'owner'), 'utf8').startsWith(`${dead} `)
        for (let [i, v] of badObjs({ dir, name: 'tree', staleMs: 1 }).entries()) {
            refuses(() => withLock(act, v), 'opt', intact, `#${i}`)
        }
        for (let v of [null, undefined]) {
            assert.throws(() => withLock(act, v), { message: 'withLock: 缺 dir' }, `${v} ⇒ 未給`)
        }
        assert.strictEqual(withLock(() => 7, Object.assign(Object.create(null), { dir: dirs('ci26ok') })), 7, '無原型之物件照讀')
        let fdOk = dirs('ci26name')
        assert.strictEqual(withLock(() => fs.existsSync(path.join(fdOk, '.lock_tree')), { dir: fdOk }), true, '未給 name ⇒ 鎖名 tree')
    })

    it('CI28 cfg 之 claims / generation / policyDev / runner 節非一般物件 ⇒ createRsi 組裝期拒絕(不建狀態根);null / 未給 / 一般物件照收', () => {
        let domain = toy.makeDomain()
        let n = 0
        for (let sec of ['claims', 'generation', 'policyDev', 'runner']) {
            for (let [i, v] of badObjs({ staleMs: 0, ttlMs: 0, reclaimDays: 0 }).entries()) {
                let root = dirs(`ci28_${n++}`)
                assert.throws(() => createRsi({ root, domain, [sec]: v }), { message: `createRsi: invalid cfg.${sec}: must be a readable object` }, `${sec} #${i}`)
                assert.strictEqual(fs.existsSync(root), false, `${sec} #${i}:拒絕先於建立狀態根`)
                assert.deepStrictEqual(checkCfg({ [sec]: v }).notes.map((x) => [x.key, x.fatal]), [[`cfg.${sec}`, true]], `${sec} #${i}`)
            }
            for (let v of [null, undefined, {}, Object.create(null)]) {
                assert.ok(createRsi({ root: dirs(`ci28_ok_${n++}`), domain, [sec]: v }), `${sec}=${v === null ? 'null' : typeof v}`)
                assert.deepStrictEqual(checkCfg({ [sec]: v }).notes, [])
            }
        }
        assert.throws(() => createRsi({ root: dirs('ci28_multi'), domain, claims: 5, runner: 'x' }), { message: 'createRsi: invalid cfg.claims: must be a readable object\ncreateRsi: invalid cfg.runner: must be a readable object' })
        //節本身之問題先列, 他節之鍵之問題其後列(節有問題者不逐鍵判)
        assert.throws(() => createRsi({ root: dirs('ci28_order'), domain, claims: { staleMs: -1 }, runner: 'x' }), { message: 'createRsi: invalid cfg.runner: must be a readable object\ncreateRsi: invalid cfg.claims.staleMs: must be a non-negative number' })
        //組裝後改成非一般物件:runnerOpt(explore 取 reclaimDays / keepDir 之處)亦拒
        let rsi = createRsi({ root: dirs('ci28_rt'), domain })
        for (let [i, v] of badObjs({ keepDir: false, reclaimDays: 0 }).entries()) {
            rsi.cfg.runner = v
            refuses(() => rsi.runnerOpt(), 'cfg.runner', null, `runnerOpt #${i}`)
        }
        rsi.cfg.runner = null
        assert.strictEqual(rsi.runnerOpt().keepDir, true, 'null ⇒ 未給:保留工作夾')
    })

    it('CI37 決定刪除 / 回收時機之鍵以讀取即拋錯之存取器給入 ⇒ 該鍵之固定訊息(不帶原錯誤), 任何夾、鎖、認領、標記不動', async () => {
        let thrower = (k, base = {}) => Object.defineProperty(base, k, { enumerable: true, get() { throw new Error('SECRET-FROM-GETTER') } })
        let a = mkJobs('ci37_jobs')
        assert.throws(() => reclaimJobDirs(a, thrower('days')), rejects('opt.days', 'non-negative'))
        assert.deepStrictEqual([has(a, 'fresh'), has(a, 'old')], [true, true])
        //withLock:死持有者之殘鎖於拒絕時不得被回收
        let dir = dirs('ci37_lock')
        let fdLock = path.join(dir, '.lock_tree')
        let dead = deadPid()
        fs.mkdirSync(fdLock, { recursive: true })
        fs.writeFileSync(path.join(fdLock, 'owner'), `${dead} ${new Date().toISOString()} tok`)
        assert.throws(() => withLock(() => 1, thrower('staleMs', { dir })), rejects('opt.staleMs', 'positive'))
        assert.ok(fs.readFileSync(path.join(fdLock, 'owner'), 'utf8').startsWith(`${dead} `), '殘鎖不動')
        assert.throws(() => markerStale({ pid: process.pid, roundDir: dir }, null, thrower('heartbeatStaleMs')), rejects('opt.heartbeatStaleMs', 'positive'))
        //認領
        let paths = makePaths(dirs('ci37_tree'))
        paths.ensure()
        let store = makeStore({ paths, domain: toy.makeDomain() })
        store.claimNodes([{ id: 'n1', spec: P(1, 1) }], { round: 1, by: 'me' })
        let node = store.getNode('n1')
        node.claim.pid = null; node.claim.at = new Date(Date.now() - 3 * 3600000).toISOString()
        store.putNode(node)
        assert.throws(() => store.reclaimStale(thrower('staleMs')), rejects('opt.staleMs', 'non-negative'))
        assert.throws(() => makeStore({ paths, domain: toy.makeDomain(), claims: thrower('staleMs') }), rejects('claims.staleMs', 'non-negative'))
        assert.strictEqual(store.getNode('n1').status, STATUS.PLANNED, '認領不動(3 小時前之舊認領)')
        //組裝期與執行期之 cfg 節
        let domain = toy.makeDomain()
        let root = dirs('ci37_cfg')
        assert.throws(() => createRsi({ root, domain, claims: thrower('staleMs') }), { message: 'createRsi: invalid cfg.claims.staleMs: must be a non-negative number' })
        assert.strictEqual(fs.existsSync(root), false, '拒絕先於建立狀態根')
        let rsi = createRsi({ root: dirs('ci37_rt'), domain: toy.makeDomain(), budget: { arms: 2, novelty: 1 }, resume: true }).init()
        let ex = await rsi.explore({})
        rsi.cfg.generation = thrower('ttlMs')
        assert.throws(() => generationCheck(rsi, ex.fd, { debt: { need: 2, got: 0, debt: 2 } }), rejects('cfg.generation.ttlMs', 'non-negative'))
        assert.strictEqual(fs.existsSync(rsi.paths.genRequest), false, '未寫出標記')
        rsi.cfg.generation = thrower('heartbeatStaleMs')
        let fd = path.join(rsi.paths.rounds, 'r002')
        fs.mkdirSync(fd, { recursive: true })
        fs.writeFileSync(path.join(fd, 'plan.json'), JSON.stringify({ resumable: { v: 1 }, items: [] }))
        assert.throws(() => rsi.lastRound(), rejects('cfg.generation.heartbeatStaleMs', 'positive'))
    })

    it('CI38 staleMs / heartbeatStaleMs 之值域下界與預設:0.5、1 為有效值各讀取處照收;接續判定未給 ⇒ 2 小時(心跳停 1 小時仍存活、停 3 小時不算存活)', () => {
        let mk = (name, generation) => createRsi({ root: dirs(name), domain: toy.makeDomain(), budget: { arms: 2, novelty: 1 }, resume: true, generation }).init()
        //開著之輪(有 plan.json 而無 summary.json)⇒ lastRound 讀 heartbeatStaleMs
        let openRound = (rsi) => {
            let fd = path.join(rsi.paths.rounds, 'r001')
            fs.mkdirSync(fd, { recursive: true })
            fs.writeFileSync(path.join(fd, 'plan.json'), JSON.stringify({ resumable: { v: 1 }, items: [] }))
            return fd
        }
        for (let [i, v] of [0.5, 1].entries()) {
            assert.strictEqual(withLock(() => 7, { dir: dirs(`ci38l_${i}`), name: 'k', staleMs: v }), 7, `withLock staleMs=${v}`)
            assert.deepStrictEqual(checkCfg({ generation: { heartbeatStaleMs: v } }).notes, [], `checkCfg heartbeatStaleMs=${v}`)
            let rsi = mk(`ci38r_${i}`, { heartbeatStaleMs: v })
            assert.strictEqual(markerStale(null, rsi.paths, { heartbeatStaleMs: v }), null, `markerStale heartbeatStaleMs=${v}`)
            assert.doesNotThrow(() => generationCheck(rsi, openRound(rsi), { debt: { debt: 0, need: 0 } }), `generationCheck heartbeatStaleMs=${v}`)
            assert.strictEqual(rsi.lastRound().open, true, `lastRound heartbeatStaleMs=${v}`)
        }
        //0 不在值域(正數)⇒ 接續判定拋固定訊息(心跳停滯上限決定回收時機)
        let rsi0 = mk('ci38z', {})
        openRound(rsi0)
        rsi0.cfg.generation = { heartbeatStaleMs: 0 }
        assert.throws(() => rsi0.lastRound(), rejects('cfg.generation.heartbeatStaleMs', 'positive'))
        //未給 ⇒ 2 小時:心跳之行程存活(另一行程, 先於心跳時刻啟動), 停滯時間以時鐘前推量
        let child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { windowsHide: true, stdio: 'ignore' })
        try {
            let rsi = mk('ci38d', {})
            let fd = openRound(rsi)
            fs.writeFileSync(path.join(fd, HEARTBEAT_FILE), JSON.stringify({ pid: child.pid, beatAt: new Date().toISOString() }))
            let whyAfter = (hours) => {
                let real = Date.now
                let T = real()
                Date.now = () => T + hours * 3600000
                try {
                    return rsi.lastRound().why
                }
                finally {
                    Date.now = real
                }
            }
            assert.strictEqual(whyAfter(1), 'running', '心跳停 1 小時:存活')
            assert.notStrictEqual(whyAfter(3), 'running', '心跳停 3 小時:不算存活')
        }
        finally {
            child.kill()
        }
    })

    it('CI31 reclaimJobDirs 之 logDir / exclude 含 NUL ⇒ 拋固定訊息, 任何夾都不動', () => {
        let nul = 'a\0b'
        let a = mkJobs('ci31_log')
        assert.throws(() => reclaimJobDirs(a, { days: 0, logDir: nul }), { message: 'invalid opt.logDir: must be a non-empty string' })
        assert.deepStrictEqual([has(a, 'fresh'), has(a, 'old')], [true, true], 'logDir 含 NUL ⇒ 不刪')
        let b = mkJobs('ci31_ex')
        assert.throws(() => reclaimJobDirs(b, { days: 0, exclude: [path.join(b, 'old'), nul] }), { message: 'invalid opt.exclude: must be an array of non-empty strings' })
        assert.deepStrictEqual([has(b, 'fresh'), has(b, 'old')], [true, true], 'exclude 含 NUL ⇒ 不刪')
    })

    it('CI32 createRsi / checkCfg 之路徑鍵(root、tmpDir、runner.logDir)給了而無效 ⇒ 組裝期拒絕;null / 未給 = 預設;runnerOpt 同', () => {
        let domain = toy.makeDomain()
        let n = 0
        let bad = ['', 0, false, true, 5, {}, [], 'a\0b', Object('x')]
        for (let [i, v] of bad.entries()) {
            let message = 'createRsi: invalid cfg.tmpDir: must be a non-empty string'
            let root = dirs(`ci32_tmp_${n++}`)
            assert.throws(() => createRsi({ root, domain, tmpDir: v }), { message }, `tmpDir #${i}`)
            assert.strictEqual(fs.existsSync(root), false, `tmpDir #${i}:拒絕先於建立狀態根`)
            assert.deepStrictEqual(checkCfg({ tmpDir: v }).notes.map((x) => [x.key, x.fatal]), [['cfg.tmpDir', true]], `tmpDir #${i}`)
        }
        for (let [i, v] of bad.entries()) {
            let message = 'createRsi: invalid cfg.runner.logDir: must be a non-empty string'
            let root = dirs(`ci32_log_${n++}`)
            assert.throws(() => createRsi({ root, domain, runner: { keepDir: false, logDir: v } }), { message }, `logDir #${i}`)
            assert.strictEqual(fs.existsSync(root), false, `logDir #${i}:拒絕先於建立狀態根`)
            assert.deepStrictEqual(checkCfg({ runner: { logDir: v } }).notes.map((x) => [x.key, x.fatal]), [['cfg.runner.logDir', true]], `logDir #${i}`)
        }
        //root:假值照舊報「缺 root」;其餘無效值以固定訊息拒(原:truthy 非字串拋原生 TypeError 並回顯值;含 NUL 照收)
        for (let v of ['', 0, false, null, undefined]) {
            assert.throws(() => createRsi({ root: v, domain }), { message: 'createRsi: 缺 root(狀態根目錄)' }, `root=${String(v)}`)
        }
        for (let [i, v] of [true, 5, {}, [], 'a\0b', Object('x')].entries()) {
            assert.throws(() => createRsi({ root: v, domain }), { message: 'createRsi: invalid cfg.root: must be a non-empty string' }, `root #${i}`)
        }
        for (let v of [null, undefined]) {
            let root = dirs(`ci32_ok_${n++}`)
            let rsi = createRsi({ root, domain, tmpDir: v, runner: { logDir: v } })
            assert.strictEqual(rsi.paths.tmp, path.join(path.resolve(root), 'tmp'), `${v} ⇒ <root>/tmp`)
            assert.strictEqual(rsi.runnerOpt().logDir, null, `${v} ⇒ 不歸檔`)
            assert.deepStrictEqual(checkCfg({ tmpDir: v, runner: { logDir: v } }).notes, [])
        }
        //有效值照舊
        let rsi = createRsi({ root: dirs('ci32_ok'), domain, tmpDir: dirs('ci32_ok_tmp'), runner: { logDir: dirs('ci32_ok_log') } })
        assert.strictEqual(rsi.paths.tmp, path.resolve(dirs('ci32_ok_tmp')))
        assert.strictEqual(rsi.runnerOpt().logDir, dirs('ci32_ok_log'))
        //同一節之 reclaimDays:給了即原樣轉交 runJobs(含 0);未給 ⇒ 不帶此鍵(runJobs 取其預設)
        assert.strictEqual('reclaimDays' in rsi.runnerOpt(), false, '未給 ⇒ 不帶')
        for (let v of [0, 3]) {
            rsi.cfg.runner = { reclaimDays: v }
            assert.strictEqual(rsi.runnerOpt().reclaimDays, v, `reclaimDays=${v}`)
        }
        //組裝後改成無效值:runnerOpt(explore 取之)亦拒
        for (let [i, v] of bad.entries()) {
            rsi.cfg.runner = { logDir: v }
            assert.throws(() => rsi.runnerOpt(), { message: 'invalid cfg.runner.logDir: must be a non-empty string' }, `runnerOpt #${i}`)
        }
    })

    it('CI33 makePaths 之 root / opt / opt.tmp 給了而無效 ⇒ 拒絕;opt 之 null / 未給 = 預設', () => {
        let root = dirs('ci33')
        let dflt = path.join(path.resolve(root), 'tmp')
        for (let [i, v] of [...NOT_PLAIN, revoked()].entries()) {
            assert.throws(() => makePaths(root, v), { message: 'invalid opt: must be a readable object' }, `opt #${i}`)
        }
        for (let [i, v] of ['', 0, false, true, 5, {}, [], 'a\0b', Object('x')].entries()) {
            assert.throws(() => makePaths(root, { tmp: v }), { message: 'invalid opt.tmp: must be a non-empty string' }, `tmp #${i}`)
        }
        for (let [i, v] of [true, 5, {}, [], 'a\0b', Object('x')].entries()) {
            assert.throws(() => makePaths(v), { message: 'invalid root: must be a non-empty string' }, `root #${i}`)
        }
        for (let v of ['', 0, false, null, undefined]) {
            assert.throws(() => makePaths(v), { message: 'makePaths: 缺 root' }, `root=${String(v)}`)
        }
        for (let v of [null, undefined, {}, { tmp: null }, { tmp: undefined }]) {
            assert.strictEqual(makePaths(root, v).tmp, dflt)
        }
        assert.strictEqual(makePaths(root, { tmp: dirs('ci33_t') }).tmp, path.resolve(dirs('ci33_t')))
        assert.strictEqual(fs.existsSync(root), false, 'makePaths 不寫任何東西')
    })

    it('CI34 withLock 之 dir / name 給了而無效 ⇒ 拒絕, 不建任何夾、不執行臨界區;name 之 null = 預設', () => {
        let ran = 0
        let fn = () => ++ran
        let bads = (base) => [5, true, {}, [], 'a\0b', Buffer.from(path.join(base, 'buf')), pathToFileURL(path.join(base, 'url'))]
        let base = dirs('ci34_dir')
        fs.mkdirSync(base, { recursive: true })
        for (let [i, v] of bads(base).entries()) {
            let err = null
            try {
                withLock(fn, { dir: v })
            }
            catch (e) {
                err = e
            }
            assert.deepStrictEqual(fs.readdirSync(base), [], `dir #${i}:不建任何夾`)
            assert.strictEqual(err && err.message, 'invalid opt.dir: must be a non-empty string', `dir #${i}`)
        }
        for (let v of ['', 0, false, null, undefined]) {
            assert.throws(() => withLock(fn, { dir: v }), { message: 'withLock: 缺 dir' }, `dir=${String(v)}`)
        }
        for (let [i, v] of ['', 0, false, true, 5, {}, [], Symbol('s'), 'a\0b', Object('x')].entries()) {
            let dir = dirs(`ci34_name_${i}`)
            let err = null
            try {
                withLock(fn, { dir, name: v })
            }
            catch (e) {
                err = e
            }
            assert.strictEqual(fs.existsSync(dir), false, `name #${i}:不建任何夾`)
            assert.strictEqual(err && err.message, 'invalid opt.name: must be a non-empty string', `name #${i}`)
        }
        assert.strictEqual(ran, 0, '臨界區未執行')
        //name 之 null / 未給 = 預設鎖名(原 null ⇒ '.lock_null')
        for (let v of [null, undefined]) {
            let dir = dirs(`ci34_dflt_${v}`)
            let seen = null
            withLock(() => {
                seen = fs.readdirSync(dir)
            }, { dir, name: v })
            assert.deepStrictEqual(seen, ['.lock_tree'], `name=${v}`)
        }
        assert.strictEqual(withLock(fn, { dir: dirs('ci34_ok'), name: 'x' }), 1)
    })

    //夾之全部內容(相對路徑;夾帶尾 /)—— 用以比對「什麼都沒建、什麼都沒刪」
    let snapOf = (fd) => {
        let out = []
        let walk = (d) => {
            for (let e of fs.readdirSync(d, { withFileTypes: true })) {
                let p = path.join(d, e.name)
                out.push(path.relative(fd, p).split(path.sep).join('/') + (e.isDirectory() ? '/' : ''))
                if (e.isDirectory()) {
                    walk(p)
                }
            }
        }
        walk(fd)
        return out.sort()
    }
    let ageDir = (d) => {
        let at = new Date(Date.now() - 3600000)
        fs.utimesSync(d, at, at)
    }

    it('CI35 withLock 之 name 含路徑分隔字元、為 ".."、絕對路徑或含孤立代理碼元 ⇒ 拒絕, dir 內外皆不建、不刪、臨界區不執行;合法名之鎖夾位置不變', () => {
        let MSG = 'invalid opt.name: must be a valid file name without path separators or ".."'
        let lone = `t${String.fromCharCode(0xD800)}` //孤立代理碼元:寫成檔名會被改寫, 不同名稱撞成同一個
        let root = dirs('ci35')
        let base = path.join(root, 'a', 'b')
        let dir = path.join(base, 'dir')
        //dir 與其外側(同在本案之暫存根下;最深之逸出只到 dir 之上層)皆逾空夾寬限, 改前碼會占下並於釋放時整夾刪除
        let outside = path.join(base, 'outside')
        fs.mkdirSync(path.join(outside, 'sub'), { recursive: true })
        fs.writeFileSync(path.join(outside, 'sub', 'data.txt'), 'd')
        fs.mkdirSync(dir, { recursive: true })
        fs.writeFileSync(path.join(dir, 'keep.txt'), 'k')
        for (let d of [outside, dir, base]) {
            ageDir(d)
        }
        let before = snapOf(root)
        let ran = 0
        let fn = () => ++ran
        let bads = ['x/../../outside', 'x\\..\\..\\outside', '/..', '\\..', '/../..', 'x/../../fresh', 'a/b', 'a\\b', 'x/', '..', outside, '/abs', '\\\\host\\share', lone]
        for (let v of bads) {
            let err = null
            try {
                withLock(fn, { dir, name: v, timeoutMs: 200 })
            }
            catch (e) {
                err = e
            }
            assert.deepStrictEqual(snapOf(root), before, `name=${v}:不建、不刪`)
            assert.strictEqual(err && err.message, MSG, `name=${v}`)
        }
        //先於建 dir:dir 不存在時亦不建
        for (let [i, v] of ['..', 'a/b'].entries()) {
            let fresh = dirs(`ci35_fresh_${i}`)
            assert.throws(() => withLock(fn, { dir: fresh, name: v }), { message: MSG }, `name=${v}`)
            assert.strictEqual(fs.existsSync(fresh), false, `name=${v}:不建 dir`)
        }
        //經 store.lock(fn, name) 之入口亦同
        let store = makeStore({ paths: makePaths(dirs('ci35_store')) })
        assert.throws(() => store.lock(fn, '../x'), { message: MSG })
        assert.strictEqual(ran, 0, '臨界區未執行')
        //合法名:鎖夾仍為 <dir>/.lock_<name>, 釋放後移除(含點開頭、含連續點、單一點、尾空白、非 ASCII、套件自用之名)
        for (let v of ['tree', 'frontier', 'tag_..', 'tag_run_1_2', 'a.b', 'a..b', '..a', 'a..', '.', ' ..', '.. ', '鎖']) {
            let ok = dirs(`ci35_ok_${Buffer.from(v).toString('hex')}`)
            let seen = null
            withLock(() => {
                seen = fs.readdirSync(ok)
            }, { dir: ok, name: v })
            assert.deepStrictEqual(seen, [`.lock_${v}`], `name=${v}`)
            assert.deepStrictEqual(fs.readdirSync(ok), [], `name=${v}:釋放後移除`)
        }
        //名稱規則不分平台:只在 Windows 不合法之字元不由名稱檢查拒絕, 仍交作業系統處置(他平台為合法名)
        for (let v of ['a:b', 'a*b', 'a<b']) {
            let ok = dirs(`ci35_os_${Buffer.from(v).toString('hex')}`)
            let err = null
            try {
                withLock(() => {}, { dir: ok, name: v, timeoutMs: 200 })
            }
            catch (e) {
                err = e
            }
            assert.ok(err === null || err.message !== MSG, `name=${v}`)
        }
        //取不到 process.getBuiltinModule 之執行環境(較舊之 Node):合法名照常取得、逸出名照拒(比照 REC-22 之注入 path)
        let builtin = process.getBuiltinModule
        let old = dirs('ci35_old')
        let oldRan = 0
        try {
            process.getBuiltinModule = undefined
            withLock(() => ++oldRan, { dir: old, name: 'tree' })
            assert.throws(() => withLock(fn, { dir: old, name: '..' }), { message: MSG })
        }
        finally {
            process.getBuiltinModule = builtin
        }
        assert.strictEqual(oldRan, 1, '臨界區執行一次')
    })

    it('CI36 store 之節點 id 含路徑分隔字元、為 ".." 或空 ⇒ 寫入類(putNode / claimNodes / updateNode)於任何建立前拒絕;合法 id 照舊;節點檔內之 id 不合者不寫出節點夾外', () => {
        let msgOf = (label) => `invalid ${label}: must be a valid file name without path separators or ".."`
        let root = dirs('ci36')
        let paths = makePaths(path.join(root, 'a', 'b', 'state'))
        let store = makeStore({ paths, domain: toy.makeDomain() })
        fs.mkdirSync(root, { recursive: true })
        let bads = ['../../../esc', '..\\..\\..\\esc', 'a/b', 'a\\b', 'x/', '..', path.join(root, 'abs'), 'a\0b', `n${String.fromCharCode(0xD800)}`]
        for (let v of bads) {
            assert.throws(() => store.putNode({ id: v, spec: P(1, 1), status: STATUS.EXECUTED }), { message: msgOf('node.id') }, `putNode ${v}`)
            assert.throws(() => store.claimNodes([{ id: 'ok0', spec: P(0, 0) }, { id: v, spec: P(1, 1) }], { round: 1 }), { message: msgOf('items[1].id') }, `claimNodes ${v}`)
            assert.throws(() => store.updateNode(v, () => {}), { message: msgOf('id') }, `updateNode ${v}`)
            assert.deepStrictEqual(fs.readdirSync(root), [], `${v}:不建任何夾與檔`)
        }
        assert.throws(() => store.claimNodes([{ id: '', spec: P(1, 1) }], { round: 1 }), { message: 'invalid items[0].id: must be a non-empty string' })
        assert.throws(() => store.putNode({ id: '', spec: P(1, 1) }), { message: 'invalid node.id: must be a non-empty string' })
        assert.throws(() => store.putNode({ id: 7, spec: P(1, 1) }), { message: 'invalid node.id: must be a non-empty string' })
        assert.deepStrictEqual(fs.readdirSync(root), [], '空字串與非字串:不建任何夾與檔')
        //合法 id(點開頭、連續點)照舊
        for (let v of ['n1', 'a..b', '..a', '.']) {
            store.putNode({ id: v, spec: P(2, 2), status: STATUS.EXECUTED })
            assert.strictEqual(fs.existsSync(path.join(paths.nodes, `${v}.json.gz`)), true, `id=${v}`)
            assert.strictEqual(store.updateNode(v, (n) => {
                n.notes = { seen: 1 }
            }).notes.seen, 1, `id=${v}:updateNode`)
        }
        assert.strictEqual(store.updateNode('none', () => {}), null, '不存在之合法 id ⇒ null')
        assert.strictEqual(store.claimNodes([{ id: 'c1', spec: P(3, 3) }], { round: 1 }).claimed.length, 1)
        //節點檔內容之 id 不合(狀態檔損毀):改狀態時不寫到節點夾外
        let bad = { ...store.getNode('c1'), id: '../../../esc' }
        fs.writeFileSync(path.join(paths.nodes, 'c1.json.gz'), zlib.gzipSync(Buffer.from(JSON.stringify(bad), 'utf8')))
        let before = snapOf(root)
        assert.throws(() => store.setStatus('c1', STATUS.STALE), { message: msgOf('node.id') })
        assert.deepStrictEqual(snapOf(root).filter((f) => !f.includes('.lock_')), before, '不寫任何節點檔')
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
        assert.strictEqual(accept(cur, low, { floor: -1 }).ok, false, 'floor 負值 ⇒ 0.9')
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

    it('CI27 runJobs 之 opt 非一般物件 ⇒ reject 固定訊息, 不回收逾期之工作夾、不派工;null / 未給 = 預設', async () => {
        let jobs = [{ id: 'a', spec: P(1, 1) }]
        let message = 'invalid opt: must be a readable object'
        //帶鍵之非物件:若照讀, 會以 spawn 派工並回收逾期之 tag 夾
        let n = 0
        for (let mk of [(p) => withProps(() => {}, p), (p) => withProps(new (class Opt {})(), p), (p) => withProps([], p)]) {
            let tmpDir = path.join(t.dir, `ci27_${n++}`, 'tmp')
            let other = path.join(tmpDir, 'jobs', 'other')
            fs.mkdirSync(other, { recursive: true })
            fs.writeFileSync(path.join(other, 'queue_a.json'), '[]')
            ageFile(path.join(other, 'queue_a.json'), 10)
            let v = mk({ mode: 'spawn', evaluatorModule: TOY, workers: 1, tmpDir, keepDir: false, reclaimDays: 1 })
            let err = null
            try {
                let r = await runJobs(jobs, v)
                r.commit()
            }
            catch (e) {
                err = e
            }
            assert.strictEqual(fs.existsSync(other), true, `帶鍵 #${n}:逾期之工作夾不得被回收`)
            assert.strictEqual(err && err.message, message, `帶鍵 #${n}`)
        }
        for (let [i, v] of [...NOT_PLAIN, revoked()].entries()) {
            await assert.rejects(runJobs(jobs, v), { message }, `#${i}`)
        }
        await assert.rejects(runJobs([], 5), { message }, '無 job 亦拒')
        for (let v of [null, undefined]) {
            assert.strictEqual((await runJobs([], v)).nWorkers, 0, `${v} ⇒ 未給`)
        }
    })

    it('CI30 runJobs 之路徑鍵(tmpDir、logDir、slots、slots.dir)給了而無效 ⇒ reject 固定訊息, 先於任何寫入;null / 未給 = 預設', async () => {
        let jobs = [{ id: 'a', spec: P(1, 1) }]
        let bad = ['', 0, false, true, 5, {}, [], 'a\0b', Object('x')]
        let badSlots = [0, false, '', true, 5, 'x', [], new Map()]
        let badDirs = [{}, { max: 2 }, { dir: null }, { dir: '' }, { dir: 5 }, { dir: 'a\0b' }]
        let cases = [
            ...bad.map((v) => ['opt.tmpDir', 'must be a non-empty string', (dir) => ({ tmpDir: v })]),
            ...bad.map((v) => ['opt.logDir', 'must be a non-empty string', (dir) => ({ tmpDir: path.join(dir, 'tmp'), keepDir: false, logDir: v })]),
            ...badSlots.map((v) => ['opt.slots', 'must be a readable object', (dir) => ({ tmpDir: path.join(dir, 'tmp'), slots: v })]),
            ...badDirs.map((v) => ['opt.slots.dir', 'must be a non-empty string', (dir) => ({ tmpDir: path.join(dir, 'tmp'), slots: v })]),
        ]
        //預設之 tmpDir 為 <cwd>/tmp:於空夾內執行, 「先於任何寫入」= 該夾仍空
        let cwd = process.cwd()
        try {
            for (let [i, [name, must, mk]] of cases.entries()) {
                let dir = dirs(`ci30_${i}`)
                fs.mkdirSync(dir, { recursive: true })
                process.chdir(dir)
                let o = { mode: 'spawn', evaluatorModule: TOY, workers: 1, ...mk(dir) }
                let err = null
                try {
                    await runJobs(jobs, o)
                }
                catch (e) {
                    err = e
                }
                assert.deepStrictEqual(fs.readdirSync(dir), [], `#${i} ${name}:拒絕先於任何寫入`)
                assert.strictEqual(err && err.message, `invalid ${name}: ${must}`, `#${i}`)
                await assert.rejects(runJobs([], o), { message: `invalid ${name}: ${must}` }, `#${i} 無 job 亦拒`)
                await assert.rejects(runJobs(jobs, { ...o, mode: 'inProcess', evaluate: async () => ({}) }), { message: `invalid ${name}: ${must}` }, `#${i} inProcess 亦拒`)
            }
            //null / 未給 = 預設(<cwd>/tmp、不歸檔、無槽位限制)
            let dir = dirs('ci30_nil')
            fs.mkdirSync(dir, { recursive: true })
            process.chdir(dir)
            let r = await runJobs(jobs, { mode: 'spawn', evaluatorModule: TOY, workers: 1, tmpDir: null, logDir: null, slots: null, keepDir: false, reclaimDays: 0, tag: 'nil' })
            assert.strictEqual(r.results.get('a').ok, true)
            assert.strictEqual(r.fd, path.join(dir, 'tmp', 'jobs', 'nil'))
            assert.strictEqual(r.commit().removed, true)
            //有效值照舊:tmpDir / logDir / slots.dir
            let ok = await runJobs(jobs, { mode: 'spawn', evaluatorModule: TOY, workers: 1, tmpDir: dirs('ci30_okTmp'), logDir: dirs('ci30_okLog'), slots: { dir: dirs('ci30_okSlots'), max: 1 }, keepDir: false, reclaimDays: 0, tag: 'ok' })
            assert.strictEqual(ok.results.get('a').ok, true)
            assert.strictEqual(ok.commit().removed, true)
            assert.strictEqual(fs.existsSync(path.join(dirs('ci30_okLog'), 'ok.log')), true)
            assert.strictEqual(fs.existsSync(dirs('ci30_okSlots')), true)
        }
        finally {
            process.chdir(cwd)
        }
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
        //下界為 > 0 且不逾計時器上限:1 照用;2^31 視為無效
        assert.deepStrictEqual(await run('one', { expandMs: 1 }), [1], 'expandMs=1 照用')
        assert.deepStrictEqual(await run('big', { expandMs: 2 ** 31 }), [5000], 'expandMs 逾計時器上限 ⇒ 5000')
    })

    it('CI06 slots.timeoutMs 無效 ⇒ 不立即逾時;slots.max 之有效值(下界 1、數字字串)與 null 可執行, .max 記 1、2、8', async () => {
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
        for (let [i, [v, rec]] of [[1, '1'], ['2', '2'], [null, '8']].entries()) {
            let dir = path.join(t.dir, `ci06max_${i}`, 'slots')
            let r = await runJobs(jobs, { mode: 'spawn', evaluatorModule: TOY, workers: 1, tmpDir: path.join(t.dir, `ci06max_${i}`, 'tmp'), slots: { dir, max: v } })
            assert.strictEqual(r.results.get('a').ok, true, `slots.max=${JSON.stringify(v)}`)
            assert.strictEqual(fs.readFileSync(path.join(dir, '.max'), 'utf8'), rec, `slots.max=${JSON.stringify(v)} 之 .max`)
        }
        //起跑即依所求取槽(want):補槽計時器 60 秒內不觸發, 2 格皆於起跑時取得
        let two = [{ id: 'a', spec: P(1, 1) }, { id: 'b', spec: P(2, 2) }]
        let rw = await runJobs(two, { mode: 'spawn', evaluatorModule: TOY, workers: 2, tmpDir: path.join(t.dir, 'ci06want', 'tmp'), slots: { dir: path.join(t.dir, 'ci06want', 'slots'), max: 2 }, expandMs: 60000 })
        assert.strictEqual(rw.nWorkers, 2, '起跑即取 want 格')
        //slots.timeoutMs 之下界為 > 0:0 ⇒ 3600000(等到占槽者釋放)
        let d0 = path.join(t.dir, 'ci06z', 'slots')
        let h0 = await holdSlot(d0, 1, 1500, path.join(t.dir, 'ci06z.log'))
        try {
            let r = await runJobs(jobs, { mode: 'spawn', evaluatorModule: TOY, workers: 1, tmpDir: path.join(t.dir, 'ci06z', 'tmp'), slots: { dir: d0, max: 1, timeoutMs: 0 } })
            assert.strictEqual(r.results.get('a').ok, true, 'timeoutMs=0 ⇒ 3600000')
        }
        finally {
            await h0.done
        }
        //1 照用:占槽期間即逾時
        let d1 = path.join(t.dir, 'ci06one', 'slots')
        let h1 = await holdSlot(d1, 1, 8000, path.join(t.dir, 'ci06one.log'))
        try {
            await assert.rejects(runJobs(jobs, { mode: 'spawn', evaluatorModule: TOY, workers: 1, tmpDir: path.join(t.dir, 'ci06one', 'tmp'), slots: { dir: d1, max: 1, timeoutMs: 1 } }), /逾時/)
        }
        finally {
            h1.kill()
            await h1.done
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

    it('CI07b acquireSlots 之 want / max / minWant 預設與下界;reclaimDeadSlots、slotsStatus 之下界;maxOfDir 之無記錄上限', () => {
        //minWant 未給 ⇒ 1:要 2 格而僅 1 格可得時照取 1 格(時限有界之案在前:預設值改壞時以逾時拋錯現形而非懸置)
        let dp = dirs('ci07i')
        let h2 = acquireSlots(dp, { want: 2, max: 1, timeoutMs: 300 })
        assert.strictEqual(h2.length, 1, 'minWant 未給 ⇒ 1')
        releaseSlots(h2)
        //want 未給 ⇒ 1、max 未給 ⇒ 8
        let dq = dirs('ci07j')
        let h1 = acquireSlots(dq, { timeoutMs: 300 })
        assert.deepStrictEqual([h1.length, maxOfDir(dq)], [1, 8], 'want 預設 1、max 預設 8')
        releaseSlots(h1)
        //minWant 0(低於下界)⇒ 1:全槽被占時等到逾時, 不得空手回傳
        let dz = dirs('ci07k')
        let hold = acquireSlots(dz, { want: 1, max: 1, timeoutMs: 300 })
        try {
            assert.throws(() => acquireSlots(dz, { want: 1, max: 1, minWant: 0, timeoutMs: 150 }), /逾時/)
            //waitLogMs 之下界為 > 0:0.5 照用(等候中即記)
            let act = () => assert.throws(() => acquireSlots(dz, { want: 1, max: 1, timeoutMs: 1000, waitLogMs: 0.5 }), /逾時/)
            let lines = captureStderr(act)
            assert.ok(lines.some((s) => s.includes('等待槽位')), 'waitLogMs=0.5 照用')
            //slotsStatus 之 staleMs 下界為 0:負值 ⇒ 6 小時(剛取之槽不算過久)
            assert.strictEqual(slotsStatus(dz, { staleMs: -1 })[0].stale, false, 'staleMs 負值 ⇒ 6 小時')
        }
        finally {
            releaseSlots(hold)
        }
        //reclaimDeadSlots 之 max 下界為 0:負值 ⇒ 8
        let dr = dirs('ci07l')
        fs.mkdirSync(path.join(dr, 's0'), { recursive: true })
        fs.writeFileSync(path.join(dr, 's0', 'owner'), '99999999 2020-01-01T00:00:00.000Z tok')
        assert.strictEqual(reclaimDeadSlots(dr, { max: -1 }), 1, 'max 負值 ⇒ 8')
        //maxOfDir 之無記錄上限:正整數或其數字字串照用, 其餘 ⇒ 8
        let dmd = dirs('ci07m')
        fs.mkdirSync(dmd, { recursive: true })
        for (let [v, want] of [[undefined, 8], [1, 1], [3, 3], ['3', 3], [0, 8], [-1, 8], [1.5, 8], ['abc', 8], [null, 8]]) {
            assert.strictEqual(maxOfDir(dmd, v), want, `dflt=${String(v)}`)
        }
    })

    it('CI09 withLock 之 staleMs 給了而無效 ⇒ 拋固定訊息、不回收殘鎖、不建鎖夾;null / 未給 = 300000(不奪走存活持有者之鎖)', async () => {
        let dead = deadPid()
        for (let [i, v] of BAD_POSITIVE.entries()) {
            let dir = dirs(`ci09d_${i}`)
            let fd = path.join(dir, '.lock_k')
            fs.mkdirSync(fd, { recursive: true })
            fs.writeFileSync(path.join(fd, 'owner'), `${dead} ${new Date().toISOString()} tok`)
            let ran = false
            let act = () => {
                ran = true
            }
            assert.throws(() => withLock(act, { dir, name: 'k', staleMs: v, timeoutMs: 150 }), rejects('opt.staleMs', 'positive'), `staleMs=${String(v)}`)
            assert.deepStrictEqual([ran, fs.readFileSync(path.join(fd, 'owner'), 'utf8').startsWith(`${dead} `)], [false, true], `staleMs=${String(v)}:殘鎖不得回收`)
            let dirNew = dirs(`ci09e_${i}`)
            assert.throws(() => withLock(() => 1, { dir: dirNew, name: 'k', staleMs: v }), rejects('opt.staleMs', 'positive'))
            assert.strictEqual(fs.existsSync(dirNew), false, `staleMs=${String(v)}:拒絕先於建立鎖夾`)
        }
        let dir = dirs('ci09a_nil')
        let h = await holdLock(dir, 'k', 15000)
        try {
            for (let v of [null, undefined]) {
                assert.throws(() => withLock(() => 1, { dir, name: 'k', staleMs: v, timeoutMs: 150 }), /逾時/, `staleMs=${v}`)
            }
        }
        finally {
            h.release()
            await h.done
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
        //下界為 > 0:0.5 照用(等候中即記)
        let dir = dirs('ci09c_half')
        let h = await holdLock(dir, 'k', 500)
        try {
            let act = () => withLock(() => 1, { dir, name: 'k', waitLogMs: 0.5 })
            let lines = captureStderr(act)
            assert.ok(lines.some((s) => s.includes('等待寫入鎖')), 'waitLogMs=0.5 照用')
        }
        finally {
            h.release()
            await h.done
        }
    })

    //非一般物件或非自有屬性之形態:o 之鍵各給出「若讀得到就會改變結果」之值;own 之鍵於各形態皆為自有屬性
    class Plain {
        constructor(o) {
            Object.assign(this, o)
        }
    }
    let NOT_OWN = (o, own = {}) => [
        ['類別實例', new Plain({ ...own, ...o })],
        ['繼承屬性', Object.assign(Object.create(o), own)],
        ['陣列', Object.assign([], own, o)],
        ['函式', Object.assign(() => 0, own, o)],
        ['拋錯之存取器', Object.defineProperties({ ...own }, Object.fromEntries(Object.keys(o).map((k) => [k, {
            get: () => {
                throw new Error('boom')
            },
            enumerable: true,
        }])))],
    ]

    it('CI39 槽位 / 轉折點 / 晉升 / frontier 之數值鍵只讀一般物件之自有屬性(其餘形態與 null ⇒ 預設)', () => {
        //槽位查詢:2 格持有中, max 讀到 1 則只計 1 格
        let d = dirs('ci39a')
        let hs = acquireSlots(d, { want: 2, max: 2 })
        try {
            assert.deepStrictEqual([slotsInUse(d, { max: 1 }), slotsStatus(d, { max: 1 }).length], [1, 1], '一般物件之自有屬性照讀')
            for (let [n, o] of NOT_OWN({ max: 1 })) {
                assert.deepStrictEqual([slotsInUse(d, o), slotsStatus(d, o).length], [2, 2], n)
            }
        }
        finally {
            releaseSlots(hs)
        }
        //slotsStatus 之 staleMs 與 reclaimDeadSlots 之 max
        let dead = dirs('ci39b')
        let mkDead = () => {
            for (let i of [0, 1]) {
                fs.mkdirSync(path.join(dead, `s${i}`), { recursive: true })
                fs.writeFileSync(path.join(dead, `s${i}`, 'owner'), '99999999 2020-01-01T00:00:00.000Z tok')
            }
        }
        mkDead()
        for (let [n, o] of NOT_OWN({ staleMs: 1e13 })) {
            assert.strictEqual(slotsStatus(dead, o)[0].stale, true, `staleMs:${n}`)
        }
        assert.strictEqual(reclaimDeadSlots(dead, { max: 0 }), 0)
        for (let [n, o] of NOT_OWN({ max: 0 })) {
            mkDead()
            assert.strictEqual(reclaimDeadSlots(dead, o), 2, n)
        }
        //acquireSlots:max 寫入共用紀錄 ⇒ opt 給了而非一般物件即拒(不同於上列只讀之函數), 先於建槽位夾
        let da = dirs('ci39c')
        assert.throws(() => acquireSlots(da, new Plain({ want: 2, max: 1, minWant: 2, timeoutMs: 100 })), { message: 'invalid opt: must be a readable object' })
        assert.strictEqual(fs.existsSync(da), false, '槽位夾未建')
        //轉折點(拋錯之存取器:opt 之展開本即讀取而拋, 與改前同, 不列)
        let reg = makeRegistry({ operators: toy.operators, validateSpec: toy.validateSpec, familyRank: toy.familyRank })
        let N = (id, spec, S, parent = 'root', op = null) => ({ id, parent, round: 1, status: 'executed', spec, specHash: specHash(spec), origin: { operator: op }, aliasOf: null, score: { S, ladder: 1 } })
        let nodes = [N('p1', P(0, 0), 80), N('c1', P(2, 0), 90, 'p1', 'P.x'), N('p2', P(0, -4), 85), N('p3', P(0, 6), 84)]
        let env = { registry: reg, validateSpec: toy.validateSpec }
        let base = extractTurning(nodes, env)
        for (let [k, v] of [['minGain', 100], ['topParents', 0], ['maxProposals', 0]]) {
            assert.notDeepStrictEqual(extractTurning(nodes, { ...env, [k]: v }), base, `${k}=${v} 照用`)
            for (let [n, o] of NOT_OWN({ [k]: v }, env)) {
                if (n !== '拋錯之存取器') {
                    assert.deepStrictEqual(extractTurning(nodes, o), base, `${k}:${n}`)
                }
            }
        }
        //晉升判定
        let cur = { heldOutMean: 10, inSample: { J: 10 } }
        let cand = { heldOutMean: 10.2, inSample: { J: 10 } }
        assert.strictEqual(accept(cur, cand, { margin: 0 }).ok, true, 'margin 照用')
        for (let [n, o] of NOT_OWN({ margin: 0 })) {
            assert.strictEqual(accept(cur, cand, o).ok, false, `margin:${n}`)
        }
        let weak = { heldOutMean: 11, inSample: { J: 5 } }
        assert.strictEqual(accept({ heldOutMean: 10, inSample: { J: 10 } }, weak, { floor: 0 }).ok, true, 'floor 照用')
        for (let [n, o] of NOT_OWN({ floor: 0 })) {
            assert.strictEqual(accept({ heldOutMean: 10, inSample: { J: 10 } }, weak, o).ok, false, `floor:${n}`)
        }
        //frontier:maxRetries 讀到 0 則第一次失敗即封鎖
        let paths = makePaths(dirs('ci39d'))
        paths.ensure()
        let store = makeStore({ paths, domain: toy.makeDomain() })
        let shapes = NOT_OWN({ maxRetries: 0 })
        store.pushFrontier(shapes.map((s, i) => ({ specHash: `h${i}`, spec: P(i, 0) })))
        for (let [i, [n, o]] of shapes.entries()) {
            assert.strictEqual(store.resolveFrontier([{ specHash: `h${i}`, status: 'error' }], o).retried, 1, n)
        }
        //整個 opt 為 null ⇒ 視為未給(同 undefined), 各鍵取預設
        let dn = dirs('ci39e')
        let hn = acquireSlots(dn, null)
        assert.strictEqual(hn.length, 1, 'acquireSlots(dir, null) ⇒ 取 1 格')
        let ht = tryAcquireSlots(dn, null)
        assert.strictEqual(ht.length, 1, 'tryAcquireSlots(dir, null) ⇒ 取 1 格')
        assert.deepStrictEqual([slotsInUse(dn, null), slotsStatus(dn, null).length], [2, 2])
        releaseSlots([...hn, ...ht])
        mkDead()
        assert.strictEqual(slotsStatus(dead, null)[0].stale, true, 'slotsStatus(dir, null) ⇒ staleMs 取預設')
        assert.strictEqual(reclaimDeadSlots(dead, null), 2)
        store.pushFrontier([{ specHash: 'hnull', spec: P(99, 0) }])
        let rn = () => store.resolveFrontier([{ specHash: 'hnull', status: 'error' }], null)
        assert.deepStrictEqual([rn().retried, rn().blocked], [1, 1], 'resolveFrontier(…, null) ⇒ maxRetries 取預設 2(第 2 次失敗即封鎖)')
    })

    it('CI40 debug: true 時數值鍵之無效值各警告一次(鍵名、種類、預設值);未給 debug 不警告', async () => {
        let warn = (name, key, desc, def) => `[w-recursi] invalid ${name}.${key}: must be ${desc}, using default ${def}`
        let NN = 'a non-negative number'
        let NI = 'a non-negative integer'
        let PN = 'a positive number'
        let PI = 'a positive integer'
        //各組於子程序執行(wsemi 之「同名同鍵每行程只警告一次」不跨組)
        let collect = (group) => new Promise((resolve, reject) => {
            let args = [path.resolve('test/tools/dbgWarnChild.mjs'), group, dirs(`ci40_${group}`)]
            execFile(process.execPath, args, { windowsHide: true, timeout: 60000 }, (err, stdout, stderr) => {
                if (err) {
                    reject(new Error(`${group}: ${stderr || err.message}`))
                    return
                }
                resolve(JSON.parse(stdout))
            })
        })
        let WANT = {
            lock: [warn('opt', 'timeoutMs', NN, 120000), warn('opt', 'waitLogMs', PN, 10000)],
            acquire: [warn('opt', 'minWant', PI, 1), warn('opt', 'timeoutMs', NN, 3600000), warn('opt', 'waitLogMs', PN, 60000)],
            inUse: [warn('opt', 'max', NI, 8)],
            reclaim: [warn('opt', 'max', NI, 8)],
            status: [warn('opt', 'max', NI, 8), warn('opt', 'staleMs', NN, 21600000)],
            runJobs: [warn('opt', 'workers', PI, 4), warn('opt', 'expandMs', 'a positive timer value', 5000), warn('opt.slots', 'timeoutMs', PN, 3600000)],
            rest: [
                warn('cfg.generation', 'escalateRounds', NI, 3), warn('cfg.policyDev', 'minRounds', NI, 3), warn('cfg.arms.defaults', 'maxCompose', NI, 64),
                warn('opt', 'minGain', NN, 0.05), warn('opt', 'topParents', NI, 6), warn('opt', 'maxProposals', NI, 10),
                warn('opt', 'margin', NN, 0.05), warn('opt', 'floor', NN, 0.9),
                warn('opt', 'rounds', NI, 'null'), warn('opt', 'lambda', NN, 'null'), warn('opt', 'defaultReplays', 'a non-negative number or \'visibleMedian\'', 'null'),
                warn('opt', 'maxRetries', NI, 2),
            ],
            bounds: [],
            quiet: [],
        }
        //每批 4 個並行
        let groups = Object.keys(WANT)
        for (let i = 0; i < groups.length; i += 4) {
            let part = groups.slice(i, i + 4)
            let got = await Promise.allSettled(part.map(collect))
            part.forEach((group, k) => {
                assert.strictEqual(got[k].status, 'fulfilled', String(got[k].reason))
                assert.deepStrictEqual(got[k].value, WANT[group], group)
            })
        }
    })

    it('CI41 runnerOpt() 之 slots = { dir, max: budget.maxGlobalWorkers, timeoutMs: cfg.slots.timeoutMs ?? 3600000 }, 不帶 staleMs', () => {
        let a = createRsi({ root: dirs('ci41a'), domain: toy.makeDomain() })
        assert.deepStrictEqual(a.runnerOpt().slots, { dir: a.paths.slots, max: a.budget.maxGlobalWorkers, timeoutMs: 3600000 })
        let b = createRsi({ root: dirs('ci41b'), domain: toy.makeDomain(), budget: { maxGlobalWorkers: 3 }, slots: { timeoutMs: 1234, staleMs: 5 } })
        assert.deepStrictEqual(b.runnerOpt().slots, { dir: b.paths.slots, max: 3, timeoutMs: 1234 })
    })

    it('CI42 runJobs 之 slots.max 給了而無效 ⇒ spawn、inProcess、空 job 三路徑皆 reject 固定訊息, 工作夾與槽位夾皆未建、評估器未呼叫', async () => {
        let jobs = [{ id: 'a', spec: P(1, 1) }]
        let nEval = 0
        let paths3 = [
            ['spawn', jobs, { mode: 'spawn', evaluatorModule: TOY }],
            ['inProcess', jobs, { mode: 'inProcess', evaluate: async () => { nEval++; return {} } }],
            ['空 job', [], { mode: 'spawn', evaluatorModule: TOY }],
        ]
        let withGetter = Object.defineProperty({}, 'max', { enumerable: true, get() { throw new Error('boom') } })
        for (let [i, [name, js, o]] of paths3.entries()) {
            for (let [k, bad] of [{ max: 'abc' }, { max: 0 }, { max: -1 }, { max: 1.5 }, { max: 1e20 }, { max: '' }, { max: true }, withGetter].entries()) {
                let fd = path.join(t.dir, `ci42_${i}_${k}`)
                let slots = Object.defineProperties({ dir: path.join(fd, 'slots') }, Object.getOwnPropertyDescriptors(bad))
                await assert.rejects(() => runJobs(js, { ...o, workers: 1, tmpDir: path.join(fd, 'tmp'), slots }), { message: 'invalid opt.slots.max: must be a positive integer' }, `${name} 第 ${k} 值`)
                assert.strictEqual(fs.existsSync(fd), false, `${name} 第 ${k} 值:工作夾與槽位夾皆未建`)
            }
        }
        assert.strictEqual(nEval, 0, '評估器未呼叫')
        //未給 slots 者不檢
        let r = await runJobs(jobs, { mode: 'inProcess', evaluate: async () => ({ v: 1 }) })
        assert.strictEqual(r.results.get('a').ok, true)
    })

    it('CI43 cfg.budget.maxGlobalWorkers 或 cfg.budget 節本身給了而無效 ⇒ createRsi 組裝期拒絕(固定訊息、不建狀態根);checkCfg 列為 fatal', () => {
        let domain = toy.makeDomain()
        let n = 0
        let refuse = (budget, key, msg, label) => {
            let root = dirs(`ci43_${n++}`)
            assert.throws(() => createRsi({ root, domain, budget }), { message: msg }, label)
            assert.strictEqual(fs.existsSync(root), false, `${label}:拒絕先於建立狀態根`)
            assert.deepStrictEqual(checkCfg({ budget }).notes, [{ key, msg, fatal: true }], label)
        }
        for (let v of ['abc', 0, -1, 1.5, 1e20, NaN, Infinity]) {
            refuse({ maxGlobalWorkers: v }, 'cfg.budget.maxGlobalWorkers', 'createRsi: invalid cfg.budget.maxGlobalWorkers: must be a positive integer', `maxGlobalWorkers=${String(v)}`)
        }
        for (let [i, v] of [[], 'x', 5, new Plain({ maxGlobalWorkers: 3 })].entries()) {
            refuse(v, 'cfg.budget', 'createRsi: invalid cfg.budget: must be a readable object', `budget 第 ${i} 值`)
        }
    })

    it('CI44 cfg.budget 之 maxGlobalWorkers 為數字字串照其值, null / 未給 ⇒ 8;其他預算鍵無效仍取預設(行為保持)', () => {
        let domain = toy.makeDomain()
        for (let [i, [budget, want]] of [[{ maxGlobalWorkers: '3' }, 3], [{ maxGlobalWorkers: 1 }, 1], [{ maxGlobalWorkers: null }, 8], [null, 8], [undefined, 8], [{}, 8], [{ arms: 'abc' }, 8]].entries()) {
            let rsi = createRsi({ root: dirs(`ci44_${i}`), domain, budget })
            assert.strictEqual(rsi.budget.maxGlobalWorkers, want, `第 ${i} 值`)
            assert.strictEqual(rsi.runnerOpt().slots.max, want, `第 ${i} 值之 slots.max`)
            assert.strictEqual(rsi.budget.arms, 8, `第 ${i} 值之 arms`)
            assert.deepStrictEqual(checkCfg({ budget }).notes, [], `第 ${i} 值`)
        }
    })
})
