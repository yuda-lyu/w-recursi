import fs from 'fs'
import path from 'path'
import { pathToFileURL } from 'url'
import fsGetAbsPath from 'wsemi/src/fsGetAbsPath.mjs'
import isfun from 'wsemi/src/isfun.mjs'
import { hookErrText, errStackText } from '../core/hookResult.mjs'
import { appendLineNamed, parseJsonText } from '../core/jsonl.mjs'


//通用評估 worker(子程序;由 eval/runner.mjs 派發):載入領域評估器模組一次, 逐 job 評估, 每 job 一行寫出(可中斷續跑)
//  用法: node worker.mjs --module <評估器模組路徑> --jobs <fp.json> --out <fp.jsonl> [--ctx <json>] [--protocol <json>]
//        node worker.mjs --module <評估器模組路徑> --queue <fp.json> --claims <dir> --out <fp.jsonl> [--ctx <json>] [--protocol <json>]
//  --retry-failed(2026-10-02):續跑時 out 檔之失敗列(ok:false)不算已完成(runner 之 opt.retryFailed 轉來)
//  --jobs:固定清單(舊式;逐一做完)
//  --queue + --claims(2026-09-25 動態派工):多個 worker 共用同一佇列, 逐項以 mkdir(<claims>/<序>)原子認領, 認領到才做 ⇒ 先做完者自動接手剩餘, 不因靜態分桶而閒置
//    認領後於該夾內留一空檔, 名為本 worker 之 out 檔名(歸屬;runner 據以判本 worker 認領過哪些、哪件認領而無結果)
//  評估器模組須匯出:createContext(ctxOpt) → ctx(可 async;每 worker 一次)、evaluate(spec, ctx, protocol) → raw(可 async);可選 meta(ctx) → 附於結果之 meta
let argv = process.argv.slice(2)
let argOf = (k, d) => { let i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d }
let modPath = argOf('--module', null)
//路徑於啟動當時定案(先於載入評估器模組與 createContext):模組切換了工作目錄, 亦不使佇列、認領夾、清單與 out 檔落到他處(規則帳本 REC-28)
let fpJobs = fsGetAbsPath(argOf('--jobs', null))
let fpQueue = fsGetAbsPath(argOf('--queue', null))
let fdClaims = fsGetAbsPath(argOf('--claims', null))
let fpOut = fsGetAbsPath(argOf('--out', null))
if (!modPath || !fpOut || !(fpJobs || (fpQueue && fdClaims))) { throw new Error('用法: node worker.mjs --module <mjs> (--jobs <fp> | --queue <fp> --claims <dir>) --out <fp>') }
//以 parseJsonText 解析:錯誤只列來源, 不含其內容(內容可能為密語而會進日誌);檔首之 BOM 略過
let ctxOpt = parseJsonText(argOf('--ctx', '{}'), '--ctx')
let protocol = parseJsonText(argOf('--protocol', '{}'), '--protocol')

let mod = await import(pathToFileURL(path.resolve(modPath)).href)
if (!isfun(mod.evaluate)) { throw new Error(`評估器模組未匯出 evaluate:${modPath}`) }
let ctx = isfun(mod.createContext) ? await mod.createContext(ctxOpt) : null
//續跑:out 檔已有之列只在 job 鍵(runner 於 jobs / queue 檔嵌入之 key = id + 規格 + 協定)相同時才沿用;同 tag 重複呼叫留下之舊列(協定 / 規格不同)不算已完成
let done = new Set()
const RETRY_FAILED = argv.includes('--retry-failed')
if (fs.existsSync(fpOut)) { for (let l of fs.readFileSync(fpOut, 'utf8').split(/\r?\n/).filter(Boolean)) { try { let j = JSON.parse(l); if (j.key && (!RETRY_FAILED || j.ok === true)) { done.add(j.key) } } catch (e) {} } }
//暫時性失敗之標記(使用端 Gitea #157):拋出之值之 transient 嚴格為 true;讀取拋錯(存取器等)⇒ 視為未帶, 失敗列照舊記下(runner.mjs 同寫法)
let isTransient = (e) => { try { return !!e && e.transient === true } catch (err) { return false } }
let runOne = async (job) => {
    let t = Date.now()
    let line
    try {
        let raw = await mod.evaluate(job.spec, ctx, job.protocol || protocol)
        line = { id: job.id, key: job.key || null, ok: true, raw, meta: isfun(mod.meta) ? mod.meta(ctx) : null, ms: Date.now() - t }
        console.log(`${job.id} ok (${line.ms} ms)`)
    }
    catch (e) {
        //暫時性失敗(使用端 Gitea #157):評估器拋出之值帶 transient: true(嚴格比對;讀取拋錯 ⇒ 視為未帶)⇒ 失敗列另帶 transient: true(與 runner.mjs 之同程序模式同;其餘失敗不帶此鍵)
        line = { id: job.id, key: job.key || null, ok: false, error: errStackText(e), ...(isTransient(e) ? { transient: true } : {}), ms: Date.now() - t }
        console.log(`${job.id} ERROR ${hookErrText(e).slice(0, 200)}`)
    }
    //續跑時 out 檔尾可能為前次中斷之半列:appendLineNamed 先補換行, 免本列與之黏成一列而兩者皆失(不經寫域守門:out 檔屬工作夾);寫不進 ⇒ 日誌指名 <tag>/out_w<i>.jsonl
    appendLineNamed(fpOut, JSON.stringify(line))
}
if (fpQueue) {
    let queue = parseJsonText(fs.readFileSync(fpQueue, 'utf8'), argOf('--queue'))
    fs.mkdirSync(fdClaims, { recursive: true })
    console.log(`worker ready(佇列):${queue.length} jobs`)
    let nMine = 0
    for (let i = 0; i < queue.length; i++) {
        let job = queue[i]
        if (job.key && done.has(job.key)) { continue }
        try { fs.mkdirSync(path.join(fdClaims, String(i)), { recursive: false }) }
        catch (e) { if (e.code === 'EEXIST') { continue } throw e }
        //歸屬寫不進不影響評估(runner 只是判不出歸屬 ⇒ 不補起, 訊息改列全部離開碼)
        try { fs.writeFileSync(path.join(fdClaims, String(i), path.basename(fpOut)), '') } catch (e) {}
        nMine++
        await runOne(job)
    }
    console.log(`worker 佇列已空:本 worker 做 ${nMine} 個`)
}
else {
    let jobs = parseJsonText(fs.readFileSync(fpJobs, 'utf8'), argOf('--jobs'))
    console.log(`worker ready: ${jobs.length} jobs(已完成 ${jobs.filter((j) => j.key && done.has(j.key)).length})`)
    for (let job of jobs) {
        if (job.key && done.has(job.key)) { continue }
        await runOne(job)
    }
}
if (isfun(mod.dispose)) { await mod.dispose(ctx) }
