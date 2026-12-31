import path from 'path'
import isbol from 'wsemi/src/isbol.mjs'
import iseint from 'wsemi/src/iseint.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import isPathInside from 'wsemi/src/isPathInside.mjs'
import isFileName from 'wsemi/src/isFileName.mjs'


//選配數值設定之取值(規則帳本〈設定鍵之無效值處置〉):檢測之值即使用之值 ——
//  自設定物件讀鍵以 wsemi getOptReader 之讀取器:整數 rd.int(鍵, 預設, iseint 之選項, 說明)、非整數 rd.num(鍵, 預設, isenum 之選項, 說明)
//    有效(數字或十進位數字字串, 含值域)⇒ 轉換後之數字(-0 為 0);其餘(未給、null、''、NaN、Infinity、true、'0x10'、超出值域、讀取拋錯)⇒ 預設
//    鍵只讀自有屬性;使用端給之物件非一般物件(陣列、函數、類別實例等)⇒ 各鍵視為未給;物件帶 debug: true 者, 無效之鍵另警告一次(wsemi getOptReader 之行為)
//    不是設定鍵之純量(函數之位置參數、預算鍵之逐鍵併合)就地以 iseint 判定並取 Number 之值
//  例外:決定刪除或回收時機之鍵以 readerOf 取得之讀取器之 rd.strictNum 讀 —— 給了而無效即拒(未給 / null 仍取預設;跨套件規格〈輸入參數之檢測機制〉§11)
//    含該等鍵或刪除對象之選擇鍵之 opt / cfg 節本身經 readerOf 取讀取器 —— 給了而非一般物件即拒(未給 / null = 未給;同規格 §4 V4 之 K3 例外之鍵)
//    兩者之拋錯與訊息出自 wsemi getOptReader(ropt.name 指定訊息中之名稱, 如 'opt'、'cfg.claims');鍵只讀自有屬性, 讀取拋錯者得該鍵之固定訊息(不帶原錯誤)
//    決定寫入或刪除位置之路徑鍵用 strictPathOr —— 給了而非「非空且不含 NUL 之字串」即拒(未給 / null = 未給;同規格 §11〈寫入或刪除目標之路徑 opt〉)
//    組成寫入或刪除路徑之名稱(鎖名、節點 id)用 strictChildPath —— 須為單一檔名片段且落在上層資料夾之內
//  使用端不得以 `||`(把有效之 0 換掉)或展開預設物件(明示 undefined 會蓋掉預設)代替

/**
 * 取得設定節或 opt 之讀取器(wsemi getOptReader,訊息中之名稱為 name):未給(undefined / null)與一般物件(原型為 Object.prototype 或 null)⇒ 讀取器;
 * 給了而非一般物件(判型即拋錯者同)⇒ 於讀任何鍵之前拋固定訊息(不回顯給定之值)。非一般物件讀不到其鍵,照讀等於改用預設(會多刪或提早回收);呼叫端須於任何刪除之前呼叫。
 * 決定刪除或回收時機之鍵以讀取器之 rd.strictNum 讀(給了而無效即拋,未給 = 預設)
 *
 * @param {*} v 輸入值
 * @param {String} name 輸入拋錯訊息之名稱(如 'opt'、'cfg.generation')
 * @returns {Function} 回傳 wsemi getOptReader 之讀取器
 * @throws {Error} 給了而非一般物件時拋出
 * @example
 * let rd = readerOf({ staleMs: '1.5' }, 'opt')
 * console.log(rd.strictNum('staleMs', 2, { gt: 0 }, 'a positive number'), readerOf(null, 'opt').strictNum('staleMs', 2, { gt: 0 }, 'a positive number'))
 * // => 1.5 2
 *
 * try { readerOf('r076', 'opt') } catch (e) { console.log(e.message) }
 * // => invalid opt: must be a readable object
 */
export let readerOf = (v, name) => {
    return getOptReader('w-recursi', v, { name }).assertOpt()
}

/**
 * 可作路徑使用之字串:原始字串、非空、不含 NUL(wsemi isestr 判非空字串;NUL 於檔案系統呼叫一律失敗,且可能於部分寫入之後才失敗)
 *
 * @param {*} v 輸入值
 * @returns {Boolean} 回傳是否可作路徑
 * @example
 * console.log(isPathStr('a/b'), isPathStr(''), isPathStr('a\0b'), isPathStr(5))
 * // => true false false false
 */
export let isPathStr = (v) => isestr(v) && !v.includes('\0')

/**
 * 決定寫入或刪除位置之路徑鍵:未給(undefined / null)⇒ 預設;給了而非可作路徑之字串(非字串、空字串、含 NUL)⇒ 拋固定訊息(不回顯給定之值)。
 * 改用預設會寫到 / 刪到使用端未預期之位置;呼叫端須於任何寫入與刪除之前呼叫
 *
 * @param {*} v 輸入值
 * @param {*} def 輸入預設值(v 未給時回傳)
 * @param {String} name 輸入拋錯訊息之名稱(如 'opt.tmpDir'、'cfg.runner.logDir')
 * @returns {*} 回傳 v 或預設值
 * @throws {Error} 給了而非可作路徑之字串時拋出
 * @example
 * console.log(strictPathOr(null, 'tmp', 'opt.tmpDir'), strictPathOr('d', 'tmp', 'opt.tmpDir'))
 * // => tmp d
 *
 * try { strictPathOr('', 'tmp', 'opt.tmpDir') } catch (e) { console.log(e.message) }
 * // => invalid opt.tmpDir: must be a non-empty string
 */
export let strictPathOr = (v, def, name) => {
    if (v === undefined || v === null) {
        return def
    }
    if (!isPathStr(v)) {
        throw new Error(`invalid ${name}: must be a non-empty string`)
    }
    return v
}

/**
 * 由呼叫端給之名稱組成 dir 下之檔案或資料夾路徑:名稱須為單一檔名片段 —— wsemi isFileName 之基本規則(非空、不含 / \ NUL 與孤立代理碼元、非 "..";
 * 絕對路徑必含分隔字元故同拒;各平台同一判定, Windows 另拒之字元由檔案系統呼叫自拋), 惟 "." 仍可(前後加字後即為字面名, 如鎖夾 .lock_.);
 * 組出之路徑(依字面解析)另須在 dir 之內(雙重檢查)。不合即拋固定訊息(不回顯給定之值)。呼叫端須於任何建立與刪除之前呼叫
 *
 * @param {String} dir 輸入上層資料夾
 * @param {String} seg 輸入呼叫端給之名稱
 * @param {String} file 輸入含該名稱之實際檔名或資料夾名(如加前綴、後綴)
 * @param {String} name 輸入拋錯訊息之名稱(如 'opt.name'、'node.id')
 * @returns {String} 回傳 path.join(dir, file)
 * @throws {Error} 名稱非單一檔名片段,或組出之路徑不在 dir 之內時拋出
 * @example
 * console.log(strictChildPath('d', 'x', '.lock_x', 'opt.name').replaceAll('\\', '/'))
 * // => d/.lock_x
 *
 * try { strictChildPath('d', '../x', '.lock_../x', 'opt.name') } catch (e) { console.log(e.message) }
 * // => invalid opt.name: must be a valid file name without path separators or ".."
 */
export let strictChildPath = (dir, seg, file, name) => {
    let fp = path.join(dir, file)
    if (!(seg === '.' || isFileName(seg, { platform: 'linux' })) || !isPathInside(dir, fp, { path })) {
        throw new Error(`invalid ${name}: must be a valid file name without path separators or ".."`)
    }
    return fp
}

let hasOwnOpt = (opt, k) => opt !== undefined && opt !== null && Object.hasOwn(opt, k)
/**
 * 布林選項之檢查(explore、dream、auto、turning 之入口;先於任何寫入):所列之鍵未給(undefined / null)⇒ 通過;給了而非布林(如字串 'false'、數字)⇒ 拋固定訊息(不回顯給定之值)。
 * 只認自有鍵(與其他選項之讀取相同):繼承而來者視為未給,其值以 flagOf 讀取。
 * 以真假值判讀會把 'false' 當成開啟、以 === true 判讀會把 'true' 當成未給,兩者皆不報錯
 *
 * @param {Object|null} opt 輸入選項
 * @param {Array} names 輸入須為布林之鍵名
 * @returns {undefined} 皆合時無回傳
 * @throws {Error} 任一鍵給了而非布林時拋出
 * @example
 * checkBools({ dry: true, accept: undefined }, ['dry', 'accept'])
 * try { checkBools({ dry: 'false' }, ['dry']) } catch (e) { console.log(e.message) }
 * // => invalid opt.dry: must be a boolean
 */
export let checkBools = (opt, names) => {
    for (let k of names) {
        let v = hasOwnOpt(opt, k) ? opt[k] : null
        if (v !== undefined && v !== null && !isbol(v)) { throw new Error(`invalid opt.${k}: must be a boolean`) }
    }
}

/**
 * 布林選項之值(先經 checkBools):自有鍵而為 true ⇒ true;未給、null、false 與繼承而來者 ⇒ false
 *
 * @param {Object|null} opt 輸入選項
 * @param {String} name 輸入鍵名
 * @returns {Boolean} 回傳是否開啟
 * @example
 * console.log(flagOf({ push: true }, 'push'), flagOf({ push: null }, 'push'), flagOf(Object.create({ push: true }), 'push'))
 * // => true false false
 */
export let flagOf = (opt, name) => hasOwnOpt(opt, name) && opt[name] === true

//預算鍵之下限(cfg.budget 與 explore 之單次覆寫共用):臂數類為非負整數;行程數類為正整數
const BUDGET_MIN = { arms: 0, novelty: 0, global: 0, rounds: 0, workers: 1, maxGlobalWorkers: 1 }

/**
 * 預算之併合:base 之上覆寫 over;已知之預算鍵無效(含明給之 undefined / null)⇒ 取 base 之值,數字字串轉為數字;其餘鍵(領域自訂)原樣保留
 *
 * @param {Object} base 輸入已正規化之預設預算
 * @param {Object} [over=null] 輸入覆寫值
 * @returns {Object} 回傳併合後之預算(新物件)
 * @example
 * console.log(JSON.stringify(budgetOf({ arms: 8, workers: 4 }, { arms: '3', workers: 0 })))
 * // => {"arms":3,"workers":4}
 */
export let budgetOf = (base, over = null) => {
    let out = { ...base, ...(over || {}) }
    for (let [k, min] of Object.entries(BUDGET_MIN)) {
        if (Object.hasOwn(out, k)) { out[k] = iseint(out[k], { min }) ? Number(out[k]) : base[k] }
    }
    return out
}

export default { readerOf, isPathStr, strictPathOr, strictChildPath, budgetOf }
