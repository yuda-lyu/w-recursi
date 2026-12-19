import iseint from 'wsemi/src/iseint.mjs'
import isenum from 'wsemi/src/isenum.mjs'


//選配數值設定之取值(規則帳本〈設定鍵之無效值處置〉):檢測之值即使用之值 ——
//  經 wsemi iseint / isenum(數字或十進位數字字串, 含值域 opt)判為有效 ⇒ 取轉換後之數字;其餘(未給、null、''、NaN、Infinity、true、'0x10'、超出值域)⇒ 預設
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

export default { intOr, numOr, budgetOf }
