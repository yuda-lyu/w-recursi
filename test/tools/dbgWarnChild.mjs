//子程序:以 debug: true 與無效值呼叫一組讀值函式, 印出收到之警告(JSON 陣列)
//  各組於新行程執行 ⇒ wsemi 之「同名同鍵每行程只警告一次」不跨組
//  用法:node dbgWarnChild.mjs <組名> <暫存夾>
import path from 'path'
import { createRsi } from '../../src/index.mjs'
import { runJobs } from '../../src/eval/runner.mjs'
import { acquireSlots, releaseSlots, slotsInUse, slotsStatus, reclaimDeadSlots } from '../../src/core/slots.mjs'
import { withLock } from '../../src/core/lock.mjs'
import { generationCheck } from '../../src/loop/generation.mjs'
import { policyDevCheck } from '../../src/loop/policyDev.mjs'
import { extractTurning } from '../../src/search/turning.mjs'
import { makeArms } from '../../src/search/arms.mjs'
import { accept, cleanSimOpt } from '../../src/sim/replay.mjs'
import * as toy from './toy.mjs'
import { CATALOG } from './toyArms.mjs'

let [group, dir] = process.argv.slice(2)
let msgs = []
let funLog = (m) => msgs.push(m)
let dbg = (o) => ({ ...o, debug: true, funLog })
let GROUPS = {
    lock: () => withLock(() => 1, dbg({ dir, name: 'k', timeoutMs: 'abc', waitLogMs: 'abc' })),
    acquire: () => releaseSlots(acquireSlots(dir, dbg({ want: 1, max: 1, minWant: 'abc', timeoutMs: 'abc', waitLogMs: 'abc' }))),
    inUse: () => slotsInUse(dir, dbg({ max: 'abc' })),
    reclaim: () => reclaimDeadSlots(dir, dbg({ max: 'abc' })),
    status: () => slotsStatus(dir, dbg({ max: 'abc', staleMs: 'abc' })),
    runJobs: async () => {
        await runJobs([], dbg({ workers: 'abc', expandMs: 'abc' }))
        await runJobs([{ id: 'a', spec: { kind: 'point', x: 1, y: 1 } }], { mode: 'spawn', evaluatorModule: path.resolve('test/tools/toy.mjs'), workers: 1, tmpDir: path.join(dir, 'tmp'), slots: dbg({ dir: path.join(dir, 'slots'), max: 'abc', timeoutMs: 'abc' }) })
    },
    rest: async () => {
        let rsi = createRsi({ root: path.join(dir, 'root'), domain: toy.makeDomain() }).init()
        let withCfg = (cfg) => ({ ...rsi, cfg })
        generationCheck(withCfg({ generation: dbg({ escalateRounds: 'abc' }) }), dir, { debt: { debt: 0 } })
        policyDevCheck(withCfg({ policyDev: dbg({ minRounds: 'abc' }) }), dir, [])
        makeArms({ catalog: CATALOG, defaults: dbg({ maxCompose: 'abc' }) })
        extractTurning([], dbg({ minGain: 'abc', topParents: 'abc', maxProposals: 'abc' }))
        accept(null, null, dbg({ margin: 'abc', floor: 'abc' }))
        cleanSimOpt(dbg({ rounds: 'abc', lambda: 'abc', defaultReplays: 'abc' }))
        rsi.store.resolveFrontier([], dbg({ maxRetries: 'abc' }))
    },
    //各鍵之下界值皆有效 ⇒ 不警告
    bounds: () => releaseSlots(acquireSlots(dir, dbg({ want: 1, max: 1, minWant: 1, timeoutMs: 0, waitLogMs: 0.5 }))),
    //未給 debug ⇒ 不警告
    quiet: () => accept(null, null, { margin: 'abc', funLog }),
}
await GROUPS[group]()
process.stdout.write(JSON.stringify(msgs))
