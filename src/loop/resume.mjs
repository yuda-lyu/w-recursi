import fs from 'fs'
import path from 'path'
import countBy from 'lodash-es/countBy.js'
import get from 'lodash-es/get.js'
import isArray from 'lodash-es/isArray.js'
import isFunction from 'lodash-es/isFunction.js'
import isPlainObject from 'lodash-es/isPlainObject.js'
import isString from 'lodash-es/isString.js'
import last from 'lodash-es/last.js'
import maxBy from 'lodash-es/maxBy.js'
import _pick from 'lodash-es/pick.js'
import size from 'lodash-es/size.js'
import iseint from 'wsemi/src/iseint.mjs'
import genErr from 'wsemi/src/genErr.mjs'
import genID from 'wsemi/src/genID.mjs'
import execProcessList from 'wsemi/src/execProcessList.mjs'
import fsReadJson from 'wsemi/src/fsReadJson.mjs'
import { specHash, nodeIdOf, nowIso } from '../core/canonical.mjs'
import { hookErrText } from '../core/hookResult.mjs'
import { whereOf, writeJson } from '../core/jsonl.mjs'
import { listRoundDirs, roundNumOf, roundNameOf } from '../core/paths.mjs'
import { pidAlive } from '../core/proc.mjs'
import { OCCUPIED, STATUS } from '../tree/store.mjs'
import { jobKey } from '../eval/runner.mjs'
import { startHeartbeat, readHeartbeat, HEARTBEAT_MS, HEARTBEAT_STALE_MS, PROC_STARTED_AT } from './generation.mjs'
import { readerOf } from '../core/optNum.mjs'


//—— 輪內續跑與加派(2026-12-11 起;2026-12-12 自 explore.mjs 抽出;cfg.resume === true 才啟用;未設 ⇒ explore 不經此檔之任何寫入, 行為逐字同改前)——
//  輪之檔案(規則帳本 REC-24 列其單一寫者、鎖與半檔):
//    rounds/rNNN/plan.json 另帶 resumable = { v, tag, debt, genSeen, nTurning, genFp }(開輪時寫;續跑只讀, 不重出計畫)
//    rounds/rNNN/nodes/<id>.json = 節點之完成紀錄 { v, id, round, key(job 鍵), status, at, by, pid }(節點入樹之後才原子寫入 ⇒ 有此檔 = 該節點已完成且已入樹)
//    rounds/rNNN/resumed.json = 各次接續與結案之紀錄(陣列;只增;讀不到即拋, 不以空覆寫)
//    rounds/rNNN/add/<名>.json = 加派之請求(addToRoundOf 原子寫);<名>.result.json = 處理結果(accepted / rejected;code 為固定詞彙, 見 ADD_CODES)
//  同程序內進行中之輪夾(activeRounds):本程序之認領 / 心跳視為存活;不在其中者(同程序暫停後再續)視為可接手
let activeRounds = new Set()
let keyOfFd = (fd) => path.resolve(fd)
let resumeOnOf = (rsi) => get(rsi.cfg, 'resume', false) === true
let recPathOf = (fdRound, id) => path.join(fdRound, 'nodes', `${id}.json`)
let FINAL = [STATUS.EXECUTED, STATUS.ERROR, STATUS.REJECTED]
let nArmsOf = (plan) => ({ expand: size(plan && plan.expand), novelty: size(plan && plan.novelty), global: size(plan && plan.global) })

//讀檔與列舉之失敗政策(檔案管線:讀不到不等於空):只有「檔不存在」視為「無」(wsemi fsReadJson 之 state 'missing':ENOENT, 及上層是檔案者 —— Windows 為 ENOENT、其他平台為 ENOTDIR, 兩者同判);
//  其餘(權限、占用、解析失敗等)一律拋 code RSI_ROUND_UNREADABLE(訊息只帶輪夾與檔名, 不帶內容;解析失敗者不帶 cause:原解析錯誤之訊息含檔案內容片段)
let readStrict = (fp) => {
    let r = fsReadJson(fp)
    if (!r.error) { return r.success }
    if (r.state === 'missing') { return null }
    if (r.state === 'corrupt') { throw genErr('RSI_ROUND_UNREADABLE', `輪內續跑:${whereOf(fp)} 非 JSON(檔已損毀;不當作不存在)`) }
    throw genErr('RSI_ROUND_UNREADABLE', `輪內續跑:讀不到 ${whereOf(fp)}(${get(r, 'cause.code') || 'error'})`, { cause: r.cause })
}
let listStrict = (fd) => {
    try { return fs.readdirSync(fd) }
    catch (e) { if (e && e.code === 'ENOENT') { return [] } throw genErr('RSI_ROUND_UNREADABLE', `輪內續跑:列不出 ${whereOf(fd)}(${(e && e.code) || 'error'})`, { cause: e }) }
}

//存活判定(心跳與認領共用;resumableRoundOf、接手、結案皆經此, 判定一致 ⇒ F3):
//  pid 重用(F6;含重開機):紀錄之 pid 現仍存活, 但該 pid 現行程序之啟動時刻晚於紀錄之時刻(心跳之 beatAt、認領之 at)逾 PID_REUSE_SLACK_MS ⇒ 現行程序非紀錄者 ⇒ 不存活
//    (紀錄者寫入時必已啟動 ⇒ 真持有者之啟動時刻 ≤ 紀錄之時刻;重開機後之一切程序皆晚於開機前之紀錄 ⇒ 「早於開機時刻」為其特例)
//    他程序之啟動時刻以 wsemi execProcessList(同步)查(只在 pid 存活時查, 每次判定最多查一次);查詢失敗(拋錯)⇒ 無從判 ⇒ 視為存活(保守:不接手可能存活之輪)
//    本程序之 pid ⇒ 紀錄早於本程序之啟動 ⇒ 前一個同 pid 之程序所留 ⇒ 不存活;否則以 selfActive(該輪是否在本程序進行中)判
//  (未用 os.uptime():src 之內建模組清單與 dist 之 external 清單綁定〔toolg〕;以程序之啟動時刻判, 亦涵蓋未重開機之 pid 重用)
const PID_REUSE_SLACK_MS = 60000
const SELF_STARTED_MS = Date.parse(PROC_STARTED_AT)
let livenessOf = () => {
    let list //undefined = 未查;null = 查詢失敗;陣列 = 程序清單
    let startMsOf = (pid) => {
        if (list === undefined) { try { list = execProcessList({ useSync: true }) } catch (e) { list = null } }
        if (!isArray(list)) { return null }
        let r = list.find((x) => x && x.pid === pid)
        return r ? r.startMs : NaN //NaN = 清單內無此 pid(已結束)
    }
    return (pid, at, selfActive) => {
        if (!pid) { return false }
        let t = Date.parse(at || '')
        if (pid === process.pid) { return !!selfActive && !(Number.isFinite(t) && t < SELF_STARTED_MS - PID_REUSE_SLACK_MS) }
        if (!pidAlive(pid)) { return false }
        if (!Number.isFinite(t)) { return true }
        let st = startMsOf(pid)
        if (st === null) { return true }
        if (!Number.isFinite(st)) { return false }
        return !(st > t + PID_REUSE_SLACK_MS)
    }
}
let claimLiveOf = (selfActive) => { let alive = livenessOf(); return (pid, claim) => alive(pid, get(claim, 'at', null), selfActive) }
let hbLiveOf = (rsi, fd) => {
    //心跳停滯上限決定何時接手 / 結案他方之輪(回收):null / 未給 = 預設;給了而無效 ⇒ 拋錯(REC-25;'' 原使一切心跳判為停滯、第二個行程重跑同一輪)
    let rd = readerOf(get(rsi.cfg, 'generation', null), 'cfg.generation') //節本身非一般物件亦拒(照讀讀不到鍵而改用預設)
    let staleMs = rd.strictNum('heartbeatStaleMs', HEARTBEAT_STALE_MS, { gt: 0 }, 'a positive number')
    let hb = readHeartbeat(fd)
    if (!hb || !livenessOf()(hb.pid, hb.beatAt, activeRounds.has(keyOfFd(fd)))) { return false }
    let at = Date.parse(hb.beatAt || '')
    return !(Number.isFinite(at) && Date.now() - at > staleMs)
}

//加派之請求夾 rounds/rNNN/add/:請求 = <名>.json(以 . 開頭者為寫入中之暫存, 略過);處理結果 = <名>.result.json
let isAddReq = (f) => /\.json$/.test(f) && !/\.result\.json$/.test(f) && !f.startsWith('.')
let addResOf = (fdAdd, f) => path.join(fdAdd, f.replace(/\.json$/, '.result.json'))
/**
 * 加派之結果碼之固定說明(凍結;鍵即 ADD_CODES):rounds/rNNN/add/<名>.result.json 之 code(status 為 rejected 者)與 addToRound 拋 RSI_ADD_REJECTED 時之 reason 皆以之查說明。說明為固定字樣,不含請求之值;個別筆之細節仍看 result.why 或錯誤之 why
 *
 * @type {Object}
 */
export const ADD_CODE_TEXT = Object.freeze({
    badRequest: '請求不合(須有 spec 物件)',
    invalidSpec: '規格不過領域之 validateSpec',
    preGate: '領域之 gates.pre 不放行',
    armsRestricted: '不在本輪所選之臂之算子內',
    armsUnavailable: '本輪之臂限制無法重建(臂目錄已變)',
    childBlock: '領域之展開鉤子 childBlock 擋下',
    occupied: '樹上已占用(已執行或認領中)',
    inPlan: '已在本輪之計畫',
    excludeArm: '生成端排除(excludeArm)',
    admitError: '受理時拋錯(領域鉤子或引擎)',
    roundClosed: '本輪之節點階段已結束;下一輪請改以前緣之提案',
    roundAbandoned: '本輪已結案(棄);下一輪請改以前緣之提案',
})

/**
 * 加派之結果碼(固定詞彙;說明見 ADD_CODE_TEXT)
 *
 * @type {Array}
 */
export const ADD_CODES = Object.keys(ADD_CODE_TEXT)
let pendingAddsOf = (fd) => { let fdAdd = path.join(fd, 'add'); return listStrict(fdAdd).filter(isAddReq).sort().filter((f) => !fs.existsSync(addResOf(fdAdd, f))) }
//輪之加派紀錄中已受理者(依請求檔名之序)⇒ 計畫項(接續時與 plan.json.items 併為本輪之節點清單)
let acceptedAddsOf = (fd) => {
    let fdAdd = path.join(fd, 'add')
    let files = listStrict(fdAdd).filter(isAddReq).sort()
    return files.map((f) => readStrict(addResOf(fdAdd, f))).filter((r) => r && r.status === 'accepted' && isPlainObject(r.item)).map((r) => ({ ...r.item, ...(isPlainObject(r.addProto) ? { addProto: r.addProto } : {}) }))
}
//輪結束或結案時:未處理之請求一律記 rejected(code 見 ADD_CODES)
let closeAddsOf = (fd, round, { code, why }) => {
    let fdAdd = path.join(fd, 'add')
    let n = 0
    for (let f of pendingAddsOf(fd)) { writeJson(addResOf(fdAdd, f), { v: 1, file: f, round, at: nowIso(), status: 'rejected', code, why }); n++ }
    return n
}
//resumed.json:讀不到(非 ENOENT)⇒ 拋(不以 [] 覆寫而失去歷史;F17);寫者 = 該輪之持有者(接手者)或鎖內之結案者 ⇒ 單一寫者(REC-24)
//  接手與結案於任何寫入之前先以 readResumed 驗過(讀不到即拋 ⇒ 未認領、未寫 summary)
let readResumed = (fd) => {
    let fp = path.join(fd, 'resumed.json')
    let rows = readStrict(fp)
    if (rows !== null && !isArray(rows)) { throw genErr('RSI_ROUND_UNREADABLE', `輪內續跑:${whereOf(fp)} 非陣列(不覆寫)`) }
    return rows || []
}
let appendResumed = (fd, row) => { writeJson(path.join(fd, 'resumed.json'), [...readResumed(fd), row]) }

//輪之臂限制(Q2:加派遵守本輪之 useArms;自 plan.json.useArms 重建)⇒ { R } 或 { err: true }(所選臂已不在現行目錄〔開輪後目錄已變〕或重建拋錯)
let armsOfRound = (rsi, useArms) => {
    if (!isArray(useArms) || !useArms.length) { return { R: null } }
    try {
        if (useArms.some((id) => !rsi.arms.get(id))) { return { R: null, err: true } }
        return { R: rsi.arms.restrict(useArms) }
    }
    catch (e) { return { R: null, err: true } }
}
//展開鉤子(domain.childBlock;REC-17):父在樹上之加派 ⇒ 以父之視圖與子(取自 registry.childrenOf 之同規格子, 無則以請求之 op)問領域;拋錯 ⇒ 不擋(同 REC-17)
//  父為 root 者不是展開, 不問;規格級之「經他父之路徑擋下」只在策略展開時判(makeCtx), 不及加派
let childBlockOf = (rsi, { spec, sh, op, parentId }) => {
    let { domain, store, view, registry } = rsi
    if (!isFunction(domain.childBlock) || !isString(parentId) || !parentId || parentId === 'root') { return null }
    try {
        let views = view.policyView()
        let parent = views.find((v) => v.id === parentId) || null
        if (!parent) { let n = store.getNode(parentId); parent = n ? { id: parentId, spec: n.spec } : null }
        if (!parent || !parent.spec) { return null }
        let k = (registry.childrenOf(parent.spec) || []).find((x) => x.specHash === sh) || { op: op || null, params: null, spec, specHash: sh }
        return domain.childBlock({ op: k.op, params: k.params, parent, child: k, byId: new Map(views.filter((v) => v && v.id).map((v) => [v.id, v])) }) || null
    }
    catch (e) { return null }
}
//加派之閘門(addToRoundOf 之預檢與 explore 之受理共用):validateSpec → gates.pre(以現樹之策略視圖)→ 本輪之臂限制 → childBlock → 樹上未占用
//  回 { ok, code?, why?, id, specHash, envHash }
let addCheckOf = (rsi, req, { round, useArms }) => {
    let { domain, view, store } = rsi
    let spec = req.spec
    let env = isFunction(domain.envHash) ? domain.envHash(spec) : ''
    let id = nodeIdOf(spec, env)
    let sh = specHash(spec)
    let base = { id, specHash: sh, envHash: env }
    let op = isString(req.op) && req.op ? req.op : null
    try { if (isFunction(domain.validateSpec)) { domain.validateSpec(spec) } }
    catch (e) { return { ok: false, code: 'invalidSpec', why: hookErrText(e), ...base } }
    if (get(domain, 'gates.pre')) {
        let g = domain.gates.pre(spec, { view: { round, nodes: view.policyView().filter((n) => !n.aliasOf), frontier: store.listFrontier() } })
        if (g && g.ok === false) { return { ok: false, code: 'preGate', why: g.why || 'pre gate', ...base } }
    }
    let A = armsOfRound(rsi, useArms)
    if (A.err) { return { ok: false, code: 'armsUnavailable', why: '本輪之臂限制無法重建(臂目錄已變)', ...base } }
    if (A.R && !A.R.allowItem({ kindOf: 'added', op, origin: { topic: 'added', operator: op }, reason: isString(req.reason) ? req.reason : '' })) { return { ok: false, code: 'armsRestricted', why: `不在本輪所選之臂(${useArms.join(', ')})之算子內`, ...base } }
    let cb = childBlockOf(rsi, { spec, sh, op, parentId: req.parentId })
    if (cb) { return { ok: false, code: 'childBlock', why: String(cb), ...base } }
    let row = store.listIndex().find((r) => r.id === id)
    if (row && OCCUPIED.has(row.status)) { return { ok: false, code: 'occupied', why: `樹上已${row.status}`, ...base } }
    return { ok: true, ...base }
}

//開著之輪(末輪):有 plan.json(帶 resumable v1 與 items)而無 summary.json ⇒ { name, fd, round, pj };plan.json 損毀 ⇒ 拋(F9:不當作不可接續而開新輪)
let openRoundOf = (paths, name) => {
    if (!name) { return null }
    let fd = path.join(paths.rounds, name)
    if (fs.existsSync(path.join(fd, 'summary.json'))) { return null }
    let pj = readStrict(path.join(fd, 'plan.json'))
    if (!isPlainObject(pj) || !isPlainObject(pj.resumable) || pj.resumable.v !== 1 || !isArray(pj.items)) { return null }
    return { name, fd, round: roundNumOf(name), pj }
}
//本輪之節點清單(Q3:plan.json.items ∪ 已受理之加派;評估環境之鍵已變者不列)⇒ 已完成(完成紀錄在且樹上同輪已結)與待接手者
let roundItemsOf = (rsi, { fd, round, pj }) => {
    let { store, domain } = rsi
    let envOf = (spec) => (isFunction(domain.envHash) ? domain.envHash(spec) : '')
    let items = [...pj.items, ...acceptedAddsOf(fd)].filter((it) => it && isString(it.id) && isPlainObject(it.spec) && nodeIdOf(it.spec, envOf(it.spec)) === it.id)
    let rows = new Map(store.listIndex().map((r) => [r.id, r]))
    let isDone = (id) => { let r = rows.get(id); return !!r && r.round === round && FINAL.includes(r.status) && fs.existsSync(recPathOf(fd, id)) }
    let doneIds = items.filter((it) => isDone(it.id)).map((it) => it.id)
    let pendIds = items.filter((it) => !isDone(it.id)).map((it) => it.id)
    return { items, doneIds, pendIds, envOf }
}
//可接續與否之判定(resumableRoundOf 與接手共用):待接手者以節點檔逐項判(store.peekResume = resumeClaims 之同一判定;F3)
//  pendIds 一律列入 rerun:樹上同輪已結而無完成紀錄者(入樹後、寫完成紀錄前中斷;或節點檔已寫而索引未寫)重跑一次(F4)
let judgeOf = (rsi, st, selfActive) => {
    let it = roundItemsOf(rsi, st)
    let pk = rsi.store.peekResume(it.pendIds, { round: st.round, rerun: it.pendIds, isLive: claimLiveOf(selfActive) })
    return { ...it, pk }
}

//末輪之狀態(resumableRoundOf 與 lastRoundOf 共用同一判定序 ⇒ 二者一致)⇒ null(尚無任何輪)或 { round, open, resumable, why };可接續者另帶 st(開著之輪)與 j(判定)
//  open = 末輪有 plan.json(帶 resumable v1 與 items)而無 summary.json;why:finished / noPlan(未開著)、resumeOff / running(心跳存活)/ claimed(認領者存活)/ empty(無可接手亦無已完成)、null(可接續)
let lastStateOf = (rsi) => {
    let name = last(listRoundDirs(rsi.paths.rounds))
    if (!name) { return null }
    let round = roundNumOf(name)
    let st = openRoundOf(rsi.paths, name)
    if (!st) { return { round, open: false, resumable: false, why: fs.existsSync(path.join(rsi.paths.rounds, name, 'summary.json')) ? 'finished' : 'noPlan' } }
    let no = (why) => ({ round, open: true, resumable: false, why })
    if (!resumeOnOf(rsi)) { return no('resumeOff') }
    if (hbLiveOf(rsi, st.fd)) { return no('running') }
    let j = judgeOf(rsi, st, activeRounds.has(keyOfFd(st.fd)))
    if (j.pk.live.length) { return no('claimed') }
    if (!j.pk.claimed.length && !j.doneIds.length) { return no('empty') }
    return { round, open: true, resumable: true, why: null, st, j }
}

/**
 * 末輪之狀態(唯讀):resumableRoundOf 回 null 時可由此分辨「無開著之輪」與「開著但不可接手」。回 null = 尚無任何輪;否則 { round, open, resumable, why }。open = 末輪有 plan.json(帶 resumable)而無 summary.json;resumable 與 resumableRoundOf 是否非 null 一致。why:'finished'(末輪已結束)、'noPlan'(末輪無可接續之計畫:未以 cfg.resume 開輪, 或寫計畫前即中斷)、'resumeOff'(本實例未啟用 cfg.resume)、'running'(心跳存活)、'claimed'(認領者存活)、'empty'(無可接手亦無已完成)、null(可接續)。plan.json 或加派紀錄讀不到(非不存在)⇒ 拋 code RSI_ROUND_UNREADABLE
 *
 * @param {Object} rsi 輸入 createRsi 組出之實例
 * @returns {Object|null} 回傳 { round, open, resumable, why } 或 null
 * @throws {Error} plan.json、加派紀錄讀不到或損毀時拋出(code RSI_ROUND_UNREADABLE)
 * @example
 * import fs from 'fs'
 * import os from 'os'
 * import path from 'path'
 * import { createRsi } from 'w-recursi/src/index.mjs'
 *
 * let dir = fs.mkdtempSync(path.join(os.tmpdir(), 'w-recursi-'))
 * let domain = { name: 'toy', score: (raw) => ({ S: raw.v, ladder: 0, flags: {} }), operators: [], carriers: { root: { x: 0 } }, evaluator: { mode: 'inProcess', evaluate: async (spec) => ({ v: spec.x }) } }
 * let rsi = createRsi({ root: dir, domain, resume: true }).init()
 * console.log(lastRoundOf(rsi))
 * // => null
 * fs.rmSync(dir, { recursive: true, force: true })
 */
export let lastRoundOf = (rsi) => {
    let s = lastStateOf(rsi)
    return s ? _pick(s, ['round', 'open', 'resumable', 'why']) : null
}

/**
 * 可接續之輪(唯讀;cfg.resume 為 true 才判,否則回 null):狀態根之末輪有 plan.json(帶 resumable)而無 summary.json、其心跳未存活、其節點清單(plan.json.items ∪ 已受理之加派)無存活之認領、且有可接手或已完成者 ⇒ 回 { round, fd, nItems, nDone, nPending };判定與 explore 之接手同一函數(以節點檔判認領;認領或心跳之 pid 存活而其現行程序之啟動晚於紀錄之時刻者〔重開機或 pid 被重用〕視為已死,此判定於 pid 存活時查一次程序清單)。nDone = 有完成紀錄且樹上同輪已結者,nPending = 可接手者 + 未處理之加派請求。plan.json 或加派紀錄讀不到(非不存在)⇒ 拋 code RSI_ROUND_UNREADABLE
 *
 * @param {Object} rsi 輸入 createRsi 組出之實例
 * @returns {Object|null} 回傳 { round, fd, nItems, nDone, nPending } 或 null
 * @throws {Error} plan.json、加派紀錄讀不到或損毀時拋出(code RSI_ROUND_UNREADABLE)
 * @example
 * import fs from 'fs'
 * import os from 'os'
 * import path from 'path'
 * import { createRsi } from 'w-recursi/src/index.mjs'
 *
 * let dir = fs.mkdtempSync(path.join(os.tmpdir(), 'w-recursi-'))
 * let domain = { name: 'toy', score: (raw) => ({ S: raw.v, ladder: 0, flags: {} }), operators: [], carriers: { root: { x: 0 } }, evaluator: { mode: 'inProcess', evaluate: async (spec) => ({ v: spec.x }) } }
 * let rsi = createRsi({ root: dir, domain, resume: true }).init()
 * console.log(resumableRoundOf(rsi))
 * // => null
 * fs.rmSync(dir, { recursive: true, force: true })
 */
export let resumableRoundOf = (rsi) => {
    if (!resumeOnOf(rsi)) { return null }
    let s = lastStateOf(rsi)
    if (!s || !s.resumable) { return null }
    let { st, j } = s
    let nAdd = pendingAddsOf(st.fd).length
    return { round: st.round, fd: st.fd, nItems: j.doneIds.length + j.pk.claimed.length + nAdd, nDone: j.doneIds.length, nPending: j.pk.claimed.length + nAdd }
}

/**
 * 對開著之輪加派一個節點(cfg.resume 為 true 才可用):只收末輪;預檢閘門(validateSpec、gates.pre、本輪之臂限制、childBlock、樹上未占用)後,於該輪之請求夾 rounds/rNNN/add/ 原子寫入請求,寫後再查該輪是否已結束(已結束 ⇒ 自寫 rejected 結果並拋);執行中之 explore 於節點之間取用(並行上限內加派;spawn 模式於起跑時才取),暫停中之輪於接續時取用。未啟用 ⇒ 拋 code RSI_RESUME_OFF;opt.round 給了而非正整數 ⇒ 拋 code RSI_BAD_ARG;無開著之輪、非末輪、輪已結束 ⇒ 拋 code RSI_ROUND_CLOSED;請求不合或閘門不過 ⇒ 拋 code RSI_ADD_REJECTED(另帶 reason = 結果碼〔ADD_CODES〕、why、id)。訊息為固定字樣,不回顯輸入之值;why 為原樣轉交之領域鉤子訊息(validateSpec 之錯誤訊息、gates.pre 之 why、childBlock 之回傳)或本輪所選之臂 id,其是否含規格之值由領域決定
 *
 * @param {Object} rsi 輸入 createRsi 組出之實例
 * @param {Object} req 輸入請求 { spec(必填), parentId, op, reason, brief(額外之任務提示文字;隨 job 協定之 add.brief 交給評估器), by }
 * @param {Object} [opt={}] 輸入 { round:Number(未給 = 末輪;給了須為末輪之輪號) }
 * @returns {Object} 回傳 { round, file, id }
 * @throws {Error} 未啟用、參數不合、無開著之輪、閘門不過時拋出(code 見上)
 * @example
 * import fs from 'fs'
 * import os from 'os'
 * import path from 'path'
 * import { createRsi } from 'w-recursi/src/index.mjs'
 *
 * let dir = fs.mkdtempSync(path.join(os.tmpdir(), 'w-recursi-'))
 * let domain = { name: 'toy', score: (raw) => ({ S: raw.v, ladder: 0, flags: {} }), operators: [], carriers: { root: { x: 0 } }, evaluator: { mode: 'inProcess', evaluate: async (spec) => ({ v: spec.x }) } }
 * let rsi = createRsi({ root: dir, domain, resume: true }).init()
 * try { addToRoundOf(rsi, { spec: { x: 1 } }) } catch (e) { console.log(e.code) }
 * // => RSI_ROUND_CLOSED
 * try { addToRoundOf(rsi, { spec: { x: 1 } }, { round: 1.5 }) } catch (e) { console.log(e.code) }
 * // => RSI_BAD_ARG
 * fs.rmSync(dir, { recursive: true, force: true })
 */
export let addToRoundOf = (rsi, req, opt = {}) => {
    if (!resumeOnOf(rsi)) { throw genErr('RSI_RESUME_OFF', 'addToRound:須啟用 cfg.resume') }
    let round = isPlainObject(opt) ? opt.round : undefined
    if (round !== null && round !== undefined && !iseint(round, { min: 1 })) { throw genErr('RSI_BAD_ARG', 'addToRound:opt.round 須為正整數(未給 = 末輪)') }
    if (!isPlainObject(req) || !isPlainObject(req.spec)) { throw genErr('RSI_ADD_REJECTED', 'addToRound:不受理(badRequest:請求須有 spec 物件)', { reason: 'badRequest' }) }
    let { paths } = rsi
    let name = last(listRoundDirs(paths.rounds)) || null
    let closed = () => genErr('RSI_ROUND_CLOSED', 'addToRound:無開著之末輪(節點階段已結束、非末輪或未以 cfg.resume 開輪);下一輪請改以前緣之提案')
    if (!name || (round !== null && round !== undefined && roundNameOf(Number(round)) !== name)) { throw closed() } //只收末輪(F2)
    let st = openRoundOf(paths, name)
    if (!st) { throw closed() }
    let rej = (code, why, id, extra = {}) => genErr('RSI_ADD_REJECTED', `addToRound:不受理(${code})`, { reason: code, why, ...(id ? { id } : {}), ...extra })
    let chk = null
    try { chk = addCheckOf(rsi, req, { round: st.round, useArms: st.pj.useArms }) }
    catch (e) { throw rej('admitError', `受理時拋錯(${(e && (e.code || e.name)) || 'Error'})`, null, { cause: e }) } //領域鉤子拋錯(與執行中之受理同一結果碼;訊息不帶其內容)
    if ([...st.pj.items, ...acceptedAddsOf(st.fd)].some((it) => it && it.id === chk.id)) { throw rej('inPlan', '已在本輪之計畫', chk.id) }
    if (!chk.ok) { throw rej(chk.code, chk.why, chk.id) }
    let fdAdd = path.join(st.fd, 'add')
    fs.mkdirSync(fdAdd, { recursive: true })
    let file = `${Date.now().toString(36).padStart(9, '0')}_${genID(8)}.json` //檔名之序 = 到達之序(時刻 36 進位定寬 + 亂碼)
    writeJson(path.join(fdAdd, file), { v: 1, at: nowIso(), ..._pick(req, ['spec', 'parentId', 'op', 'reason', 'brief', 'by']) })
    //寫後再查(F5;不需鎖):explore 先寫 summary.json 才列舉未處理之請求 ⇒ 此時未見 summary 者必被其列舉到;已見 ⇒ 本請求可能已錯過列舉 ⇒ 以 wx 自寫 rejected(他方已寫者不覆寫)並拋
    if (fs.existsSync(path.join(st.fd, 'summary.json'))) {
        try { fs.writeFileSync(addResOf(fdAdd, file), JSON.stringify({ v: 1, file, round: st.round, at: nowIso(), status: 'rejected', code: 'roundClosed', why: '請求寫入時本輪之節點階段已結束' }), { flag: 'wx' }) }
        catch (e) { if (!e || e.code !== 'EEXIST') { throw e } }
        throw closed()
    }
    return { round: st.round, file, id: chk.id }
}

//接手可接續之輪(explore 起跑時;cfg.resume):回 null(無可接續 / 未接到)或接手之內容
//  同一把樹鎖內(store.resumeClaims 之 guard):輪尚未結束(他 session 未結案)且心跳未存活 ⇒ 登記本程序(起心跳 + 進行中集合), 再逐項 CAS;任一項之認領者存活 ⇒ 全部不接手
//  check(輪號)(可省):接手前之檢查(擴充檔之再比對與選臂、治理之把關〔以所接手之輪號問〕), 不放行即拋;先於登記持有者與任何寫入
let takeoverOf = (rsi, by, check = null) => {
    let cand = resumableRoundOf(rsi)
    if (!cand) { return null }
    let { store } = rsi
    let st = openRoundOf(rsi.paths, path.basename(cand.fd))
    if (!st) { return null }
    let { fd, round, pj } = st
    let fdKey = keyOfFd(fd)
    let selfActive = activeRounds.has(fdKey)
    let { items, doneIds, pendIds, envOf } = roundItemsOf(rsi, st)
    readResumed(fd) //F17:resumed.json 讀不到 ⇒ 於認領之前拋(不接手、不寫任何檔)
    if (check) { check(round) }
    let hb = null
    let guard = () => {
        if (fs.existsSync(path.join(fd, 'summary.json')) || hbLiveOf(rsi, fd)) { return false }
        activeRounds.add(fdKey)
        hb = startHeartbeat(fd, { ms: get(rsi.cfg, 'generation.heartbeatMs', HEARTBEAT_MS) })
        return true
    }
    let r = null, keep = null, stubs = null
    //guard 已起心跳並登記, 其後逐項判定、寫檔或讀節點檔拋錯 ⇒ 撤除心跳與登記再拋(不留存活之心跳而使他 session 與本程序之後之續跑誤判本輪存活)
    try {
        r = store.resumeClaims(pendIds, { round, by, guard, rerun: pendIds, isLive: claimLiveOf(selfActive) })
        if (r.aborted || r.live.length || (!r.claimed.length && !doneIds.length)) {
            if (hb) { hb.stop(true) }
            if (!r.aborted) { activeRounds.delete(fdKey) }
            return null
        }
        keep = new Set([...doneIds, ...r.claimed])
        stubs = new Map([...keep].map((id) => [id, store.getNode(id)]))
    }
    catch (e) { if (hb) { hb.stop(true); activeRounds.delete(fdKey) } throw e }
    let stripStale = (notes) => { if (!isPlainObject(notes) || !notes.stale) { return notes || null } let x = { ...notes }; delete x.stale; return size(x) ? x : null }
    let ok = items.filter((it) => keep.has(it.id)).map((it) => { let n = stubs.get(it.id) || {}; return { ...it, specHash: it.specHash || specHash(it.spec), envHash: envOf(it.spec), parentId: it.parentId || n.parent || 'root', evidence: n.evidence || null, notes: stripStale(n.notes), policy: pj.policy } })
    let toClaim = ok.map((it) => { let n = stubs.get(it.id) || {}; return { id: it.id, spec: it.spec, specHash: it.specHash, parentId: it.parentId, origin: n.origin || {}, evidence: it.evidence, notes: it.notes } })
    let rejected = (pj.rejected || []).map((x) => ({ ...x, specHash: x.spec ? specHash(x.spec) : null }))
    return { round, fd, hb, pj, resumable: pj.resumable, planned: { plan: { notes: pj.notes || [], policy: pj.policy, requests: pj.requests || [], stop: pj.stop, ...(pj.resumable.nArms ? { nArms: pj.resumable.nArms } : {}) }, ok, rejected }, toClaim, skipped: (pj.skipped || []).map((s) => ({ ...s })), replans: pj.replans || 0, doneIds, claimedIds: [...r.claimed] }
}

//結案之輪之 summary(Q1:心跳與認領皆已死而未完成之舊輪, 於開新輪前結案):鍵與一般 summary 同(loadSummaries 之消費端照讀), 另帶 abandoned
let abandonedSummaryOf = (rsi, { round, by, pj, doneIds, pendIds, nAdd }) => {
    let nodes = doneIds.map((id) => rsi.store.getNode(id)).filter(Boolean)
    let ex = nodes.filter((n) => n.status === STATUS.EXECUTED)
    let best = maxBy(ex, (n) => get(n, 'score.S', null))
    let debt = get(pj, 'resumable.debt', null) || {}
    let at = nowIso()
    return {
        round, at, by, nPlanned: doneIds.length + pendIds.length, nSkipped: size(pj.skipped), replans: pj.replans || 0, noveltyDebt: get(debt, 'debt', 0), noveltyNeed: get(debt, 'need', 0),
        nTurning: get(pj, 'resumable.nTurning', 0) || 0, generation: get(pj, 'resumable.genFp', null) || null, nExecuted: ex.length, nError: nodes.filter((n) => n.status === STATUS.ERROR).length, nRejected: size(pj.rejected),
        ladderGe1: ex.filter((n) => (get(n, 'score.ladder', 0) || 0) >= 1).length, ladders: countBy(ex, (n) => get(n, 'score.ladder', null)),
        bestS: best ? { id: best.id, S: best.score.S, summary: (rsi.domain.summarize || JSON.stringify)(best.spec) } : null, replays: 0, wallSec: 0, policy: pj.policy || null,
        abandoned: { at, by, pid: process.pid, nDone: doneIds.length, nPending: pendIds.length, nAddRejected: nAdd, why: '心跳與認領皆已死而未完成;開新輪前結案(cfg.resume)' },
    }
}
//已有 summary.json 之輪而仍有未處理之加派(寫 summary 之後、記結果之前中斷所遺 ⇒ 加派者永遠等不到結果)⇒ 補記 rejected(roundClosed);
//  讀不到 ⇒ 警告而不擋開新輪(該輪已結束)
let closeLeftoverAdds = (rsi, fd, round) => {
    try {
        if (!pendingAddsOf(fd).length) { return }
        rsi.store.lock(() => { closeAddsOf(fd, round, { code: 'roundClosed', why: 'roundClosed:本輪已結束而請求未處理(結束時中斷);下一輪請改以前緣之提案' }) })
    }
    catch (e) { warnOnce(`leftover:${fd}`, `w-recursi explore:${path.basename(fd)} 之未處理加派無法補記結果(${(e && (e.code || e.name)) || 'Error'})`) }
}
//開新輪前(cfg.resume, 未接手任何輪時):心跳已死、認領皆已死之開著之輪(帶 resumable 而無 summary;不限末輪)⇒ 結案
//  於樹鎖內重判(與接手之 guard 同一把鎖 ⇒ 兩者先後互斥:結案者先 ⇒ 接手者見 summary 即退;接手者先 ⇒ 結案者見心跳存活即略過)
//  寫 summary(abandoned)→ 未處理之加派記 rejected(roundAbandoned)→ resumed.json 追加紀錄;未帶 resumable 之輪(未啟用時所開)不動
let abandonRoundsOf = (rsi, by) => {
    let { paths, store } = rsi
    let out = []
    for (let name of listRoundDirs(paths.rounds)) {
        let fdRound = path.join(paths.rounds, name)
        if (fs.existsSync(path.join(fdRound, 'summary.json'))) { closeLeftoverAdds(rsi, fdRound, roundNumOf(name)); continue }
        let st = openRoundOf(paths, name)
        if (!st) { continue }
        let res = store.lock(() => {
            if (fs.existsSync(path.join(st.fd, 'summary.json')) || hbLiveOf(rsi, st.fd)) { return null }
            let j = judgeOf(rsi, st, activeRounds.has(keyOfFd(st.fd)))
            if (j.pk.live.length) { return null }
            let nAdd = pendingAddsOf(st.fd).length
            readResumed(st.fd) //F17:resumed.json 讀不到 ⇒ 於寫 summary 之前拋(不結案)
            let summ = abandonedSummaryOf(rsi, { round: st.round, by, pj: st.pj, doneIds: j.doneIds, pendIds: j.pendIds, nAdd })
            writeJson(path.join(st.fd, 'summary.json'), summ)
            let nRejected = closeAddsOf(st.fd, st.round, { code: 'roundAbandoned', why: '本輪已結案(心跳與認領皆已死而未完成);下一輪請改以前緣之提案' })
            //計數與寫 summary.json 之間到達之請求亦已記結果 ⇒ 以實際筆數更正
            if (nRejected !== nAdd) { writeJson(path.join(st.fd, 'summary.json'), { ...summ, abandoned: { ...summ.abandoned, nAddRejected: nRejected } }) }
            appendResumed(st.fd, { at: nowIso(), by, pid: process.pid, abandoned: true, done: j.doneIds, pending: j.pendIds, nAddRejected: nRejected })
            return { round: st.round, nDone: j.doneIds.length, nPending: j.pendIds.length, nAddRejected: nRejected }
        })
        if (res) { out.push(res) }
    }
    return out
}

let warned = new Set()
let warnOnce = (key, msg) => { if (!warned.has(key)) { warned.add(key); console.warn(msg) } }

/**
 * 輪內續跑之一次 explore 之工作階段(explore 內部用;cfg.resume 未設、乾跑或 opt.resume === false ⇒ on 為 false,其後各步皆不寫任何檔)。start({ check, within }) 接手可接續之輪(check(輪號) 於登記為持有者之前呼叫,拋錯即不接手亦不寫任何檔;within(fn) 為接手之外層鎖;皆可省);abandon() 於開新輪前結案心跳與認領皆已死之舊開著之輪(Q1;已接手者不動);opt.expectRound(正整數;cfg.resume 時有效)⇒ 本次未接手該輪即拋 code RSI_ROUND_MISMATCH,不開新輪、不寫任何檔(乾跑與 opt.resume === false 不接續,亦拋)
 *
 * @param {Object} rsi 輸入 createRsi 組出之實例
 * @param {Object} [O={}] 輸入 explore 之 opt(已併預設):{ by, dry, resume, expectRound, shouldPause }
 * @returns {Object} 回傳工作階段 { on, RS, abandoned, start(o), abandon(), bind(fd, round, hbBox), tagOf(round), resumableOf(o), noteResumed(), reconcile(jobs), commitRecord(it, node, job), makeAdds(o), afterSummary() }
 * @example
 * import fs from 'fs'
 * import os from 'os'
 * import path from 'path'
 * import { createRsi } from 'w-recursi/src/index.mjs'
 *
 * let dir = fs.mkdtempSync(path.join(os.tmpdir(), 'w-recursi-'))
 * let domain = { name: 'toy', score: (raw) => ({ S: raw.v, ladder: 0, flags: {} }), operators: [], carriers: { root: { x: 0 } }, evaluator: { mode: 'inProcess', evaluate: async (spec) => ({ v: spec.x }) } }
 * let rsi = createRsi({ root: dir, domain, resume: true }).init()
 * let ss = makeRoundResume(rsi, { by: 'demo' })
 * console.log(ss.on, ss.start(), ss.abandon().length)
 * // => true null 0
 * try { makeRoundResume(rsi, { by: 'demo', expectRound: 1 }).start() } catch (e) { console.log(e.code) }
 * // => RSI_ROUND_MISMATCH
 * fs.rmSync(dir, { recursive: true, force: true })
 */
export let makeRoundResume = (rsi, O = {}) => {
    let cfgOn = resumeOnOf(rsi)
    let on = cfgOn && O.dry !== true && O.resume !== false
    let expect = cfgOn && O.expectRound !== null && O.expectRound !== undefined && iseint(O.expectRound, { min: 1 }) ? Number(O.expectRound) : null
    let spawnMode = get(rsi.runnerOpt(), 'mode', null) === 'spawn'
    let S = { on, RS: null, abandoned: [], fd: null, round: null, tag: null }
    let mismatch = () => genErr('RSI_ROUND_MISMATCH', 'explore:本次未接續 opt.expectRound 所指之輪(無可接續之輪、輪號不同、認領者存活,或乾跑 / opt.resume 為 false);未開新輪、未寫任何檔')
    S.start = ({ check = null, within = (fn) => fn() } = {}) => {
        if (!on) { if (expect !== null) { throw mismatch() } return null }
        //F11:spawn 模式之 runner 不支援節點之間之暫停與執行中之加派 ⇒ 給 shouldPause 即警告一次(加派於起跑時取;其後之請求於輪末記 roundClosed)
        if (spawnMode && isFunction(O.shouldPause)) { warnOnce('spawnPause', 'w-recursi explore:spawn 模式不支援節點之間之暫停(opt.shouldPause 之 nodes 階段不生效);執行中之加派要到輪末才記 rejected(roundClosed)') }
        if (expect !== null) { let c = resumableRoundOf(rsi); if (!c || c.round !== expect) { throw mismatch() } }
        S.RS = within(() => takeoverOf(rsi, O.by, check))
        if (!S.RS && expect !== null) { throw mismatch() }
        return S.RS
    }
    //開新輪之前(把關與選臂之終檢之後、取號之前 ⇒ 被拒者不寫任何檔):結案心跳與認領皆已死之舊開著之輪;已接手者不動
    S.abandon = () => {
        if (on && !S.RS) { S.abandoned = abandonRoundsOf(rsi, O.by) }
        return S.abandoned
    }
    //輪夾定了之後:登記本程序之進行中(同程序之認領 / 心跳視為存活);hbBox.release 於 explore 結束時撤除
    S.bind = (fd, round, hbBox) => {
        S.fd = fd; S.round = round
        if (!on) { return }
        let k = keyOfFd(fd)
        activeRounds.add(k)
        hbBox.release = () => { activeRounds.delete(k) }
    }
    //job 工作夾名(spawn 之同 tag 續跑):開輪時取亂碼記於 plan.json.resumable.tag, 續跑沿用;未啟用 ⇒ null(explore 照舊 `${輪名}_${pid}`)
    S.tagOf = (round) => { if (!on) { return null } S.tag = S.RS ? S.RS.resumable.tag : `${roundNameOf(round)}_${genID(8)}`; return S.tag }
    //nArms:開輪時第一次計畫之各類臂數(續跑輪不呼叫策略, 報告之「計畫 N 臂」由此取)
    S.resumableOf = ({ debt, genSeen, turning, generation, plan }) => ({ v: 1, tag: S.tag, debt, genSeen: genSeen || null, nTurning: turning ? turning.proposals.length : 0, genFp: generation && generation.fp ? generation.fp : null, nArms: nArmsOf(plan) })
    S.noteResumed = () => appendResumed(S.fd, { at: nowIso(), by: O.by, pid: process.pid, done: S.RS.doneIds, run: S.RS.claimedIds, skipped: S.RS.skipped.map((s) => _pick(s, ['id', 'why'])) })
    //job 鍵(完成紀錄之 key;與 runner 之 job 鍵同一函數)
    let keyOf = (j) => jobKey(j, get(rsi.domain, 'evaluator.protocol', null) || {})
    //續跑:已完成之計畫項(完成紀錄在)其 job 鍵與本次相同 ⇒ 沿用樹上之節點, 不再評估;鍵不同(規格之協定已改)或紀錄讀不到 ⇒ 以 CAS 重新認領後重跑 ⇒ 回已沿用之 id 集合
    S.reconcile = (jobs) => {
        let doneSet = new Set()
        if (!S.RS) { return doneSet }
        let keyById = new Map(jobs.map((j) => [j.id, keyOf(j)]))
        let stale = S.RS.doneIds.filter((id) => { let r = readStrict(recPathOf(S.fd, id)); return !r || r.key !== keyById.get(id) })
        let rr = stale.length ? rsi.store.resumeClaims(stale, { round: S.round, by: O.by, rerun: stale, isLive: (pid) => !!pid && pid !== process.pid && pidAlive(pid) }) : { claimed: [] }
        for (let id of S.RS.doneIds) { if (!rr.claimed.includes(id)) { doneSet.add(id) } }
        S.RS.doneIds = S.RS.doneIds.filter((id) => doneSet.has(id))
        S.RS.claimedIds.push(...rr.claimed)
        return doneSet
    }
    //入樹之後原子寫完成紀錄 rounds/rNNN/nodes/<id>.json(有此檔 = 已完成且已入樹;完成標記最後寫)
    S.commitRecord = (it, node, job) => {
        if (!on) { return }
        fs.mkdirSync(path.join(S.fd, 'nodes'), { recursive: true })
        writeJson(recPathOf(S.fd, it.id), { v: 1, id: it.id, round: S.round, key: keyOf(job), status: node.status, at: nowIso(), by: O.by, pid: process.pid })
    }
    //加派之受理(rounds/rNNN/add/;起跑時與 runner 之 pullJobs):同一組閘門(addCheckOf + 已在本輪 + excludeArm)+ 樹鎖內認領 ⇒ 逐筆寫 <請求>.result.json
    //  o = { useArms(本輪所選之臂 id;續跑取 plan.json.useArms), policy, inPlan(id), excludeArm(spec, ctx) | null, onAccept(it, claim) }
    //  逐筆 try(F10):受理拋錯 ⇒ 該筆記 rejected(admitError, 附錯誤碼;不回顯值), 不影響他筆, 不使 explore 拋出
    S.makeAdds = (o) => {
        let admit = (req) => {
            if (!isPlainObject(req) || !isPlainObject(req.spec)) { return { code: 'badRequest', why: '請求不合(須有 spec 物件)' } }
            let chk = addCheckOf(rsi, req, { round: S.round, useArms: o.useArms })
            if (o.inPlan(chk.id)) { return { code: 'inPlan', why: '已在本輪之計畫', id: chk.id } } //先於占用之判定(本輪之計畫項於樹上亦為占用;此理由較確切)
            if (!chk.ok) { return { code: chk.code, why: chk.why, id: chk.id } }
            let spec = req.spec
            let origin = { topic: 'added', operator: isString(req.op) && req.op ? req.op : 'added', reason: isString(req.reason) ? req.reason : '', ...(isString(req.by) && req.by ? { by: req.by } : {}) }
            let parentId = isString(req.parentId) && req.parentId ? req.parentId : 'root'
            if (isFunction(o.excludeArm)) {
                let x = null
                try { x = o.excludeArm(spec, { id: chk.id, spec, specHash: chk.specHash, parent: parentId, kindOf: 'added', op: origin.operator, origin, round: S.round, item: { op: origin.operator, kindOf: 'added', parentId, reason: origin.reason } }) } catch (e) { x = null }
                if (x && x.exclude === true) { return { code: 'excludeArm', why: x.why || 'excludeArm', id: chk.id } }
            }
            let claim = { id: chk.id, spec, specHash: chk.specHash, parentId, origin, evidence: null, notes: null }
            let r = rsi.store.claimNodes([claim], { round: S.round, by: O.by })
            if (!r.claimed.length) { return { code: 'occupied', why: `已占用${get(r, 'skipped.0.why', '') ? `(${get(r, 'skipped.0.why', '')})` : ''}`, id: chk.id } }
            let brief = isString(req.brief) && req.brief.trim() ? req.brief.trim() : null
            let it = { id: chk.id, spec, specHash: chk.specHash, envHash: chk.envHash, kindOf: 'added', parentId, op: origin.operator, reason: origin.reason, policy: o.policy, evidence: null, notes: null, ...(brief ? { addProto: { brief } } : {}) }
            return { it, claim }
        }
        let consume = () => {
            let fdAdd = path.join(S.fd, 'add')
            let out = []
            for (let f of pendingAddsOf(S.fd)) {
                let r = null
                try { r = admit(readStrict(path.join(fdAdd, f))) }
                catch (e) { r = { code: 'admitError', why: `受理時拋錯(${(e && (e.code || e.name)) || 'Error'})` } }
                writeJson(addResOf(fdAdd, f), { v: 1, file: f, round: S.round, at: nowIso(), by: O.by, status: r.it ? 'accepted' : 'rejected', ...(r.it ? { id: r.it.id, item: _pick(r.it, ['id', 'kindOf', 'parentId', 'op', 'specHash', 'reason', 'spec']), ...(r.it.addProto ? { addProto: r.it.addProto } : {}) } : { code: r.code, why: r.why, ...(r.id ? { id: r.id } : {}) }) })
                if (r.it) { o.onAccept(r.it, r.claim); out.push(r.it) }
            }
            return out
        }
        return { consume }
    }
    //summary.json 已寫 ⇒ 未處理之加派請求記 rejected(roundClosed)
    S.afterSummary = () => {
        if (!on) { return 0 }
        return closeAddsOf(S.fd, S.round, { code: 'roundClosed', why: spawnMode ? 'roundClosed:本輪之節點階段已結束(spawn 模式不於執行中受理加派);下一輪請改以前緣之提案' : 'roundClosed:本輪之節點階段已結束(做夢之前之請求才收);下一輪請改以前緣之提案' })
    }
    return S
}
