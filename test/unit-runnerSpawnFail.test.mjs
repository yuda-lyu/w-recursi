import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { runJobs } from '../src/eval/runner.mjs'
import { slotsInUse, tryAcquireSlots, releaseSlots } from '../src/core/slots.mjs'
import { makeTmp, FD_TEST } from './tools/tmpdir.mjs'


//runner(spawn)之 worker 失敗(規則帳本 REC-12〈worker 之結束與補起〉)
//  F1 cwd 不存在、F2 日誌檔開不成、F3 傳給 worker 之選項無法序列化:函數有結束、槽位可再取得、無未處理之例外
//  F4 只有一部分 worker 起不來 ⇒ 其餘照常做完
//  F5 worker 於評估中崩潰:補起一個接手其餘;崩潰當下那件記失敗並指明離開碼;補起次數有界
//  F6 啟動即失敗者不補起;F7 正常結束者不補起;寫完結果而於認領下一件時失敗者照補
//  F8 認領了而未寫結果即以離開碼 0 結束 ⇒ 視同崩潰而補起
//  F9 有無寫出結果只看該 worker 啟動之後所寫者:同 tag 前次呼叫留下之同鍵失敗列不算
const TOY = path.join(FD_TEST, 'tools', 'toy.mjs')
let P = (x, y) => ({ kind: 'point', x, y })
//收集未處理之例外(mocha 只在當下之案報告;本檔另自行收集以免漏看)
let uncaught = []
let onBad = (e) => { uncaught.push(String((e && e.message) || e)) }

describe('eval/runner(spawn)之 worker 失敗:啟動失敗、評估中崩潰、補起', function () {
    this.timeout(60000)
    let t
    before(() => { t = makeTmp('runnerSpawnFail'); process.on('unhandledRejection', onBad) })
    after(() => { process.off('unhandledRejection', onBad); t.cleanup() })
    beforeEach(() => { uncaught = [] })
    afterEach(() => { assert.deepEqual(uncaught, [], '無未處理之拒絕') })
    let run = (tag, jobs, opt = {}) => runJobs(jobs, { mode: 'spawn', evaluatorModule: TOY, workers: 1, tmpDir: t.dir, tag, slots: { dir: path.join(t.dir, `slots_${tag}`), max: 2 }, ...opt })
    //兩格槽位皆可再取得(未洩漏)
    let slotsFree = (tag) => {
        let dir = path.join(t.dir, `slots_${tag}`)
        if (!fs.existsSync(dir)) { return true }
        assert.equal(slotsInUse(dir, { max: 2 }), 0, `${tag} 之槽位未釋放`)
        let h = tryAcquireSlots(dir, { want: 2, max: 2 })
        releaseSlots(h)
        return h.length === 2
    }

    it('F1 opt.cwd 不存在 ⇒ 該 worker 視為以失敗結束:全部 job 記失敗並指明啟動失敗, 槽位可再取得', async () => {
        let r = await run('f1', [{ id: 'a', spec: P(1, 1) }, { id: 'b', spec: P(2, 1) }], { workers: 2, cwd: path.join(t.dir, 'nope') })
        assert.deepEqual(['a', 'b'].map((k) => r.results.get(k).ok), [false, false])
        assert.match(r.results.get('a').error, /^worker 無結果\(exit 啟動失敗 ENOENT,啟動失敗 ENOENT;/)
        assert.deepEqual([r.nWorkers, r.exits], [2, [null, null]], '每個 worker 只結束一次, 不補起')
        assert.ok(slotsFree('f1'))
    })
    //日誌檔開不成之造法:先放一個唯讀檔(同名資料夾於 Windows 照樣開得成);回還原函數
    let lockLog = (tag) => {
        let fp = path.join(t.dir, 'jobs', tag, 'w0.log')
        fs.mkdirSync(path.dirname(fp), { recursive: true })
        fs.writeFileSync(fp, '')
        fs.chmodSync(fp, 0o444)
        assert.throws(() => fs.closeSync(fs.openSync(fp, 'a')), /EPERM|EACCES/, '前提:該檔開不成')
        return () => fs.chmodSync(fp, 0o666)
    }
    it('F2 日誌檔開不成(唯讀)⇒ 同樣視為以失敗結束;槽位可再取得', async () => {
        let undo = lockLog('f2')
        let r = await run('f2', [{ id: 'a', spec: P(1, 1) }]).finally(undo)
        assert.equal(r.results.get('a').ok, false)
        assert.match(r.results.get('a').error, /^worker 無結果\(exit 啟動失敗 E[A-Z]+;/)
        assert.deepEqual([r.nWorkers, r.exits], [1, [null]])
        assert.ok(slotsFree('f2'))
    })
    it('F3 ctxOpt 或 protocol 無法以 JSON 表示(循環參照)⇒ reject, 先於取槽與任何寫入', async () => {
        let loop = {}
        loop.self = loop
        for (let [tag, over] of [['f3a', { ctxOpt: loop }], ['f3b', { protocol: { n: 1n } }]]) {
            await assert.rejects(() => run(tag, [{ id: 'a', spec: P(1, 1) }], over), TypeError, tag)
            assert.deepEqual([fs.existsSync(path.join(t.dir, `slots_${tag}`)), fs.existsSync(path.join(t.dir, 'jobs', tag))], [false, false], `${tag} 未取槽、未建工作夾`)
        }
    })
    it('F3 ctxOpt 或 protocol 序列化得 undefined(函數、Symbol、toJSON 回 undefined)⇒ 固定訊息, 先於取槽與任何寫入;未給與 null 照收', async () => {
        let i = 0
        for (let k of ['ctxOpt', 'protocol']) {
            for (let v of [() => 1, Symbol('x'), { toJSON: () => undefined }]) {
                let tag = `f3u${i++}`
                await assert.rejects(() => run(tag, [{ id: 'a', spec: P(1, 1) }], { [k]: v }), { name: 'TypeError', message: `invalid opt.${k}: must be a value that can be written as JSON` })
                assert.deepEqual([fs.existsSync(path.join(t.dir, `slots_${tag}`)), fs.existsSync(path.join(t.dir, 'jobs', tag))], [false, false], `${tag} 未取槽、未建工作夾`)
            }
        }
        //未給與 null ⇒ worker 收到空物件
        let fp = path.join(t.dir, 'f3ok.mjs')
        fs.writeFileSync(fp, `export let createContext = (o) => ({ got: o })\nexport let evaluate = async (spec, ctx, protocol) => ({ ctxOpt: ctx.got, protocol })\n`)
        let r = await run('f3ok', [{ id: 'a', spec: P(1, 1) }], { evaluatorModule: fp, ctxOpt: null, protocol: undefined })
        assert.deepEqual(r.results.get('a').raw, { ctxOpt: {}, protocol: {} })
    })
    it('F9 同 tag 前次之失敗列不算本次之結果(retryFailed)⇒ 本次認領後未寫結果即以離開碼 0 結束者照樣補起', async () => {
        let mark = path.join(t.dir, 'f9.mark'), fp = path.join(t.dir, 'f9.mjs')
        fs.writeFileSync(fp, `import fs from 'fs'\nexport let evaluate = async (spec) => { if (spec.x === 2) { if (!fs.existsSync(${JSON.stringify(mark)})) { throw new Error('模擬評估失敗') } process.exit(0) } return { v: spec.x } }\n`)
        let opt = { evaluatorModule: fp, retryFailed: true }
        let a = await run('f9', [1, 2].map((x) => ({ id: `j${x}`, spec: { x } })), opt)
        assert.deepEqual([a.nWorkers, a.exits, a.results.get('j1').ok, a.results.get('j2').ok], [1, [0], true, false], '前提:前次留下 j2 之失敗列')
        fs.writeFileSync(mark, '1')
        let b = await run('f9', [2, 3].map((x) => ({ id: `j${x}`, spec: { x } })), opt)
        assert.deepEqual([b.nWorkers, b.exits], [2, [0, 0]])
        assert.equal(b.results.get('j2').ok, false)
        assert.deepEqual(b.results.get('j3').raw, { v: 3 }, '其餘 job 由補起者完成')
        assert.ok(slotsFree('f9'))
        //前次之失敗列在另一個 worker 之輸出檔 ⇒ 亦不算
        fs.rmSync(mark)
        await run('f9b', [1, 2].map((x) => ({ id: `j${x}`, spec: { x } })), opt)
        let fd = path.join(t.dir, 'jobs', 'f9b')
        fs.renameSync(path.join(fd, 'out_w0.jsonl'), path.join(fd, 'out_w1.jsonl'))
        fs.writeFileSync(mark, '1')
        let c = await run('f9b', [2, 3].map((x) => ({ id: `j${x}`, spec: { x } })), opt)
        assert.deepEqual([c.nWorkers, c.exits, c.results.get('j3').raw], [2, [0, 0], { v: 3 }])
    })
    it('F4 兩個 worker 之一起不來 ⇒ 另一個做完全部 job;槽位可再取得', async () => {
        let undo = lockLog('f4')
        let r = await run('f4', [1, 2, 3].map((x) => ({ id: `j${x}`, spec: P(x, 1) })), { workers: 2 }).finally(undo)
        assert.deepEqual([1, 2, 3].map((x) => r.results.get(`j${x}`).ok), [true, true, true])
        assert.deepEqual([r.nWorkers, r.exits], [2, [null, 0]])
        assert.ok(slotsFree('f4'))
    })
    it('F5 單一 worker 於評估中崩潰兩次 ⇒ 各補起一個, 其餘 job 全部完成;崩潰當下那兩件記失敗並指明離開碼', async () => {
        let jobs = [1, 2, 3, 4, 5].map((x) => ({ id: `j${x}`, spec: P(x, 1), protocol: { exitIf: '^P\\((2|4),' } }))
        let seen = []
        let r = await run('f5', jobs, { onTrace: (e) => { if (e.type === 'spawn') { seen.push(e.worker) } } })
        assert.deepEqual(jobs.map((j) => r.results.get(j.id).ok), [true, false, true, false, true])
        for (let k of ['j2', 'j4']) { assert.match(r.results.get(k).error, /^worker 無結果\(exit 3:評估此 job 之 worker 未寫出結果即結束;log /) }
        //無結果之列帶該 job 之 id, 訊息末指名本次工作夾
        for (let k of ['j2', 'j4']) {
            assert.equal(r.results.get(k).id, k)
            assert.ok(r.results.get(k).error.endsWith(`;log ${path.join(t.dir, 'jobs', 'f5')})`), r.results.get(k).error)
        }
        assert.deepEqual([r.nWorkers, r.exits, seen], [3, [3, 3, 0], [0, 1, 2]])
        assert.ok(slotsFree('f5'), '補起者沿用同一格槽位, 結束後釋放')
    })
    it('F5b 每個 job 皆使 worker 崩潰 ⇒ 補起次數以 job 數為界, 最後一件之後不再補起', async () => {
        //各 job 之離開碼不同 ⇒ 各須指明評估它之那個 worker 之離開碼
        let fp = path.join(t.dir, 'exitN.mjs')
        fs.writeFileSync(fp, 'export let evaluate = async (spec) => process.exit(spec.x + 2)\n')
        let r = await run('f5b', [1, 2, 3].map((x) => ({ id: `j${x}`, spec: { x } })), { evaluatorModule: fp })
        assert.deepEqual([r.nWorkers, r.exits], [3, [3, 4, 5]])
        for (let x of [1, 2, 3]) { assert.match(r.results.get(`j${x}`).error, new RegExp(`exit ${x + 2}:評估此 job`)) }
        assert.ok(slotsFree('f5b'))
    })
    it('F6 啟動即失敗(評估器模組載入失敗)⇒ 未認領過任何一件, 不補起', async () => {
        let fp = path.join(t.dir, 'bad.mjs')
        fs.writeFileSync(fp, 'throw new Error(\'壞模組\')\n')
        let r = await run('f6', [{ id: 'a', spec: P(1, 1) }, { id: 'b', spec: P(2, 1) }], { evaluatorModule: fp })
        assert.deepEqual([r.nWorkers, r.exits], [1, [1]])
        assert.match(r.results.get('b').error, /^worker 無結果\(exit 1;/)
        assert.ok(slotsFree('f6'))
    })
    it('F7 評估失敗(拋錯)之 job 不使 worker 結束:不補起, 失敗列照評估器之錯誤', async () => {
        let r = await run('f7', [1, 2].map((x) => ({ id: `j${x}`, spec: P(x, 1), protocol: { failIf: '^P\\(1,' } })))
        assert.deepEqual([r.nWorkers, r.exits], [1, [0]])
        assert.match(r.results.get('j1').error, /模擬評估失敗/)
        assert.equal(r.results.get('j2').ok, true)
    })
    it('F7 worker 寫完結果後於認領下一件時失敗而結束 ⇒ 已寫之結果照收, 補起一個做完其餘', async () => {
        let fp = path.join(t.dir, 'claimFail.mjs')
        fs.writeFileSync(fp, "import fs from 'fs'\nexport let evaluate = async (spec) => { if (spec.x === 1) { fs.mkdirSync = () => { throw Object.assign(new Error('busy'), { code: 'EACCES' }) } } return { v: spec.x } }\n")
        let r = await run('f7b', [1, 2, 3].map((x) => ({ id: `j${x}`, spec: { x } })), { evaluatorModule: fp })
        assert.deepEqual([r.nWorkers, r.exits], [2, [1, 0]])
        assert.deepEqual(['j1', 'j2', 'j3'].map((k) => r.results.get(k).raw), [{ v: 1 }, { v: 2 }, { v: 3 }])
        assert.ok(slotsFree('f7b'))
    })
    it('F8 評估器以離開碼 0 中途結束行程 ⇒ 視同非正常結束(認領了而未寫結果):補起, 其餘 job 完成', async () => {
        let fp = path.join(t.dir, 'exit0.mjs')
        fs.writeFileSync(fp, 'export let evaluate = async (spec) => { if (spec.x === 1) { process.exit(0) } return { v: spec.x } }\n')
        let r = await run('f8', [1, 2, 3].map((x) => ({ id: `j${x}`, spec: { x } })), { evaluatorModule: fp })
        assert.deepEqual([r.nWorkers, r.exits], [2, [0, 0]])
        assert.match(r.results.get('j1').error, /exit 0:評估此 job 之 worker 未寫出結果即結束/)
        assert.deepEqual(['j2', 'j3'].map((k) => r.results.get(k).raw), [{ v: 2 }, { v: 3 }])
        assert.ok(slotsFree('f8'))
        //最後一件(其後已無未認領者)⇒ 不補起, 而同樣指明
        let last = await run('f8b', [2, 1].map((x) => ({ id: `j${x}`, spec: { x } })), { evaluatorModule: fp })
        assert.deepEqual([last.nWorkers, last.exits], [1, [0]])
        assert.match(last.results.get('j1').error, /exit 0:評估此 job 之 worker 未寫出結果即結束/)
        assert.deepEqual(last.results.get('j2').raw, { v: 2 })
        //對照:寫完結果後、認領下一件之前以離開碼 0 結束 ⇒ 屬正常結束, 不補起
        let fp2 = path.join(t.dir, 'exit0b.mjs')
        fs.writeFileSync(fp2, "import fs from 'fs'\nexport let evaluate = async (spec) => { fs.mkdirSync = () => process.exit(0); return { v: spec.x } }\n")
        let norm = await run('f8c', [1, 2].map((x) => ({ id: `j${x}`, spec: { x } })), { evaluatorModule: fp2 })
        assert.deepEqual([norm.nWorkers, norm.exits], [1, [0]])
        assert.deepEqual(['j1', 'j2'].map((k) => norm.results.get(k).ok), [true, false])
    })
    it('F10 opt.env 併入 worker 之環境變數, 其餘沿用本程序者', async () => {
        let fp = path.join(t.dir, 'env.mjs')
        fs.writeFileSync(fp, 'export let evaluate = async () => ({ mine: process.env.W_F10, path: typeof (process.env.PATH ?? process.env.Path) === \'string\' })\n')
        let r = await run('f10', [{ id: 'a', spec: {} }], { evaluatorModule: fp, env: { W_F10: 'x1' } })
        assert.deepEqual(r.results.get('a').raw, { mine: 'x1', path: true })
    })
})
