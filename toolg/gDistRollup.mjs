import fs from 'fs'
import path from 'path'
import { isBuiltin } from 'module'
import rollupFiles from 'w-package-tools/src/rollupFiles.mjs'


let fdSrc = './src'
let fdTar = './dist'


//external與globals之盤點原則:
//1. external與globals = src/之原始檔以import / export…from / import()字串常值引用之node內建模組, 由原始檔推導而不手列(src新增引用即自動納入);
//   rollup之external與globals以import字串逐字比對, 故取原字串('fs'不涵蓋'node:fs');逐行開頭比對(JSDoc範例之行以" * "起, 不計)
//2. 本套件不直接引用任何第三方套件之主入口: lodash-es一律以單函數路徑(lodash-es/<函數>.js)引用, 由wsemi帶入(package.json不另宣告),
//   wsemi亦只引用src/之單函數檔;兩者皆打包進dist(與自有套件對lodash-es/*之處理一致), 不列入external
//3. globals右側為引入後的名稱, 不能包含小數點「.」
//4. runin須為nodejs: 本套件僅能於nodejs執行(child_process、fs、zlib、process.kill與Atomics.wait), 未給時rollupFiles預設browser,
//   會以browser欄位解析被打包之相依並警告依賴node內建模組
//5. dist之限制(行為不改, 僅記錄): src內以import.meta.url相對位置取用之資產(src/eval/worker.mjs, 供spawn模式派發子程序; src/search/policyV0.mjs, 供init()寫入預設策略)
//   不在import圖內, 故不隨dist打包; 需用spawn模式或init()者請以ESM深層路徑取用(w-recursi/src/index.mjs等, 套件不設exports)
let builtinsOf = (fd) => {
    let out = new Set()
    let res = [
        /^\s*(?:import|export)\b[^'"\n;{]*?(?:\{[^}]*\}[^'"\n;]*?)?\bfrom\s*['"]([^'"\n]+)['"]/gm,
        /^\s*import\s*['"]([^'"\n]+)['"]/gm,
        /^(?![ \t]*(?:\/\/|\*)).*?\bimport\s*\(\s*['"]([^'"\n]+)['"]\s*\)/gm,
    ]
    for (let f of fs.readdirSync(fd, { recursive: true })) {
        if (!f.endsWith('.mjs')) {
            continue
        }
        let text = fs.readFileSync(path.join(fd, f), 'utf8')
        for (let re of res) {
            for (let m of text.matchAll(re)) {
                if (isBuiltin(m[1])) {
                    out.add(m[1])
                }
            }
        }
    }
    return [...out].sort()
}
let builtins = builtinsOf(fdSrc)


rollupFiles({
    fns: 'WRecursi.mjs',
    fdSrc,
    fdTar,
    nameDistType: 'kebabCase',
    runin: 'nodejs',
    globals: Object.fromEntries(builtins.map((n) => [n, n.replace(/\W/g, '_')])),
    external: builtins,
})


//node toolg/gDistRollup.mjs
