import assert from 'assert'
import fs from 'fs'
import path from 'path'
import util from 'util'
import { spawn, spawnSync } from 'child_process'
import _ from 'lodash-es'
import * as api from '../src/index.mjs'
import { createRsi, runJobs, pidAlive } from '../src/index.mjs'
import { nodeIdOf } from '../src/core/canonical.mjs'
import { readGenRequest, markerStale, PROC_STARTED_AT } from '../src/loop/generation.mjs'
import { reportOf } from '../src/loop/report.mjs'
import { makeDomain, evaluate, createContext, meta, envHash, summarize, carriers } from './tools/toy.mjs'
import { CATALOG } from './tools/toyArms.mjs'
import { makeTmp, FD_TEST, FD_PACK } from './tools/tmpdir.mjs'


//輪內續跑之修正(2026-12-12;審計 rs1089 之 F1–F17 與裁示 Q1–Q3;規則帳本 REC-24)
//  RF01 F1 回收為 stale 之計畫項(node.round = 本輪)仍屬本輪 ⇒ 續跑全數帶上(探針 S)
//  RF02 F2 非末輪之開著之輪:addToRound 不收(RSI_ROUND_CLOSED)
//  RF02b Q1 非末輪之開著之輪(心跳與認領皆已死):開新輪前結案(summary.abandoned、加派記 roundAbandoned、resumed.json 留紀錄)(探針 L)
//  RF03 F3 opt.expectRound:未接手該輪即拋 RSI_ROUND_MISMATCH 而不開新輪;認領者存活時 resumableRound 與 explore 一致(皆不接手)
//  RF04 F4 樹上同輪已結而無完成紀錄者重跑一次(探針 C)
//  RF05 F5 請求寫入後輪已結束 ⇒ 自寫 rejected(roundClosed)並拋 RSI_ROUND_CLOSED(探針 R)
//  RF06 F6 認領 / 心跳之 pid 存活而其現行程序晚於紀錄之時刻啟動(重開機或 pid 重用)⇒ 視為已死而可接續(探針 P)
//  RF07 F7 runner 之 pullMs 非 (0, 2147483647] 之有效數字 ⇒ 2000;有效之十進位數字字串照其值(探針 M)
//  RF08 F13 閒置之等候於 job 結束即喚醒(無尾段之空等)
//  RF09 F9 plan.json 損毀 ⇒ 拋 RSI_ROUND_UNREADABLE(不開新輪;訊息不帶內容)
//  RF09b plan.json 檔首帶 BOM ⇒ 照讀;讀檔失敗(非內容毀損)⇒ 錯誤仍帶 cause
//  RF09c ENOENT 與 ENOTDIR ⇒ 視為檔不存在;其餘之碼 ⇒ 拋 RSI_ROUND_UNREADABLE
//  RF10 F10 受理加派時領域鉤子拋錯 ⇒ 該筆記 admitError(不帶錯誤內容), explore 照常
//  RF11 F14 addToRound 之 opt.round 非正整數 ⇒ RSI_BAD_ARG(訊息不回顯);十進位數字字串照其值
//  RF12 F17 resumed.json 讀不到 ⇒ 接手前拋 RSI_ROUND_UNREADABLE(不認領、不覆寫)
//  RF13 Q2 加派遵守本輪之 useArms(armsRestricted;臂已不在目錄 ⇒ armsUnavailable)
//  RF14 Q2 加派遵守 childBlock(父在樹上者;父為 root 者不問;鉤子拋錯 ⇒ 不擋)
//  RF15 加派之閘門與結果之欄(badRequest / invalidSpec / preGate / occupied / inPlan / excludeArm / accepted 之 item、addProto、origin;請求夾之暫存檔略過)
//  RF15b 規格檢查拋出非 Error 之值 ⇒ 仍為 invalidSpec 並附其文字
//  RF16 存活判定之邊界:無 pid ⇒ 已死;心跳逾 heartbeatStaleMs ⇒ 已死;心跳 pid 已死 ⇒ 已死;心跳新近且 pid 為紀錄者 ⇒ 存活
//  RF17 cfg.resume 未設 ⇒ spawn 之 job 工作夾名逐字為 `${輪名}_${pid}`;啟用 ⇒ 輪名 + 8 碼亂碼(與 plan.json.resumable.tag 同);spawn + shouldPause ⇒ 警告一次(F11、F15)
//  RF18 REC-11 推論:被殺之持有者所寫之生成請求標記, 續跑結束後仍標其 pid(已死 ⇒ markerStale 判失效;接受之行為)
//  RF19 REC-24 盤點:resume.mjs 之整檔寫入皆經 writeJson(原子), 直寫只有 wx 之一處
//  RF20–RF27(外審之補案):已受理而未跑之加派於續跑時併入(Q3)、輪末到達之加派記 roundClosed、同毫秒加派之檔名不相撞(F15)、
//    pid 重用之 60 秒寬限(F6)、非末輪之開著之輪心跳存活即不結案(Q1)、結案前 resumed.json 讀不到即拋(F17)、
//    接手時登記後拋錯即撤除心跳與登記、resumed.json 之接續紀錄與 summary.resumed 同口徑
//  RF28–RF37(變異存活之補案):暫停之回傳帶 reclaimed、接手之鎖內重判心跳、本程序 pid 之寬限含界、協定已改而重跑時不奪存活他程序之認領、
//    resumed.json 之 skipped 只取 { id, why }、admitError 之 why 帶錯誤碼、peekResume 之 skipped 之 why、結案之 summary 之欠額與 ladderGe1、
//    plan.json.resumable 之 nTurning / genFp、續跑之 items 帶 policy
//  RF39–RF43(rs1364):續跑輪報告之計畫臂數、中斷窗所遺之加派補記 roundClosed、結案之 nAddRejected 取實際筆數、rsi.lastRound() 末輪狀態、ADD_CODE_TEXT 結果碼說明
let sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let readJ = (fp) => JSON.parse(fs.readFileSync(fp, 'utf8'))
let fdOf = (root, n) => path.join(root, 'rounds', `r${String(n).padStart(3, '0')}`)
let recsOf = (root, n) => { let fd = path.join(fdOf(root, n), 'nodes'); return fs.existsSync(fd) ? fs.readdirSync(fd).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')) : [] }
let logOf = (fp) => (fs.existsSync(fp) ? fs.readFileSync(fp, 'utf8').trim().split('\n').filter(Boolean).map((l) => { let [pid, kind, id, add] = l.split(' '); return { pid: Number(pid), kind, id, add: add || null } }) : [])
let countOf = (rows, kind, id) => rows.filter((r) => r.kind === kind && r.id === id).length
let codeOf = (fn) => { try { fn(); return null } catch (e) { return e.code } }
let errOf = (fn) => { try { fn(); return null } catch (e) { return e } }
let evaluatorOf = (fpLog, delay) => ({
    mode: 'inProcess',
    createContext,
    ctxOpt: { delayMs: delay },
    meta,
    evaluate: async (spec, ctx, protocol) => {
        let id = nodeIdOf(spec, envHash(spec))
        fs.appendFileSync(fpLog, `${process.pid} start ${id}${protocol && protocol.add ? ` add:${protocol.add.brief}` : ''}\n`)
        let raw = await evaluate(spec, ctx, protocol)
        fs.appendFileSync(fpLog, `${process.pid} end ${id}\n`)
        return raw
    },
})
let mkRsi = (root, fpLog, { delay = 0, resume = true, arms = 3, novelty = 0, workers = 1, domain = {}, extra = {} } = {}) => createRsi({ root, domain: makeDomain({ evaluator: evaluatorOf(fpLog, delay), ...domain }), budget: { arms, novelty, workers }, ...extra, ...(resume ? { resume: true } : {}) }).init()
let seed = async (root, fpLog, o = {}) => { let r = mkRsi(root, fpLog, { ...o, arms: 2, novelty: 2, workers: 2 }); await r.explore({ by: 'seed' }); return r }
//第 2 輪於本程序內暫停(完成 after 個節點後):其餘計畫項維持本程序之認領(本程序之 explore 已結束 ⇒ 視為可接手)
let paused = async (root, fpLog, o = {}) => {
    await seed(root, fpLog, o)
    fs.writeFileSync(fpLog, '')
    let r = mkRsi(root, fpLog, o)
    if (o.beforeRound) { o.beforeRound(r) }
    let ends = () => logOf(fpLog).filter((x) => x.kind === 'end').length
    let ex = await r.explore({ by: 'p', ...(o.useArms ? { useArms: o.useArms } : {}), shouldPause: () => (ends() >= (o.after || 1) ? '暫停' : null) })
    assert.strictEqual(ex.paused && ex.paused.at, 'nodes', '前提:第 2 輪暫停於節點之間')
    let plan = readJ(path.join(fdOf(root, 2), 'plan.json'))
    let ids = plan.items.map((x) => x.id)
    let doneIds = recsOf(root, 2)
    assert.ok(ids.length >= 3 && doneIds.length === (o.after || 1), `前提:計畫 ${ids.length} 項、已完成 ${doneIds.length}`)
    return { r, plan, ids, doneIds, pendIds: ids.filter((id) => !doneIds.includes(id)) }
}
let setClaims = (r, ids, patch) => { for (let id of ids) { let n = r.store.getNode(id); n.claim = { ...n.claim, ...patch }; r.store.putNode(n) } }
//已結束之 pid(短命子程序;回驗已死)
let deadPid = () => { let s = spawnSync(process.execPath, ['-e', ''], { windowsHide: true }); assert.ok(s.pid && !pidAlive(s.pid), '前提:pid 已死'); return s.pid }
//存活之子程序(測後殺之並回驗)
let liveChild = async () => {
    let p = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], { stdio: 'ignore', windowsHide: true })
    await new Promise((resolve) => p.once('spawn', resolve))
    let done = new Promise((resolve) => p.once('exit', resolve))
    return { pid: p.pid, kill: async () => { p.kill(); await done; assert.ok(!pidAlive(p.pid), `子程序 ${p.pid} 仍存活`) } }
}
//玩具領域之格點(遠離種子之樹;未占用)
let ADD_SPEC = { kind: 'point', x: -7, y: 9 }
let ADD_ID = nodeIdOf(ADD_SPEC, envHash(ADD_SPEC))
let ADD_SPEC2 = { kind: 'point', x: -8, y: 9 }
let resOf = (root, n, file) => readJ(path.join(fdOf(root, n), 'add', file.replace(/\.json$/, '.result.json')))
let putReq = (root, n, file, obj) => { let fd = path.join(fdOf(root, n), 'add'); fs.mkdirSync(fd, { recursive: true }); fs.writeFileSync(path.join(fd, file), JSON.stringify(obj)) }

describe('輪內續跑之修正(rs1089b:F1–F17、Q1–Q3)', function () {
    this.timeout(180000)
    let t
    before(() => { t = makeTmp('resumeFix') })
    after(() => { t.cleanup() })
    let dirs = (name) => ({ root: path.join(t.dir, name), fpLog: path.join(t.dir, `${name}.log`) })

    it('RF01 F1:計畫項被回收為 stale(認領者已死)⇒ resumableRound 與續跑仍帶上全部計畫項', async function () {
        let { root, fpLog } = dirs('rf01')
        let { r, ids, doneIds, pendIds } = await paused(root, fpLog)
        setClaims(r, pendIds, { pid: deadPid() })
        let rec = r.store.reclaimStale()
        assert.deepStrictEqual(rec.slice().sort(), pendIds.slice().sort(), '前提:待接手者皆已回收為 stale')
        assert.deepStrictEqual(_.pick(r.resumableRound(), ['round', 'nItems', 'nDone', 'nPending']), { round: 2, nItems: ids.length, nDone: doneIds.length, nPending: pendIds.length })
        let ex = await r.explore({ by: 'resumer' })
        assert.strictEqual(ex.round, 2, '同輪號')
        assert.deepStrictEqual(ex.nodes.map((n) => n.id), ids, '節點 = 原計畫項(含回收為 stale 者)')
        assert.ok(ex.nodes.every((n) => n.status === 'executed'))
        let log = logOf(fpLog)
        for (let id of ids) { assert.strictEqual(countOf(log, 'end', id), 1, `${id.slice(0, 8)} 恰評估一次`) }
        assert.ok(!fs.existsSync(fdOf(root, 3)), '不開新輪')
    })

    it('RF02 F2:開著之輪已非末輪 ⇒ addToRound 指定該輪亦不收(RSI_ROUND_CLOSED;不寫請求)', async function () {
        let { root, fpLog } = dirs('rf02')
        let { r } = await paused(root, fpLog)
        let a = r.addToRound({ spec: ADD_SPEC, brief: '待派' })
        assert.strictEqual(a.round, 2)
        let off = mkRsi(root, fpLog, { resume: false })
        let ex3 = await off.explore({ by: 'off' })
        assert.strictEqual(ex3.round, 3, '前提:未啟用者開第 3 輪(第 2 輪仍開著)')
        assert.ok(!fs.existsSync(path.join(fdOf(root, 2), 'summary.json')))
        assert.strictEqual(codeOf(() => r.addToRound({ spec: ADD_SPEC2 }, { round: 2 })), 'RSI_ROUND_CLOSED', '非末輪不收(F2)')
        assert.strictEqual(fs.readdirSync(path.join(fdOf(root, 2), 'add')).length, 1, '非末輪之請求夾未被寫入')
    })

    it('RF02b Q1:心跳與認領皆已死之非末輪之開著之輪 ⇒ 開新輪前結案(summary.abandoned、未處理之加派記 roundAbandoned、resumed.json 留紀錄;只一次)', async function () {
        let { root, fpLog } = dirs('rf02b')
        let { r, ids, doneIds } = await paused(root, fpLog)
        let a = r.addToRound({ spec: ADD_SPEC, brief: '待派' })
        let off = mkRsi(root, fpLog, { resume: false })
        assert.strictEqual((await off.explore({ by: 'off' })).round, 3, '前提:未啟用者開第 3 輪(第 2 輪仍開著)')
        assert.strictEqual(r.resumableRound(), null, '末輪已結束 ⇒ 無可接續')
        let ex = await r.explore({ by: 'z' })
        assert.strictEqual(ex.round, 4, '開新輪')
        let sm = readJ(path.join(fdOf(root, 2), 'summary.json'))
        assert.deepStrictEqual(_.omit(sm.abandoned, ['at', 'why']), { by: 'z', pid: process.pid, nDone: doneIds.length, nPending: ids.length - doneIds.length, nAddRejected: 1 })
        assert.strictEqual(sm.round, 2)
        assert.strictEqual(sm.nExecuted, doneIds.length, 'summary 之標準鍵照填(loadSummaries 之消費端照讀)')
        for (let k of ['nPlanned', 'noveltyDebt', 'nTurning', 'generation', 'ladders', 'bestS', 'policy']) { assert.ok(k in sm, `summary 有 ${k}`) }
        let res = resOf(root, 2, a.file)
        assert.deepStrictEqual([res.status, res.code, res.round], ['rejected', 'roundAbandoned', 2])
        let rs = readJ(path.join(fdOf(root, 2), 'resumed.json'))
        assert.deepStrictEqual(_.pick(_.last(rs), ['by', 'abandoned', 'done', 'nAddRejected']), { by: 'z', abandoned: true, done: doneIds, nAddRejected: 1 })
        let ex5 = await r.explore({ by: 'z2' })
        assert.strictEqual(ex5.round, 5, '已結案者不再結案、不再接手')
        assert.strictEqual(readJ(path.join(fdOf(root, 2), 'resumed.json')).length, rs.length, '結案只一次')
    })

    it('RF03 F3:opt.expectRound 未接手該輪 ⇒ RSI_ROUND_MISMATCH 且不開新輪;認領者存活 ⇒ resumableRound 為 null 且 explore 亦不接手', async function () {
        let { root, fpLog } = dirs('rf03')
        let { r, pendIds } = await paused(root, fpLog)
        let nRounds = () => fs.readdirSync(path.join(root, 'rounds')).length
        await assert.rejects(r.explore({ by: 'x', expectRound: 3 }), (e) => e.code === 'RSI_ROUND_MISMATCH' && !/\b3\b/.test(e.message))
        await assert.rejects(r.explore({ by: 'x', expectRound: 2, resume: false }), { code: 'RSI_ROUND_MISMATCH' })
        await assert.rejects(r.explore({ by: 'x', expectRound: 2, dry: true }), { code: 'RSI_ROUND_MISMATCH' })
        assert.strictEqual(nRounds(), 2, '未開新輪')
        assert.ok(!fs.existsSync(path.join(fdOf(root, 2), 'resumed.json')), '未寫任何檔')
        //認領者存活(他行程;認領時刻晚於其啟動)⇒ 兩者一致不接手
        let c = await liveChild()
        try {
            setClaims(r, [pendIds[0]], { pid: c.pid, at: new Date().toISOString() })
            assert.strictEqual(r.resumableRound(), null, '認領者存活 ⇒ 不可接續')
            await assert.rejects(r.explore({ by: 'x', expectRound: 2 }), { code: 'RSI_ROUND_MISMATCH' })
            assert.strictEqual(nRounds(), 2)
            let ex = await r.explore({ by: 'y' })
            assert.strictEqual(ex.round, 3, '不接手 ⇒ 開新輪')
            assert.ok(!fs.existsSync(path.join(fdOf(root, 2), 'summary.json')), '認領者存活之輪不結案')
        }
        finally { await c.kill() }
        //expectRound 與可接續之輪相符(第 2 輪已非末輪 ⇒ 另起一案)
        let d = dirs('rf03b')
        let p2 = await paused(d.root, d.fpLog)
        let ex2 = await p2.r.explore({ by: 'x', expectRound: '2' })
        assert.deepStrictEqual([ex2.round, ex2.summary.resumed.nRun], [2, p2.pendIds.length], 'expectRound(十進位數字字串)相符 ⇒ 接續')
    })

    it('RF04 F4:樹上同輪已結而無完成紀錄者 ⇒ 重跑一次', async function () {
        let { root, fpLog } = dirs('rf04')
        let { r, ids, doneIds } = await paused(root, fpLog)
        fs.rmSync(path.join(fdOf(root, 2), 'nodes', `${doneIds[0]}.json`))
        assert.deepStrictEqual(r.store.listIndex().find((x) => x.id === doneIds[0]).status, 'executed', '前提:樹上已結')
        assert.deepStrictEqual(_.pick(r.resumableRound(), ['nDone', 'nPending']), { nDone: 0, nPending: ids.length })
        let ex = await r.explore({ by: 'resumer' })
        assert.strictEqual(ex.round, 2)
        assert.deepStrictEqual(ex.nodes.map((n) => n.id), ids)
        assert.deepStrictEqual(ex.summary.resumed, { nDone: 0, nRun: ids.length })
        let log = logOf(fpLog)
        assert.strictEqual(countOf(log, 'end', doneIds[0]), 2, '無完成紀錄者重跑')
        assert.deepStrictEqual(recsOf(root, 2).sort(), ids.slice().sort(), '完成紀錄補齊')
    })

    it('RF05 F5:請求寫入後輪已結束 ⇒ 自寫 rejected(roundClosed)並拋 RSI_ROUND_CLOSED', async function () {
        let { root, fpLog } = dirs('rf05')
        let { r } = await paused(root, fpLog)
        let fdAdd = path.join(fdOf(root, 2), 'add')
        let mk = fs.mkdirSync
        //於請求寫入之前一刻(建請求夾時)寫出 summary.json ⇒ 模擬 explore 之節點階段恰於此時結束
        fs.mkdirSync = function (p, ...rest) { let out = mk.call(fs, p, ...rest); if (path.resolve(String(p)) === path.resolve(fdAdd)) { fs.writeFileSync(path.join(fdOf(root, 2), 'summary.json'), '{}') } return out }
        let e = null
        try { e = errOf(() => r.addToRound({ spec: ADD_SPEC })) }
        finally { fs.mkdirSync = mk }
        assert.strictEqual(e && e.code, 'RSI_ROUND_CLOSED')
        let files = fs.readdirSync(fdAdd).sort()
        assert.strictEqual(files.length, 2, files.join(','))
        let res = readJ(path.join(fdAdd, files.find((f) => f.endsWith('.result.json'))))
        assert.deepStrictEqual([res.status, res.code, res.round], ['rejected', 'roundClosed', 2])
    })

    it('RF06 F6:認領 / 心跳之 pid 存活而其現行程序晚於紀錄之時刻啟動 ⇒ 已死(可接續);紀錄晚於其啟動 ⇒ 存活', async function () {
        let { root, fpLog } = dirs('rf06')
        let { r, ids, pendIds } = await paused(root, fpLog)
        let c = await liveChild()
        let fpHb = path.join(fdOf(root, 2), '.alive.json')
        try {
            setClaims(r, pendIds, { pid: c.pid, at: '2000-01-01T00:00:00.000Z' })
            assert.strictEqual(_.get(r.resumableRound(), 'round'), 2, '認領早於該 pid 之現行程序 ⇒ 已死')
            fs.writeFileSync(fpHb, JSON.stringify({ pid: c.pid, pidStartedAt: null, beatAt: new Date().toISOString() }))
            assert.strictEqual(r.resumableRound(), null, '心跳新近且晚於該 pid 之啟動 ⇒ 存活')
            fs.writeFileSync(fpHb, JSON.stringify({ pid: c.pid, pidStartedAt: null, beatAt: new Date(Date.now() - 10 * 60000).toISOString() }))
            assert.strictEqual(_.get(r.resumableRound(), 'round'), 2, '心跳早於該 pid 之現行程序(10 分鐘前;未逾 2 小時)⇒ 已死')
            let ex = await r.explore({ by: 'resumer' })
            assert.deepStrictEqual([ex.round, ex.nodes.map((n) => n.id)], [2, ids])
        }
        finally { await c.kill() }
    })

    //閒置等候之事件同步(rs1364):評估於指定事件到達時放行(保險期限只避免事件缺失時掛住, 不作判斷);回事件清單
    let idleRun = async (pullMs, releaseOn) => {
        let release, safety = null
        let gate = new Promise((res) => { release = res })
        let events = []
        let r = await runJobs([{ id: 'k', spec: { x: 1 } }], {
            mode: 'inProcess',
            workers: 2,
            ...(pullMs === undefined ? {} : { pullMs }),
            evaluate: async () => { await Promise.race([gate, new Promise((res) => { safety = setTimeout(res, 20000) })]); clearTimeout(safety); return { v: 1 } },
            pullJobs: () => [],
            onTrace: (e) => { events.push({ ...e }); if (e.type === releaseOn) { release() } },
        })
        assert.strictEqual(r.results.get('k').ok, true)
        return events
    }

    it('RF07 F7:pullMs 非有效之計時值 ⇒ 2000(不空轉);十進位數字字串照其值', async function () {
        let warn = process.emitWarning
        let warned = []
        process.emitWarning = (w, ...rest) => { warned.push(String(w)); return undefined }
        try {
            for (let v of [Infinity, true, '0x10', 0, -5, null, 2147483648]) {
                let events = await idleRun(v, 'idleStart')
                assert.deepStrictEqual(events[0], { type: 'idleStart', pullMs: 2000 }, `pullMs ${String(v)} ⇒ 預設 2000`)
            }
        }
        finally { process.emitWarning = warn }
        assert.deepStrictEqual(warned.filter((w) => /TimeoutOverflow|does not fit/.test(w)), [], '不以溢位之值設計時器')
        let events = await idleRun('50', 'idleTimeout')
        assert.deepStrictEqual(events.slice(0, 2), [{ type: 'idleStart', pullMs: 50 }, { type: 'idleTimeout' }], 'pullMs \'50\' ⇒ 50 毫秒')
    })

    it('RF08 F13:閒置之 worker 於 job 結束即收尾(不等滿 pullMs)', async function () {
        let events = await idleRun(60000, 'idleStart')
        assert.deepStrictEqual(events, [{ type: 'idleStart', pullMs: 60000 }, { type: 'idleWake' }], '以喚醒收尾, 非逾時')
    })

    it('RF09 F9:末輪之 plan.json 損毀 ⇒ resumableRound 與 explore 拋 RSI_ROUND_UNREADABLE(不開新輪、訊息不帶內容);加派結果損毀亦然', async function () {
        let { root, fpLog } = dirs('rf09')
        let { r } = await paused(root, fpLog)
        let fpPlan = path.join(fdOf(root, 2), 'plan.json')
        let good = fs.readFileSync(fpPlan, 'utf8')
        fs.writeFileSync(fpPlan, '{"秘密":')
        let e = errOf(() => r.resumableRound())
        assert.strictEqual(e && e.code, 'RSI_ROUND_UNREADABLE')
        assert.ok(!e.message.includes('秘密') && e.message.includes('plan.json'), e.message)
        assert.ok(!('cause' in e) && !util.inspect(e).includes('秘密'), '不帶 cause:原解析錯誤之訊息含檔案內容片段')
        await assert.rejects(r.explore({ by: 'x' }), { code: 'RSI_ROUND_UNREADABLE' })
        assert.strictEqual(codeOf(() => r.addToRound({ spec: ADD_SPEC })), 'RSI_ROUND_UNREADABLE')
        assert.ok(!fs.existsSync(fdOf(root, 3)), '不開新輪')
        fs.writeFileSync(fpPlan, good)
        let a = r.addToRound({ spec: ADD_SPEC })
        fs.writeFileSync(path.join(fdOf(root, 2), 'add', a.file.replace(/\.json$/, '.result.json')), 'x{')
        assert.strictEqual(codeOf(() => r.resumableRound()), 'RSI_ROUND_UNREADABLE', '加派結果損毀 ⇒ 不當作無')
    })
    it('RF09b plan.json 檔首帶 BOM ⇒ 照讀(可接續之輪與不帶 BOM 者同);讀檔失敗(路徑為資料夾)⇒ 仍帶 cause', async function () {
        let { root, fpLog } = dirs('rf09b')
        let { r } = await paused(root, fpLog)
        let fpPlan = path.join(fdOf(root, 2), 'plan.json')
        let good = fs.readFileSync(fpPlan, 'utf8')
        let want = r.resumableRound()
        assert.ok(want, '前提:有可接續之輪')
        fs.writeFileSync(fpPlan, `\ufeff${good}`)
        assert.deepStrictEqual(r.resumableRound(), want)
        fs.rmSync(fpPlan); fs.mkdirSync(fpPlan)
        let e = errOf(() => r.resumableRound())
        assert.deepStrictEqual([e && e.code, e && e.cause && e.cause.code], ['RSI_ROUND_UNREADABLE', 'EISDIR'])
    })
    it('RF09c 讀檔之失敗政策:ENOENT 與 ENOTDIR(上層是檔案)⇒ 視為檔不存在;其餘之碼 ⇒ RSI_ROUND_UNREADABLE 並帶 cause', async function () {
        let { root, fpLog } = dirs('rf09c')
        let { r } = await paused(root, fpLog)
        let fpPlan = path.join(fdOf(root, 2), 'plan.json')
        //上層是檔案者, Windows 得 ENOENT、其他平台得 ENOTDIR ⇒ 以替身對 plan.json 之讀取拋出各碼, 各平台得同一結果
        let orig = fs.readFileSync
        let got = (code) => {
            let n = 0
            fs.readFileSync = function (p, ...rest) {
                if (path.resolve(String(p)) === path.resolve(fpPlan)) {
                    n++
                    throw Object.assign(new Error(`${code}: 替身`), { code })
                }
                return orig.call(fs, p, ...rest)
            }
            let v = null
            try {
                v = r.resumableRound()
            }
            catch (err) {
                v = [err.code, err.cause && err.cause.code, err.message]
            }
            finally {
                fs.readFileSync = orig
            }
            assert.ok(n > 0, '前提:讀過 plan.json')
            return v
        }
        //檔不存在 ⇒ 無可接續之輪
        for (let code of ['ENOENT', 'ENOTDIR']) {
            assert.strictEqual(got(code), null, code)
        }
        //讀不到不等於無;訊息指名輪夾與檔名並附錯誤碼(不帶內容)
        for (let code of ['EACCES', 'EBUSY', 'EISDIR']) {
            assert.deepStrictEqual(got(code), ['RSI_ROUND_UNREADABLE', code, `輪內續跑:讀不到 r002/plan.json(${code})`])
        }
        //拋出物不帶錯誤碼者以 error 代之
        assert.deepStrictEqual(got(undefined), ['RSI_ROUND_UNREADABLE', undefined, '輪內續跑:讀不到 r002/plan.json(error)'])

        //列不出加派夾:同一政策, 訊息指名夾並附錯誤碼
        let fdAdd = path.join(fdOf(root, 2), 'add')
        let origList = fs.readdirSync
        let listed = (code) => {
            fs.readdirSync = function (p, ...rest) {
                if (path.resolve(String(p)) === path.resolve(fdAdd)) {
                    throw Object.assign(new Error('替身'), code === undefined ? {} : { code })
                }
                return origList.call(fs, p, ...rest)
            }
            try {
                r.resumableRound()
                return null
            }
            catch (err) {
                return [err.code, err.message]
            }
            finally {
                fs.readdirSync = origList
            }
        }
        assert.deepStrictEqual(listed('EACCES'), ['RSI_ROUND_UNREADABLE', '輪內續跑:列不出 r002/add(EACCES)'])
        assert.deepStrictEqual(listed(undefined), ['RSI_ROUND_UNREADABLE', '輪內續跑:列不出 r002/add(error)'])
    })

    it('RF10 F10:受理加派時 gates.pre 拋錯 ⇒ 該筆記 admitError(不帶錯誤內容), 本輪照常;addToRound 同碼', async function () {
        let { root, fpLog } = dirs('rf10')
        let pre = (spec) => { if (spec.kind === 'point' && spec.x === -7) { throw new Error('秘密內容') } return { ok: true } }
        let { r, ids } = await paused(root, fpLog, { domain: { gates: { pre } } })
        putReq(root, 2, '0_req.json', { v: 1, spec: ADD_SPEC })
        putReq(root, 2, '1_req.json', { v: 1, spec: ADD_SPEC2 })
        let ex = await r.explore({ by: 'resumer' })
        assert.strictEqual(ex.round, 2)
        let r0 = resOf(root, 2, '0_req.json')
        assert.deepStrictEqual([r0.status, r0.code], ['rejected', 'admitError'])
        assert.ok(!r0.why.includes('秘密'), r0.why)
        assert.strictEqual(resOf(root, 2, '1_req.json').status, 'accepted', '他筆不受影響')
        assert.deepStrictEqual(ex.nodes.map((n) => n.id), [...ids, nodeIdOf(ADD_SPEC2, envHash(ADD_SPEC2))])
        //addToRound 之預檢:同一結果碼(訊息與 why 不帶錯誤內容)
        let d = dirs('rf10b')
        let p2 = await paused(d.root, d.fpLog, { domain: { gates: { pre } } })
        let e = errOf(() => p2.r.addToRound({ spec: ADD_SPEC }))
        assert.deepStrictEqual([e && e.code, e && e.reason], ['RSI_ADD_REJECTED', 'admitError'])
        assert.ok(!e.message.includes('秘密') && !e.why.includes('秘密'), e.why)
    })

    it('RF11 F14:addToRound 之 opt.round 非正整數 ⇒ RSI_BAD_ARG(訊息不回顯);十進位數字字串照其值', async function () {
        let { root, fpLog } = dirs('rf11')
        let { r } = await paused(root, fpLog)
        for (let v of [1.5, true, '0x2', 0, -1, Infinity, '2.0e0x', [2], { n: 2 }]) {
            let e = errOf(() => r.addToRound({ spec: ADD_SPEC }, { round: v }))
            assert.strictEqual(e && e.code, 'RSI_BAD_ARG', `round ${JSON.stringify(v)}`)
            assert.ok(!e.message.includes(String(v)), `訊息不回顯:${e.message}`)
        }
        assert.strictEqual(codeOf(() => r.addToRound({ spec: ADD_SPEC }, { round: 3 })), 'RSI_ROUND_CLOSED', '正整數而非末輪')
        assert.strictEqual(r.addToRound({ spec: ADD_SPEC }, { round: '2' }).round, 2, '十進位數字字串 ⇒ 2')
        assert.strictEqual(r.addToRound({ spec: ADD_SPEC2 }, 'x').round, 2, 'opt 非物件 ⇒ 視為未給(末輪)')
    })

    it('RF12 F17:resumed.json 讀不到 ⇒ 接手前拋 RSI_ROUND_UNREADABLE(不認領、不覆寫、不開新輪)', async function () {
        let { root, fpLog } = dirs('rf12')
        let { r, pendIds } = await paused(root, fpLog)
        let fpRs = path.join(fdOf(root, 2), 'resumed.json')
        fs.writeFileSync(fpRs, 'x{')
        let before = pendIds.map((id) => r.store.getNode(id).claim)
        await assert.rejects(r.explore({ by: 'x' }), { code: 'RSI_ROUND_UNREADABLE' })
        assert.strictEqual(fs.readFileSync(fpRs, 'utf8'), 'x{', '不覆寫')
        assert.deepStrictEqual(pendIds.map((id) => r.store.getNode(id).claim), before, '未認領')
        assert.ok(!fs.existsSync(fdOf(root, 3)), '不開新輪')
        assert.ok(!fs.existsSync(path.join(fdOf(root, 2), '.alive.json')), '未起心跳')
        fs.writeFileSync(fpRs, '{"a":1}')
        await assert.rejects(r.explore({ by: 'x' }), { code: 'RSI_ROUND_UNREADABLE' }, '非陣列亦拋')
    })

    it('RF13 Q2:加派遵守本輪之 useArms(續跑取 plan.json.useArms);所選臂已不在目錄 ⇒ armsUnavailable', async function () {
        let { root, fpLog } = dirs('rf13')
        let o = { extra: { arms: { catalog: CATALOG } }, useArms: ['px'] }
        let { r, ids } = await paused(root, fpLog, o)
        assert.deepStrictEqual(readJ(path.join(fdOf(root, 2), 'plan.json')).useArms, ['px'], '前提:本輪限臂 px')
        let e = errOf(() => r.addToRound({ spec: ADD_SPEC, op: 'P.y' }))
        assert.deepStrictEqual([e && e.code, e && e.reason, e && e.id], ['RSI_ADD_REJECTED', 'armsRestricted', ADD_ID])
        assert.strictEqual(codeOf(() => r.addToRound({ spec: ADD_SPEC })), 'RSI_ADD_REJECTED', '未給 op ⇒ 不在所選臂')
        let a = r.addToRound({ spec: ADD_SPEC, op: 'P.x' })
        assert.strictEqual(a.id, ADD_ID, '所選臂之算子 ⇒ 受理')
        putReq(root, 2, '0_y.json', { v: 1, spec: ADD_SPEC2, op: 'P.y' })
        let ex = await r.explore({ by: 'resumer' })
        assert.strictEqual(ex.round, 2)
        let ry = resOf(root, 2, '0_y.json')
        assert.deepStrictEqual([ry.status, ry.code], ['rejected', 'armsRestricted'], '執行中之受理同一限制')
        assert.deepStrictEqual(ex.nodes.map((n) => n.id), [...ids, ADD_ID])
        //目錄已變(所選臂不在)⇒ armsUnavailable
        let d = dirs('rf13b')
        let p2 = await paused(d.root, d.fpLog, o)
        let fpPlan = path.join(fdOf(d.root, 2), 'plan.json')
        fs.writeFileSync(fpPlan, JSON.stringify({ ...readJ(fpPlan), useArms: ['nope'] }))
        let e2 = errOf(() => p2.r.addToRound({ spec: ADD_SPEC, op: 'P.x' }))
        assert.deepStrictEqual([e2 && e2.code, e2 && e2.reason], ['RSI_ADD_REJECTED', 'armsUnavailable'])
    })

    it('RF14 Q2:加派遵守 childBlock(父在樹上者);父為 root ⇒ 不問;鉤子拋錯 ⇒ 不擋', async function () {
        let { root, fpLog } = dirs('rf14')
        let seen = []
        let childBlock = ({ child, parent }) => { seen.push(parent.id); if (child.spec.x === -7) { return '擋 x=-7' } if (child.spec.x === -9) { throw new Error('鉤子壞了') } return null }
        let { r } = await paused(root, fpLog, { domain: { childBlock } })
        let parentId = r.store.listIndex().find((x) => x.status === 'executed').id
        seen.length = 0
        let e = errOf(() => r.addToRound({ spec: ADD_SPEC, parentId, op: 'P.x' }))
        assert.deepStrictEqual([e && e.code, e && e.reason, e && e.why], ['RSI_ADD_REJECTED', 'childBlock', '擋 x=-7'])
        assert.ok(seen.includes(parentId), '鉤子收到父之視圖')
        assert.strictEqual(r.addToRound({ spec: ADD_SPEC }).id, ADD_ID, '父為 root ⇒ 不問鉤子')
        let s9 = { kind: 'point', x: -9, y: 9 }
        assert.strictEqual(r.addToRound({ spec: s9, parentId }).id, nodeIdOf(s9, envHash(s9)), '鉤子拋錯 ⇒ 不擋(REC-17)')
    })

    it('RF15 加派之閘門與結果之欄:各結果碼、accepted 之 item / addProto / origin、請求夾之暫存檔與結果檔不當請求', async function () {
        let { root, fpLog } = dirs('rf15')
        let pre = (spec) => (spec.kind === 'point' && spec.x === -6 ? { ok: false, why: 'g6' } : (spec.kind === 'point' && spec.x === -5 ? { ok: false } : { ok: true }))
        let excludeArm = (spec) => (spec.kind === 'point' && spec.x === -4 ? { exclude: true, why: 'ex4' } : (spec.kind === 'point' && spec.x === -3 ? (() => { throw new Error('x') })() : null))
        let { r, ids, pendIds } = await paused(root, fpLog, { domain: { gates: { pre }, excludeArm } })
        let rej = (req) => { let e = errOf(() => r.addToRound(req)); return e ? _.pick(e, ['code', 'reason', 'why', 'id']) : null }
        assert.deepStrictEqual(rej({}), { code: 'RSI_ADD_REJECTED', reason: 'badRequest' })
        assert.deepStrictEqual(rej(null).reason, 'badRequest')
        let inv = rej({ spec: { kind: 'point', x: 99, y: 0 } })
        assert.deepStrictEqual([inv.reason, inv.id], ['invalidSpec', nodeIdOf({ kind: 'point', x: 99, y: 0 }, envHash())])
        assert.match(inv.why, /超出範圍/)
        assert.deepStrictEqual(_.pick(rej({ spec: { kind: 'point', x: -6, y: 9 } }), ['reason', 'why']), { reason: 'preGate', why: 'g6' })
        assert.deepStrictEqual(_.pick(rej({ spec: { kind: 'point', x: -5, y: 9 } }), ['reason', 'why']), { reason: 'preGate', why: 'pre gate' })
        let exec = r.store.listIndex().find((x) => x.status === 'executed' && !ids.includes(x.id))
        assert.deepStrictEqual(_.pick(rej({ spec: r.store.getNode(exec.id).spec }), ['reason', 'why', 'id']), { reason: 'occupied', why: '樹上已executed', id: exec.id })
        let inPlanSpec = r.store.getNode(pendIds[0]).spec
        assert.deepStrictEqual(_.pick(rej({ spec: inPlanSpec }), ['reason', 'id']), { reason: 'inPlan', id: pendIds[0] })
        //請求夾:執行中之受理(續跑時)
        putReq(root, 2, '0_ex.json', { v: 1, spec: { kind: 'point', x: -4, y: 9 } })
        putReq(root, 2, '1_exThrow.json', { v: 1, spec: { kind: 'point', x: -3, y: 9 }, op: 'myOp', reason: '理由', by: 'mc', parentId: 'root', brief: '  簡述  ' })
        putReq(root, 2, '2_plan.json', { v: 1, spec: inPlanSpec })
        putReq(root, 2, '3_blank.json', { v: 1, spec: ADD_SPEC, brief: '   ', by: '' })
        putReq(root, 2, '.4_tmp.json', { v: 1, spec: ADD_SPEC2 })
        putReq(root, 2, '5_nospec.json', { v: 1 })
        let ex = await r.explore({ by: 'resumer' })
        assert.strictEqual(ex.round, 2)
        let r0 = resOf(root, 2, '0_ex.json')
        assert.deepStrictEqual(_.pick(r0, ['status', 'code', 'why', 'round', 'file', 'by']), { status: 'rejected', code: 'excludeArm', why: 'ex4', round: 2, file: '0_ex.json', by: 'resumer' })
        let s3 = { kind: 'point', x: -3, y: 9 }
        let id3 = nodeIdOf(s3, envHash(s3))
        let r1 = resOf(root, 2, '1_exThrow.json')
        assert.deepStrictEqual(_.pick(r1, ['status', 'id', 'addProto']), { status: 'accepted', id: id3, addProto: { brief: '簡述' } }, 'excludeArm 拋錯 ⇒ 不排除;brief 去頭尾空白')
        assert.deepStrictEqual(r1.item, { id: id3, kindOf: 'added', parentId: 'root', op: 'myOp', specHash: r1.item.specHash, reason: '理由', spec: s3 })
        assert.deepStrictEqual(_.pick(r.store.getNode(id3).origin, ['topic', 'operator', 'reason', 'by']), { topic: 'added', operator: 'myOp', reason: '理由', by: 'mc' })
        assert.deepStrictEqual(_.pick(resOf(root, 2, '2_plan.json'), ['status', 'code', 'id']), { status: 'rejected', code: 'inPlan', id: pendIds[0] })
        let r3 = resOf(root, 2, '3_blank.json')
        assert.strictEqual(r3.status, 'accepted')
        assert.strictEqual(r3.addProto, undefined, '空白之 brief ⇒ 無 addProto')
        assert.deepStrictEqual(_.pick(r.store.getNode(ADD_ID).origin, ['operator', 'reason', 'by']), { operator: 'added', reason: '' }, 'op 未給 ⇒ added;by 空字串 ⇒ 不記')
        assert.ok(!fs.existsSync(path.join(fdOf(root, 2), 'add', '.4_tmp.result.json')), '以 . 開頭者為暫存, 不受理')
        assert.deepStrictEqual(_.pick(resOf(root, 2, '5_nospec.json'), ['status', 'code']), { status: 'rejected', code: 'badRequest' })
        let log = logOf(fpLog)
        assert.strictEqual(log.find((x) => x.kind === 'start' && x.id === id3).add, 'add:簡述', '協定帶 add.brief')
        assert.deepStrictEqual(ex.nodes.map((n) => n.id), [...ids, id3, ADD_ID], '節點 = 計畫項 + 受理者(依請求檔名之序)')
        let codes = (await import('../src/loop/resume.mjs')).ADD_CODES
        for (let f of fs.readdirSync(path.join(fdOf(root, 2), 'add')).filter((x) => x.endsWith('.result.json'))) { let x = readJ(path.join(fdOf(root, 2), 'add', f)); if (x.status === 'rejected') { assert.ok(codes.includes(x.code), `${f}:${x.code} 屬固定詞彙`) } }
    })

    it('RF15b 加派之規格檢查拋出非 Error 之值(null 原型物件)⇒ 仍以結果碼 invalidSpec 拒絕並附其文字, 不把該值拋給呼叫端', async function () {
        let { root, fpLog } = dirs('rf15b')
        let validateSpec = (spec) => {
            if (spec.kind === 'point' && spec.x === -8) {
                throw Object.assign(Object.create(null), { a: 1 })
            }
        }
        let { r } = await paused(root, fpLog, { domain: { validateSpec } })
        let e = errOf(() => r.addToRound({ spec: { kind: 'point', x: -8, y: 9 } }))
        assert.deepStrictEqual([e && e.code, e && e.reason, e && e.why], ['RSI_ADD_REJECTED', 'invalidSpec', '{"a":1}'])
    })

    it('RF16 存活判定之邊界:無 pid ⇒ 已死;心跳逾 heartbeatStaleMs ⇒ 已死;心跳 pid 已死 ⇒ 已死', async function () {
        let { root, fpLog } = dirs('rf16')
        let { r, pendIds } = await paused(root, fpLog)
        let c = await liveChild()
        let fpHb = path.join(fdOf(root, 2), '.alive.json')
        try {
            setClaims(r, pendIds, { pid: c.pid, at: new Date().toISOString() })
            assert.strictEqual(r.resumableRound(), null, '前提:認領者存活')
            setClaims(r, pendIds, { pid: null })
            assert.strictEqual(_.get(r.resumableRound(), 'round'), 2, '認領無 pid ⇒ 已死')
            fs.writeFileSync(fpHb, JSON.stringify({ pid: deadPid(), beatAt: new Date().toISOString() }))
            assert.strictEqual(_.get(r.resumableRound(), 'round'), 2, '心跳之 pid 已死 ⇒ 已死')
            fs.writeFileSync(fpHb, JSON.stringify({ pid: c.pid, beatAt: new Date(Date.now() - 5000).toISOString() }))
            let stale = mkRsi(root, fpLog, { extra: { generation: { heartbeatStaleMs: 1000 } } })
            assert.strictEqual(_.get(stale.resumableRound(), 'round'), 2, '心跳逾 heartbeatStaleMs ⇒ 已死')
            let fresh = mkRsi(root, fpLog, { extra: { generation: { heartbeatStaleMs: 3600000 } } })
            assert.strictEqual(fresh.resumableRound(), null, '心跳未逾 ⇒ 存活')
        }
        finally { await c.kill() }
    })

    it('RF38 存活判定之 generation.heartbeatStaleMs:null ⇒ 2 小時(5 秒前之心跳不接手);給了而無效 ⇒ 組裝期拒絕, 組裝後改壞者判定時拒絕且不接手', async function () {
        let { root, fpLog } = dirs('rf38')
        let { r, pendIds } = await paused(root, fpLog)
        let c = await liveChild()
        let fpHb = path.join(fdOf(root, 2), '.alive.json')
        let msg = 'invalid cfg.generation.heartbeatStaleMs: must be a positive number'
        try {
            //認領無 pid ⇒ 已死:可否接續只看心跳
            setClaims(r, pendIds, { pid: null, at: new Date().toISOString() })
            fs.writeFileSync(fpHb, JSON.stringify({ pid: c.pid, beatAt: new Date(Date.now() - 5000).toISOString() }))
            for (let v of [null, undefined]) {
                let x = mkRsi(root, fpLog, { extra: { generation: { heartbeatStaleMs: v } } })
                assert.strictEqual(x.resumableRound(), null, `heartbeatStaleMs=${v}:心跳存活 ⇒ 不可接續`)
            }
            //null = 預設 2 小時之邊界(以固定之 Date.now 判):心跳年齡恰 2 小時 ⇒ 存活;多 1 ms ⇒ 停滯而可接續
            let beatAt = new Date().toISOString()
            fs.writeFileSync(fpHb, JSON.stringify({ pid: c.pid, beatAt }))
            let y = mkRsi(root, fpLog, { extra: { generation: { heartbeatStaleMs: null } } })
            let real = Date.now
            try {
                Date.now = () => Date.parse(beatAt) + 7200000
                assert.strictEqual(y.resumableRound(), null, '恰 2 小時 ⇒ 存活')
                Date.now = () => Date.parse(beatAt) + 7200001
                assert.ok(y.resumableRound(), '多 1 ms ⇒ 停滯而可接續')
            }
            finally {
                Date.now = real
            }
            for (let v of ['', 0, -1, 'abc']) {
                assert.throws(() => mkRsi(root, fpLog, { extra: { generation: { heartbeatStaleMs: v } } }), { message: `createRsi: ${msg}` }, `heartbeatStaleMs=${JSON.stringify(v)}`)
            }
            //心跳停 3 小時(有效值下可接續)而組裝後之值改壞 ⇒ 判定拒絕;認領與輪之紀錄不動
            fs.writeFileSync(fpHb, JSON.stringify({ pid: c.pid, beatAt: new Date(Date.now() - 3 * 3600000).toISOString() }))
            let x = mkRsi(root, fpLog)
            x.cfg.generation = { heartbeatStaleMs: -1 }
            let claimsBefore = pendIds.map((id) => JSON.stringify(x.store.getNode(id).claim))
            assert.throws(() => x.resumableRound(), { message: msg })
            assert.throws(() => x.lastRound(), { message: msg })
            await assert.rejects(x.explore({ by: 'bad' }), { message: msg })
            assert.deepStrictEqual([pendIds.map((id) => JSON.stringify(x.store.getNode(id).claim)), fs.existsSync(path.join(fdOf(root, 2), 'summary.json')), recsOf(root, 2).length], [claimsBefore, false, 1], '拒絕時不接手、不結案、不執行')
            x.cfg.generation = { heartbeatStaleMs: null }
            assert.ok(x.resumableRound(), '對照:有效之值下該輪可接續(上列之拒絕確實擋住了接手)')
            //有效值照用(1 毫秒)⇒ 5 秒前之心跳停滯 ⇒ 可接續
            fs.writeFileSync(fpHb, JSON.stringify({ pid: c.pid, beatAt: new Date(Date.now() - 5000).toISOString() }))
            assert.ok(mkRsi(root, fpLog, { extra: { generation: { heartbeatStaleMs: 1 } } }).resumableRound(), 'heartbeatStaleMs=1:心跳停滯 ⇒ 可接續')
        }
        finally { await c.kill() }
    })

    it('RF17 cfg.resume 未設 ⇒ spawn 之 job 工作夾名逐字為 `${輪名}_${pid}`;啟用 ⇒ 輪名 + 8 碼亂碼(= plan.json.resumable.tag);spawn + shouldPause ⇒ 警告一次', async function () {
        let TOY = path.join(FD_TEST, 'tools', 'toy.mjs')
        let mk = (name, resume) => createRsi({ root: path.join(t.dir, name), domain: makeDomain({ evaluator: { mode: 'spawn', module: TOY } }), budget: { arms: 2, novelty: 2, workers: 1, maxGlobalWorkers: 2 }, ...(resume ? { resume: true } : {}) }).init()
        let off = mk('rf17off', false)
        await off.explore({ by: 'x' })
        assert.deepStrictEqual(fs.readdirSync(path.join(off.paths.tmp, 'jobs')).filter((f) => !f.startsWith('.')), [`r001_${process.pid}`])
        let on = mk('rf17on', true)
        let warns = []
        let w = console.warn
        console.warn = (...a) => { warns.push(a.join(' ')) }
        try {
            await on.explore({ by: 'x', shouldPause: () => null })
            await on.explore({ by: 'x', shouldPause: () => null })
        }
        finally { console.warn = w }
        let tag1 = readJ(path.join(on.paths.rounds, 'r001', 'plan.json')).resumable.tag
        let tag2 = readJ(path.join(on.paths.rounds, 'r002', 'plan.json')).resumable.tag
        assert.match(tag1, /^r001_[0-9A-Za-z]{8}$/)
        assert.match(tag2, /^r002_[0-9A-Za-z]{8}$/)
        assert.notStrictEqual(tag1.slice(5), tag2.slice(5), '每次開輪各取亂碼')
        let jobs = fs.readdirSync(path.join(on.paths.tmp, 'jobs')).filter((f) => !f.startsWith('.'))
        assert.ok(jobs.includes(tag1) && jobs.every((f) => [tag1, tag2].includes(f)), `工作夾名 = 該輪之 resumable.tag:${jobs}`)
        assert.strictEqual(warns.filter((x) => /spawn 模式不支援節點之間之暫停/.test(x)).length, 1, '警告一次')
        //加派請求之檔名 = 時刻(36 進位定寬 9 碼)+ 8 碼亂碼(F15:genID);末輪 r002 若已結束則另以本程序暫停之輪驗
        let d = dirs('rf17add')
        let p = await paused(d.root, d.fpLog)
        let a = p.r.addToRound({ spec: ADD_SPEC })
        assert.match(a.file, /^[0-9a-z]{9}_[0-9A-Za-z]{8}\.json$/, a.file)
    })

    it('RF18 REC-11 推論:被殺之持有者所寫之生成請求標記, 續跑後仍標其 pid ⇒ markerStale 判失效(接受之行為)', async function () {
        let { root, fpLog } = dirs('rf18')
        let r0 = await seed(root, fpLog)
        fs.writeFileSync(fpLog, '')
        //第 2 輪:臂 5(新區域 2:載體已用罄 ⇒ 欠額 > 0 ⇒ 寫生成請求標記;展開 3)、子程序於第 1 個節點完成後被殺
        let c = spawn(process.execPath, [path.join(FD_TEST, 'tools', 'resumeChild.mjs'), root, '5', '2', '1', '1500', fpLog], { stdio: 'ignore', windowsHide: true })
        let done = new Promise((resolve) => c.once('exit', resolve))
        let t0 = Date.now()
        while (recsOf(root, 2).length < 1 && Date.now() - t0 < 60000) { await sleep(100) }
        assert.ok(recsOf(root, 2).length >= 1, '前提:第 1 個節點已完成')
        c.kill()
        await done
        assert.ok(!pidAlive(c.pid))
        let m0 = readGenRequest(r0.paths)
        assert.ok(m0 && m0.pid === c.pid, `前提:標記由子程序所寫:${JSON.stringify(m0)}`)
        assert.match(String(markerStale(m0, r0.paths)), /持有者 pid \d+ 已死/, '中斷後:標記判失效')
        let r = mkRsi(root, fpLog, { arms: 5, novelty: 2 })
        assert.strictEqual(_.get(r.resumableRound(), 'round'), 2, '前提:第 2 輪可接續')
        //續跑中(接手後完成 1 個節點即暫停 ⇒ 本輪仍開著):標記仍標被殺者 ⇒ 判失效 ⇒ 他輪之生成判定可接手此請求(REC-11 之推論;接受之行為)
        let nEnd = () => logOf(fpLog).filter((x) => x.kind === 'end').length
        let e0 = nEnd()
        let ex1 = await r.explore({ by: 'resumer', shouldPause: () => (nEnd() >= e0 + 1 ? '暫停' : null) })
        assert.deepStrictEqual([ex1.round, ex1.paused && ex1.paused.at], [2, 'nodes'])
        let m1 = readGenRequest(r.paths)
        assert.ok(m1 && m1.pid === c.pid, '續跑不改寫標記之持有者')
        assert.match(String(markerStale(m1, r.paths)), /持有者 pid \d+ 已死/, '續跑中仍判失效')
        let ex = await r.explore({ by: 'resumer' })
        assert.strictEqual(ex.round, 2, '接續至完成')
        let m = readGenRequest(r.paths)
        assert.ok(m && m.pid === c.pid)
        assert.strictEqual(markerStale(m, r.paths), null, '本輪已結束(summary 在)⇒ 標記有效(完成之輪之標記仍有效)')
    })

    it('RF19 REC-24 盤點:resume.mjs 之整檔寫入皆經 writeJson(原子);fs 之直寫只有 wx 之一處;不引用 Math.random 與 os', function () {
        let src = fs.readFileSync(path.join(FD_PACK, 'src', 'loop', 'resume.mjs'), 'utf8')
        let code = src.split(/\r?\n/).filter((l) => !/^\s*(\/\/|\*)/.test(l)).join('\n')
        assert.strictEqual((code.match(/fs\.writeFileSync\(/g) || []).length, 1, '直寫只一處')
        assert.ok(/fs\.writeFileSync\([^\n]*\{ flag: 'wx' \}\)/.test(code), '該處為 wx(他方已寫之結果不覆寫)')
        assert.strictEqual((code.match(/writeJson\(/g) || []).length, 7, 'writeJson 之站點(7):加派請求、受理結果、輪末 / 結案之結果、resumed.json、完成紀錄、結案之 summary、結案後依實際拒收數更正 summary')
        assert.ok(!/Math\.random/.test(code) && !/from 'os'/.test(code))
    })

    it('RF20 Q3:已受理而未跑之加派(結果檔在、無完成紀錄)⇒ 續跑時併入節點清單並跑之', async function () {
        let { root, fpLog } = dirs('rf20')
        let { r, ids } = await paused(root, fpLog)
        let a = r.addToRound({ spec: ADD_SPEC, brief: '待派' })
        let nEnd = () => logOf(fpLog).filter((x) => x.kind === 'end').length
        let e0 = nEnd()
        let ex1 = await r.explore({ by: 'p2', shouldPause: () => (nEnd() >= e0 + 1 ? '暫停' : null) })
        assert.deepStrictEqual([ex1.round, ex1.paused && ex1.paused.at], [2, 'nodes'], '前提:續跑後再暫停')
        assert.strictEqual(resOf(root, 2, a.file).status, 'accepted', '前提:加派已受理')
        let done = recsOf(root, 2)
        assert.ok(!done.includes(ADD_ID), '前提:加派尚未跑(無完成紀錄)')
        assert.deepStrictEqual(_.pick(r.resumableRound(), ['nItems', 'nDone', 'nPending']), { nItems: ids.length + 1, nDone: done.length, nPending: ids.length + 1 - done.length }, '已受理之加派計入本輪')
        let ex = await r.explore({ by: 'resumer' })
        assert.strictEqual(ex.round, 2)
        assert.deepStrictEqual(ex.nodes.map((n) => n.id), [...ids, ADD_ID], '節點 = 計畫項 + 已受理之加派')
        assert.strictEqual(r.store.getNode(ADD_ID).status, 'executed')
        assert.strictEqual(countOf(logOf(fpLog), 'end', ADD_ID), 1, '加派恰評估一次')
        assert.ok(recsOf(root, 2).includes(ADD_ID), '加派之完成紀錄已寫')
    })

    it('RF21 輪末:最後一次取用之後、summary 之前到達之加派 ⇒ 輪末記 rejected(roundClosed);不併入本輪', async function () {
        let { root, fpLog } = dirs('rf21')
        await seed(root, fpLog)
        let r = mkRsi(root, fpLog)
        let orig = r.store.resolveFrontier
        let a = null
        //前緣結案(finish 之內、寫 summary 之前)時寫入請求
        r.store.resolveFrontier = (...args) => { if (!a) { a = r.addToRound({ spec: ADD_SPEC }) } return orig(...args) }
        let ex = null
        try { ex = await r.explore({ by: 'x' }) }
        finally { r.store.resolveFrontier = orig }
        assert.ok(a && a.round === 2, '前提:請求已於第 2 輪之輪末寫入')
        let res = resOf(root, 2, a.file)
        assert.deepStrictEqual(_.pick(res, ['status', 'code', 'round', 'file']), { status: 'rejected', code: 'roundClosed', round: 2, file: a.file })
        assert.match(res.why, /節點階段已結束/)
        assert.ok(!ex.nodes.some((n) => n.id === ADD_ID), '不併入本輪')
    })

    it('RF22 F15:同一毫秒之兩次加派 ⇒ 檔名不相撞(兩個請求皆在)', async function () {
        let { root, fpLog } = dirs('rf22')
        let { r } = await paused(root, fpLog)
        let now = Date.now
        let fixed = now()
        let a = null, b = null
        Date.now = () => fixed
        try { a = r.addToRound({ spec: ADD_SPEC }); b = r.addToRound({ spec: ADD_SPEC2 }) }
        finally { Date.now = now }
        assert.strictEqual(a.file.slice(0, 9), b.file.slice(0, 9), '前提:同一時刻之前綴')
        assert.notStrictEqual(a.file, b.file, '亂碼使檔名相異')
        let fd = path.join(fdOf(root, 2), 'add')
        assert.deepStrictEqual([readJ(path.join(fd, a.file)).spec, readJ(path.join(fd, b.file)).spec], [ADD_SPEC, ADD_SPEC2], '兩個請求皆在(未互相覆寫)')
    })

    it('RF23 F6:pid 重用之寬限(60 秒):紀錄早於該 pid 之現行程序之啟動 30 秒 ⇒ 仍存活;90 秒 ⇒ 已死', async function () {
        let { root, fpLog } = dirs('rf23')
        let { r, pendIds } = await paused(root, fpLog)
        let c = await liveChild()
        try {
            let t0 = Date.now()
            setClaims(r, pendIds, { pid: c.pid, at: new Date(t0 - 30000).toISOString() })
            assert.strictEqual(r.resumableRound(), null, '早於啟動 30 秒(寬限內)⇒ 存活')
            setClaims(r, pendIds, { pid: c.pid, at: new Date(t0 - 90000).toISOString() })
            assert.strictEqual(_.get(r.resumableRound(), 'round'), 2, '早於啟動 90 秒(逾寬限)⇒ 已死')
        }
        finally { await c.kill() }
    })

    it('RF24 Q1:非末輪之開著之輪, 認領皆已死而心跳存活 ⇒ 不結案', async function () {
        let { root, fpLog } = dirs('rf24')
        let { r } = await paused(root, fpLog)
        let off = mkRsi(root, fpLog, { resume: false })
        assert.strictEqual((await off.explore({ by: 'off' })).round, 3, '前提:第 2 輪已非末輪')
        let c = await liveChild()
        try {
            fs.writeFileSync(path.join(fdOf(root, 2), '.alive.json'), JSON.stringify({ pid: c.pid, pidStartedAt: null, beatAt: new Date().toISOString() }))
            let ex = await r.explore({ by: 'z' })
            assert.strictEqual(ex.round, 4, '開新輪')
            assert.ok(!fs.existsSync(path.join(fdOf(root, 2), 'summary.json')), '心跳存活 ⇒ 不結案')
            assert.ok(!fs.existsSync(path.join(fdOf(root, 2), 'resumed.json')), '不留結案紀錄')
        }
        finally { await c.kill() }
    })

    it('RF25 F17:非末輪之開著之輪之 resumed.json 讀不到 ⇒ 結案前拋 RSI_ROUND_UNREADABLE(不寫 summary、不記加派結果、不開新輪)', async function () {
        let { root, fpLog } = dirs('rf25')
        let { r } = await paused(root, fpLog)
        let a = r.addToRound({ spec: ADD_SPEC })
        let off = mkRsi(root, fpLog, { resume: false })
        assert.strictEqual((await off.explore({ by: 'off' })).round, 3, '前提:第 2 輪已非末輪')
        let fpRs = path.join(fdOf(root, 2), 'resumed.json')
        fs.writeFileSync(fpRs, 'x{')
        await assert.rejects(r.explore({ by: 'z' }), { code: 'RSI_ROUND_UNREADABLE' })
        assert.ok(!fs.existsSync(path.join(fdOf(root, 2), 'summary.json')), '不寫 summary')
        assert.ok(!fs.existsSync(path.join(fdOf(root, 2), 'add', a.file.replace(/\.json$/, '.result.json'))), '加派不記結果')
        assert.strictEqual(fs.readFileSync(fpRs, 'utf8'), 'x{', '不覆寫')
        assert.ok(!fs.existsSync(fdOf(root, 4)), '不開新輪')
    })

    it('RF26 接手:鎖內登記之後拋錯 ⇒ 撤除心跳與登記(其後同程序之續跑仍可接手)', async function () {
        let { root, fpLog } = dirs('rf26')
        let { r, ids } = await paused(root, fpLog)
        let orig = r.store.resumeClaims
        //guard(登記本程序:起心跳 + 進行中集合)成功之後拋錯 ⇒ 模擬逐項判定或寫檔失敗
        r.store.resumeClaims = (xs, o) => orig(xs, { ...o, guard: () => { let g = o.guard(); if (g !== false) { throw Object.assign(new Error('模擬:登記後拋錯'), { code: 'X_TEST' }) } return g } })
        try { await assert.rejects(r.explore({ by: 'x' }), { code: 'X_TEST' }) }
        finally { r.store.resumeClaims = orig }
        assert.ok(!fs.existsSync(path.join(fdOf(root, 2), '.alive.json')), '心跳已撤除')
        let ex = await r.explore({ by: 'resumer' })
        assert.deepStrictEqual([ex.round, ex.nodes.map((n) => n.id)], [2, ids], '登記已撤除 ⇒ 同程序之續跑仍接手')
    })

    it('RF27 resumed.json 之接續紀錄於協定比對之後寫:協定已改而重跑者記入 run(與 summary.resumed 同口徑)', async function () {
        let { root, fpLog } = dirs('rf27')
        let { r, ids } = await paused(root, fpLog)
        let ex = await r.explore({ by: 'resumer', protocol: { v: 2 } })
        assert.deepStrictEqual(ex.summary.resumed, { nDone: 0, nRun: ids.length }, '前提:協定已改 ⇒ 已完成者亦重跑')
        let row = _.last(readJ(path.join(fdOf(root, 2), 'resumed.json')))
        assert.deepStrictEqual(row.done, [], '無沿用者')
        assert.deepStrictEqual(row.run.slice().sort(), ids.slice().sort(), 'run = 本次接手並跑者(含協定已改而重跑者)')
    })

    //節點階段暫停於第 2 輪(本程序;完成 1 個節點後):回 { ex, fd }, onPause(fd) 於暫停判定時呼叫一次(本輪仍在本程序進行中)
    let pauseFresh = async (root, fpLog, onPause = null) => {
        await seed(root, fpLog)
        fs.writeFileSync(fpLog, '')
        let r = mkRsi(root, fpLog)
        let ends = () => logOf(fpLog).filter((x) => x.kind === 'end').length
        let called = false
        let ex = await r.explore({ by: 'p', shouldPause: () => { if (ends() < 1) { return null } if (!called && onPause) { called = true; onPause(r, fdOf(root, 2)) } return '暫停' } })
        assert.strictEqual(ex.paused && ex.paused.at, 'nodes', '前提:第 2 輪暫停於節點之間')
        return { r, ex, fd: fdOf(root, 2) }
    }

    it('RF28 暫停之回傳與一般回傳同帶 reclaimed(= plan.json.reclaimed)', async function () {
        let { root, fpLog } = dirs('rf28')
        let { ex, fd } = await pauseFresh(root, fpLog)
        assert.ok(Array.isArray(ex.reclaimed), '暫停之回傳帶 reclaimed(陣列)')
        assert.deepStrictEqual(ex.reclaimed, readJ(path.join(fd, 'plan.json')).reclaimed, '與 plan.json 之 reclaimed 同')
    })

    it('RF29 接手之鎖內重判:候選判定之後、鎖內登記之前他 session 起了心跳 ⇒ 不接手(開新輪;不覆寫其心跳、不寫 resumed.json)', async function () {
        let { root, fpLog } = dirs('rf29')
        let { r } = await paused(root, fpLog)
        let c = await liveChild()
        let fpHb = path.join(fdOf(root, 2), '.alive.json')
        let orig = r.store.resumeClaims
        //接手之 resumeClaims(帶 guard)被呼叫時(候選判定已過、尚未取鎖)他 session 起心跳
        r.store.resumeClaims = (xs, o) => { if (o && o.guard) { fs.writeFileSync(fpHb, JSON.stringify({ pid: c.pid, pidStartedAt: null, beatAt: new Date().toISOString() })) } return orig(xs, o) }
        try {
            let ex = await r.explore({ by: 'x' })
            assert.strictEqual(ex.round, 3, '鎖內重判心跳存活 ⇒ 不接手(開新輪)')
            assert.strictEqual(readJ(fpHb).pid, c.pid, '他 session 之心跳未被覆寫')
            assert.ok(!fs.existsSync(path.join(fdOf(root, 2), 'resumed.json')), '不寫接續紀錄')
        }
        finally { r.store.resumeClaims = orig; await c.kill() }
    })

    it('RF30 F6:本程序 pid 之認領(本輪在本程序進行中):紀錄恰早於本程序之啟動 60 秒 ⇒ 仍存活(寬限含界);早 60001 毫秒 ⇒ 前一個同 pid 之程序所留(已死)', async function () {
        let { root, fpLog } = dirs('rf30')
        let self0 = Date.parse(PROC_STARTED_AT)
        let got = null
        await pauseFresh(root, fpLog, (r, fd) => {
            let ids = readJ(path.join(fd, 'plan.json')).items.map((x) => x.id)
            let done = recsOf(root, 2)
            let pend = ids.filter((id) => !done.includes(id))
            //同步執行(心跳之計時器插不進來):改認領時刻、移除心跳後判可接續
            let at = (ms) => { setClaims(r, pend, { pid: process.pid, at: new Date(self0 - ms).toISOString() }); fs.rmSync(path.join(fd, '.alive.json'), { force: true }); return _.get(r.resumableRound(), 'round', null) }
            got = { n: pend.length, a: at(60000), b: at(60001) }
        })
        assert.ok(got && got.n >= 1, '前提:有待跑之計畫項')
        assert.deepStrictEqual([got.a, got.b], [null, 2], '恰 60 秒 ⇒ 存活(不可接續);60001 毫秒 ⇒ 已死(可接續)')
    })

    it('RF31 協定已改而重跑:已完成之項於重新認領前被存活之他程序認領 ⇒ 不奪(CAS 之存活判定;本程序 pid 除外)', async function () {
        let { root, fpLog } = dirs('rf31')
        let { r, doneIds } = await paused(root, fpLog)
        let id = doneIds[0]
        let c = await liveChild()
        let orig = r.store.resumeClaims
        //reconcile 之重新認領(帶 rerun 而無 guard)之前:模擬他程序已認領該項(競態)
        r.store.resumeClaims = (xs, o) => { if (o && !o.guard && xs.includes(id)) { let n = r.store.getNode(id); r.store.putNode({ ...n, status: 'running', claim: { ...n.claim, pid: c.pid, round: 2, at: new Date().toISOString(), by: 'other' } }) } return orig(xs, o) }
        try {
            fs.writeFileSync(fpLog, '')
            let ex = await r.explore({ by: 'resumer', protocol: { v: 2 } })
            assert.strictEqual(ex.round, 2, '前提:接手第 2 輪')
            assert.strictEqual(countOf(logOf(fpLog), 'start', id), 0, '存活之他程序所認領者不重跑')
            assert.strictEqual(r.store.getNode(id).claim.pid, c.pid, '認領未被奪')
        }
        finally { r.store.resumeClaims = orig; await c.kill() }
    })

    it('RF32 resumed.json 之接續紀錄之 skipped 只取 { id, why }(plan.json.skipped 之其餘欄不帶)', async function () {
        let { root, fpLog } = dirs('rf32')
        let { r } = await paused(root, fpLog)
        let fpPlan = path.join(fdOf(root, 2), 'plan.json')
        fs.writeFileSync(fpPlan, JSON.stringify({ ...readJ(fpPlan), skipped: [{ id: 'sk1', why: '略過之理由', spec: { kind: 'point', x: 1, y: 1 } }] }))
        let ex = await r.explore({ by: 'resumer' })
        assert.strictEqual(ex.round, 2, '前提:接手第 2 輪')
        assert.deepStrictEqual(_.last(readJ(path.join(fdOf(root, 2), 'resumed.json'))).skipped, [{ id: 'sk1', why: '略過之理由' }])
    })

    it('RF33 F10:受理拋錯 ⇒ why 帶錯誤碼(無碼則錯誤類別名), 不帶錯誤內容', async function () {
        let { root, fpLog } = dirs('rf33')
        let pre = (spec) => {
            if (spec.kind === 'point' && spec.x === -7) { throw Object.assign(new Error('秘密內容'), { code: 'E_GATE_X' }) }
            if (spec.kind === 'point' && spec.x === -8) { throw new TypeError('秘密內容') }
            return { ok: true }
        }
        let { r } = await paused(root, fpLog, { domain: { gates: { pre } } })
        putReq(root, 2, '0_code.json', { v: 1, spec: ADD_SPEC })
        putReq(root, 2, '1_name.json', { v: 1, spec: ADD_SPEC2 })
        let ex = await r.explore({ by: 'resumer' })
        assert.strictEqual(ex.round, 2, '前提:接手第 2 輪')
        let w = ['0_code.json', '1_name.json'].map((f) => resOf(root, 2, f))
        assert.deepStrictEqual(w.map((x) => [x.code, x.why]), [['admitError', '受理時拋錯(E_GATE_X)'], ['admitError', '受理時拋錯(TypeError)']])
    })

    it('RF34 peekResume:樹上已結而非重跑之項 ⇒ skipped 之 why 為「已<status>」', async function () {
        let { root, fpLog } = dirs('rf34')
        let { r, doneIds } = await paused(root, fpLog)
        assert.ok(doneIds.every((id) => r.store.getNode(id).status === 'executed'), '前提:已完成者為 executed')
        let pk = r.store.peekResume(doneIds, { round: 2 })
        assert.deepStrictEqual(pk.skipped, doneIds.map((id) => ({ id, why: '已executed' })))
    })

    it('RF35 Q1:結案之 summary:resumable.debt 缺 ⇒ noveltyDebt / noveltyNeed 為 0;ladderGe1 = 已完成之 executed 中 ladder ≥ 1 者(恰為 1 者計入、無 ladder 者不計)', async function () {
        let { root, fpLog } = dirs('rf35')
        let { r, doneIds } = await paused(root, fpLog, { after: 2 })
        let [a, b] = doneIds.map((id) => r.store.getNode(id))
        assert.ok(a.status === 'executed' && b.status === 'executed' && a.score && b.score, '前提:兩個已完成者皆 executed 且有 score')
        r.store.putNode({ ...a, score: { ...a.score, ladder: 1 } })
        r.store.putNode({ ...b, score: _.omit(b.score, ['ladder']) })
        assert.ok(r.store.getNode(a.id).score.ladder === 1 && !('ladder' in r.store.getNode(b.id).score), '前提:ladder 已改')
        let off = mkRsi(root, fpLog, { resume: false })
        assert.strictEqual((await off.explore({ by: 'off' })).round, 3, '前提:第 2 輪已非末輪')
        let fpPlan = path.join(fdOf(root, 2), 'plan.json')
        let pj = readJ(fpPlan)
        fs.writeFileSync(fpPlan, JSON.stringify({ ...pj, resumable: { ...pj.resumable, debt: null } }))
        assert.strictEqual((await r.explore({ by: 'z' })).round, 4, '前提:結案後開新輪')
        let sm = readJ(path.join(fdOf(root, 2), 'summary.json'))
        assert.ok(sm.abandoned, '前提:第 2 輪已結案')
        assert.deepStrictEqual([sm.noveltyDebt, sm.noveltyNeed], [0, 0], 'resumable.debt 缺 ⇒ 0')
        assert.strictEqual(sm.ladderGe1, 1, 'ladder 恰為 1 者計入;無 ladder 者不計')
    })

    it('RF36 plan.json.resumable:genFp = 本輪寫入之生成請求之 fp;nTurning = 轉折提案數(轉折停用 ⇒ 0)', async function () {
        let { root, fpLog } = dirs('rf36')
        await seed(root, fpLog)
        let r = mkRsi(root, fpLog, { arms: 5, novelty: 2 })
        let ex = await r.explore({ by: 'g' })
        assert.ok(ex.generation && ex.generation.fp, '前提:本輪寫了生成請求(欠額 > 0)')
        let rs = readJ(path.join(fdOf(root, 2), 'plan.json')).resumable
        assert.strictEqual(rs.genFp, ex.generation.fp)
        assert.strictEqual(rs.nTurning, ex.turning ? ex.turning.proposals.length : 0)
        let d = dirs('rf36b')
        await seed(d.root, d.fpLog)
        let r2 = mkRsi(d.root, d.fpLog, { extra: { turning: { enabled: false } } })
        let ex2 = await r2.explore({ by: 't' })
        assert.strictEqual(ex2.turning, null, '前提:轉折停用')
        assert.strictEqual(readJ(path.join(fdOf(d.root, 2), 'plan.json')).resumable.nTurning, 0, '轉折停用 ⇒ 0')
    })

    it('RF37 續跑之 items 與開輪時同形:各項帶 policy(= plan.json.policy)', async function () {
        let { root, fpLog } = dirs('rf37')
        let { r, plan } = await paused(root, fpLog)
        assert.ok(plan.policy !== undefined && plan.policy !== null, '前提:plan.json 有 policy')
        let ex = await r.explore({ by: 'resumer' })
        assert.strictEqual(ex.round, 2, '前提:接手第 2 輪')
        assert.ok(ex.items.length >= 1)
        for (let it of ex.items) { assert.deepStrictEqual(it.policy, plan.policy, `${it.id.slice(0, 8)} 之 policy`) }
    })

    it('RF39 續跑輪之報告之「計畫 N 臂」取開輪時第一次計畫之各類臂數(不得為 0)', async function () {
        let { root, fpLog } = dirs('rf39')
        //第三個載體:第 1 輪(冷啟動)用前兩個, 第 2 輪之新區域額度取第三個
        let domain = { carriers: { ...carriers, c3: { kind: 'point', x: 12, y: -12 } } }
        let { r, plan } = await paused(root, fpLog, { arms: 4, novelty: 1, domain })
        let k = _.countBy(plan.items, 'kindOf')
        let [nExp, nNov, nGlo] = [k.expand || 0, k.novelty || 0, k.global || 0]
        assert.ok(nExp > 0 && nNov > 0 && !_.size(plan.rejected) && !_.size(plan.skipped), `前提:兩類皆有臂、無拒絕與跳過:${JSON.stringify(k)}`)
        assert.strictEqual((await r.explore({ by: 'resumer' })).round, 2, '前提:接手第 2 輪')
        let rep = fs.readFileSync(path.join(fdOf(root, 2), 'report.md'), 'utf8')
        let line = rep.split('\n').find((l) => l.startsWith('- 計畫 '))
        assert.ok(line && line.startsWith(`- 計畫 ${nExp + nNov + nGlo} 臂(展開 ${nExp} / 新區域 ${nNov} / 全域 ${nGlo});`), `報告列:${line}`)
        assert.ok(!rep.includes('重計畫'), '開輪時未重計畫 ⇒ 續跑輪之報告亦無重計畫列')
    })

    it('RF39b 報告之計畫列:各類臂數、認領、跳過、執行、錯誤、閘門拒絕各取其數', function () {
        let node = (id, status) => ({ id, parent: 'root', status, spec: {} })
        //各欄之值互異(執行 3 ≠ 非執行 2;錯誤 1 ≠ 非錯誤 4)
        let nodes = [node('aaaaaaaa', 'executed'), node('bbbbbbbb', 'executed'), node('eeeeeeee', 'executed'), node('cccccccc', 'error'), node('dddddddd', 'rejected')]
        let skipped = [{ id: 's1', spec: {}, why: 'v' }, { id: 's2', spec: {}, why: 'v' }]
        let text = reportOf({ domain: {}, cfg: {} }, 7, { expand: [{}], novelty: [{}, {}], global: [] }, nodes, [{ id: 'r1', spec: {}, why: 'w' }], { skipped })
        assert.ok(text.includes('\n- 計畫 3 臂(展開 1 / 新區域 2 / 全域 0);認領 5;他 session 已認領而跳過 2;執行 3;錯誤 1;閘門拒絕 1\n'), text.split('\n').find((l) => l.startsWith('- 計畫 ')))
    })

    it('RF44 已結束之輪之加派夾讀不到 ⇒ 警告(固定訊息含輪名與錯誤碼)而照開新輪', async function () {
        let { root, fpLog } = dirs('rf44')
        let { r } = await paused(root, fpLog)
        assert.strictEqual((await r.explore({ by: 'resumer' })).round, 2, '前提:第 2 輪完成')
        for (let n of [1, 2]) { //兩個已結束之輪之加派夾位置皆為一般檔 ⇒ 列舉失敗;各輪各警告一次
            fs.rmSync(path.join(fdOf(root, n), 'add'), { recursive: true, force: true })
            fs.writeFileSync(path.join(fdOf(root, n), 'add'), 'x')
        }
        let warns = []
        let warn = console.warn
        console.warn = (s) => { warns.push(String(s)) }
        try { assert.strictEqual((await r.explore({ by: 'next' })).round, 3, '照開新輪') }
        finally { console.warn = warn }
        for (let name of ['r001', 'r002']) {
            assert.ok(warns.some((s) => new RegExp(`^w-recursi explore:${name} 之未處理加派無法補記結果\\([A-Z_]+\\)$`).test(s)), `${name}:${JSON.stringify(warns)}`)
        }
    })

    it('RF45 開輪時所見之生成請求標記記入 plan.json.resumable.genSeen(續跑時據以清除)', async function () {
        let { root, fpLog } = dirs('rf45')
        let marker = { at: new Date().toISOString(), round: 'r001', roundDir: path.join(root, 'rounds', 'r001'), by: 'other', pid: process.pid, debt: 9, streak: 1 }
        let { plan } = await paused(root, fpLog, { beforeRound: (r) => fs.writeFileSync(r.paths.genRequest, JSON.stringify(marker)) })
        assert.deepStrictEqual(plan.resumable.genSeen, marker)
    })

    it('RF40 輪末寫 summary 之後、記結果之前中斷所遺之加派 ⇒ 下一次開輪前記 rejected(roundClosed)', async function () {
        let { root, fpLog } = dirs('rf40')
        let { r } = await paused(root, fpLog)
        assert.strictEqual((await r.explore({ by: 'resumer' })).round, 2, '前提:第 2 輪完成')
        assert.ok(fs.existsSync(path.join(fdOf(root, 2), 'summary.json')), '前提:summary 已寫')
        putReq(root, 2, 'zz-left.json', { v: 1, at: new Date().toISOString(), spec: ADD_SPEC, brief: '中斷所遺' })
        assert.strictEqual((await r.explore({ by: 'next' })).round, 3, '前提:開新輪')
        assert.deepStrictEqual(_.pick(resOf(root, 2, 'zz-left.json'), ['status', 'code', 'round']), { status: 'rejected', code: 'roundClosed', round: 2 })
    })

    it('RF41 結案時於計數與寫 summary 之間到達之加派 ⇒ summary 與 resumed.json 之 nAddRejected 取實際筆數', async function () {
        let { root, fpLog } = dirs('rf41')
        let inject = false
        let domain = {
            summarize: (s) => {
                if (inject) {
                    inject = false
                    putReq(root, 2, 'zz-late.json', { v: 1, at: new Date().toISOString(), spec: ADD_SPEC2, brief: '晚到' })
                }
                return summarize(s)
            },
        }
        let { r } = await paused(root, fpLog, { domain })
        r.addToRound({ spec: ADD_SPEC, brief: '待派' })
        let off = mkRsi(root, fpLog, { resume: false })
        assert.strictEqual((await off.explore({ by: 'off' })).round, 3, '前提:第 2 輪已非末輪')
        inject = true
        assert.strictEqual((await r.explore({ by: 'z' })).round, 4, '前提:結案後開新輪')
        assert.strictEqual(inject, false, '前提:晚到之請求於結案中寫入')
        assert.strictEqual(resOf(root, 2, 'zz-late.json').code, 'roundAbandoned', '前提:晚到者亦記結果')
        let sm = readJ(path.join(fdOf(root, 2), 'summary.json'))
        let rs = readJ(path.join(fdOf(root, 2), 'resumed.json'))
        assert.deepStrictEqual([sm.abandoned.nAddRejected, _.last(rs).nAddRejected], [2, 2])
    })

    it('RF42 rsi.lastRound():末輪狀態之唯讀查詢(resumableRound() 回 null 時可分原因;resumable 與之一致)', async function () {
        let { root, fpLog } = dirs('rf42')
        let empty = mkRsi(root, fpLog)
        assert.strictEqual(empty.lastRound(), null, '尚無任何輪')
        await seed(root, fpLog)
        assert.deepStrictEqual(empty.lastRound(), { round: 1, open: false, resumable: false, why: 'finished' })
        //進行中(本程序之 explore 於評估中查):心跳存活
        let seen = []
        let probe = null
        let ev = evaluatorOf(fpLog, 0)
        let watch = { ...ev, evaluate: async (spec, ctx, protocol) => { seen.push([probe.lastRound(), probe.resumableRound()]); return ev.evaluate(spec, ctx, protocol) } }
        probe = mkRsi(root, fpLog, { domain: { evaluator: watch } })
        let ex = await probe.explore({ by: 'run', shouldPause: () => (seen.length ? '暫停' : null) })
        assert.strictEqual(ex.paused && ex.paused.at, 'nodes', '前提:第 2 輪暫停於節點之間')
        assert.deepStrictEqual(seen[0], [{ round: 2, open: true, resumable: false, why: 'running' }, null])
        //暫停後:可接續
        assert.deepStrictEqual(probe.lastRound(), { round: 2, open: true, resumable: true, why: null })
        assert.strictEqual(probe.resumableRound().round, 2)
        let off = mkRsi(root, fpLog, { resume: false })
        assert.deepStrictEqual([off.lastRound(), off.resumableRound()], [{ round: 2, open: true, resumable: false, why: 'resumeOff' }, null])
        //認領者存活(他行程)
        let plan = readJ(path.join(fdOf(root, 2), 'plan.json'))
        let done = recsOf(root, 2)
        let pend = plan.items.map((x) => x.id).filter((id) => !done.includes(id))
        let c = await liveChild()
        try {
            setClaims(probe, [pend[0]], { pid: c.pid, at: new Date().toISOString() })
            assert.deepStrictEqual([probe.lastRound(), probe.resumableRound()], [{ round: 2, open: true, resumable: false, why: 'claimed' }, null])
        }
        finally { await c.kill() }
        //無可接手亦無已完成
        fs.mkdirSync(fdOf(root, 3))
        fs.writeFileSync(path.join(fdOf(root, 3), 'plan.json'), JSON.stringify({ resumable: { v: 1 }, items: [] }))
        assert.deepStrictEqual([probe.lastRound(), probe.resumableRound()], [{ round: 3, open: true, resumable: false, why: 'empty' }, null])
        //未寫可接續資訊之輪(未以 cfg.resume 開, 或寫計畫前即中斷)
        fs.mkdirSync(fdOf(root, 4))
        assert.deepStrictEqual([probe.lastRound(), probe.resumableRound()], [{ round: 4, open: false, resumable: false, why: 'noPlan' }, null])
    })

    it('RF43 ADD_CODE_TEXT:每個加派結果碼有一句固定說明(凍結;鍵與序 = ADD_CODES)', async function () {
        let text = api.ADD_CODE_TEXT
        assert.ok(text && Object.isFrozen(text), '凍結之物件')
        assert.deepStrictEqual(Object.keys(text), api.ADD_CODES)
        assert.strictEqual(api.ADD_CODES.length, 12)
        for (let k of api.ADD_CODES) { assert.ok(typeof text[k] === 'string' && text[k].length > 0, k) }
        //拋出之 reason 可直接查說明
        let { root, fpLog } = dirs('rf43')
        let { r } = await paused(root, fpLog)
        let e = errOf(() => r.addToRound({}))
        assert.strictEqual(e && e.reason, 'badRequest')
        assert.ok(text[e.reason])
    })
})
