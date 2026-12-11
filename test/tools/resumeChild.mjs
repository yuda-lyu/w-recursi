import fs from 'fs'
import { createRsi } from '../../src/index.mjs'
import { nodeIdOf } from '../../src/core/canonical.mjs'
import { makeDomain, evaluate, createContext, meta, envHash } from './toy.mjs'


//輪內續跑之測試子程序(unit-resume):於共用 root 上以 cfg.resume 跑一次 explore(或 auto);每次評估之起訖追加至 logFile(`<pid> start|end <id>`)
//  用法: node resumeChild.mjs <root> <arms> <novelty> <workers> <delayMs> <logFile> [optJson]
//    optJson: { protocol, pauseFile(存在即暫停), auto(true ⇒ rsi.auto({ noDream: true }))}
let [root, arms, novelty, workers, delayMs, logFile, optJson = '{}'] = process.argv.slice(2)
let o = JSON.parse(optJson)
let rsi = createRsi({ root, domain: makeDomain({ evaluator: evaluatorOf(logFile, Number(delayMs)) }), budget: { arms: Number(arms), novelty: Number(novelty), workers: Number(workers) }, resume: true }).init()
let shouldPause = o.pauseFile ? () => (fs.existsSync(o.pauseFile) ? '暫停檔存在' : null) : undefined
let ex = o.auto ? await rsi.auto({ by: `child${process.pid}`, noDream: true, ...(o.protocol ? { protocol: o.protocol } : {}), ...(shouldPause ? { shouldPause } : {}) }) : await rsi.explore({ by: `child${process.pid}`, ...(o.protocol ? { protocol: o.protocol } : {}), ...(shouldPause ? { shouldPause } : {}) })
console.log(JSON.stringify({ pid: process.pid, round: ex.round, paused: ex.paused || null, nPlanned: ex.items.length, ids: ex.nodes.map((n) => n.id), resumed: ex.summary ? (ex.summary.resumed || null) : null }))

//評估器(同程序):每次評估之起訖記於 logFile(供以呼叫計數斷言「已完成者不重跑」)
function evaluatorOf(fpLog, delay) {
    return {
        mode: 'inProcess',
        createContext,
        ctxOpt: { delayMs: delay },
        meta,
        evaluate: async (spec, ctx, protocol) => {
            let id = nodeIdOf(spec, envHash(spec))
            fs.appendFileSync(fpLog, `${process.pid} start ${id}${protocol && protocol.add ? ` add:${protocol.add.brief}` : ''}\n`)
            let raw = await evaluate(spec, ctx, protocol)
            fs.appendFileSync(fpLog, `${process.pid} end ${id}\n`)
            return raw
        },
    }
}
