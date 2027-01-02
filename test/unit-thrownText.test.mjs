import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { createRsi, runJobs } from '../src/index.mjs'
import * as hookResult from '../src/core/hookResult.mjs'
import { earlyEmbedOf } from '../src/loop/generation.mjs'
import { reclaimJobDirs } from '../src/eval/runner.mjs'
import { loadPolicyFile, maintenanceOf } from '../src/sim/dream.mjs'
import { evaluatePolicy } from '../src/sim/replay.mjs'
import { makeDomain, carriers } from './tools/toy.mjs'
import { CATALOG } from './tools/toyArms.mjs'
import { makeTmp } from './tools/tmpdir.mjs'


//拋出物轉文字(規則帳本 REC-29):使用端之函數(評估器、鉤子、回調、策略)可拋出任意值;引擎於 catch 內取其文字不得再拋, 取不到文字者為 unknown error
//  TT01 兩個共用函數之逐值表;TT02 ~ TT05 為各呼叫站點之接線(各以「自行讀取即再拋」之值驅動);TT06 各站點取得文字後之截短(逐站一列之表)
//null 原型物件:String() 即拋 TypeError
let bare = () => Object.assign(Object.create(null), { a: 1 })
const BARE = '{"a":1}'
let revoked = () => {
    let r = Proxy.revocable({}, {})
    r.revoke()
    return r.proxy
}
let raise = (v) => {
    throw v
}

describe('拋出物轉文字(使用端函數拋出任意值)', function () {
    this.timeout(180000)
    let t
    before(() => {
        t = makeTmp('thrownText')
    })
    after(() => t.cleanup())

    it('TT01 hookErrText / errStackText:任何值皆回非空字串而不拋;Error 取 message / stack', () => {
        let { hookErrText, errStackText } = hookResult
        let msgThrows = Object.defineProperty(new Error('x'), 'message', { get: () => raise(new Error('boom')) })
        let stackThrows = Object.defineProperty(new Error('m'), 'stack', { get: () => raise(new Error('boom')) })
        let noStack = Object.assign(new Error('ns'), { stack: undefined })
        //規則:Error 取 message;其餘轉為文字(一般物件為 JSON);取不到文字者為 unknown error
        for (let [name, v, want] of [
            ['Error', new Error('訊息'), '訊息'], ['字串', '字串', '字串'], ['0', 0, '0'], ['帶 message 之物件', { message: 'm' }, 'm'], ['一般物件', { code: 7 }, '{"code":7}'],
            ['null 原型物件', bare(), BARE], ['已撤銷之 Proxy', revoked(), 'unknown error'], ['null', null, 'unknown error'], ['undefined', undefined, 'unknown error'], ['空字串', '', 'unknown error'], ['空訊息', new Error(''), 'unknown error'],
        ]) {
            assert.equal(hookErrText(v), want, name)
        }
        assert.ok(hookErrText(msgThrows).length > 0, 'message 存取器拋錯 ⇒ 仍得文字')
        //規則:stack 為非空字串者取之, 否則同 hookErrText
        let e = new Error('訊息')
        assert.equal(errStackText(e), e.stack)
        for (let [name, v, want] of [['stack 非字串', noStack, 'ns'], ['stack 存取器拋錯', stackThrows, 'm'], ['字串', '字串', '字串'], ['null 原型物件', bare(), BARE], ['null', null, 'unknown error'], ['已撤銷之 Proxy', revoked(), 'unknown error']]) {
            assert.equal(errStackText(v), want, name)
        }
        //規則:預設匯出與具名匯出為同一組(以預設匯出引用者取得全部)
        assert.deepEqual(Object.keys(hookResult.default).sort(), Object.keys(hookResult).filter((k) => k !== 'default').sort())
    })
    it('TT02 runJobs(inProcess):評估器與 onResult 拋出 null 原型物件等 ⇒ 只記於該列, 其餘 job 照常', async () => {
        let bad = { p: bare(), q: revoked(), r: null }
        let evaluate = async (spec) => (Object.hasOwn(bad, spec.k) ? raise(bad[spec.k]) : { v: spec.k })
        let onResult = async (row) => (row.id === 'z' ? raise(bare()) : null)
        let run = await runJobs(['p', 'q', 'r', 'y', 'z'].map((k) => ({ id: k, spec: { k } })), { mode: 'inProcess', workers: 2, evaluate, onResult })
        let got = Object.fromEntries([...run.results].map(([id, r]) => [id, [r.ok, r.error ?? null, r.onResultError ?? null]]))
        assert.deepEqual(got, {
            p: [false, BARE, null],
            q: [false, 'unknown error', null],
            r: [false, 'unknown error', null],
            y: [true, null, null],
            z: [true, null, BARE],
        })
    })
    it('TT03 runJobs(spawn):worker 內之評估器拋出 null 原型物件 ⇒ 只記於該列, 該 worker 續做其餘而正常結束', async () => {
        let mod = path.join(t.dir, 'ev.mjs')
        fs.writeFileSync(mod, 'export let evaluate = async (spec) => { if (spec.bad) { throw Object.assign(Object.create(null), { a: 1 }) } return { v: 1 } }\n')
        let run = await runJobs([{ id: 'p', spec: { bad: true } }, { id: 'y', spec: {} }], { mode: 'spawn', evaluatorModule: mod, workers: 1, tmpDir: t.dir, tag: 'tt03' })
        assert.deepEqual(['p', 'y'].map((k) => [run.results.get(k).ok, run.results.get(k).error ?? null]), [[false, BARE], [true, null]])
        assert.deepEqual(run.exits, [0], '未補起(worker 未因此結束)')
        assert.match(fs.readFileSync(path.join(run.fd, 'w0.log'), 'utf8'), /^p ERROR \{"a":1\}$/m)
    })
    it('TT04 explore:validateSpec、excludeArm、reportExtra 拋出 null 原型物件 ⇒ 該臂記拒絕 / 視同不排除 / 報告一行, 本輪完成', async () => {
        let far = JSON.stringify(carriers.far)
        let armed = false
        let base = makeDomain()
        let domain = makeDomain({
            validateSpec: (s) => (armed && JSON.stringify(s) === far ? raise(bare()) : base.validateSpec(s)),
            excludeArm: () => raise(bare()),
            reportExtra: () => raise(bare()),
        })
        let rsi = createRsi({ root: path.join(t.dir, 'tt04'), domain, budget: { arms: 6, novelty: 2, workers: 2 } }).init()
        armed = true
        let ex = await rsi.explore({ by: 'me' })
        assert.deepEqual(ex.rejected.map((r) => [JSON.stringify(r.spec), r.why]), [[far, BARE]], '該臂記拒絕而附文字')
        assert.equal(ex.summary.nExecuted, 1, '其餘之臂照常評估')
        let plan = JSON.parse(fs.readFileSync(path.join(ex.fd, 'plan.json'), 'utf8'))
        assert.ok(plan.notes.some((s) => s.startsWith('生成端排除鉤子 excludeArm 拋錯 1 臂(視同不排除)') && s.endsWith(`:${BARE}`)), JSON.stringify(plan.notes))
        //規則:該備註以節點 id 之前 8 碼指名出錯之臂
        assert.ok(plan.notes.some((s) => s.includes(`:${ex.nodes[0].id.slice(0, 8)}:${BARE}`)), JSON.stringify(plan.notes))
        assert.ok(fs.readFileSync(path.join(ex.fd, 'report.md'), 'utf8').includes(`(reportExtra 失敗:${BARE})`))
    })
    it('TT05 generationText、maintenance、策略函數與策略檔拋出非 Error 之值 ⇒ 各以文字回報而不拋', async () => {
        //earlyEmbedOf:領域之 generationText 拋錯 ⇒ { error }
        assert.deepEqual(earlyEmbedOf({ generationText: () => raise(bare()) }, { debt: { debt: 1, need: 2 } }), { error: BARE })
        //maintenanceOf:判定拋錯 ⇒ 視為維護中而附文字
        assert.equal(maintenanceOf({ maintenance: () => raise(null) }), '維護判定拋錯:unknown error')
        assert.equal(maintenanceOf({ maintenance: () => raise('只有文字') }), '維護判定拋錯:只有文字')
        //evaluatePolicy:策略拋錯 ⇒ J 為 -Infinity 而附文字
        let nodes = [{ id: 'a', status: 'executed', round: 0, spec: { x: 0 }, score: { S: 1, ladder: 1 }, cost: { replays: 10 } }, { id: 'b', status: 'executed', round: 1, spec: { x: 1 }, score: { S: 5, ladder: 1 }, cost: { replays: 10 } }]
        let env = { viewOf: (n) => n, aliasOf: () => new Map(), makeCtx: (executed) => ({ executed }) }
        let s = evaluatePolicy(() => raise(bare()), nodes, env, { rounds: 2, arms: 1 }).inSample
        //規則:策略拋錯之結果 = J 為 -Infinity、計量全為 0、各輪皆計為不足(2 輪)
        assert.deepEqual(s, { J: -Infinity, error: BARE, revealed: 0, unknown: 0, cost: 0, bestS: 0, targets: s.targets, revealedIds: [], globalShort: 2, structuralShort: 2 })
        //loadPolicyFile:策略檔於載入時拋錯 ⇒ { fp, error }
        let fp = path.join(t.dir, 'bad.mjs')
        fs.writeFileSync(fp, 'throw Object.assign(Object.create(null), { a: 1 })\nexport default () => ({ expand: [], novelty: [] })\n')
        let p = await loadPolicyFile(fp)
        assert.equal(p.error, `載入失敗:${BARE}`)
    })
    it('TT06 各站點之文字:超過上限者自起首截短;取首行之站點不含次行', async function () {
        //規則(REC-29):引擎取得文字後依站點之上限截短 —— 起首字元完整、超過上限之尾端不列;取首行之站點只取第一行
        let one = `H${'x'.repeat(700)}`
        let two = `${one}\nSECOND`
        let fail = (msg) => () => raise(new Error(msg))
        let freshOf = (name, over = {}) => createRsi({ root: path.join(t.dir, name), domain: makeDomain(over.domain || {}), budget: { arms: 1, novelty: 1, workers: 1 }, ...(over.cfg || {}) }).init()
        let table = [
            //[站點, 上限, 取得該站點之文字, 拋出之訊息]
            ['status 之治理 error 欄', 300, async (msg) => {
                let rsi = freshOf('tt06a')
                rsi.governance.exists = () => true
                rsi.governance.inbox = fail(msg)
                return (await rsi.status({ print: false })).governance.error
            }, one],
            ['生成端之排除鉤子備註', 120, async (msg) => {
                let ex = await freshOf('tt06b', { domain: { excludeArm: fail(msg) } }).explore({ by: 'me' })
                let note = JSON.parse(fs.readFileSync(path.join(ex.fd, 'plan.json'), 'utf8')).notes.find((s) => s.includes('excludeArm'))
                return note.replace(/^[^]*?\):[0-9a-f]{8}:/, '')
            }, one],
            ['generationText 之 error', 200, async (msg) => earlyEmbedOf({ generationText: fail(msg) }, { debt: { debt: 1, need: 2 } }).error, one],
            ['逾期回收之 kept.why', 120, async (msg) => {
                let fdJobs = path.join(t.dir, 'tt06c', 'jobs')
                fs.mkdirSync(path.join(fdJobs, 'tag'), { recursive: true })
                fs.writeFileSync(path.join(fdJobs, 'tag', 'queue_a.json'), '[]')
                let old = new Date(Date.now() - 10 * 86400000)
                fs.utimesSync(path.join(fdJobs, 'tag', 'queue_a.json'), old, old)
                let orig = fs.appendFileSync
                fs.appendFileSync = fail(msg)
                try {
                    return reclaimJobDirs(fdJobs, { days: 1, logDir: path.join(t.dir, 'tt06c', 'logs') }).kept[0].why
                }
                finally {
                    fs.appendFileSync = orig
                }
            }, one],
            ['worker 日誌之 ERROR 行', 200, async (msg) => {
                let mod = path.join(t.dir, 'ev6.mjs')
                fs.writeFileSync(mod, `export let evaluate = async () => { throw new Error(${JSON.stringify(msg)}) }\n`)
                let run = await runJobs([{ id: 'p', spec: {} }], { mode: 'spawn', evaluatorModule: mod, workers: 1, tmpDir: t.dir, tag: 'tt06d' })
                return fs.readFileSync(path.join(run.fd, 'w0.log'), 'utf8').match(/^p ERROR (.*)$/m)[1]
            }, one],
            ['審定後重載失敗之 reloadError', 300, async (msg) => {
                let rsi = freshOf('tt06e', { cfg: { arms: { catalog: CATALOG } } })
                rsi.governance.propose({ round: 1, from: 'dream', items: [{ kind: 'new', layer: 'P', title: 'z 步進', mechanism: '對 z 軸步進' }] })
                rsi.reloadArms = fail(msg)
                return rsi.governance.decide('P001', { accept: true, why: '機制獨立', arm: { id: 'pz', layer: 'P', title: 'z 步進', desc: 'z', realize: [{ kind: 'manual', how: '待實作' }] } }).reloadError
            }, two],
        ]
        for (let [site, max, textOf, msg] of table) {
            assert.equal(await textOf(msg), msg.split('\n')[0].slice(0, max), site)
        }
    })
})
