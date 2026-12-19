import fs from 'fs'
import { withLock } from '../../src/core/lock.mjs'


//持鎖之子程序(unit-cfgInvalid):取得鎖後寫 mark 檔, 持鎖至 release 檔出現(或 maxMs 到)為止, 再釋放
//  用法:node lockHoldChild.mjs <dir> <name> <markFile> <releaseFile> [maxMs]
let [dir, name, markFile, releaseFile, maxMs = '30000'] = process.argv.slice(2)
let sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
withLock(() => {
    fs.writeFileSync(markFile, String(process.pid))
    let t0 = Date.now()
    while (!fs.existsSync(releaseFile) && Date.now() - t0 < Number(maxMs)) { sleep(20) }
}, { dir, name })
console.log(`done ${process.pid}`)
