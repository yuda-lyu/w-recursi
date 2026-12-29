import fs from 'fs'
import path from 'path'
import isPathInside from 'wsemi/src/isPathInside.mjs'
import isstr from 'wsemi/src/isstr.mjs'


//寫域守門(2026-10-09;預寫沙箱之防誤寫 —— 某次事故:沙箱之 CLI 經墊片指向真模組, 漏打 --dry 即以未審之碼寫生產之輪夾 / 清單)
//  環境變數 RSI_WRITE_ROOT 有值 ⇒ 本套件之寫入之目標須在所列之根之下, 否則拋錯(訊息含目標與根;e.code = 'ERSI_WRITE_ROOT', e.target, e.roots)
//    受守者:jsonl 原語 writeFileAtomic / appendJsonl(writeJson / writeJsonl 經前者;樹之節點 / index / 前緣 / lore、輪夾之 plan / summary、策略夾之標記 / 分數)、
//            狀態根之資料夾之建立(paths.ensure:tree、nodes、rounds、policies、candidates 與評估暫存夾 paths.tmp 全部判過才建)、
//            explore 之取輪號(建輪夾)與 report.md、auto 之 report.md、生成 / 策略開發請求之文字與標記之清除、dream --accept 之升版寫檔、init 之策略檔
//    不守(刻意):槽位 / 鎖之 owner 與 .max(跨 session 之協調狀態 —— 沙箱須與生產共用全域槽位, 否則 worker 上限失守)、runner / worker 於 paths.tmp 內所寫之 job 檔、刪除他人之鎖 / 槽
//  值 = 一或多個根(以 path.delimiter 分隔:Windows「;」、POSIX「:」);相對路徑依 cwd 解析;空字串 / 只有空白 = 未設
//  判定:目標之絕對路徑(path.resolve)在某根之下(wsemi isPathInside:兩者之根須相同、以 path.relative 分段;Windows 不分大小寫)**且**依實體位置亦在某根之下(isPathInside 之 real:最近之既存上層之實際路徑再接回其餘段, 不在內者另以 dev / ino 身分比對)
//    ⇒ `..` 穿越、同前綴之兄弟夾(<根>x)、經 junction / 符號連結指出根外者皆擋;根本身(含檔案系統根)不作為寫入之目標;
//    含 NUL 者、根下某段為磁碟代號形(如「C:」)且其下尚有段者、伺服器名為磁碟代號形之 UNC 亦擋(2026-11-30)
//    實際位置讀不到者(懸空之符號連結或 junction:寫入會經連結建立於他處;權限等錯誤)⇒ 不可寫(該根視為不符, 多根時他根照常判定)
//  未設 ⇒ 不做任何檢查(行為逐位不變)
//  沙箱之用法:RSI_WRITE_ROOT=<沙箱夾>;研究須寫共用快取者另列其根, 或以領域自訂之環境變數(如快取夾位置)指入沙箱;
//    評估暫存夾另指於沙箱外者(cfg.tmpDir)須列其上層夾(根本身不作為寫入之目標)
//  領域端直呼 fs 之寫者不經本守門;新寫者宜經 jsonl 原語或先呼叫 assertWriteRoot
/**
 * 寫域守門之環境變數名:有值(一或多個根,以 path.delimiter 分隔)⇒ 本套件之寫入須在所列之根之下;未設 ⇒ 不檢
 *
 * @type {String}
 */
export const WRITE_ROOT_ENV = 'RSI_WRITE_ROOT'
//目標嚴格位於根之下(根本身不算;wsemi isPathInside)。opt.path 注入 node 之 path:未給時 wsemi 以 process.getBuiltinModule 取得, 較舊之 Node 取不到即拋錯
let under = (p, root) => isPathInside(root, p, { path })
//依實體位置判定(real:跟進 junction / 符號連結、dev / ino 身分比對)。opt.fs 同樣注入(理由同 opt.path)。
//  無從判定(懸空連結、權限等 ⇒ wsemi 拋錯)⇒ 視為不在內(fail-closed)
let underReal = (p, root) => {
    try { return isPathInside(root, p, { path, fs, real: true }) }
    catch (e) { return false }
}
//所列之根(絕對路徑;未設 ⇒ null)
/**
 * 取允許之寫入根(絕對路徑);未設或只有空白 ⇒ null
 *
 * @param {Object} [env=process.env] 輸入環境變數物件
 * @returns {Array|null} 回傳根陣列或 null
 * @example
 * let sep = path.delimiter
 * console.log(writeRootsOf({}), writeRootsOf({ RSI_WRITE_ROOT: '  ' }), writeRootsOf({ RSI_WRITE_ROOT: 'a' + sep + 'b' }).length)
 * // => null null 2
 */
export let writeRootsOf = (env = process.env) => {
    let v = env ? env[WRITE_ROOT_ENV] : undefined
    if (!isstr(v) || !v.trim()) { return null }
    let roots = v.split(path.delimiter).map((s) => s.trim()).filter(Boolean).map((s) => path.resolve(s))
    return roots.length ? roots : null
}
//目標是否可寫(純判定;未設 ⇒ true)
/**
 * 目標是否可寫(純判定):未設根 ⇒ true;否則目標之絕對路徑與其實體位置(wsemi isPathInside 之 real:跟進 junction 與符號連結)皆須在某根之下;根本身不可作為寫入目標;實體位置讀不到(懸空連結、權限等)⇒ false
 *
 * @param {String} fp 輸入目標路徑
 * @param {Object} [opt={}] 輸入選項 { env:Object(預設 process.env) }
 * @returns {Boolean} 回傳是否可寫
 * @example
 * let root = path.resolve('demo-root')
 * let env = { RSI_WRITE_ROOT: root }
 * console.log(writeAllowed(path.join(root, 'a.json'), { env }), writeAllowed(path.resolve('other', 'a.json'), { env }), writeAllowed('any', { env: {} }))
 * // => true false true
 */
export let writeAllowed = (fp, { env = process.env } = {}) => {
    let roots = writeRootsOf(env)
    if (!roots) { return true }
    let abs = path.resolve(String(fp))
    if (!roots.some((r) => under(abs, r))) { return false }
    return roots.some((r) => underReal(abs, r))
}
//守門:不可寫 ⇒ 拋錯(寫入之前呼叫;不建檔、不留暫存)
/**
 * 寫域守門:不可寫 ⇒ 拋錯(須在寫入之前呼叫;不建檔、不留暫存);錯誤帶 code ERSI_WRITE_ROOT、target、roots
 *
 * @param {String} fp 輸入目標路徑
 * @param {Object} [opt={}] 輸入選項 { env:Object, what:String(訊息用之動作名) }
 * @returns {undefined} 可寫時無回傳
 * @throws {Error} 目標不在允許之寫入根下時拋出(code ERSI_WRITE_ROOT)
 * @example
 * let root = path.resolve('demo-root')
 * let env = { RSI_WRITE_ROOT: root }
 * assertWriteRoot(path.join(root, 'ok.json'), { env })
 * try { assertWriteRoot(path.resolve('other', 'x.json'), { env, what: 'demo' }) }
 * catch (e) { console.log(e.code) }
 * // => ERSI_WRITE_ROOT
 */
export let assertWriteRoot = (fp, { env = process.env, what = null } = {}) => {
    if (writeAllowed(fp, { env })) { return }
    let roots = writeRootsOf(env)
    let abs = path.resolve(String(fp))
    let e = new Error(`寫域守門(${WRITE_ROOT_ENV}):${what ? `${what} 之` : ''}目標 ${abs} 不在允許之寫入根之下(根:${roots.join(' | ')})—— 預寫沙箱之防誤寫, 拒寫(未寫入任何檔)`)
    e.code = 'ERSI_WRITE_ROOT'
    e.target = abs
    e.roots = roots
    throw e
}

export default { WRITE_ROOT_ENV, writeRootsOf, writeAllowed, assertWriteRoot }
