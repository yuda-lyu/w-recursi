import path from 'path'
import iseint from 'wsemi/src/iseint.mjs'
import isenum from 'wsemi/src/isenum.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isPlainObj from 'wsemi/src/isPlainObj.mjs'
import isPathInside from 'wsemi/src/isPathInside.mjs'
import isFileName from 'wsemi/src/isFileName.mjs'


//選配數值設定之取值(規則帳本〈設定鍵之無效值處置〉):檢測之值即使用之值 ——
//  經 wsemi iseint / isenum(數字或十進位數字字串, 含值域 opt)判為有效 ⇒ 取轉換後之數字;其餘(未給、null、''、NaN、Infinity、true、'0x10'、超出值域)⇒ 預設
//  例外:決定刪除或回收時機之鍵用 strictNumOr —— 給了而無效即拒(未給 / null 仍取預設;跨套件規格〈輸入參數之檢測機制〉§11)
//    含該等鍵或刪除對象之選擇鍵之 opt / cfg 節本身用 strictObjOr —— 給了而非一般物件即拒(未給 / null = 未給;同規格 §4 V4 之 K3 例外之鍵)
//    決定寫入或刪除位置之路徑鍵用 strictPathOr —— 給了而非「非空且不含 NUL 之字串」即拒(未給 / null = 未給;同規格 §11〈寫入或刪除目標之路徑 opt〉)
//    組成寫入或刪除路徑之名稱(鎖名、節點 id)用 strictChildPath —— 須為單一檔名片段且落在上層資料夾之內
//  使用端不得以 `||`(把有效之 0 換掉)或展開預設物件(明示 undefined 會蓋掉預設)代替

/**
 * 整數設定:wsemi iseint(可帶 { use, min, max })判為有效者取其數字,否則回預設
 *
 * @param {*} v 輸入值
 * @param {*} def 輸入預設值
 * @param {Object} [opt={}] 輸入 iseint 之選項
 * @returns {*} 回傳數字或預設值
 * @example
 * console.log(intOr('4', 2, { min: 1 }), intOr(0, 2, { min: 1 }), intOr(null, 2), intOr(1.5, 2))
 * // => 4 2 2 2
 */
export let intOr = (v, def, opt = {}) => (iseint(v, opt) ? Number(v) : def)

/**
 * 數值設定:wsemi isenum(可帶 { use, gt, min, max … })判為有效者取其數字,否則回預設
 *
 * @param {*} v 輸入值
 * @param {*} def 輸入預設值
 * @param {Object} [opt={}] 輸入 isenum 之選項
 * @returns {*} 回傳數字或預設值
 * @example
 * console.log(numOr('1.5', 2), numOr(-1, 2, { use: 'nonnegative' }), numOr(0, 2, { gt: 0 }), numOr('', 2))
 * // => 1.5 2 2 2
 */
export let numOr = (v, def, opt = {}) => (isenum(v, opt) ? Number(v) : def)

/**
 * 決定刪除或回收時機之設定(保留天數、逾時回收之毫秒數、心跳失效判定等):未給(undefined / null)⇒ 預設;給了而非有效 ⇒ 拋固定訊息(不回顯給定之值)。
 * 有效者之判定與 numOr 相同;呼叫端須於任何刪除之前呼叫(改用預設會以較短之保留期刪掉使用端想保留之資料)
 *
 * @param {*} v 輸入值
 * @param {*} def 輸入預設值(v 未給時回傳)
 * @param {String} name 輸入拋錯訊息之名稱(如 'opt.days'、'cfg.claims.staleMs')
 * @param {Object} [opt={}] 輸入 isenum 之選項:{ use:'nonnegative' } 非負、{ gt:0 } 正、未給 = 任意有效數字
 * @returns {*} 回傳數字或預設值
 * @throws {Error} 給了而非有效時拋出
 * @example
 * console.log(strictNumOr('1.5', 2, 'opt.x'), strictNumOr(null, 2, 'opt.x'), strictNumOr(0, 2, 'opt.x', { use: 'nonnegative' }))
 * // => 1.5 2 0
 *
 * try { strictNumOr(-1, 2, 'opt.x', { use: 'nonnegative' }) } catch (e) { console.log(e.message) }
 * // => invalid opt.x: must be a non-negative number
 */
export let strictNumOr = (v, def, name, opt = {}) => {
    if (v === undefined || v === null) {
        return def
    }
    if (!isenum(v, opt)) {
        let kind = opt.use === 'nonnegative' ? 'non-negative' : (opt.gt === 0 ? 'positive' : 'valid')
        throw new Error(`invalid ${name}: must be a ${kind} number`)
    }
    return Number(v)
}

/**
 * 含決定刪除時機之鍵或刪除對象之選擇鍵之 opt / cfg 節本身:未給(undefined / null)⇒ 預設;給了而非一般物件(原型為 Object.prototype 或 null)⇒ 拋固定訊息(不回顯給定之值)。
 * 非一般物件讀不到其鍵, 照讀等於改用預設(會多刪或提早回收);呼叫端須於任何刪除之前呼叫
 *
 * @param {*} v 輸入值
 * @param {*} def 輸入預設值(v 未給時回傳)
 * @param {String} name 輸入拋錯訊息之名稱(如 'opt'、'cfg.generation')
 * @returns {*} 回傳 v 或預設值
 * @throws {Error} 給了而非一般物件時拋出
 * @example
 * console.log(JSON.stringify([strictObjOr(null, {}, 'opt'), strictObjOr({ a: 1 }, {}, 'opt')]))
 * // => [{},{"a":1}]
 *
 * try { strictObjOr('r076', {}, 'opt') } catch (e) { console.log(e.message) }
 * // => invalid opt: must be a readable object
 */
export let strictObjOr = (v, def, name) => {
    if (v === undefined || v === null) {
        return def
    }
    if (!isPlainObj(v)) {
        throw new Error(`invalid ${name}: must be a readable object`)
    }
    return v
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
        if (Object.hasOwn(out, k)) { out[k] = intOr(out[k], base[k], { min }) }
    }
    return out
}

export default { intOr, numOr, strictNumOr, strictObjOr, isPathStr, strictPathOr, strictChildPath, budgetOf }
