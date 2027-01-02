import fs from 'fs'
import path from 'path'
import { pathToFileURL } from 'url'
import isArray from 'lodash-es/isArray.js'
import isFunction from 'lodash-es/isFunction.js'
import isUndefined from 'lodash-es/isUndefined.js'
import keys from 'lodash-es/keys.js'
import mapValues from 'lodash-es/mapValues.js'
import omitBy from 'lodash-es/omitBy.js'
import round from 'lodash-es/round.js'
import size from 'lodash-es/size.js'
import fsIsFile from 'wsemi/src/fsIsFile.mjs'
import isPathInside from 'wsemi/src/isPathInside.mjs'
import { parseCli } from './core/cli.mjs'
import { writeFileAtomic } from './core/jsonl.mjs' //--mode arms --out 之整檔寫入(原子寫)


//通用 CLI:node w-recursi/src/cli.mjs --config <cfg.mjs> --mode <mode> [...]
//  cfg.mjs 之 default 匯出 = createRsi 之設定物件 { root, domain, budget, claims, dream, policyDev, slots, runner, maintenance }
//  mode:status | explore [--arms --novelty --workers --dry --by --use-arms --reopen] | dream [--accept --rounds] | auto [--arms --novelty --workers --dry --by --accept --no-dream --use-arms --reopen]
//        | turning [--push] | reclaim [--stale-ms] | rescore | evidence --node <id> [--set k=v,…(cfg.evidenceKeys 有宣告時只收所列之鍵)| --mech|--usability|--btcOK true|false(別名)] --ref <..> [--note <..>] | invalidate --ids a,b --why <..> | init
//        | arms [--out <檔>](2026-11-07 臂目錄:印可用臂選單含樹上覆蓋, 唯讀;--out 另寫檔, 屬寫入類而經 cfg.beforeWrite;arms 與 proposals 之 --out 不得指向狀態根之 governance 夾 ⇒ exit 2, 2026-11-30)
//        | proposals [--out <檔>](2026-11-14 治理:印提案帳與收件匣, 唯讀)
//        | decide --id <提案> --accept | --reject --why <理由> [--by <審定者>] [--arm-id <id> | --name <英數名>] [--layer <層>] [--title <名>] [--desc <說明>] [--selectable true|false] [--realize <kind:名,…>]
//          (2026-11-14 治理:主控審定;通過之新臂須給 id(或 --name 由引擎配號)與 --realize;修訂以 --title / --desc / --selectable / --layer / --realize 給要改之欄;不合 ⇒ exit 2 且不寫任何檔)
//  --ack-pending(explore / auto;2026-11-14):cfg.governance.requireReview 為真而有逾期待審之提案時, 明示越過把關(未給 ⇒ exit 2 且不開輪)
//  --use-arms <id,…>(2026-11-07;cfg.arms.catalog 之臂 id):本輪只用所選臂之算子 / 載體;狀態 done 之臂須 --reopen <理由>;blocked / 不可選 / 衝突 / 依賴缺 ⇒ exit 2 且不開輪
//  2026-09-26(審查):參數經 core/cli.mjs —— --config 與 --mode 必填、未知 / 位置參數 / 值錯 / 旗標不適用於該模式 ⇒ exit 2 且不載入設定;布林只收 true / false
//    --config 之檔不存在(或非檔案)、evidence 之 --node 之節點不存在 ⇒ 同為 exit 2;設定檔存在而其內容拋錯者照拋
//  用途界線(2026-09-29):領域另有自己之 CLI 時(如領域之 run.mjs:auto 後另重產清單 / 總表、可設旗標、worker 上限較嚴), **輪次一律經領域 CLI**;
//    本 CLI 供玩具領域 / 測試與 init / status / rescore / evidence / invalidate / reclaim / turning 之通用維運(同名模式之語義以領域 CLI 為準)
let modes = { init: [], status: [], rescore: [], explore: ['arms', 'novelty', 'workers', 'dry', 'by', 'use-arms', 'reopen', 'ack-pending'], dream: ['accept', 'rounds'], auto: ['arms', 'novelty', 'workers', 'dry', 'by', 'accept', 'no-dream', 'use-arms', 'reopen', 'ack-pending'], turning: ['push'], reclaim: ['stale-ms'], evidence: ['node', 'ref', 'note', 'set', 'mech', 'usability', 'btcOK'], invalidate: ['ids', 'why'], arms: ['out'], proposals: ['out'], decide: ['id', 'accept', 'reject', 'why', 'by', 'arm-id', 'name', 'layer', 'title', 'desc', 'selectable', 'realize'] }
let { values: V, mode: MODE } = parseCli(process.argv.slice(2), {
    name: 'w-recursi/src/cli.mjs', usage: '用法:node w-recursi/src/cli.mjs --config <cfg.mjs> --mode <模式> [選項](領域另有 CLI 者, 輪次請用領域 CLI, 如 node rsi/run.mjs)',
    options: {
        config: { type: 'str', desc: '設定檔(必填)' },
        arms: { type: 'int', min: 1, max: 64 }, novelty: { type: 'int', min: 0, max: 64 }, workers: { type: 'int', min: 1, max: 64 }, dry: { type: 'flag' }, by: { type: 'str' },
        accept: { type: 'flag' }, 'no-dream': { type: 'flag' }, rounds: { type: 'int', min: 1, max: 100 }, push: { type: 'flag' }, 'stale-ms': { type: 'int', min: 0, desc: '--mode reclaim:沒有行程編號之舊認領逾此毫秒數才回收(未給 ⇒ cfg.claims.staleMs);認領者之行程存活者一律不回收' },
        node: { type: 'str' }, ref: { type: 'str' }, note: { type: 'str' },
        set: { type: 'list', desc: '證據鍵值 k=v(逗號分隔多組;值 true / false / 數值 / 字串:整數寫法轉為數字後值不變者〔無前導零且在安全整數範圍〕與小數寫法為數值, 其餘〔如 0012、20 位整數〕照字串保留;cfg.evidenceKeys 有宣告時只收所列之鍵;2026-10-01)' },
        mech: { type: 'bool', desc: '(別名)= --set mech=…' }, usability: { type: 'bool', desc: '(別名)= --set usability=…' }, btcOK: { type: 'bool', desc: '(別名)= --set btcOK=…' },
        ids: { type: 'list' }, why: { type: 'str' },
        'use-arms': { type: 'list', desc: '只用所選臂(cfg.arms.catalog 之 id;done 之臂須 --reopen;blocked / 不可選者拒)' }, reopen: { type: 'str', desc: '選 done 之臂之重啟理由' },
        out: { type: 'str', desc: '--mode arms / proposals:另寫至此檔' },
        'ack-pending': { type: 'flag', desc: '越過治理之把關(有逾期待審之提案仍起跑)' },
        id: { type: 'str', desc: '--mode decide:提案 id(如 P001)' }, reject: { type: 'flag', desc: '--mode decide:不採(與 --accept 擇一)' },
        'arm-id': { type: 'str', desc: '通過新臂:臂 id' }, name: { type: 'str', desc: '通過新臂:英數名(未給 --arm-id 時由引擎配號:層代號 + 序號 + 名)' },
        layer: { type: 'str', desc: '新臂 / 修訂之層代號;通過新層時為該層之代號(未給 ⇒ 下一個未用之字母)' }, title: { type: 'str' }, desc: { type: 'str' }, selectable: { type: 'bool' },
        realize: { type: 'list', desc: '落成方式 kind:名(逗號分隔;如 operator:P.x,carrier:far,manual:待實作)' },
    },
    mode: { key: 'mode', modes: mapValues(modes, (ks) => ['config', ...ks]) },
})
let die = (msg) => { console.error(`${msg}(未執行任何動作)`); process.exit(2) }
if (!V.config) { die('須 --config <cfg.mjs>') }
if (MODE === 'evidence' && (!V.node || !V.ref)) { die('evidence 須 --node <id> --ref <..>') }
if (MODE === 'invalidate' && (!V.ids || !V.why)) { die('invalidate 須 --ids a,b --why <..>') }
if (MODE === 'decide' && (!V.id || !V.why || !!V.accept === !!V.reject)) { die('decide 須 --id <提案> --why <理由>,並於 --accept / --reject 擇一') }
//命令列所給之路徑依執行當時之工作目錄定案, 先於載入設定檔(設定檔、beforeWrite 或領域模組可能切換工作目錄;規則帳本 REC-28)
//  設定檔內之路徑(root、tmpDir、runner.logDir、evaluator.cwd)則依 createRsi 建立當時之工作目錄
let fpConfig = path.resolve(V.config)
let outFp = V.out ? path.resolve(V.out) : null
//設定檔之有無先查:否則由 import() 拋出(離開碼 1、印完整路徑與堆疊)
if (!fsIsFile(fpConfig, { followLink: true })) {
    die('--config 之檔不存在')
}
const { createRsi } = await import('./index.mjs')
const { checkExploreStart } = await import('./loop/explore.mjs')
let cfg = (await import(pathToFileURL(fpConfig).href)).default
//寫入類模式之前置守門(可選;設定物件之 beforeWrite(what), 如領域之維護旗標 —— 2026-09-26:原經本 CLI 可繞過領域之停工機制);乾跑 / 唯讀不經此
//  做夢(無 --accept)不經此守門, 但於維護中(cfg.maintenance)不寫 scores.jsonl(2026-09-29)
const WRITES = { init: true, rescore: true, explore: !V.dry, dream: !!V.accept, auto: !V.dry, turning: !!V.push, reclaim: true, evidence: true, invalidate: true, arms: !!V.out, proposals: !!V.out, decide: true }
if (WRITES[MODE] && isFunction(cfg.beforeWrite)) { cfg.beforeWrite(`w-recursi cli --mode ${MODE}`) }
let rsi = createRsi(cfg)
//寫入使用者所給路徑之模式(--out:arms、proposals):不得指向狀態根之 governance 夾(提案帳正本與擴充檔由治理於鎖內寫;proposals 2026-11-14、arms 2026-11-30):字面路徑與實體位置(wsemi isPathInside 之 real:跟進 junction / 符號連結、dev / ino 身分比對)皆比對
//  實體位置讀不到(懸空之符號連結或 junction、權限等)⇒ 無從判定, 拒(寫入會經連結建立於他處)
//  判定先於任何寫入(含下列之狀態根初始化)⇒ 被拒 = 未執行任何動作
if (outFp) {
    //p 為 d 本身或其下任一項(含以 .. 起首之名):以 path.relative 之結果接回 d 後交 wsemi isPathInside(嚴格版)判, 加同一路徑;含 NUL 者代換為佔位字元後依字面判定(isPathInside 對含 NUL 者回 false)
    //  接回之由:path.relative 把伺服器名為磁碟代號形之 UNC 視同本機磁碟路徑, 本守門照此拒收, 而 isPathInside 對根不同之兩路徑回 false
    //  opt.path / opt.fs 注入 node 之 path / fs:未給時 wsemi 以 process.getBuiltinModule 取得, 較舊之 Node 取不到即拋錯
    let lit = (s) => s.replaceAll('\0', '\x01')
    let inside = (p, d) => {
        let rel = path.relative(lit(d), lit(p))
        return rel === '' || (!path.isAbsolute(rel) && isPathInside(lit(d), path.join(lit(d), rel), { path }))
    }
    //含 NUL 者之實體位置:取第一個含 NUL 之段以前之部分(其後不可能是既存項目)
    let segs = outFp.split(path.sep)
    let iNul = segs.findIndex((s) => s.includes('\0'))
    let probe = iNul < 0 ? outFp : segs.slice(0, iNul).join(path.sep) + path.sep
    let gov = rsi.paths.governance
    let hit = inside(outFp, gov)
    if (!hit) {
        try { hit = isPathInside(gov, probe, { path, fs, real: true, includeSelf: true }) }
        catch (e) { die('--out 之實際位置無法讀取(懸空連結、無權限等), 無從判定是否在狀態根之 governance 夾內') }
    }
    if (hit) { die('--out 不得指向狀態根之 governance 夾(提案帳正本與擴充檔由治理寫入)') }
}
//治理之 proposals(唯讀)/ decide(只寫治理檔)不初始化狀態根(2026-11-14:全新之狀態根不因查詢或被拒之審定而建夾)
//  evidence 於其參數檢查通過後才初始化(被拒 = 未執行任何動作);explore 與 auto 於選臂與治理之檢查通過後才初始化, 乾跑則不初始化(不建任何夾或檔)
if (!['proposals', 'decide', 'evidence', 'explore', 'auto'].includes(MODE)) {
    rsi.init()
}
let bud = { arms: V.arms ?? rsi.budget.arms, novelty: V.novelty ?? rsi.budget.novelty, workers: V.workers ?? rsi.budget.workers, dry: V.dry, by: V.by || `pid${process.pid}`, ...(V['use-arms'] ? { useArms: V['use-arms'], reopen: V.reopen || null } : {}), ...(V['ack-pending'] ? { ackPending: true } : {}) }
//選臂被拒(explore 於取輪號前拋 RSI_ARMS_REJECTED)、治理待審(RSI_GOVERNANCE_PENDING;2026-11-14)⇒ exit 2(未執行任何動作);其餘錯誤照拋
let armsGuard = async (fn) => { try { checkExploreStart(rsi, bud); if (!V.dry) { rsi.init() } return await fn() } catch (e) { if (e && (e.code === 'RSI_ARMS_REJECTED' || e.code === 'RSI_GOVERNANCE_PENDING')) { die(e.message) } throw e } }
let printPlan = (ex) => {
    console.log(`第 ${ex.round} 輪${ex.dry ? '(乾跑)' : ''}:計畫 ${ex.items.length} 臂(拒 ${ex.rejected.length};他 session 已認領 ${ex.skipped.length})${size(ex.useArms) ? `;臂限制 ${ex.useArms.join(', ')}` : ''}`)
    for (let it of ex.items) { console.log(`  ${it.id} [${it.op || 'novelty'}] ${rsi.domain.summarize(it.spec)}  ← ${it.reason || ''}`) }
}
let printDream = (d) => {
    console.log(`樹 ${d.nodes} 節點`)
    for (let row of d.rows) {
        if (row.error) { console.log(`  ${row.name.padEnd(28)} ✗ ${row.error}`); continue }
        let s = row.score
        console.log(`  ${row.name.padEnd(28)} 全樣本 J ${String(s.inSample.J).padStart(9)} 留出均 ${String(s.heldOutMean).padStart(9)}(切分 ${s.nCuts})  bestS ${s.inSample.bestS}  揭露 ${s.inSample.revealed}  未知 ${s.inSample.unknown}  回溯 ${s.targetsFound}/${s.nTargets}`)
    }
    if (d.scoresSkipped) { console.log(`分數未寫入 scores.jsonl(${d.scoresSkipped})`) }
    if (d.decision) { console.log(`接受判定:${JSON.stringify(d.decision)}`) }
}
if (MODE === 'init') { console.log(`已初始化 ${rsi.paths.root}`) }
else if (MODE === 'status') { await rsi.status() }
else if (MODE === 'arms') {
    //臂目錄之選單(唯讀;覆蓋依全部節點(正式分數;store.loadNodes)之 origin.arms ∪ origin.operator)
    let md = rsi.arms.size ? rsi.arms.menu({ coverage: rsi.arms.coverage(rsi.store.loadNodes()) }) : '(cfg.arms.catalog 未給 ⇒ 無臂目錄)'
    console.log(md)
    if (outFp) {
        writeFileAtomic(outFp, md)
        console.log(`已寫 ${outFp}`)
    }
}
else if (MODE === 'proposals') {
    //治理之提案帳與收件匣(唯讀;2026-11-14)
    let md = rsi.governance.render()
    let ib = rsi.governance.inbox()
    console.log(md)
    console.log(`收件匣:待審之提案 ${ib.proposals.length} 筆;生成請求 ${ib.generation ? `有(${ib.generation.round})` : '無'};策略開發請求 ${ib.policyDev ? `有(${ib.policyDev.round})` : '無'}`)
    if (outFp) { writeFileAtomic(outFp, md); console.log(`已寫 ${outFp}`) }
}
else if (MODE === 'decide') {
    //主控之審定(2026-11-14):通過之臂目錄變更寫入擴充檔;不合(無此筆 / 已審定 / 參數不足 / 目錄結構不合)⇒ exit 2 且不寫任何檔
    let it = rsi.governance.list().find((x) => x.id === V.id)
    if (!it) { die('提案帳無此筆') }
    const FIELD = { operator: 'op', fragment: 'mech', spec: 'path', carrier: 'name', generative: 'module', manual: 'how', origin: 'op' }
    let realize = (V.realize || []).map((s) => { let m = String(s).match(/^(operator|fragment|spec|carrier|generative|manual|origin):(.+)$/); if (!m) { die('--realize 須為 kind:名(kind 為 operator / fragment / spec / carrier / generative / manual / origin)') } return { kind: m[1], [FIELD[m[1]]]: m[2] } })
    let o = { accept: !!V.accept, why: V.why, ...(V.by ? { by: V.by } : {}) }
    if (V.accept && it.kind === 'new') {
        let layer = V.layer || it.layer
        if (!(V['arm-id'] || (V.name && layer)) || !realize.length) { die('通過新臂須 --arm-id <id>(或 --name <英數名> 與層)與 --realize <kind:名,…>') }
        //--name:由引擎於治理鎖內依最新之目錄配號(nextArmId;免兩個審定者於鎖外配到同號)
        o.arm = omitBy({ id: V['arm-id'], layer, title: V.title, desc: V.desc ?? it.mechanism, selectable: V.selectable, realize }, isUndefined)
        if (!V['arm-id']) { o.name = V.name }
    }
    else if (V.accept && it.kind === 'layer') { o.layer = omitBy({ id: V.layer, title: V.title }, isUndefined) }
    else if (V.accept && it.kind === 'revise') {
        //只改明給之欄;一欄皆未給 ⇒ desc 取提案之 mechanism(revise 之 mechanism = 修訂後之定義)
        let patch = omitBy({ title: V.title, desc: V.desc, selectable: V.selectable, layer: V.layer, ...(realize.length ? { realize } : {}) }, isUndefined)
        o.arm = keys(patch).length ? patch : { desc: it.mechanism }
    }
    let r = null
    try { r = rsi.governance.decide(V.id, o) }
    catch (e) {
        //已提交(擴充檔已寫入)而提案帳未寫 ⇒ 非「未執行任何動作」:如實說明並以 1 結束(重跑同一審定即補記)
        if (e && e.code === 'RSI_GOVERNANCE_PARTIAL') { console.error(e.message); process.exit(1) }
        die(e.message)
    }
    console.log(`${V.id} ${r.item.status}${r.item.decision.ref ? ` ⇒ ${r.item.decision.ref}` : ''}${r.recovered ? '(補記前次中斷之審定)' : ''}${r.extension ? `;擴充已寫入${r.reloaded ? '、目錄已重載' : `(本程序未重載:${r.reloadError || ''};下一次組裝生效)`}` : ''}${r.renderError ? `;PROPOSALS.md 未能重產(${r.renderError})` : ''}`)
    let w = (rsi.arms.warnings || []).filter((x) => x.includes('治理之擴充'))
    if (w.length) { console.log(`注意:${w.join(';')}`) }
}
else if (MODE === 'explore') {
    let ex = await armsGuard(() => rsi.explore(bud))
    printPlan(ex)
    if (!ex.dry) { console.log(`第 ${ex.round} 輪完成:執行 ${ex.summary.nExecuted} 錯 ${ex.summary.nError};階梯≥1 ${ex.summary.ladderGe1};最佳 S ${ex.summary.bestS ? ex.summary.bestS.S : '-'};牆鐘 ${(ex.summary.wallSec / 60).toFixed(1)} 分`) }
}
else if (MODE === 'dream') { printDream(await rsi.dream({ accept: V.accept, rounds: V.rounds ?? rsi.budget.rounds })) }
else if (MODE === 'auto') {
    let r = await armsGuard(() => rsi.auto({ ...bud, accept: V.accept, noDream: V['no-dream'] }))
    printPlan(r)
    if (!r.dry) {
        console.log(`第 ${r.round} 輪完成:執行 ${r.summary.nExecuted} 錯 ${r.summary.nError};階梯≥1 ${r.summary.ladderGe1};最佳 S ${r.summary.bestS ? r.summary.bestS.S : '-'}`)
        if (r.dream) { printDream(r.dream) }
        else if (r.dreamSkip) { console.log(`做夢略過:${r.dreamSkip.why}${r.dreamSkip.last ? `(上次 ${r.dreamSkip.last}, 距今 ${r.dreamSkip.gapMin} 分 < ${r.dreamSkip.minIntervalMin} 分)` : ''}`) }
        if (r.hook && r.hook.lines) { console.log(r.hook.lines.join('\n')) }
        if (r.policyDev) { console.log(`策略開發請求 → ${r.policyDev}`) }
        await rsi.status()
        //鉤子失敗 ⇒ 非 0 結束(審查)
        if (r.hook && r.hook.failed) { console.error(`領域鉤子失敗:${(r.hook.errors || []).join(';')}`); process.exitCode = 1 }
    }
}
else if (MODE === 'turning') {
    let t = rsi.turning({ push: V.push })
    console.log(`轉折點提取:邊 ${t.nEdges}、有效轉折 ${t.nProductive}、提案 ${t.proposals.length}${V.push ? '(已寫前緣)' : '(唯讀;--push 寫前緣)'}`)
    for (let p of t.proposals) { console.log(`  [${p.origin.operator}] ${rsi.domain.summarize(p.spec)}  ← ${p.reason}`) }
    for (let a of t.avoid) { console.log(`  避免 ${a.op}@${a.parentId.slice(0, 6)}(${round(a.gain * 100)}%)`) }
}
else if (MODE === 'reclaim') { let ids = rsi.store.reclaimStale({ staleMs: V['stale-ms'] }); console.log(`回收遺留認領 ${ids.length}:${ids.join(' ')}`) }
else if (MODE === 'rescore') { console.log(`重算 ${rsi.rescoreAll()} 節點`) }
else if (MODE === 'evidence') {
    //證據鍵由領域宣告(2026-10-01:原只收寫死之 mech / usability / btcOK —— 領域之鍵寫進引擎):--set k=v 為通用形, 三旗標保留為別名
    let set = omitBy({ mech: V.mech, usability: V.usability, btcOK: V.btcOK }, isUndefined)
    //訊息中之「--set 之第 N 組」= 使用者所給 k=v 之序(由 1 起;--set 只可給一次, 多組以逗號分隔)
    for (let [i, kv] of (V.set || []).entries()) {
        let ord = `--set 之第 ${i + 1} 組`
        let m = String(kv).match(/^([A-Za-z_][\w]*)=(.*)$/)
        if (!m) { die(`${ord}須為 k=v`) }
        //set['__proto__'] = v 不產生自有鍵 ⇒ 其後之宣告檢查看不到, 證據亦未寫入而仍以離開碼 0 結束 ⇒ 先拒
        if (m[1] === '__proto__') { die(`${ord}之鍵不可為 __proto__`) }
        if (Object.hasOwn(set, m[1])) { die(`${ord}之證據鍵重複給定(--set 與別名旗標擇一)`) }
        let raw = m[2]
        //整數寫法只在轉為數字後值不變時才轉:有前導零(編號)或超出安全整數範圍者轉換即改變其值 ⇒ 保留字串
        let isNum = /^-?\d+\.\d+$/.test(raw) || (/^-?\d+$/.test(raw) && String(Number(raw)) === raw && Number.isSafeInteger(Number(raw)))
        set[m[1]] = raw === 'true' ? true : raw === 'false' ? false : isNum ? Number(raw) : raw
    }
    let declared = isArray(cfg.evidenceKeys) ? cfg.evidenceKeys : null
    if (declared && keys(set).some((k) => !declared.includes(k))) { die(`有證據鍵未於 cfg.evidenceKeys 宣告(已宣告:${declared.join(', ') || '無'})`) }
    //id 須逐字相同(不分大小寫之檔案系統上, 大小寫不同之 id 亦讀得到檔)
    let cur = rsi.store.getNode(V.node)
    if (!cur || cur.id !== V.node) {
        die('--node 之節點不存在')
    }
    rsi.init()
    let n = rsi.setEvidence(V.node, set, { ref: V.ref, note: V.note ?? null })
    console.log(`${V.node} evidence ${JSON.stringify(set)} → 階梯 ${n.score ? n.score.ladder : '-'} S ${n.score ? n.score.S : '-'}`)
}
else if (MODE === 'invalidate') { console.log(`標無效 ${rsi.invalidate(V.ids, V.why).length} 節點`) }
