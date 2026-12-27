import assert from 'assert'
import fs from 'fs'
import path from 'path'
import { execFileSync, spawnSync } from 'child_process'
import { runJobs, jobKey } from '../src/eval/runner.mjs'
import { slotsInUse } from '../src/core/slots.mjs'
import * as toy from './tools/toy.mjs'
import { makeTmp, FD_TEST } from './tools/tmpdir.mjs'


let P = (x, y) => ({ kind: 'point', x, y })
const TOY = path.join(FD_TEST, 'tools', 'toy.mjs')

describe('eval/runner + eval/worker:子程序評估', function () {
    let t
    before(() => { t = makeTmp('worker') })
    after(() => { t.cleanup() })

    it('spawn 模式:結果與同程序一致;失敗 job 被捕捉;槽位用畢釋放', async function () {
        this.timeout(60000)
        let jobs = [P(1, 1), P(2, 2), P(9, 9), P(-3, 4)].map((s) => ({ id: toy.summarize(s), spec: s }))
        let slots = { dir: path.join(t.dir, 'slots'), max: 2 }
        let r = await runJobs(jobs, { mode: 'spawn', evaluatorModule: TOY, workers: 2, tmpDir: t.dir, tag: 'w1', slots, protocol: { failIf: 'P\\(9,9\\)' } })
        assert.equal(r.nWorkers, 2)
        assert.deepEqual(r.exits, [0, 0])
        for (let j of jobs) {
            let res = r.results.get(j.id)
            if (j.id === 'P(9,9)') { assert.equal(res.ok, false); assert.match(res.error, /模擬評估失敗/); continue }
            assert.equal(res.ok, true)
            let local = await toy.evaluate(j.spec, null)
            assert.deepEqual(res.raw, local)
            assert(res.meta && res.meta.pid !== process.pid, 'meta 來自子程序')
        }
        assert.equal(slotsInUse(slots.dir, { max: 2 }), 0)
    })
    it('續跑:out 檔已有之列在 job 鍵(id + 規格 + 協定)相同時沿用, 不同時不沿用', async function () {
        this.timeout(60000)
        let fd = path.join(t.dir, 'jobs', 'w2')
        fs.mkdirSync(fd, { recursive: true })
        let j1 = { id: 'j1', spec: P(1, 1) }
        //鍵相同 ⇒ 沿用;另一列鍵不同(舊協定)⇒ 忽略
        fs.writeFileSync(path.join(fd, 'out_w0.jsonl'), JSON.stringify({ id: 'j1', key: jobKey(j1), ok: true, raw: { train: 12345 } }) + '\n' + JSON.stringify({ id: 'j2', key: 'stale', ok: true, raw: { train: -1 } }) + '\n')
        let r = await runJobs([j1, { id: 'j2', spec: P(2, 2) }], { mode: 'spawn', evaluatorModule: TOY, workers: 1, tmpDir: t.dir, tag: 'w2' })
        assert.equal(r.results.get('j1').raw.train, 12345)
        assert.equal(r.results.get('j2').ok, true); assert.notEqual(r.results.get('j2').raw.train, -1)
    })
    it('續跑:out 檔尾為前次中斷之半列 ⇒ 該 job 重跑之結果列不與之黏接(ok, 非「worker 無結果」), 先前之好列照沿用', async function () {
        this.timeout(60000)
        let fd = path.join(t.dir, 'jobs', 'w2torn')
        fs.mkdirSync(fd, { recursive: true })
        let j1 = { id: 'j1', spec: P(1, 1) }, j2 = { id: 'j2', spec: P(2, 2) }
        let fpOut = path.join(fd, 'out_w0.jsonl')
        fs.writeFileSync(fpOut, `${JSON.stringify({ id: 'j1', key: jobKey(j1), ok: true, raw: { train: 12345 } })}\n${JSON.stringify({ id: 'j2', key: jobKey(j2), ok: true, raw: { train: 1 } }).slice(0, -8)}`)
        let r = await runJobs([j1, j2], { mode: 'spawn', evaluatorModule: TOY, workers: 1, tmpDir: t.dir, tag: 'w2torn' })
        assert.strictEqual(r.results.get('j1').raw.train, 12345, '好列照沿用')
        assert.strictEqual(r.results.get('j2').ok, true, r.results.get('j2').error)
        assert.deepStrictEqual(r.results.get('j2').raw, await toy.evaluate(j2.spec, null))
    })
    it('同 tag 重複呼叫:舊列不污染新結果(同 id 換協定 / 換桶;不在本次之 id 不出現)', async function () {
        this.timeout(60000)
        let a = await runJobs([{ id: 'a', spec: P(1, 1) }, { id: 'b', spec: P(2, 2) }], { mode: 'spawn', evaluatorModule: TOY, workers: 2, tmpDir: t.dir, tag: 'w4' })
        assert.equal(a.results.get('b').raw.cost.wallSec, 0)
        //第二次:b 換協定(delay 300 ⇒ wallSec .3)且與 c 同批, 桶序可能與第一次不同
        //順序 [b, c] 使 b 落到 w0(第一次在 w1):舊 out_w1 之 b 列(wallSec 0)在讀回時排在新列之後, 修正前會蓋掉新結果
        let b = await runJobs([{ id: 'b', spec: P(2, 2), protocol: { delayMs: 300 } }, { id: 'c', spec: P(3, 3), protocol: { delayMs: 300 } }], { mode: 'spawn', evaluatorModule: TOY, workers: 2, tmpDir: t.dir, tag: 'w4' })
        assert.equal(b.results.size, 2); assert(!b.results.has('a'))
        assert.equal(b.results.get('b').raw.cost.wallSec, 0.3, '同 id 之新結果不被舊列蓋掉')
        assert.equal(b.results.get('c').raw.cost.wallSec, 0.3)
    })
    it('槽位逐 worker 釋放:快的 worker 結束即歸還其槽位, 不等最慢者(多 session 併跑時他人可立即取用)', async function () {
        this.timeout(60000)
        let slots = { dir: path.join(t.dir, 'slots_rel'), max: 2 }
        let run = runJobs([{ id: 'fast', spec: P(1, 1) }, { id: 'slow', spec: P(2, 2), protocol: { delayMs: 4000 } }], { mode: 'spawn', evaluatorModule: TOY, workers: 2, tmpDir: t.dir, tag: 'w5', slots })
        //快者先結束而慢者仍在跑;以整批是否結束為界(不以固定之等候窗判斷, 高負載下啟動可能很慢)
        let mid = null, settled = false
        run.then(() => { settled = true }, () => { settled = true })
        while (!settled && mid === null) { await new Promise((r) => setTimeout(r, 20)); if (slotsInUse(slots.dir, { max: 2 }) === 1) { mid = 1 } }
        let r = await run
        assert.equal(mid, 1, '快者結束後槽位應降為 1(慢者仍在跑)')
        assert(r.results.get('fast').ok && r.results.get('slow').ok)
        assert.equal(slotsInUse(slots.dir, { max: 2 }), 0, '全部結束後槽位歸零')
    })
    it('評估器模組缺 evaluate:全部 job 回 error(worker 無結果), 不拋例外', async function () {
        this.timeout(60000)
        let r = await runJobs([{ id: 'a', spec: P(1, 1) }], { mode: 'spawn', evaluatorModule: path.join(FD_TEST, 'tools', 'nullPolicy.mjs'), workers: 1, tmpDir: t.dir, tag: 'w3' })
        assert.equal(r.results.get('a').ok, false); assert.match(r.results.get('a').error, /worker 無結果/)
        assert.notEqual(r.exits[0], 0)
        //worker 之日誌指名缺 evaluate 之模組
        assert.match(fs.readFileSync(path.join(t.dir, 'jobs', 'w3', 'w0.log'), 'utf8'), /評估器模組未匯出 evaluate:[^\r\n]*nullPolicy\.mjs/)
    })
    it('worker:createContext 收 ctxOpt;無 meta 匯出 ⇒ meta 為 null;結果帶耗時 ms;dispose 以 ctx 呼叫且其回傳之 thenable 被等候', async function () {
        this.timeout(60000)
        let mod = path.join(t.dir, 'w6ev.mjs')
        let mark = path.join(t.dir, 'w6disposed.txt')
        fs.writeFileSync(mod, [
            "import fs from 'fs'",
            'export let createContext = async (o) => ({ name: o.name, mark: o.mark })',
            'export let evaluate = async (spec, ctx) => ({ name: ctx.name })',
            '//thenable:未被 await 即不會呼叫 then',
            'export let dispose = (ctx) => ({ then: (ok) => { fs.writeFileSync(ctx.mark, ctx.name); ok() } })',
        ].join('\n'))
        let r = await runJobs([{ id: 'a', spec: P(1, 1) }], { mode: 'spawn', evaluatorModule: mod, ctxOpt: { name: 'T7', mark }, workers: 1, tmpDir: t.dir, tag: 'w6' })
        let res = r.results.get('a')
        assert.deepStrictEqual(res.raw, { name: 'T7' }, 'createContext 收到 ctxOpt')
        assert.strictEqual(res.meta, null, '無 meta 匯出')
        assert.ok(Number.isInteger(res.ms) && res.ms >= 0, `ms=${res.ms}`)
        assert.strictEqual(fs.readFileSync(mark, 'utf8'), 'T7', 'dispose 以 ctx 呼叫且被等候')
        assert.deepStrictEqual(r.exits, [0])
        //固定清單模式(worker.mjs 檔頭之 --jobs 用法;job 未嵌 key):列之 key 為 null
        let fpJobs = path.join(t.dir, 'w6jobs.json')
        let fpOut = path.join(t.dir, 'w6out.jsonl')
        fs.writeFileSync(fpJobs, JSON.stringify([{ id: 'b', spec: P(2, 2) }]))
        execFileSync(process.execPath, [path.join(FD_TEST, '..', 'src', 'eval', 'worker.mjs'), '--module', mod, '--jobs', fpJobs, '--out', fpOut, '--ctx', JSON.stringify({ name: 'T8', mark })], { windowsHide: true, stdio: 'pipe' })
        let line = JSON.parse(fs.readFileSync(fpOut, 'utf8'))
        assert.strictEqual(line.key, null, 'job 無 key ⇒ 列之 key 為 null')
        assert.deepStrictEqual(line.raw, { name: 'T8' })
    })
    //直接起 worker.mjs(檔頭之兩種用法);回離開碼、stderr 與寫出之列
    let seqW = 0
    let direct = (args, fpOut = path.join(t.dir, `direct${++seqW}.jsonl`)) => {
        let r = spawnSync(process.execPath, [path.join(FD_TEST, '..', 'src', 'eval', 'worker.mjs'), '--module', TOY, '--out', fpOut, ...args], { windowsHide: true, encoding: 'utf8', timeout: 30000 })
        return { code: r.status, err: r.stderr, rows: fs.existsSync(fpOut) ? fs.readFileSync(fpOut, 'utf8').trimEnd().split('\n').map((l) => JSON.parse(l)) : null }
    }
    let putJson = (name, text) => { let fp = path.join(t.dir, name); fs.writeFileSync(fp, text); return fp }
    const BAD = '{"k":SECRETkey}' //JSON.parse 之原訊息含此內容片段
    for (let [name, mk] of [
        ['--ctx', () => ['--jobs', putJson('jobsOk.json', '[]'), '--ctx', BAD]],
        ['--protocol', () => ['--jobs', putJson('jobsOk.json', '[]'), '--protocol', BAD]],
        ['--queue', () => ['--queue', putJson('queueBad.json', BAD), '--claims', path.join(t.dir, 'claimsBad')]],
        ['--jobs', () => ['--jobs', putJson('jobsBad.json', BAD)]],
    ]) {
        it(`worker 之 ${name} 內容非 JSON ⇒ 離開碼 1, stderr 為「<來源> 非 JSON」而不含其內容, 不寫出任何列`, function () {
            this.timeout(60000)
            let args = mk()
            let r = direct(args)
            assert.strictEqual(r.code, 1, r.err)
            let from = ['--ctx', '--protocol'].includes(name) ? name : args[1]
            assert.ok(r.err.includes(`Error: ${from} 非 JSON`), r.err)
            assert.ok(!r.err.includes('SECRET'), r.err)
            assert.strictEqual(r.rows, null)
        })
    }
    for (let [name, mk] of [['--jobs', (fp) => ['--jobs', fp]], ['--queue', (fp) => ['--queue', fp, '--claims', path.join(t.dir, 'claimsBom')]]]) {
        it(`worker 之 ${name} 檔首帶 BOM ⇒ 照跑`, function () {
            this.timeout(60000)
            let r = direct([...mk(putJson('bom.json', `\ufeff${JSON.stringify([{ id: 'b', spec: P(2, 2) }])}`)), '--ctx', '{}', '--protocol', '{}'])
            assert.strictEqual(r.code, 0, r.err)
            assert.deepStrictEqual(r.rows.map((x) => [x.id, x.ok]), [['b', true]])
        })
    }
    it('worker 之結果檔寫不進(上層為檔案)⇒ 離開碼 1, stderr 指名 <上層資料夾名>/<檔名> 並帶 code, 不帶完整路徑', function () {
        this.timeout(60000)
        let fpOut = path.join(putJson('tagFile', 'x'), 'out_w0.jsonl')
        let r = direct(['--jobs', putJson('jobsOne.json', JSON.stringify([{ id: 'b', spec: P(2, 2) }]))], fpOut)
        assert.strictEqual(r.code, 1, r.err)
        assert.match(r.err, /^Error: tagFile\/out_w0\.jsonl 寫不進\(ENOTDIR\)$/m)
        assert.match(r.err, /code: 'ENOTDIR'/)
        assert.ok(!r.err.includes(fpOut) && !r.err.includes(JSON.stringify(fpOut).slice(1, -1)), r.err)
        assert.strictEqual(r.rows, null)
    })
    it('同程序模式:workers 上限 = job 數;createContext 一次', async () => {
        let n = 0
        let r = await runJobs([{ id: 'a', spec: P(1, 1) }, { id: 'b', spec: P(2, 2) }], { mode: 'inProcess', evaluate: toy.evaluate, createContext: async () => { n++; return {} }, workers: 8 })
        assert.equal(r.nWorkers, 2); assert.equal(n, 1)
        assert(r.results.get('a').ok && r.results.get('b').ok)
        let e = await runJobs([{ id: 'a', spec: P(1, 1) }], { mode: 'inProcess', evaluate: async () => { throw new Error('x') } })
        assert.equal(e.results.get('a').ok, false)
    })
    it('空 job 清單直接回空', async () => { let r = await runJobs([], { mode: 'spawn' }); assert.equal(r.results.size, 0); assert.equal(r.nWorkers, 0) })
})
