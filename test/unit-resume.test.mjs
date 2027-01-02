import assert from 'assert'
import fs from 'fs'
import path from 'path'
import { spawn } from 'child_process'
import _ from 'lodash-es'
import { createRsi, runJobs, pidAlive } from '../src/index.mjs'
import { nodeIdOf } from '../src/core/canonical.mjs'
import { makeDomain, evaluate, createContext, meta, envHash } from './tools/toy.mjs'
import { makeTmp, FD_TEST } from './tools/tmpdir.mjs'


//輪內續跑(cfg.resume;2026-12-11)
//  RS01 不用新功能(cfg.resume 未設)之輪與啟用而未中斷之輪:summary / 節點 / 計畫項逐字相同(啟用者只多 plan.json.resumable、rounds/rNNN/nodes/<id>.json 與心跳之外之鍵無變)
//  RS02 節點階段中殺掉行程(第 1 個節點已完成)⇒ 新行程再起:同輪號、已完成者沿用(評估之呼叫計數 1)、其餘接續、最終全部入樹、不開新輪
//  RS03 規格之協定改了 ⇒ 已完成者之完成紀錄之 job 鍵不符 ⇒ 重跑(不沿用)
//  RS04 兩個行程同時再起同一輪:只有一個接手(其餘開新輪);同一節點不被評估兩次
//  RS05 暫停於節點之間(shouldPause):已取者做完並入樹、不取新者、不寫 summary;刪除暫停信號後再起 ⇒ 接續, 無任何節點重跑
//  RS06 暫停於做夢之前(auto 之 shouldPause('dream')):summary 已寫、做夢與鉤子皆未執行
//  RS07 runner(同程序):onResult 逐 job 呼叫;shouldStop ⇒ 不再取新 job、回 stopped.pending;皆未給 ⇒ 回傳之鍵與改前同
//  RS08 cfg.resume 未設 ⇒ resumableRound 恆為 null、plan.json 無 resumable、無完成紀錄夾
//  RS09 執行中加派(rsi.addToRound):於節點之間受理(同一組閘門 + 認領)、協定帶 add.brief、入樹;輪末鉤子收到之節點含加派者;plan.json 不變、add/*.result.json 記 accepted
//  RS10 暫停中加派 ⇒ 接續時一併派;無任何節點重跑
//  RS11 輪已結束 / 無開著之輪 ⇒ RSI_ROUND_CLOSED;閘門不過或樹上已占用 ⇒ RSI_ADD_REJECTED;請求夾內不合之請求 ⇒ result rejected(不中斷本輪);未啟用 ⇒ RSI_RESUME_OFF
let CHILD = path.join(FD_TEST, 'tools', 'resumeChild.mjs')
let sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let startChild = (args) => {
    let p = spawn(process.execPath, [CHILD, ...args], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let out = '', err = ''
    p.stdout.on('data', (d) => { out += d })
    p.stderr.on('data', (d) => { err += d })
    let done = new Promise((resolve) => p.on('exit', (code) => resolve({ code, out, err })))
    return { p, done }
}
let parse = (out) => out.trim().split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l))
let waitFor = async (fn, ms = 60000) => { let t0 = Date.now(); while (Date.now() - t0 < ms) { if (fn()) { return true } await sleep(100) } return false }
let recsOf = (root, round) => { let fd = path.join(root, 'rounds', `r${String(round).padStart(3, '0')}`, 'nodes'); return fs.existsSync(fd) ? fs.readdirSync(fd).filter((f) => f.endsWith('.json')) : [] }
let logOf = (fp) => (fs.existsSync(fp) ? fs.readFileSync(fp, 'utf8').trim().split('\n').filter(Boolean).map((l) => { let [pid, kind, id, add] = l.split(' '); return { pid: Number(pid), kind, id, add: add || null } }) : [])
let countOf = (rows, kind, id) => rows.filter((r) => r.kind === kind && r.id === id).length
let evaluatorOf = (fpLog, delay) => ({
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
})
let mkRsi = (root, fpLog, { delay = 0, resume = true, arms = 3, novelty = 0, workers = 1, domain = {} } = {}) => createRsi({ root, domain: makeDomain({ evaluator: evaluatorOf(fpLog, delay), ...domain }), budget: { arms, novelty, workers }, ...(resume ? { resume: true } : {}) }).init()
//種子:第 1 輪(以新區域 2 臂起樹;與待測之第 2 輪分開)
let seed = async (root, fpLog, resume = true) => { let r = mkRsi(root, fpLog, { resume, arms: 2, novelty: 2, workers: 2 }); await r.explore({ by: 'seed' }); return r }
//殺子程序並回驗已停
let killAndVerify = async (c) => {
    c.p.kill()
    let r = await c.done
    assert.ok(!pidAlive(c.p.pid), `子程序 ${c.p.pid} 仍存活`)
    return r
}
//起子程序跑第 2 輪, 第 1 個節點完成後殺之;回 { round, ids(計畫項), doneIds }
let interrupted = async (root, fpLog) => {
    let c = startChild([root, '3', '0', '1', '1500', fpLog])
    let ok = await waitFor(() => recsOf(root, 2).length >= 1)
    assert.ok(ok, '第 1 個節點之完成紀錄未出現')
    await killAndVerify(c)
    let plan = JSON.parse(fs.readFileSync(path.join(root, 'rounds', 'r002', 'plan.json'), 'utf8'))
    return { ids: plan.items.map((x) => x.id), doneIds: recsOf(root, 2).map((f) => f.replace(/\.json$/, '')) }
}

describe('輪內續跑(cfg.resume):逐節點入樹、中斷後接續、暫停', function () {
    this.timeout(180000)
    let t
    before(() => { t = makeTmp('resume') })
    after(() => { t.cleanup() })

    it('RS01 未中斷之輪:啟用與未啟用者之 summary(去時刻)、計畫項、節點之狀態與分數逐字相同;啟用者另有完成紀錄與 plan.json.resumable', async function () {
        let out = {}
        for (let on of [false, true]) {
            let root = path.join(t.dir, `rs01_${on}`)
            let fpLog = path.join(t.dir, `rs01_${on}.log`)
            await seed(root, fpLog, on)
            let r = mkRsi(root, fpLog, { resume: on })
            let ex = await r.auto({ by: 'x', noDream: true })
            let plan = JSON.parse(fs.readFileSync(path.join(root, 'rounds', 'r002', 'plan.json'), 'utf8'))
            let sm = JSON.parse(fs.readFileSync(path.join(root, 'rounds', 'r002', 'summary.json'), 'utf8'))
            out[on] = { ex, plan, sm, nodes: ex.nodes.map((n) => _.pick(n, ['id', 'status', 'round', 'score', 'parent'])), recs: recsOf(root, 2), report: fs.readFileSync(path.join(root, 'rounds', 'r002', 'report.md'), 'utf8') }
        }
        let a = out[false], b = out[true]
        assert.ok(a.nodes.length >= 2, '第 2 輪有至少 2 個節點')
        assert.deepStrictEqual(_.omit(b.sm, ['at', 'wallSec']), _.omit(a.sm, ['at', 'wallSec']))
        assert.deepStrictEqual(_.omit(b.plan, ['at', 'resumable']), _.omit(a.plan, ['at']))
        assert.deepStrictEqual(b.nodes, a.nodes)
        assert.strictEqual(a.plan.resumable, undefined, '未啟用 ⇒ plan.json 無 resumable')
        assert.deepStrictEqual(a.recs, [], '未啟用 ⇒ 無完成紀錄')
        assert.strictEqual(b.plan.resumable.v, 1)
        assert.deepStrictEqual(b.recs.sort(), b.nodes.map((n) => `${n.id}.json`).sort(), '啟用 ⇒ 每個節點一份完成紀錄')
        assert.strictEqual(b.ex.paused, undefined, '未暫停 ⇒ 無 paused 鍵')
        assert.deepStrictEqual(Object.keys(b.ex).sort(), Object.keys(a.ex).sort(), 'auto 之回傳鍵相同')
        //去時刻:秒數、ISO 時刻與「各段牆鐘(秒)」之各段值(牆鐘隨負載而異;--no-parallel 下曾見 0.5 對 0.1)
        let strip = (s) => s.replace(/\d+(\.\d+)? ?(秒|s)\b/g, '').replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, '').replace(/(探索|做夢|領域鉤子|策略開發判定) \d+(\.\d+)?/g, '$1')
        assert.strictEqual(strip(b.report), strip(a.report), 'report.md 相同(去時刻)')
    })

    it('RS02 節點階段中殺掉行程 ⇒ 再起:同輪號、已完成者不重跑、其餘接續、全部入樹、不開新輪', async function () {
        let root = path.join(t.dir, 'rs02')
        let fpLog = path.join(t.dir, 'rs02.log')
        await seed(root, fpLog)
        fs.writeFileSync(fpLog, '')
        let { ids, doneIds } = await interrupted(root, fpLog)
        assert.ok(ids.length >= 2 && doneIds.length >= 1 && doneIds.length < ids.length, `計畫 ${ids.length}、已完成 ${doneIds.length}`)
        let r = mkRsi(root, fpLog)
        let rr = r.resumableRound()
        assert.deepStrictEqual(_.pick(rr, ['round', 'nItems', 'nDone', 'nPending']), { round: 2, nItems: ids.length, nDone: doneIds.length, nPending: ids.length - doneIds.length })
        let ex = await r.explore({ by: 'resumer' })
        assert.strictEqual(ex.round, 2, '同輪號')
        assert.deepStrictEqual(ex.nodes.map((n) => n.id), ids, '節點 = 原計畫項(原序)')
        assert.deepStrictEqual(ex.summary.resumed, { nDone: doneIds.length, nRun: ids.length - doneIds.length })
        let log = logOf(fpLog)
        for (let id of doneIds) { assert.strictEqual(countOf(log, 'start', id), 1, `已完成之 ${id.slice(0, 8)} 不得重跑`) }
        for (let id of ids) { assert.strictEqual(countOf(log, 'end', id), 1, `${id.slice(0, 8)} 恰完成一次`) }
        let idx = r.store.listIndex()
        for (let id of ids) { let row = idx.find((x) => x.id === id); assert.deepStrictEqual([row.status, row.round], ['executed', 2]) }
        assert.ok(!idx.some((x) => ['planned', 'running', 'stale'].includes(x.status)), '無殘留認領')
        assert.ok(fs.existsSync(path.join(root, 'rounds', 'r002', 'summary.json')))
        assert.ok(!fs.existsSync(path.join(root, 'rounds', 'r003')), '不開新輪')
        assert.deepStrictEqual(recsOf(root, 2).sort(), ids.map((id) => `${id}.json`).sort())
        assert.strictEqual(r.resumableRound(), null, '結束後無可接續之輪')
        let rs = JSON.parse(fs.readFileSync(path.join(root, 'rounds', 'r002', 'resumed.json'), 'utf8'))
        assert.strictEqual(rs.length, 1)
        assert.deepStrictEqual(rs[0].done, doneIds)
    })

    it('RS03 協定改了 ⇒ 已完成者之 job 鍵不符 ⇒ 重跑', async function () {
        let root = path.join(t.dir, 'rs03')
        let fpLog = path.join(t.dir, 'rs03.log')
        await seed(root, fpLog)
        fs.writeFileSync(fpLog, '')
        let { ids, doneIds } = await interrupted(root, fpLog)
        let r = mkRsi(root, fpLog)
        let ex = await r.explore({ by: 'resumer', protocol: { v: 2 } })
        assert.strictEqual(ex.round, 2)
        let log = logOf(fpLog)
        for (let id of doneIds) { assert.strictEqual(countOf(log, 'end', id), 2, `協定改了 ⇒ ${id.slice(0, 8)} 重跑`) }
        assert.deepStrictEqual(ex.summary.resumed, { nDone: 0, nRun: ids.length })
        let recs = recsOf(root, 2).map((f) => JSON.parse(fs.readFileSync(path.join(root, 'rounds', 'r002', 'nodes', f), 'utf8')))
        assert.strictEqual(_.uniq(recs.map((x) => x.key)).length, ids.length, '完成紀錄之鍵已更新為新協定者')
    })

    it('RS04 兩個行程同時再起同一輪:只有一個接手, 另一個開新輪;同一節點不被評估兩次', async function () {
        let root = path.join(t.dir, 'rs04')
        let fpLog = path.join(t.dir, 'rs04.log')
        await seed(root, fpLog)
        fs.writeFileSync(fpLog, '')
        let { ids } = await interrupted(root, fpLog)
        let cs = [0, 1].map(() => startChild([root, '3', '0', '1', '300', fpLog]))
        let rs = await Promise.all(cs.map((c) => c.done))
        assert.deepStrictEqual(rs.map((x) => x.code), [0, 0], rs.map((x) => x.err).join('\n'))
        let rows = _.flatMap(rs, (x) => parse(x.out))
        let onR2 = rows.filter((x) => x.round === 2)
        assert.strictEqual(onR2.length, 1, `恰一個行程接手第 2 輪:${JSON.stringify(rows)}`)
        let other = rows.find((x) => x.round !== 2)
        assert.ok(other && other.round > 2, '另一個開新輪')
        assert.deepStrictEqual(_.intersection(other.ids, ids), [], '新輪不含第 2 輪之計畫項')
        let log = logOf(fpLog)
        for (let id of ids) { assert.strictEqual(countOf(log, 'end', id), 1, `${id.slice(0, 8)} 恰完成一次`) }
        let idx = mkRsi(root, fpLog).store.listIndex()
        assert.ok(!idx.some((x) => ['planned', 'running'].includes(x.status)), '無殘留認領')
    })

    it('RS05 暫停於節點之間:已取者做完並入樹、不取新者、不寫 summary;撤除暫停後再起 ⇒ 接續、無重跑', async function () {
        let root = path.join(t.dir, 'rs05')
        let fpLog = path.join(t.dir, 'rs05.log')
        let fpPause = path.join(t.dir, 'rs05.PAUSE')
        await seed(root, fpLog)
        fs.writeFileSync(fpLog, '')
        let c = startChild([root, '3', '0', '1', '800', fpLog, JSON.stringify({ pauseFile: fpPause, auto: true })])
        assert.ok(await waitFor(() => logOf(fpLog).some((x) => x.kind === 'start')), '第 1 個節點未開始')
        fs.writeFileSync(fpPause, '')
        let r1 = await c.done
        assert.strictEqual(r1.code, 0, r1.err)
        let o = parse(r1.out)[0]
        assert.strictEqual(o.round, 2)
        assert.strictEqual(o.paused.at, 'nodes')
        assert.ok(o.paused.pending.length >= 1, '有未取之節點')
        assert.ok(!fs.existsSync(path.join(root, 'rounds', 'r002', 'summary.json')), '本輪仍開著(無 summary)')
        let log1 = logOf(fpLog)
        assert.strictEqual(log1.filter((x) => x.kind === 'start').length, log1.filter((x) => x.kind === 'end').length, '已取者皆做完')
        assert.deepStrictEqual(recsOf(root, 2).length, log1.filter((x) => x.kind === 'end').length, '做完者皆入樹並有完成紀錄')
        fs.rmSync(fpPause)
        let r = mkRsi(root, fpLog)
        assert.strictEqual(r.resumableRound().round, 2)
        let ex = await r.auto({ by: 'resumer', noDream: true })
        assert.strictEqual(ex.round, 2)
        assert.strictEqual(ex.paused, undefined)
        let plan = JSON.parse(fs.readFileSync(path.join(root, 'rounds', 'r002', 'plan.json'), 'utf8'))
        let log = logOf(fpLog)
        for (let x of plan.items) { assert.strictEqual(countOf(log, 'start', x.id), 1, `${x.id.slice(0, 8)} 不重跑`) }
        assert.ok(fs.existsSync(path.join(root, 'rounds', 'r002', 'summary.json')))
    })

    it('RS06 暫停於做夢之前:summary 已寫、做夢與鉤子皆未執行;未給 shouldPause ⇒ 照常執行鉤子', async function () {
        let root = path.join(t.dir, 'rs06')
        let fpLog = path.join(t.dir, 'rs06.log')
        await seed(root, fpLog)
        let nHook = 0
        let r = mkRsi(root, fpLog, { domain: { hooks: { afterRound: async () => { nHook++; return { lines: [] } } } } })
        let stages = []
        let ex = await r.auto({ by: 'x', shouldPause: (stage) => { stages.push(stage); return stage === 'dream' ? '暫停檔存在' : null } })
        assert.deepStrictEqual(ex.paused, { at: 'beforeDream', why: '暫停檔存在' })
        assert.strictEqual(ex.dream, null)
        assert.strictEqual(ex.hook, null)
        assert.strictEqual(nHook, 0, '鉤子未執行')
        assert.ok(stages.includes('nodes') && stages.includes('dream'))
        assert.ok(fs.existsSync(path.join(root, 'rounds', 'r002', 'summary.json')), '節點階段已完成')
        assert.strictEqual(ex.dreamSkip.why, '暫停', '未做夢')
        let ex2 = await r.auto({ by: 'x', noDream: true })
        assert.strictEqual(ex2.round, 3)
        assert.strictEqual(nHook, 1, '未給 shouldPause ⇒ 照常執行鉤子')
    })

    it('RS07 runner(同程序):onResult 逐 job 於取下一個之前呼叫;shouldStop ⇒ stopped.pending;皆未給 ⇒ 回傳鍵同改前', async function () {
        let jobs = [1, 2, 3, 4].map((x) => ({ id: `j${x}`, spec: { x } }))
        let seen = []
        let r0 = await runJobs(jobs, { mode: 'inProcess', workers: 1, evaluate: async (spec) => ({ v: spec.x }) })
        assert.deepStrictEqual(Object.keys(r0).sort(), ['commit', 'exits', 'nWorkers', 'results'])
        let r1 = await runJobs(jobs, { mode: 'inProcess', workers: 1, evaluate: async (spec) => { seen.push(`eval ${spec.x}`); return { v: spec.x } }, onResult: async (row) => { seen.push(`done ${row.raw.v}`) }, shouldStop: () => (seen.length >= 4 ? '停' : null) })
        assert.deepStrictEqual(seen, ['eval 1', 'done 1', 'eval 2', 'done 2'])
        assert.deepStrictEqual(r1.stopped, { why: '停', pending: ['j3', 'j4'] })
        assert.deepStrictEqual([...r1.results.keys()], ['j1', 'j2'])
        let r2 = await runJobs(jobs, { mode: 'inProcess', workers: 2, evaluate: async (spec) => ({ v: spec.x }), onResult: async (row) => { if (row.id === 'j2') { throw new Error('寫檔失敗') } } })
        assert.strictEqual(r2.results.get('j2').onResultError, '寫檔失敗', 'onResult 拋錯 ⇒ 記於該列, 不中斷')
        assert.strictEqual(r2.results.size, 4)
        //pullJobs:佇列空而他 worker 仍在評估 ⇒ 閒置之 worker 等候並接下加派之 job(並行);全部閒置才結束
        //以事件同步(不依時刻):k1 開始後才放出加派之 k2;k1 等到 k2 開始才結束 ⇒ k2 於 k1 進行中開始 = 並行(不並行者 k1 等滿上限後記為未見)
        let started = new Set()
        let sawK2 = null
        let extra = [{ id: 'k2', spec: { x: 2 } }]
        let r3 = await runJobs([{ id: 'k1', spec: { x: 1 } }], { mode: 'inProcess', workers: 2, pullMs: 50, evaluate: async (spec) => { started.add(spec.x); if (spec.x === 1) { sawK2 = await waitFor(() => started.has(2), 20000) } return { v: spec.x } }, pullJobs: () => (started.has(1) && extra.length ? extra.splice(0) : []) })
        assert.deepStrictEqual([...r3.results.keys()].sort(), ['k1', 'k2'])
        assert.strictEqual(sawK2, true, '加派之 job 須於進行中之 job 結束前開始(並行)')
        assert.strictEqual(r3.nWorkers, 2)
    })

    it('RS08 cfg.resume 未設 ⇒ resumableRound 恆 null、plan.json 無 resumable、無完成紀錄夾;中斷之輪照舊由回收處理(開新輪)', async function () {
        let root = path.join(t.dir, 'rs08')
        let fpLog = path.join(t.dir, 'rs08.log')
        let r = await seed(root, fpLog, false)
        assert.strictEqual(r.resumableRound(), null)
        assert.ok(!fs.existsSync(path.join(root, 'rounds', 'r001', 'nodes')))
        let plan = JSON.parse(fs.readFileSync(path.join(root, 'rounds', 'r001', 'plan.json'), 'utf8'))
        assert.strictEqual(plan.resumable, undefined)
    })

    //加派用之規格:玩具領域之格點(遠離種子之樹;未占用)
    let ADD_SPEC = { kind: 'point', x: -7, y: 9 }
    let ADD_ID = nodeIdOf(ADD_SPEC, envHash(ADD_SPEC))

    it('RS09 執行中加派:節點之間受理、協定帶 add.brief、入樹;鉤子收到之節點含加派者;plan.json 不變、result 記 accepted', async function () {
        let root = path.join(t.dir, 'rs09')
        let fpLog = path.join(t.dir, 'rs09.log')
        await seed(root, fpLog)
        fs.writeFileSync(fpLog, '')
        let hookNodes = null
        let r = mkRsi(root, fpLog, { delay: 600, arms: 2, domain: { hooks: { afterRound: async ({ nodes }) => { hookNodes = nodes.map((n) => n.id); return { lines: [] } } } } })
        let pr = r.auto({ by: 'x', noDream: true })
        assert.ok(await waitFor(() => logOf(fpLog).some((x) => x.kind === 'start')), '第 1 個節點未開始')
        let a = r.addToRound({ spec: ADD_SPEC, brief: '加派說明', reason: '主控臨時加派', by: 'mc' })
        assert.deepStrictEqual([a.round, a.id], [2, ADD_ID])
        let ex = await pr
        assert.strictEqual(ex.round, 2)
        let plan = JSON.parse(fs.readFileSync(path.join(root, 'rounds', 'r002', 'plan.json'), 'utf8'))
        assert.ok(!plan.items.some((x) => x.id === ADD_ID), 'plan.json 不改寫')
        assert.ok(ex.nodes.some((n) => n.id === ADD_ID && n.status === 'executed' && n.round === 2), '加派之節點已入樹(本輪)')
        assert.deepStrictEqual(ex.summary.nPlanned, plan.items.length + 1)
        assert.ok(hookNodes.includes(ADD_ID), '鉤子(做夢)收到加派之節點')
        let log = logOf(fpLog)
        assert.deepStrictEqual(log.filter((x) => x.kind === 'start' && x.id === ADD_ID).map((x) => x.add), ['add:加派說明'], '協定帶 add.brief、只評估一次')
        let res = JSON.parse(fs.readFileSync(path.join(root, 'rounds', 'r002', 'add', a.file.replace(/\.json$/, '.result.json')), 'utf8'))
        assert.deepStrictEqual([res.status, res.id, res.addProto], ['accepted', ADD_ID, { brief: '加派說明' }])
        let node = r.store.getNode(ADD_ID)
        assert.deepStrictEqual([node.origin.topic, node.origin.reason, node.origin.by], ['added', '主控臨時加派', 'mc'])
        assert.ok(recsOf(root, 2).includes(`${ADD_ID}.json`), '加派者亦有完成紀錄')
    })

    it('RS10 暫停中加派 ⇒ 接續時一併派;無任何節點重跑', async function () {
        let root = path.join(t.dir, 'rs10')
        let fpLog = path.join(t.dir, 'rs10.log')
        let fpPause = path.join(t.dir, 'rs10.PAUSE')
        await seed(root, fpLog)
        fs.writeFileSync(fpLog, '')
        let c = startChild([root, '3', '0', '1', '600', fpLog, JSON.stringify({ pauseFile: fpPause })])
        assert.ok(await waitFor(() => logOf(fpLog).some((x) => x.kind === 'start')), '第 1 個節點未開始')
        fs.writeFileSync(fpPause, '')
        let r1 = await c.done
        assert.strictEqual(parse(r1.out)[0].paused.at, 'nodes', r1.err)
        let r = mkRsi(root, fpLog)
        let a = r.addToRound({ spec: ADD_SPEC, brief: '暫停中加派' })
        assert.strictEqual(a.round, 2)
        let rr = r.resumableRound()
        assert.ok(rr && rr.round === 2 && rr.nPending >= 2, JSON.stringify(rr))
        fs.rmSync(fpPause)
        let ex = await r.explore({ by: 'resumer' })
        assert.strictEqual(ex.round, 2)
        let plan = JSON.parse(fs.readFileSync(path.join(root, 'rounds', 'r002', 'plan.json'), 'utf8'))
        assert.deepStrictEqual(ex.nodes.map((n) => n.id), [...plan.items.map((x) => x.id), ADD_ID], '節點 = 原計畫項 + 加派者(依序)')
        assert.ok(ex.nodes.every((n) => n.status === 'executed'))
        let log = logOf(fpLog)
        for (let id of ex.nodes.map((n) => n.id)) { assert.strictEqual(countOf(log, 'start', id), 1, `${id.slice(0, 8)} 只評估一次`) }
        assert.strictEqual(log.find((x) => x.kind === 'start' && x.id === ADD_ID).add, 'add:暫停中加派')
    })

    it('RS11 輪已結束 ⇒ RSI_ROUND_CLOSED;閘門不過 / 已占用 ⇒ RSI_ADD_REJECTED;請求夾內不合者 ⇒ result rejected;未啟用 ⇒ RSI_RESUME_OFF', async function () {
        let root = path.join(t.dir, 'rs11')
        let fpLog = path.join(t.dir, 'rs11.log')
        let r = await seed(root, fpLog)
        let codeOf = (fn) => { try { fn(); return null } catch (e) { return e.code } }
        assert.strictEqual(codeOf(() => r.addToRound({ spec: ADD_SPEC })), 'RSI_ROUND_CLOSED', '第 1 輪已結束')
        assert.strictEqual(codeOf(() => r.addToRound({ spec: ADD_SPEC }, { round: 1 })), 'RSI_ROUND_CLOSED', '指定第 1 輪(正整數之下界)亦為已結束, 非引數錯誤')
        assert.strictEqual(codeOf(() => r.addToRound({ spec: ADD_SPEC }, { round: 9 })), 'RSI_ROUND_CLOSED', '不存在之輪')
        let off = mkRsi(root, fpLog, { resume: false })
        assert.strictEqual(codeOf(() => off.addToRound({ spec: ADD_SPEC })), 'RSI_RESUME_OFF')
        //開著之輪(以子程序起輪後暫停)上:閘門不過、已占用、不合之請求檔
        let fpPause = path.join(t.dir, 'rs11.PAUSE')
        fs.writeFileSync(fpPause, '')
        let c = startChild([root, '2', '0', '1', '0', fpLog, JSON.stringify({ pauseFile: fpPause })])
        let o = parse((await c.done).out)[0]
        assert.strictEqual(o.paused.at, 'nodes')
        assert.strictEqual(codeOf(() => r.addToRound({ spec: { kind: 'point', x: 99, y: 0 } })), 'RSI_ADD_REJECTED', 'validateSpec 不過')
        assert.throws(() => r.addToRound({ spec: { kind: 'point', x: 99, y: 0 } }), { message: /不受理\(invalidSpec\)/ }, '訊息指名不受理之結果碼')
        let executedId = r.store.listIndex().find((x) => x.status === 'executed').id
        let executedSpec = r.store.getNode(executedId).spec
        assert.strictEqual(codeOf(() => r.addToRound({ spec: executedSpec })), 'RSI_ADD_REJECTED', '樹上已執行')
        let fdAdd = path.join(root, 'rounds', 'r002', 'add')
        fs.mkdirSync(fdAdd, { recursive: true })
        fs.writeFileSync(path.join(fdAdd, '0_bad.json'), JSON.stringify({ v: 1, spec: { kind: 'point', x: 99, y: 0 } }))
        fs.writeFileSync(path.join(fdAdd, '1_nospec.json'), JSON.stringify({ v: 1 }))
        fs.rmSync(fpPause)
        let ex = await r.explore({ by: 'resumer' })
        assert.strictEqual(ex.round, 2)
        let res0 = JSON.parse(fs.readFileSync(path.join(fdAdd, '0_bad.result.json'), 'utf8'))
        let res1 = JSON.parse(fs.readFileSync(path.join(fdAdd, '1_nospec.result.json'), 'utf8'))
        assert.deepStrictEqual([res0.status, res1.status], ['rejected', 'rejected'])
        assert.match(res0.why, /超出範圍/)
        assert.ok(ex.summary, '本輪照常結束')
        assert.strictEqual(codeOf(() => r.addToRound({ spec: ADD_SPEC })), 'RSI_ROUND_CLOSED', '結束後不收')
    })
})
