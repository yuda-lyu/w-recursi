import { parseCli } from './cli.mjs'
import { reclaimDeadSlots, slotsStatus, slotAuxOf, maxOfDir } from './slots.mjs'


//槽位之命令列(查詢與回收;2026-12-25 自 core/slots.mjs 移出)
//  用法: node w-recursi/src/core/slotsCli.mjs --status <dir> [--max N] | --reclaim <dir> [--max N]
//  只供以 node 直接執行, 不得被其他原始碼匯入(同 src/cli.mjs):打包成單檔後 import.meta.url 即產物本身, 以之判斷是否直接執行者, 執行產物時會誤起本命令列
//  參數經 core/cli.mjs(2026-09-26):未知 / 位置參數 / 值錯 / 同一選項重複 ⇒ exit 2
const USAGE = '用法:node w-recursi/src/core/slotsCli.mjs --status <dir> [--max N] | --reclaim <dir> [--max N](未帶 --max ⇒ 取槽時所記之上限 / 現存最大槽號 + 1 / 8 之大者)'
let { values: V } = parseCli(process.argv.slice(2), { name: 'w-recursi/src/core/slotsCli.mjs', usage: USAGE, options: { status: { type: 'str' }, reclaim: { type: 'str' }, max: { type: 'int', min: 1, max: 1024 } } })
if (!!V.status === !!V.reclaim) { console.error(`須 --status <dir> 或 --reclaim <dir> 之一(未執行任何動作)\n${USAGE}`); process.exit(2) }
let dir = V.status || V.reclaim
let max = V.max ?? maxOfDir(dir)
if (V.reclaim) { console.log(`回收死槽 ${reclaimDeadSlots(dir, { max })} 個`) }
let st = slotsStatus(dir, { max })
console.log(`槽位 ${dir}:占用 ${st.filter((s) => !s.dead).length} / ${max}${st.some((s) => s.dead) ? `(另有死槽 ${st.filter((s) => s.dead).length}, 取槽時自動回收;或加 --reclaim)` : ''}`)
for (let s of st) { console.log(`  ${s.slot} pid ${s.pid} ${s.alive ? '存活' : '已死'}${s.stale ? '(持有逾 6 小時)' : ''} ${s.at || ''}`) }
let aux = slotAuxOf(dir)
if (aux.length) { console.log(`  輔助夾 ${aux.length}(建槽暫存 / 釋放 / 回收之中途;名內 pid 已死者 ${aux.filter((x) => !x.alive).length}, 取槽或 --reclaim 時刪):${aux.map((x) => `${x.name.slice(0, 40)}${x.alive ? '' : '(已死)'}`).join(' ')}`) }
