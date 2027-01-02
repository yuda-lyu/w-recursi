import fs from 'fs'
import path from 'path'
import { spawn } from 'child_process'
import { fileURLToPath } from 'url'
import isFunction from 'lodash-es/isFunction.js'
import orderBy from 'lodash-es/orderBy.js'
import range from 'lodash-es/range.js'
import sortBy from 'lodash-es/sortBy.js'
import isenum from 'wsemi/src/isenum.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isPathInside from 'wsemi/src/isPathInside.mjs'
import fsDeleteFolderSafe from 'wsemi/src/fsDeleteFolderSafe.mjs'
import fsGetAbsPath from 'wsemi/src/fsGetAbsPath.mjs'
import getTrace from 'wsemi/src/getTrace.mjs'
import { acquireSlots, tryAcquireSlots, releaseSlots } from '../core/slots.mjs'
import { sha, canonicalJson } from '../core/canonical.mjs'
import { hookErrText, errStackText } from '../core/hookResult.mjs'
import { withLock } from '../core/lock.mjs'
import { pidAlive } from '../core/proc.mjs'
import { readerOf, isPathStr, strictPathOr } from '../core/optNum.mjs'


const WORKER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'worker.mjs')
//job 鍵(續跑與讀回之比對依據):id + 規格 + 有效協定(job 自帶者優先, 否則本次預設協定)
/**
 * job 鍵(續跑與讀回之比對依據):id + 規格 + 有效協定(job 自帶者優先,否則本次預設協定)
 *
 * @param {Object} job 輸入 { id, spec, protocol? }
 * @param {Object|null} [defaultProtocol=null] 輸入預設協定
 * @returns {String} 回傳 16 碼鍵
 * @example
 * let job = { id: 'a', spec: { x: 1 } }
 * console.log(jobKey(job) === jobKey({ id: 'a', spec: { x: 1 } }), jobKey(job) === jobKey(job, { n: 2 }))
 * // => true false
 */
export let jobKey = (job, defaultProtocol = null) => sha(canonicalJson({ id: job.id, spec: job.spec, protocol: job.protocol || defaultProtocol || {} }))

//—— 工作夾之清理(2026-09-29:原永不清, 某領域累積 369 夾 193 MB)——
//  runner 產物(判定「是 tag 夾」之依據):queue_<run>.json、out_w<i>.jsonl、w<i>.log、claims_<run>/、進行中標記 .active_<pid>_<亂碼>
const RE_RUNNER_FILE = /^(queue_.+\.json|out_w\d+\.jsonl|w\d+\.log|\.active_\d+_.+)$/
let safeName = (s) => String(s).replace(/[^\w.-]/g, '_')
//刪夾(Windows 下檔案短暫被防毒 / 索引持有時重試;失敗不拋;經 wsemi fsDeleteFolderSafe:只重試占用類錯誤, 目錄連結 / 受保護之路徑回失敗而不刪)
let rmDirRetry = (fd) => !fsDeleteFolderSafe(fd, { retries: 4 }).error
let tagLockOf = (fdJobs, tag) => (fn) => withLock(fn, { dir: fdJobs, name: `tag_${safeName(tag)}` })
//夾內存活之進行中標記(標記名之 pid 仍存活者;except = 本次自己之標記檔名)
let liveMarkersOf = (fd, except = null) => { try { return fs.readdirSync(fd).filter((f) => f.startsWith('.active_') && f !== except && pidAlive(Number(f.split('_')[1]))) } catch (e) { return [] } }
//把 w*.log 依序附加到 <logDir>/<tag>.log(清夾前保留抽驗不符等警示之證據)
let logNameOf = (tag) => `${safeName(tag)}.log`
let archiveLogs = (fd, tag, logDir, head) => {
    let logs = fs.readdirSync(fd).filter((f) => /^w\d+\.log$/.test(f)).sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]))
    let text = [`== ${tag} ${new Date().toISOString()} ${head} ==`, ...logs.map((f) => `--- ${f} ---\n${fs.readFileSync(path.join(fd, f), 'utf8').replace(/\s+$/, '')}`)].join('\n') + '\n'
    fs.mkdirSync(logDir, { recursive: true })
    fs.appendFileSync(path.join(logDir, logNameOf(tag)), text)
}
//回收舊 tag 夾(可單獨呼叫, 如維護窗清理舊佈局):fdJobs 下「含 runner 產物、最新 mtime 距今 ≥ days 日、無存活進行中標記」之子夾 ⇒ (logDir 有給則先歸檔日誌)刪除
//  不動:非目錄、名稱以 . 或 _ 開頭者(如 _logs、.lock_*)、不含 runner 產物者(如舊佈局之巢狀 jobs/)、exclude 所列之夾;單夾失敗不拋
//  回 { removed:[名], kept:[{ name, why }] }
//  參數之檢測(刪除類從嚴:給了而不合即拋錯而不刪任何夾):days 非有效非負數('' / NaN / -1 / Infinity 等)⇒ 拋錯(null / 未給 = 7);
//    logDir 非非空字串、exclude 非非空字串陣列(含 NUL 者亦然)、opt 非一般物件亦拋錯(null / 未給 = 全預設)
/**
 * 回收舊 tag 夾(可單獨呼叫,如維護窗清理舊佈局):fdJobs 下「含 runner 產物、最新 mtime 距今 ≥ days 日、無存活進行中標記」之子夾 ⇒ (logDir 有給則先歸檔日誌)刪除;不動非目錄、名稱以 . 或 _ 開頭者、不含 runner 產物者、exclude 所列之夾;單夾失敗不拋
 *
 * @param {String} fdJobs 輸入 jobs 夾
 * @param {Object} [opt={}] 輸入 { days, logDir, exclude }(null 或未給 = 全部預設)
 * @param {Number} [opt.days=7] 輸入保留天數(非負之有效數字,含數字字串;0 = 不論新舊皆回收無存活標記者);null / 未給 = 7,給了而無效 ⇒ 拋錯
 * @param {String} [opt.logDir=null] 輸入歸檔日誌之資料夾;給了須為非空字串(不含 NUL)
 * @param {Array} [opt.exclude=[]] 輸入不回收之夾路徑;給了須為非空字串(不含 NUL)之陣列
 * @returns {Object} 回傳 { removed:Array(夾名), kept:Array([{ name, why }]) }
 * @throws {Error} opt 非一般物件、days / logDir / exclude 給了而不合時拋出(不刪任何夾)
 * @example
 * import fs from 'fs'
 * import os from 'os'
 * import path from 'path'
 *
 * let dir = fs.mkdtempSync(path.join(os.tmpdir(), 'w-recursi-'))
 * let fdJobs = path.join(dir, 'jobs')
 * fs.mkdirSync(path.join(fdJobs, 'tag1'), { recursive: true })
 * let f = path.join(fdJobs, 'tag1', 'queue_a.json')
 * fs.writeFileSync(f, '[]')
 * let old = new Date(Date.now() - 10 * 86400000)
 * fs.utimesSync(f, old, old)
 * console.log(JSON.stringify(reclaimJobDirs(fdJobs, { days: 7 })))
 * // => {"removed":["tag1"],"kept":[]}
 * fs.rmSync(dir, { recursive: true, force: true })
 */
export let reclaimJobDirs = (fdJobs, opt = {}) => {
    let rd = readerOf(opt, 'opt')
    let { logDir = null, exclude = [] } = opt ?? {}
    logDir = strictPathOr(logDir, null, 'opt.logDir')
    if (exclude !== null && !(Array.isArray(exclude) && exclude.every(isPathStr))) {
        throw new Error('invalid opt.exclude: must be an array of non-empty strings')
    }
    let days = rd.strictNum('days', 7, { use: 'nonnegative' }, 'a non-negative number')
    let out = { removed: [], kept: [] }
    let ex = new Set((exclude || []).map((x) => path.resolve(x)))
    let ents = []
    try { ents = fs.readdirSync(fdJobs, { withFileTypes: true }) } catch (e) { return out }
    let cutoff = Date.now() - days * 86400000
    for (let e of ents) {
        if (!e.isDirectory() || /^[._]/.test(e.name)) { continue }
        let fd = path.join(fdJobs, e.name)
        if (ex.has(path.resolve(fd))) { continue }
        try {
            let files = fs.readdirSync(fd)
            if (!files.some((f) => RE_RUNNER_FILE.test(f) || /^claims_/.test(f))) { continue }
            //最後活動 = 夾內各項(檔 / 子夾)之最新 mtime(worker 追加寫出只動檔之 mtime, 不動夾之 mtime);空夾 ⇒ 夾之 mtime
            let newest = files.length ? Math.max(...files.map((f) => { try { return fs.statSync(path.join(fd, f)).mtimeMs } catch (e2) { return 0 } })) : fs.statSync(fd).mtimeMs
            if (newest > cutoff) { continue }
            let why = tagLockOf(fdJobs, e.name)(() => {
                if (liveMarkersOf(fd).length) { return '有存活之進行中標記' }
                if (logDir) { archiveLogs(fd, e.name, logDir, `回收(${days} 日未動)`) }
                return rmDirRetry(fd) ? null : '刪夾失敗'
            })
            if (why) { out.kept.push({ name: e.name, why }) } else { out.removed.push(e.name) }
        }
        catch (err) { out.kept.push({ name: e.name, why: hookErrText(err).slice(0, 120) }) }
    }
    return out
}
let reclaimedOnce = new Set() //本程序已回收過之 jobs 夾(每程序每夾只掃一次)
//暫時性失敗之標記(使用端 Gitea #157):拋出之值之 transient 嚴格為 true;讀取拋錯(存取器等)⇒ 視為未帶, 失敗列照舊記下(不讓標記之讀取使整批評估拋出;worker.mjs 同寫法)
let isTransient = (e) => { try { return !!e && e.transient === true } catch (err) { return false } }

//平行評估 runJobs(jobs, opt) → { results: Map(id → { ok, raw | error, meta, ms }), exits, nWorkers, fd, commit }
//  失敗列(ok: false)於評估器拋出之值帶 transient: true(嚴格比對;暫時性失敗 = 非候選本身之問題, 如外部資源一時不可用)時另帶 transient: true(兩種模式同)
//  opt.mode = 'spawn'(每 worker 一個 node 子程序;子程序總數受全域槽位 opt.slots = { dir, max } 限制, 多 session 併行時合計 ≤ max)
//           | 'inProcess'(同程序 promise pool;opt.evaluate / opt.createContext;測試與輕量評估器用)
//  job: { id, spec, protocol? };opt.protocol 為預設協定;opt.costOf(job) 供大者先派
//  spawn 之派工(2026-09-25 改為動態佇列;原為起跑時靜態輪流分桶 ⇒ 重 job 落同桶時他 worker 做完即閒置(某次實例閒置 18 分)):
//    待辦 job 依 costOf 由大到小寫成單一佇列(queue_<run>.json), worker 以 mkdir(claims_<run>/<序>)原子認領下一個 ⇒ 先做完者自動接手剩餘
//    補槽:起跑時只取得部分槽位(他 session 占用)者, 運行中每 opt.expandMs(預設 5 秒)試取空槽並加開 worker(同時進行者與補起以外之 worker 總數皆 ≤ 所求;
//      原為取槽後不擴增 ⇒ 爭用時晚到者可能只拿 1 槽整批序列跑, 某次實例 8 臂單 worker 84 分)
//    補起(2026-12-29):worker 非正常結束(離開碼非 0、被訊號結束、或認領了而未寫結果即結束)而佇列仍有未認領之 job ⇒ 沿用其槽位補起一個, 條件是它至少認領過一件;
//      啟動即失敗者(模組載入失敗、cwd 不存在等)不補(免對壞掉之評估器無限重開);每次補起至少已消耗一件 ⇒ 補起次數有界
//    啟動失敗(2026-12-29):開日誌檔、起子程序之任何失敗(同步拋錯或 error 事件, 如 opt.cwd 不存在)視為該 worker 以失敗結束:關日誌、釋放其槽位、其餘照常;不拋出、不懸置
//    續跑:同 tag 前次留下之 out_w*.jsonl 中 job 鍵相符之列視為已完成, 不入佇列、直接作為結果
//      opt.retryFailed(2026-10-02;預設 false = 舊行為):true ⇒ 只把 ok 之列視為已完成, 失敗列(ok:false)之 job 重新入佇列(worker 端同);
//      讀回:同 job 鍵有 ok 列者以 ok 列為準(與檔序無關;無重試時同鍵不會並存 ok 與失敗列 ⇒ 舊行為不變)
//  工作夾 = <tmpDir>/jobs/<tag>(tmpDir 未給 ⇒ <cwd>/tmp)
//  路徑鍵(決定寫入與刪除位置):tmpDir、logDir、slots.dir 給了而非非空字串(含 NUL 亦然)、slots 給了而非一般物件、slots 給了而缺 dir ⇒ reject, 先於任何寫入與刪除(null / 未給 = 預設)
//    相對路徑(含 cwd)依呼叫當時之工作目錄定案, 之後切換工作目錄不影響(規則帳本 REC-28);tmpDir 與 worker 之工作目錄(cwd)無關
//  工作夾之清理(2026-09-29;提交界線:讀回結果 ≠ 已持久化 ⇒ runner 不自行刪夾):
//    opt.keepDir(預設 true = 舊行為, 保留):false ⇒ 回傳之 commit() 於「呼叫端已把結果持久化」後呼叫, 才刪本次之工作夾
//      (全部 job 皆 ok 讀回、且無他方以同 tag 進行中;否則保留 —— 供診斷與同 tag 續跑);未呼叫 commit 者保留(由下述回收處理)
//      同 tag 併行:各次呼叫於夾內留進行中標記 `.active_<pid>_<亂碼>`(建立與撤除皆在 tag 鎖內);他方標記之 pid 存活 ⇒ 不刪, 由最後 commit 者清
//      例外離開 ⇒ 撤本次之標記、夾保留;程序被殺 ⇒ 標記殘留, 其 pid 已死 ⇒ 他方視同無人
//    opt.logDir(可省):刪夾前把 w*.log(含「抽驗不符」一類之警示)附加到 <logDir>/<tag>.log —— 清夾不使證據消失
//    opt.reclaimDays(keepDir false 時生效, 預設 7;有效數字〔數字或十進位數字字串〕依其值, 0 / 負 ⇒ 不回收;null / 未給 = 7;給了而無效 ⇒ reject, 先於任何寫入與刪除, 與 mode / keepDir 無關):
//      本程序首次於該 jobs 夾派工時, 以 reclaimJobDirs 回收逾期未動之 tag 夾
//    commit() 回 { removed, why, log? }(重複呼叫回同一結果;keepDir 為 true 或 inProcess ⇒ { removed: false, why: 'keepDir' / 'inProcess' })
//  選配設定之無效值(規則帳本〈設定鍵之無效值處置〉):workers ⇒ 4、expandMs ⇒ 5000、slots.max ⇒ 8、slots.timeoutMs ⇒ 3600000(Infinity 亦屬無效);
//    tag(工作夾名 = 寫入與刪除之目標)從嚴:未給 ⇒ 預設;給了而非「jobs 夾之下層」(非字串、''、'.'、'..'、跳出)⇒ 拋錯
//  opt.onTrace(觀察回調;wsemi getTrace 之語意:同步呼叫、拋錯忽略、事件凍結):
//    inProcess:{ type: 'idleStart', pullMs }(佇列空而他 worker 仍評估, 進入閒置等候)、{ type: 'idleWake' }(任一 job 結束而喚醒)、{ type: 'idleTimeout' }(逾 pullMs 而再問)
//    spawn:{ type: 'spawn', worker }(每起一個 worker 子程序, 含補起者)
/**
 * 平行評估:mode "spawn"(每 worker 一個 node 子程序,總數受全域槽位限制;待辦 job 依 costOf 由大到小寫成單一佇列,worker 以 mkdir 原子認領下一個;起跑槽位不足者運行中補槽加開;worker 中途非正常結束而仍有未認領之 job ⇒ 補起一個,該 job 記失敗;worker 啟動失敗〔如 cwd 不存在〕⇒ 視為以失敗結束,不拋出;同 tag 續跑只重算未完成者)或 "inProcess"(同程序 promise pool,測試與輕量評估器用)。keepDir 為 false 時由回傳之 commit() 於結果持久化後才刪工作夾
 *
 * @param {Array} jobs 輸入 [{ id, spec, protocol? }]
 * @param {Object} [opt={}] 輸入(null / 未給 = 全部預設;給了而非一般物件 ⇒ reject) { mode, workers:Number(4), tag, tmpDir, evaluatorModule(spawn 必填), evaluate/createContext/ctxOpt/ctx/meta(inProcess;未給 createContext 時取 ctx), protocol, costOf, slots:{ dir, max:Number(8), timeoutMs:Number(3600000) }, expandMs:Number(5000), keepDir:Boolean(預設 true), logDir, reclaimDays:Number(7;null / 未給 = 7,給了而非有效數字 ⇒ reject), retryFailed:Boolean(false), cwd, env, onResult(row, job)(inProcess;每個 job 完成即呼叫), shouldStop()(inProcess;取下一個 job 前呼叫, 真值 ⇒ 不再取新 job), pullJobs()(inProcess;取下一個 job 前呼叫, 回 job 陣列 ⇒ 加派;給了則 worker 數取 workers), pullMs:Number(2000;inProcess 且給 pullJobs 時佇列空之再問間隔,須為大於 0 且不超過 2147483647 之有效數字,否則用 2000;任一 job 結束即提前再問), onTrace(e)(觀察回調;事件 idleStart / idleWake / idleTimeout〔inProcess〕與 spawn〔spawn 模式〕) }。workers 為正整數、expandMs 為大於 0 之計時值、slots.timeoutMs 為大於 0 之數,無效值退回預設;slots.max 為正整數(null / 未給 = 8),給了而無效 ⇒ reject
 * @param {String} [opt.tag] 輸入工作夾名(spawn);給了須指向 jobs 夾之下層,否則拋錯
 * @param {String} [opt.tmpDir] 輸入工作夾之上層(jobs 夾 = <tmpDir>/jobs);null / 未給 = <cwd>/tmp,給了須為非空字串(不含 NUL)。tmpDir、logDir、slots.dir 與 cwd 之相對路徑依呼叫當時之工作目錄定案,之後切換工作目錄不影響;回傳之 fd 與 commit() 之 log 為所給之字串接成
 * @param {String} [opt.logDir] 輸入刪夾前歸檔 worker 日誌之資料夾;null / 未給 = 不歸檔,給了須為非空字串(不含 NUL)
 * @param {Object} [opt.slots] 輸入全域槽位 { dir, max, timeoutMs };null / 未給 = 不限,給了須為一般物件、dir 為非空字串(不含 NUL)且 max(給了時)為正整數或其十進位數字字串;與 mode、有無 job 無關
 * @returns {Promise} 回傳 Promise,resolve { results:Map(id → { ok, raw | error, meta, ms };評估器拋出之值帶 transient: true 者之失敗列另帶 transient: true,兩種模式同), exits(各 worker 之離開碼;啟動失敗或被訊號結束者為 null), nWorkers(起過之 worker 數,含補起者), fd(僅 spawn 模式有), commit(), stopped?(inProcess 因 shouldStop 而未取完者才有:{ why, pending:[id] }) }
 * @throws {Error} opt 給了而非一般物件、tmpDir / logDir / slots 給了而不合、inProcess 缺 evaluate、spawn 缺 evaluatorModule、spawn 之 tag 不合、spawn 之 ctxOpt / protocol 無法以 JSON 表示(如循環參照)、reclaimDays 或 slots.max 給了而無效、槽位逾時時拋出
 * @example
 * let run = await runJobs([{ id: 'a', spec: { x: 1 } }, { id: 'b', spec: { x: 2 } }], { mode: 'inProcess', workers: 2, evaluate: async (spec) => ({ v: spec.x * 10 }) })
 * console.log(run.nWorkers, run.results.get('b').ok, run.results.get('b').raw.v)
 * // => 2 true 20
 */
export let runJobs = async (jobs, opt = {}) => {
    //opt 含刪除時機(reclaimDays)與刪除對象(tag、tmpDir、keepDir、logDir)之鍵 ⇒ 給了而非一般物件即 reject, 先於任何寫入與刪除;null / 未給 = 未給
    readerOf(opt, 'opt')
    let O = { mode: 'spawn', ...opt }
    //決定刪除時機之鍵:給了而無效即拒, 先於任何寫入與刪除(0 與負數 = 不回收, 為文件所載之關閉方式, 故不設下界)
    let rd = readerOf(O, 'opt')
    let reclaimDays = rd.strictNum('reclaimDays', 7, {}, 'a valid number')
    //決定寫入與刪除位置之路徑鍵:給了而無效即拒, 先於任何寫入與刪除(與 mode、有無 job 無關;null / 未給 = 預設)
    strictPathOr(O.tmpDir, null, 'opt.tmpDir')
    strictPathOr(O.logDir, null, 'opt.logDir')
    let rdSlots = readerOf(O.slots, 'opt.slots')
    if (O.slots && !isPathStr(O.slots.dir)) {
        throw new Error('invalid opt.slots.dir: must be a non-empty string')
    }
    //槽位上限會寫入共用紀錄(<dir>/.max)而影響其他行程:給了而無效即拒(不退回預設), 先於任何寫入(與 mode、有無 job 無關)
    let slotsMax = rdSlots.strictInt('max', 8, { min: 1 }, 'a positive integer')
    O.workers = rd.int('workers', 4, { min: 1 }, 'a positive integer')
    O.expandMs = rd.num('expandMs', 5000, { use: 'timer', gt: 0 }, 'a positive timer value')
    if (O.tag === undefined) { O.tag = `run_${Date.now()}_${process.pid}` }
    let trace = getTrace(O)
    if (!jobs.length) { return { results: new Map(), exits: [], nWorkers: 0, commit: () => ({ removed: false, why: '無 job' }) } }
    if (O.mode === 'inProcess') {
        if (!isFunction(O.evaluate)) { throw new Error('runJobs(inProcess): 缺 evaluate') }
        let ctx = isFunction(O.createContext) ? await O.createContext(O.ctxOpt || {}) : (O.ctx || null)
        //opt.pullJobs(給了才有;2026-12-11):worker 數取 opt.workers(不受起始 job 數所限;加派之 job 可並行至上限)
        let nW = Math.max(1, isFunction(O.pullJobs) ? O.workers : Math.min(O.workers, jobs.length))
        let results = new Map()
        let queue = [...jobs]
        //輪內續跑(2026-12-11;inProcess 才有;皆可省 ⇒ 逐字同改前):
        //  opt.onResult(row, job):每個 job 一完成即呼叫(await;於取下一個 job 之前)—— 呼叫端據以逐 job 持久化(如入樹、寫完成紀錄);拋錯 ⇒ 該列另帶 onResultError(不中斷他 job)
        //  opt.shouldStop():每次取下一個 job 之前呼叫, 回真值 ⇒ 本次不再取新 job(進行中者做完);回傳另帶 stopped: { why, pending:[未取之 id] }
        //  opt.pullJobs():每次取下一個 job 之前(shouldStop 之後)呼叫, 回 job 陣列 ⇒ 併入佇列(加派);佇列空而他 worker 仍在評估者每 opt.pullMs(預設 2000)毫秒再問一次, 全部閒置才結束
        //  opt.pullMs(2026-12-12;F7):須為 (0, 2147483647] 之有效數字(數字或十進位數字字串;N2 計時值)⇒ 用其值;其餘(未給、0、負、true、'0x10'、Infinity…)⇒ 2000
        //  閒置之等候(F13):任一 job 結束即喚醒等候中之 worker(不必等滿 pullMs ⇒ 末個 job 結束時其餘 worker 立即收尾)
        let pullMs = isenum(O.pullMs, { use: 'timer', gt: 0 }) ? Number(O.pullMs) : 2000
        let waiters = []
        let wake = () => { let ws = waiters; waiters = []; for (let w of ws) { w() } }
        let idle = () => new Promise((resolve) => {
            let t = null
            let done = () => { clearTimeout(t); if (trace) { trace('idleWake') } resolve() }
            t = setTimeout(() => { waiters = waiters.filter((w) => w !== done); if (trace) { trace('idleTimeout') } resolve() }, pullMs)
            waiters.push(done)
            //登記喚醒者之後才通知:回調內令某 job 結束亦喚得到本次之等候
            if (trace) { trace('idleStart', { pullMs }) }
        })
        let stopWhy = null
        let active = 0
        let run = async () => {
            for (;;) {
                if (!stopWhy && isFunction(O.shouldStop)) { let w = null; try { w = O.shouldStop() } catch (e) { w = null } if (w) { stopWhy = w === true ? 'shouldStop' : String(w) } }
                if (stopWhy) { return }
                if (isFunction(O.pullJobs)) { let more = null; try { more = await O.pullJobs() } catch (e) { more = null } if (Array.isArray(more) && more.length) { queue.push(...more) } }
                let job = queue.shift()
                if (!job && isFunction(O.pullJobs) && active > 0) { await idle(); continue }
                if (!job) { return }
                active++
                let t = Date.now()
                try { let raw = await O.evaluate(job.spec, ctx, job.protocol || O.protocol || {}); results.set(job.id, { id: job.id, ok: true, raw, meta: isFunction(O.meta) ? O.meta(ctx) : null, ms: Date.now() - t }) }
                //暫時性失敗(使用端 Gitea #157):評估器拋出之值帶 transient: true(嚴格比對;讀取拋錯 ⇒ 視為未帶)⇒ 失敗列另帶 transient: true(與 worker.mjs 之子程序模式同;其餘失敗不帶此鍵 ⇒ 舊形逐字)
                catch (e) { results.set(job.id, { id: job.id, ok: false, error: errStackText(e), ...(isTransient(e) ? { transient: true } : {}), ms: Date.now() - t }) }
                if (isFunction(O.onResult)) { try { await O.onResult(results.get(job.id), job) } catch (e) { results.get(job.id).onResultError = hookErrText(e) } }
                active--
                wake()
            }
        }
        await Promise.all(range(nW).map(run))
        return { results, exits: [], nWorkers: nW, commit: () => ({ removed: false, why: 'inProcess' }), ...(stopWhy ? { stopped: { why: stopWhy, pending: queue.map((j) => j.id) } } : {}) }
    }
    if (!O.evaluatorModule) { throw new Error('runJobs(spawn): 缺 evaluatorModule') }
    //路徑於呼叫當時定案(先於任何等待):相對路徑依此刻之工作目錄轉為絕對路徑, 其後(讀回、補起、計時器、commit)只用轉換值 ⇒ 呼叫端於其間切換工作目錄, 不會讀到、寫入或刪掉另一處之同名夾;
    //  回傳之 fd / log 與訊息仍用所給之字串(起跑時之取槽為同步呼叫, 照傳 O.slots.dir ⇒ 其逾時訊息列所給者)。evaluatorModule 由 worker 依其工作目錄(fdCwd)解析
    let fdJobsGiven = path.join(O.tmpDir || path.join(process.cwd(), 'tmp'), 'jobs')
    let fdJobs = fsGetAbsPath(fdJobsGiven)
    let fdLog = O.logDir ? fsGetAbsPath(O.logDir) : null
    let fdSlots = O.slots ? fsGetAbsPath(O.slots.dir) : null
    let fdCwd = fsGetAbsPath(O.cwd || process.cwd())
    //tag 為寫入與(keepDir false 時)刪除之目標:須嚴格位於 jobs 夾之下層, 否則於任何寫檔之前拋錯(原:'' ⇒ 工作夾即 jobs 夾本身, commit 刪掉全部 tag 夾;'..' ⇒ 刪掉 tmp 夾)
    if (!isestr(O.tag) || !isPathInside(fdJobs, path.join(fdJobs, O.tag), { path })) { throw new Error('invalid opt.tag: must be a non-empty string naming a folder inside the jobs folder') }
    let fd = path.join(fdJobs, O.tag)
    let fdGiven = path.join(fdJobsGiven, O.tag)
    //傳給 worker 之引數先序列化:無法以 JSON 表示 ⇒ 於此拒, 先於任何寫入與取槽(循環參照等由 JSON.stringify 拋錯;函數、Symbol 等不拋而得 undefined)
    let argOf = (k) => {
        let s = JSON.stringify(O[k] || {})
        if (s === undefined) { throw new TypeError(`invalid opt.${k}: must be a value that can be written as JSON`) }
        return s
    }
    let argCtx = argOf('ctxOpt')
    let argProtocol = argOf('protocol')
    let clean = O.keepDir === false
    let tagLock = tagLockOf(fdJobs, O.tag)
    let marker = clean ? `.active_${process.pid}_${Math.random().toString(36).slice(2, 10)}` : null
    if (clean) {
        let k = path.resolve(fdJobs)
        if (reclaimDays > 0 && !reclaimedOnce.has(k)) { reclaimedOnce.add(k); try { reclaimJobDirs(fdJobs, { days: reclaimDays, logDir: fdLog, exclude: [fd] }) } catch (e) {} }
        tagLock(() => { fs.mkdirSync(fd, { recursive: true }); fs.writeFileSync(path.join(fd, marker), new Date().toISOString()) })
    }
    else { fs.mkdirSync(fd, { recursive: true }) }
    let dropMarker = () => { try { fs.rmSync(path.join(fd, marker), { force: true }) } catch (e) {} }
    //job 鍵 = id + 規格 + 有效協定:續跑(out 檔已有者不重跑)與讀回都以鍵比對, 同 tag 重複呼叫時舊列(協定或規格不同)不會被誤用
    //  (2026-09-23 實際踩到:續抽同 tag 三批, 同 id 換桶後讀回上一批之舊列 ⇒ 抽序 16..31 被重複記成 32..47)
    let keyOf = (j) => jobKey(j, O.protocol)
    let keyById = new Map(jobs.map((j) => [j.id, keyOf(j)]))
    let outFiles = () => fs.readdirSync(fd).filter((f) => /^out_w\d+\.jsonl$/.test(f)).sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0])).map((f) => path.join(fd, f))
    //from:只讀該位元組位置起之列(預設自檔首)
    let readRows = (fps = outFiles(), from = 0) => {
        let rows = []
        for (let fp of fps.filter((x) => fs.existsSync(x))) { for (let l of fs.readFileSync(fp).subarray(from).toString('utf8').split(/\r?\n/).filter(Boolean)) { try { rows.push(JSON.parse(l)) } catch (e) {} } }
        return rows
    }
    let results = new Map(), rs = [], spawned = 0
    let lostWhyOf = () => null //job 鍵 → 評估它而未寫出結果即結束之 worker 之結束原因(無人認領或無歸屬 ⇒ null)
    let done = false
    try {
        let doneKeys = new Set(readRows().filter((r) => !O.retryFailed || r.ok === true).map((r) => r.key).filter(Boolean))
        let pending = jobs.filter((j) => !doneKeys.has(keyById.get(j.id)))
        let sorted = isFunction(O.costOf) ? orderBy(pending, [O.costOf], ['desc']) : pending
        if (sorted.length) {
            //runId 加亂碼(2026-09-29:同程序同毫秒兩次呼叫同 tag 時, 原 `${時戳}_${pid}` 撞名 ⇒ 共用佇列檔與認領夾)
            let runId = `${Date.now().toString(36)}_${process.pid}_${Math.random().toString(36).slice(2, 6)}`
            let fpQueue = path.join(fd, `queue_${runId}.json`)
            let fdClaims = path.join(fd, `claims_${runId}`)
            fs.writeFileSync(fpQueue, JSON.stringify(sorted.map((j) => ({ ...j, key: keyById.get(j.id) }))))
            fs.mkdirSync(fdClaims, { recursive: true })
            let want = Math.max(1, Math.min(O.workers, sorted.length))
            let slotOpt = O.slots ? { max: slotsMax } : null
            let first = O.slots ? acquireSlots(O.slots.dir, { want, ...slotOpt, timeoutMs: rdSlots.num('timeoutMs', 3600000, { gt: 0 }, 'a positive number') }) : range(want).map(() => null)
            //已取得之槽位一律先登記於 held(其後任何一步失敗皆由各 worker 之結束或 finally 釋放)
            let procs = [], live = 0, replaced = 0, held = first.filter(Boolean)
            let unclaimed = () => { try { return sorted.length - fs.readdirSync(fdClaims).length } catch (e) { return 0 } }
            //第 k 件之認領者(worker 序;未認領或未留歸屬 ⇒ null)
            let ownerOf = (k) => { try { let m = fs.readdirSync(path.join(fdClaims, String(k))).map((f) => f.match(/^out_w(\d+)\.jsonl$/)).find(Boolean); return m ? Number(m[1]) : null } catch (e) { return null } }
            lostWhyOf = (key) => { let i = ownerOf(sorted.findIndex((j) => keyById.get(j.id) === key)); let r = rs.find((x) => x.i === i); return r ? r.why : null }
            //各 worker 之 out 檔於其啟動前之位元組數:同 tag 前次呼叫留下之列(retryFailed 時含同鍵之失敗列)不算本次之結果
            let outFrom = []
            let sizeOf = (fp) => { try { return fs.statSync(fp).size } catch (e) { return 0 } }
            //worker i 認領過之件數, 及其中未寫出結果者之件數
            let claimsOf = (i) => {
                let mine = sorted.filter((j, k) => ownerOf(k) === i).map((j) => keyById.get(j.id))
                let has = new Set(readRows([path.join(fd, `out_w${i}.jsonl`)], outFrom[i]).map((r) => r.key))
                return { n: mine.length, nLost: mine.filter((k) => !has.has(k)).length }
            }
            let spawnWorker = (handle) => {
                let i = spawned++
                let fpOut = path.join(fd, `out_w${i}.jsonl`)
                let fpLog = path.join(fd, `w${i}.log`)
                outFrom[i] = sizeOf(fpOut)
                let log = null, ended = false, settle = null
                live++
                //worker 之結束只處理一次(error 與 exit 皆可能來, 先到者為準):關日誌 → 補起, 或釋放自己那一格槽位 → 了結
                //  各 worker 結束即釋放(2026-09-24:原為整批結束才釋放 ⇒ 他 session 之 acquireSlots 只能乾等最慢那個 worker)
                procs.push(new Promise((resolve) => {
                    settle = (code, why) => {
                        if (ended) { return }
                        ended = true
                        if (log !== null) { try { fs.closeSync(log) } catch (e) {} }
                        live--
                        let bad = code !== 0
                        let again = false
                        //佇列已全數認領之正常結束者不必查歸屬(正常結束 = 走完整個佇列 ⇒ 其時必無未認領者)
                        if (bad || unclaimed() > 0) {
                            let c = { n: 0, nLost: 0 }
                            try { c = claimsOf(i) } catch (e) {} //讀不到(檔案被占用等)⇒ 判不出歸屬, 不補起
                            again = (bad || c.nLost > 0) && c.n > 0 && unclaimed() > 0
                        }
                        if (again) { replaced++; spawnWorker(handle) }
                        else if (handle) { held = held.filter((h) => h !== handle); try { releaseSlots([handle]) } catch (e) {} }
                        resolve({ i, code, why, fpOut, fpLog })
                    }
                }))
                try {
                    log = fs.openSync(fpLog, 'a')
                    let args = [WORKER, '--module', O.evaluatorModule, '--queue', fpQueue, '--claims', fdClaims, '--out', fpOut, '--ctx', argCtx, '--protocol', argProtocol, ...(O.retryFailed ? ['--retry-failed'] : [])]
                    //windowsHide: 由無主控台之行程(detached / 排程 / 常駐服務)呼叫時, 未設即每個 worker 各開一個終端機視窗(Windows; 使用端 Gitea #127)
                    let p = spawn(process.execPath, args, { stdio: ['ignore', log, log], cwd: fdCwd, env: { ...process.env, ...(O.env || {}) }, windowsHide: true })
                    p.on('error', (e) => settle(null, `啟動失敗 ${e.code || e.message}`))
                    p.on('exit', (code, signal) => settle(code, signal || String(code)))
                    if (trace) { trace('spawn', { worker: i }) }
                }
                catch (e) { settle(null, `啟動失敗 ${e.code || e.message}`) }
            }
            let timer = null
            try {
                for (let h of first) { spawnWorker(h) }
                if (O.slots && spawned < want) {
                    timer = setInterval(() => {
                        //全部 worker 已結束(含啟動即失敗)⇒ 不再補開(免對壞掉之評估器無限重開);補起者不計入所求
                        let n = spawned - replaced
                        if (n >= want || live === 0) { clearInterval(timer); timer = null; return }
                        let need = Math.min(want - n, unclaimed())
                        if (need <= 0) { return }
                        let more = []
                        //試取失敗(槽位夾暫時不可寫等)⇒ 本次不補, 下一次再試(計時器內之例外無人接)
                        try { more = tryAcquireSlots(fdSlots, { want: need, ...slotOpt }) } catch (e) { return }
                        held.push(...more)
                        for (let h of more) { spawnWorker(h) }
                    }, O.expandMs)
                }
                //等到「本輪等待期間無新 worker 加開」為止(補槽可能於等待中加開)
                for (;;) {
                    let n = procs.length
                    let r = await Promise.all(procs)
                    if (procs.length === n) { rs = r; break }
                }
            }
            finally {
                if (timer) { clearInterval(timer) }
                releaseSlots(held)
            }
        }
        for (let row of readRows()) { if (row.key && keyById.get(row.id) === row.key) { let prev = results.get(row.id); if (!prev || row.ok === true || prev.ok !== true) { results.set(row.id, row) } } }
        //無結果者:評估中之 worker 已結束 ⇒ 指明該 worker 之離開碼;無人認領 ⇒ 列全部 worker 之結束原因
        for (let j of jobs) { if (!results.has(j.id)) { let why = lostWhyOf(keyById.get(j.id)); results.set(j.id, { id: j.id, ok: false, error: `worker 無結果(exit ${why !== null ? `${why}:評估此 job 之 worker 未寫出結果即結束` : sortBy(rs, 'i').map((r) => r.why).join(',')};log ${fdGiven})` }) } }
        done = true
    }
    finally {
        //例外離開(如槽位逾時)⇒ 撤本次之進行中標記(夾保留)
        if (clean && !done) { try { tagLock(dropMarker) } catch (e) { dropMarker() } }
    }
    //提交(呼叫端持久化結果之後):全部 ok ⇒ 刪夾(他方仍在跑則留給最後提交者);否則只撤本次之標記
    let allOk = jobs.every((j) => { let r = results.get(j.id); return !!(r && r.ok === true) })
    let committed = null
    let commit = () => {
        if (committed) { return committed }
        if (!clean) { committed = { removed: false, why: 'keepDir' }; return committed }
        committed = tagLock(() => {
            dropMarker()
            if (!allOk) { return { removed: false, why: '有失敗或無結果之 job(保留工作夾)' } }
            let others = liveMarkersOf(fd)
            if (others.length) { return { removed: false, why: `同 tag 另有 ${others.length} 個進行中之呼叫(由最後提交者清)` } }
            let log = null
            if (fdLog) {
                try { archiveLogs(fd, O.tag, fdLog, `pid ${process.pid};job ${jobs.length};worker ${spawned}`); log = path.join(O.logDir, logNameOf(O.tag)) }
                catch (e) { return { removed: false, why: `worker 日誌歸檔失敗(保留工作夾):${e.message}` } }
            }
            let removed = rmDirRetry(fd)
            return { removed, why: removed ? '已提交, 全部 job 成功讀回' : '刪夾失敗(檔案被占用?)', log }
        })
        return committed
    }
    return { results, exits: sortBy(rs, 'i').map((r) => r.code), nWorkers: spawned, fd: fdGiven, commit }
}

export default runJobs
