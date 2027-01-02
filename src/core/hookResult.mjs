//領域鉤子失敗之結果形(單一來源;2026-10-09 —— 原於 loop/auto.mjs 與領域之尾段續跑各手寫一份)
//  hookFailureOf(err) → { failed: true, errors: [訊息], lines: ['## 領域鉤子失敗', '', '- 訊息'] }:鉤子(domain.hooks.afterRound)拋錯時之結果
//    消費者:auto 之 hook 欄(CLI 以 hook.failed 非 0 結束)、輪次報告之該節(驗收以「## 領域鉤子失敗」偵測鉤子錯誤段)、領域之 DONE.json 之 hookFailed
//    errors 保留原訊息;lines 內之訊息壓成單行(訊息含換行時, 其後各列會成為報告之標題與清單項)
//拋出物轉文字(單一來源;規則帳本 REC-29):使用端函數(鉤子、評估器、回調)可拋出任意值, 於 catch 內取其文字不得再拋(null 原型物件、已撤銷之 Proxy、message 存取器拋錯者, 自行讀取或 String() 即再拋一次而使整批中斷)
//  hookErrText(err) → 訊息(wsemi getErrorMessage;取不到文字者〔null / undefined / NaN / 空訊息〕⇒ 'unknown error')
//  errStackText(err) → 堆疊(非空字串者;除錯用之失敗列), 否則同 hookErrText
//只依賴 wsemi 之單函數檔(協定入口 protocol.mjs 轉出;領域之輕量模組經協定入口取)
import getErrorMessage from 'wsemi/src/getErrorMessage.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import strOneline from 'wsemi/src/strOneline.mjs'


/**
 * 領域鉤子失敗之報告節標題(驗收以此字樣偵測鉤子錯誤段)
 *
 * @type {String}
 */
export const HOOK_FAIL_HEAD = '## 領域鉤子失敗'
/**
 * 拋出物轉訊息:Error 取 message,其餘轉為文字(一般物件為 JSON);任何值皆不拋錯,取不到文字者(null、undefined、NaN、空訊息)為 unknown error
 *
 * @param {*} e 輸入拋出物
 * @returns {String} 回傳訊息
 * @example
 * console.log(hookErrText(new Error('x')), hookErrText('y'), hookErrText(null))
 * // => x y unknown error
 */
export let hookErrText = (e) => getErrorMessage(e) || 'unknown error'
/**
 * 拋出物轉堆疊文字:stack 為非空字串者取之,否則同 hookErrText;任何值皆不拋錯
 *
 * @param {*} e 輸入拋出物
 * @returns {String} 回傳堆疊或訊息
 * @example
 * console.log(errStackText(new Error('x')).split('\n')[0], '|', errStackText('y'))
 * // => Error: x | y
 */
export let errStackText = (e) => {
    let s = null
    try {
        s = e.stack
    }
    catch (err) {} //e 為 null / undefined, 或存取器拋錯
    return isestr(s) ? s : hookErrText(e)
}
/**
 * 領域鉤子(domain.hooks.afterRound)拋錯時之結果形:{ failed: true, errors(原訊息), lines(報告列;訊息壓成單行) };auto 之 hook 欄、輪次報告之該節與領域之尾段續跑共用
 *
 * @param {*} e 輸入拋出物
 * @returns {Object} 回傳 { failed:true, errors:Array, lines:Array }
 * @example
 * console.log(JSON.stringify(hookFailureOf(new Error('boom'))))
 * // => {"failed":true,"errors":["boom"],"lines":["## 領域鉤子失敗","","- boom"]}
 */
export let hookFailureOf = (e) => { let msg = hookErrText(e); return { failed: true, errors: [msg], lines: [HOOK_FAIL_HEAD, '', `- ${strOneline(msg)}`] } }

export default { HOOK_FAIL_HEAD, hookErrText, errStackText, hookFailureOf }
