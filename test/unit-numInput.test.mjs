import assert from 'assert'
import fs from 'fs'
import path from 'path'
import { createRsi } from '../src/index.mjs'
import { parseCli, CliError } from '../src/core/cli.mjs'
import { pidAlive } from '../src/core/proc.mjs'
import { writeFileAtomic } from '../src/core/jsonl.mjs'
import { startHeartbeat, HEARTBEAT_MS } from '../src/loop/generation.mjs'
import { DEADLINE_WHY, DREAM_MUTEX } from '../src/loop/auto.mjs'
import { tryAcquireSlots, releaseSlots } from '../src/core/slots.mjs'
import { runJobs, jobKey } from '../src/eval/runner.mjs'
import * as toy from './tools/toy.mjs'
import { makeTmp } from './tools/tmpdir.mjs'


//數值與時限輸入之檢測(排程第 951 項⑤;規則帳本 REC-23;規格〈輸入參數之檢測機制〉)
//  共通依據:K3(opt 鍵給了而非預期者視為未給、改用預設;超出範圍亦同)、K4(判為有效數字者,其後用轉換值)、K7(數字類收數字字串)、
//    §3.1(十進位寫法;不收 0x / 0b / 0o)、N2(有效數字;不收布林、null、空字串、Infinity)
//  NI01 core/cli 之 int:安全整數範圍內才收(99999999999999999999 失精度)
//  NI02 core/cli 之 num:有效數字(不收 0x10、0b11、0o7、下溢;範圍照舊)
//  NI03 --args-file 之內容須為一般物件(行為保持)
//  NI04 pidAlive 採 wsemi isPidAlive 之語意(非 ESRCH 之錯誤視為存活、無效 pid 不探測)
//  NI05 auto 之 deadlineAt:給了而非有效數字 ⇒ 探索之前拋錯、不建輪夾、不回顯其值(原 '' / true / '0x10' 被當有效而「早已過期」)
//  NI06 auto 之 deadlineAt:合法值(數字、數字字串、0、負數)行為不變,鉤子收轉換後之數字(K4;行為保持)
//  NI05y auto 之 deadlineAt:有效數字而超出 Date 之表示範圍(-1e20)⇒ 不於探索之後拋 RangeError(dreamSkip.deadlineAt 為 null;外審所指,與修改前同缺陷)
//  NI07 startHeartbeat 之 ms:交給 setInterval 之延遲恆在 [1000, 2147483647](Infinity / 超過 2147483647 原使 setInterval 以 1 毫秒觸發)
//  NI08 runJobs 之 reclaimDays:有效數字(含數字字串、0、負數 ⇒ 不回收)照舊;給了而無效 ⇒ reject(舊夾不刪);null / 未給 ⇒ 7
//  NI09 writeFileAtomic 之 retryMs:非負有效數字(含數字字串)照舊,其餘改用預設(NI09c 以假單調時鐘量嘗試次數,Infinity 等不得被當成不設限)
//  NI10 cfg.dream.minIntervalMs:有效數字照舊,其餘視為 0 = 每輪做夢(Infinity 原使做夢永遠略過);僅正值才經同批互斥(NI10c 以持有租約證之)
describe('數值與時限輸入之檢測(第 951 項⑤)', function () {
    let t
    before(() => { t = makeTmp('numInput') })
    after(() => { t.cleanup() })

    //標籤:不對不可讀之值拋錯(測試規範 §6.3)
    let labelOf = (v) => { try { return typeof v === 'bigint' ? `${v}n` : typeof v === 'symbol' ? 'Symbol()' : typeof v === 'string' ? JSON.stringify(v) : Array.isArray(v) ? `[${v.map(String).join(',')}]` : v instanceof Number ? 'new Number()' : v && typeof v === 'object' ? '{}' : String(v) } catch (e) { return '?' } }

    //---------------------------------------------------------------------------------------------------------------------
    describe('core/cli:int / num', () => {
        let SPEC = { name: 'x.mjs', usage: '用法:node x.mjs', options: { n: { type: 'int' }, r: { type: 'int', min: -9007199254740991, max: 9007199254740991 }, x: { type: 'num' }, y: { type: 'num', min: 0, max: 10 } } }
        let parse = (argv) => parseCli(argv, SPEC, { exit: false })

        it('NI01 int:安全整數範圍內照收(含邊界與前導零、頭尾空白);超出安全範圍者拒收,不收失精度之值', () => {
            //K6:整數種類限 Number.isSafeInteger 範圍;既有之十進位整數寫法(/^-?\d+$/)不變
            for (let [raw, want] of [['0', 0], ['7', 7], ['-3', -3], ['007', 7], [' 12 ', 12], ['9007199254740991', 9007199254740991], ['-9007199254740991', -9007199254740991]]) {
                assert.strictEqual(parse([`--n=${raw}`]).values.n, want, `n=${raw}`)
                assert.strictEqual(parse([`--r=${raw}`]).values.r, want, `r=${raw}`)
            }
            for (let raw of ['9007199254740992', '-9007199254740992', '99999999999999999999', '-99999999999999999999', '100000000000000000000000', '123456789012345678901234567890']) {
                assert.throws(() => parse([`--n=${raw}`]), (e) => e instanceof CliError && /--n 須為整數/.test(e.message), `n=${raw} 須拒收`)
            }
            //既有之拒收不變:非十進位整數寫法
            for (let raw of ['1.5', '1e3', '+5', '0x10', 'abc', '', '5 5', '--']) {
                assert.throws(() => parse([`--n=${raw}`]), (e) => e instanceof CliError && /--n 須為整數/.test(e.message), `n=${raw} 照舊拒收`)
            }
            //min / max 照舊判於轉換後之值
            let S2 = { name: 'x.mjs', usage: 'u', options: { n: { type: 'int', min: 1, max: 9 } } }
            assert.strictEqual(parseCli(['--n=9'], S2, { exit: false }).values.n, 9)
            assert.throws(() => parseCli(['--n=10'], S2, { exit: false }), /須 ≤ 9/)
            assert.throws(() => parseCli(['--n=0'], S2, { exit: false }), /須 ≥ 1/)
        })

        it('NI02 num:有效數字(§3.1 十進位寫法)照收並用轉換值;0x10 / 0b11 / 0o7 / 下溢 / 非有限 / 空白 / 標記字串拒收;min / max 照舊', () => {
            //K4:檢測之值即使用之值;§3.1:不收 0x / 0b / 0o,下溢('1e-400' 轉換後為 0 而尾數非零)無效
            for (let [raw, want] of [['1.5', 1.5], [' 2 ', 2], ['1e3', 1000], ['-0.5', -0.5], ['.5', 0.5], ['5.', 5], ['+5', 5], ['0', 0], ['00012', 12], ['1E+2', 100], ['1.2e-5', 1.2e-5], ['123456789012345678901234567890', 123456789012345678901234567890]]) {
                assert.strictEqual(parse([`--x=${raw}`]).values.x, want, `x=${raw}`)
            }
            for (let raw of ['0x10', '0b11', '0o7', '0X1F', '1e-400', '4.9e-325', '', ' ', 'abc', 'Infinity', '-Infinity', 'NaN', '1e400', '1,234', '1_000', '1 2', '-', 'NP']) {
                assert.throws(() => parse([`--x=${raw}`]), (e) => e instanceof CliError && /--x 須為有限數值/.test(e.message), `x=${JSON.stringify(raw)} 須拒收`)
            }
            //min / max:邊界含端點,判於轉換後之值
            assert.strictEqual(parse(['--y=10']).values.y, 10); assert.strictEqual(parse(['--y=0']).values.y, 0); assert.strictEqual(parse(['--y= 1e1 ']).values.y, 10)
            assert.throws(() => parse(['--y=10.0000001']), /須 ≤ 10/)
            assert.throws(() => parse(['--y=-0.0000001']), /須 ≥ 0/)
            assert.throws(() => parse(['--y=0x5']), /須為有限數值/)
        })
    })

    //---------------------------------------------------------------------------------------------------------------------
    describe('core/cli:--args-file 之內容', () => {
        let SPEC = { name: 'x.mjs', usage: 'u', options: { n: { type: 'int', min: 1, max: 9, default: 4 } } }
        let fj = (name, s) => { let fp = path.join(t.dir, `${name}.json`); fs.writeFileSync(fp, s); return fp }
        it('NI03 內容非 JSON 物件(陣列、null、數字、字串、布林)⇒ 拒;空物件與一般物件照收(行為保持)', () => {
            //一般物件之單一判定:wsemi isPlainObj(規格 O1);JSON.parse 之產物只有一般物件、陣列與純量
            for (let [name, s] of [['arr', '[1,2]'], ['arr0', '[]'], ['nul', 'null'], ['num', '5'], ['str', '"a"'], ['tru', 'true']]) {
                assert.throws(() => parseCli(['--args-file', fj(name, s)], SPEC, { exit: false }), (e) => e instanceof CliError && /須為 JSON 物件/.test(e.message), name)
            }
            assert.strictEqual(parseCli(['--args-file', fj('empty', '{}')], SPEC, { exit: false }).values.n, 4, '空物件 ⇒ 全取預設')
            assert.strictEqual(parseCli(['--args-file', fj('ok', '{"n":6}')], SPEC, { exit: false }).values.n, 6)
            assert.strictEqual(parseCli(['--args-file', fj('okstr', '{"n":"7"}')], SPEC, { exit: false }).values.n, 7, '數字字串經同一驗證')
        })
    })

    //---------------------------------------------------------------------------------------------------------------------
    describe('core/proc:pidAlive', () => {
        //暫換 process.kill:記錄呼叫並依 behavior 回應;結束必還原
        let withKill = (behavior, fn) => {
            let orig = process.kill, calls = []
            process.kill = (pid, sig) => { calls.push([pid, sig]); return behavior(pid, sig) }
            try { return { out: fn(), calls } } finally { process.kill = orig }
        }
        let throwCode = (code) => () => { let e = new Error(`injected ${code}`); if (code) { e.code = code } throw e }

        it('NI04a 實測:自己存活、不存在者已死;數字字串之 pid 依十進位判定', () => {
            assert.strictEqual(pidAlive(process.pid), true)
            assert.strictEqual(pidAlive(String(process.pid)), true, '十進位數字字串(K7)')
            assert.strictEqual(pidAlive(999999), false)
        })

        it('NI04b 探測結果之對應:ESRCH ⇒ 已死;EPERM(存在而無權限)與其他任何錯誤 ⇒ 存活(保守:鎖與槽位不把活著之持有者誤判為已死)', () => {
            //REC-01:判定已死者才回收鎖;REC-06:持有者存活即不回收 ⇒ 判不準時取存活(鎖另有 staleMs 為底)
            for (let [code, want] of [['ESRCH', false], ['EPERM', true], ['EACCES', true], ['EINVAL', true], ['UNKNOWN', true], [undefined, true]]) {
                let r = withKill(throwCode(code), () => pidAlive(12345))
                assert.strictEqual(r.out, want, `kill 拋 ${code}`)
                assert.deepStrictEqual(r.calls, [[12345, 0]], '只以訊號 0 探測一次')
            }
            let ok = withKill(() => true, () => pidAlive(12345))
            assert.strictEqual(ok.out, true)
        })

        it('NI04c 無效之 pid(非 1 ~ 2147483647 之整數、非十進位寫法、包裝物件、陣列)⇒ false 且不探測(不得讓 0、負數到達 kill)', () => {
            //POSIX 之 kill(0, 0) 作用於本行程群組、負值作用於行程群組:無效者一律不探測(wsemi isPidAlive 之規則)
            let bad = [0, -1, -5, 1.5, NaN, Infinity, -Infinity, 3e9, 2147483648, null, undefined, true, false, '', ' ', '0x' + process.pid.toString(16), '1.5', '1e400', '-5', [process.pid], new Number(process.pid), {}, 5n]
            for (let v of bad) {
                let r = withKill(throwCode('EPERM'), () => pidAlive(v)) //若被探測,EPERM 會使結果為 true ⇒ 以此顯出「不該探測」
                assert.strictEqual(r.out, false, `pid=${labelOf(v)}`)
                assert.deepStrictEqual(r.calls, [], `pid=${labelOf(v)} 不得呼叫 process.kill`)
            }
            //邊界:最大合法值照探測
            let top = withKill(throwCode('ESRCH'), () => pidAlive(2147483647))
            assert.deepStrictEqual([top.out, top.calls], [false, [[2147483647, 0]]])
            let one = withKill(throwCode('ESRCH'), () => pidAlive(1))
            assert.deepStrictEqual([one.out, one.calls], [false, [[1, 0]]])
        })
    })

    //---------------------------------------------------------------------------------------------------------------------
    describe('loop/auto:opt.deadlineAt', () => {
        let fresh = (name, cfg = {}, dom = {}) => createRsi({ root: path.join(t.dir, name), domain: toy.makeDomain(dom), budget: { arms: 6, novelty: 2, workers: 3 }, ...cfg }).init()
        let roundsOf = (rsi) => (fs.existsSync(rsi.paths.rounds) ? fs.readdirSync(rsi.paths.rounds).filter((d) => /^r\d+$/.test(d)).length : 0)
        let hookSpy = () => { let seen = []; return { seen, dom: { hooks: { afterRound: async (o) => { seen.push(o); return { lines: ['## 鉤子'] } } } } } }

        //給了而非有效數字(規格 N2:不收 ''、布林、null 以外之 0x、標記字串、Infinity、NaN、BigInt、包裝與物件):截止點為時間之硬限,
        //  靜默視為未給 = 取消限制,靜默當有效 = 早已過期而做夢略過,兩者皆誤 ⇒ 沿用既有通道(探索之前拋錯,V17 無殘留)
        let INVALID = ['', ' ', true, false, '0x10', '0b11', 'soon', 'NaN', 'Infinity', NaN, Infinity, -Infinity, '1e400', [], [5], {}, new Number(5), 5n, Symbol('s')]
        for (let [i, v] of INVALID.entries()) {
            it(`NI05-${i} deadlineAt=${labelOf(v)} ⇒ 探索之前拋錯、不建輪夾`, async function () {
                this.timeout(60000)
                let rsi = fresh(`bad${i}`)
                await assert.rejects(rsi.auto({ deadlineAt: v }), (e) => e instanceof Error && !(e instanceof TypeError) && /opt\.deadlineAt 須為毫秒之數/.test(e.message), '錯誤須為說明用途之 Error')
                assert.strictEqual(roundsOf(rsi), 0, '未建輪夾')
            })
        }
        it('NI05x 錯誤訊息不回顯所給之值(K9)', async function () {
            this.timeout(60000)
            await assert.rejects(fresh('echo').auto({ deadlineAt: 'secret-9f3a' }), (e) => /opt\.deadlineAt 須為毫秒之數/.test(e.message) && !/secret-9f3a/.test(e.message))
        })

        it('NI06 合法之截止點行為不變:數字字串(含頭尾空白)用轉換後之數字(K4)、0 與負數為已過 ⇒ 略過「輪截止點」;遠期之數字字串 ⇒ 做夢照做', async function () {
            this.timeout(180000)
            //已過:數字字串、含空白、0、負數(皆為有效數字;值早已過期,為合法之截止點)
            for (let [i, v] of [[0, String(Date.now() - 1)], [1, ` ${Date.now() - 5} `], [2, 0], [3, -1], [4, '0']]) {
                let H = hookSpy()
                let rsi = fresh(`past${i}`, {}, H.dom)
                let a = await rsi.auto({ deadlineAt: v })
                assert.strictEqual(a.dream, null, `deadlineAt=${labelOf(v)} 做夢略過`)
                assert.strictEqual(a.dreamSkip.why, DEADLINE_WHY)
                assert.strictEqual(a.dreamSkip.deadlineAt, new Date(Number(v)).toISOString(), '以轉換後之數字為截止點')
                assert.strictEqual(typeof H.seen[0].deadlineAt, 'number', '鉤子收轉換後之數字(非原字串)')
                assert.strictEqual(H.seen[0].deadlineAt, Number(v))
            }
            //遠期之數字字串:引擎之預設判 = 截止點未過 ⇒ 做夢照做
            let H = hookSpy()
            let rsi = fresh('futureStr', {}, H.dom)
            let at = String(Date.now() + 3600e3)
            let b = await rsi.auto({ deadlineAt: at })
            assert(b.dream && !b.dreamSkip, '截止點未過 ⇒ 做夢照做')
            assert.strictEqual(H.seen[0].deadlineAt, Number(at))
        })

        it('NI05y 有效數字而超出 Date 之表示範圍(如 -1e20)⇒ 不於探索之後拋 RangeError:略過「輪截止點」,dreamSkip.deadlineAt 為 null;範圍內之邊界值(-8.64e15)照給 ISO', async function () {
            this.timeout(180000)
            //-8.64e15 為 Date 可表示之最早時刻;再小 1 即超出(toISOString 拋 RangeError)
            let EDGE = -8.64e15
            assert.strictEqual(new Date(EDGE).toISOString(), '-271821-04-20T00:00:00.000Z', '前提:邊界值可轉 ISO')
            assert.throws(() => new Date(EDGE - 2).toISOString(), RangeError, '前提:再小即超出範圍')
            for (let [i, v, iso] of [[0, -1e20, null], [1, '-1e20', null], [2, EDGE - 2, null], [3, EDGE, '-271821-04-20T00:00:00.000Z']]) {
                let H = hookSpy()
                let rsi = fresh(`oor${i}`, {}, H.dom)
                let a = await rsi.auto({ deadlineAt: v })
                assert.strictEqual(a.dream, null, `deadlineAt=${labelOf(v)} 做夢略過`)
                assert.strictEqual(a.dreamSkip.why, DEADLINE_WHY)
                assert.strictEqual(a.dreamSkip.deadlineAt, iso, `deadlineAt=${labelOf(v)}`)
                assert.strictEqual(H.seen[0].deadlineAt, Number(v), '鉤子照收轉換後之數字')
            }
        })

        it('NI05z 領域注入之 mayStart 回 { ok: false } 而未給 why ⇒ dreamSkip.detail 為預設字樣「截止點已過」;給了 why 者照用(行為保持;鎖住略過紀錄之字樣)', async function () {
            this.timeout(120000)
            let at = Date.now() + 3600e3 //遠期:是否略過完全由 mayStart 決定
            let a = await fresh('nowhy').auto({ deadlineAt: at, mayStart: () => ({ ok: false }) })
            assert.strictEqual(a.dream, null)
            assert.deepStrictEqual([a.dreamSkip.why, a.dreamSkip.detail, a.dreamSkip.deadlineAt], [DEADLINE_WHY, '截止點已過', new Date(at).toISOString()])
            let b = await fresh('why').auto({ deadlineAt: at, mayStart: () => ({ ok: false, why: '預留不足' }) })
            assert.deepStrictEqual([b.dreamSkip.why, b.dreamSkip.detail], [DEADLINE_WHY, '預留不足'])
        })
    })

    //---------------------------------------------------------------------------------------------------------------------
    describe('loop/generation:startHeartbeat 之 ms', () => {
        let n = 0
        //以安全間隔起真計時器、記錄交給 setInterval 之延遲(不讓 1 毫秒觸發之錯誤寫法於測試中反覆寫檔)
        let delaysOf = (opt) => {
            let fd = path.join(t.dir, `hb${n++}`)
            fs.mkdirSync(fd, { recursive: true })
            let orig = globalThis.setInterval, got = []
            globalThis.setInterval = (fn, d, ...r) => { got.push(d); return orig(fn, 60000, ...r) }
            let hb
            try { hb = opt === undefined ? startHeartbeat(fd) : startHeartbeat(fd, opt) } finally { globalThis.setInterval = orig }
            hb.stop(true)
            return got
        }

        it('NI07a 合法之 ms 照用(下限仍夾至 1000;數字字串用轉換值;上限 2147483647 含端點)', () => {
            assert.deepStrictEqual(delaysOf(), [HEARTBEAT_MS], '未給 ⇒ 預設')
            assert.deepStrictEqual(delaysOf({}), [HEARTBEAT_MS])
            for (let [v, want] of [[60000, 60000], [1500, 1500], [1000, 1000], [1500.5, 1500.5], [500, 1000], [999.5, 1000], [1, 1000], ['2500', 2500], [' 2500 ', 2500], ['1.5e3', 1500], [2147483647, 2147483647], ['2147483647', 2147483647]]) {
                assert.deepStrictEqual(delaysOf({ ms: v }), [want], `ms=${labelOf(v)}`)
            }
        })

        it('NI07b 無效或超出範圍(Infinity、超過 2147483647、負數、布林、0x10、空字串、NaN、物件…)⇒ 改用預設,不夾成 1 毫秒觸發亦不傳出超界之延遲', () => {
            //K3:opt 鍵給了而非預期(含超出範圍)視為未給;原 Infinity / 超過 2147483647 交給 setInterval ⇒ Node 以 1 毫秒觸發
            for (let v of [Infinity, -Infinity, 2147483648, 4294967296, 1e10, '1e10', '2147483648', Number.MAX_VALUE, -5, '-1', true, false, '0x10', '0b11', '', ' ', 'abc', NaN, null, 0, '0', [], {}, [3000], new Number(3000), 3000n]) {
                assert.deepStrictEqual(delaysOf({ ms: v }), [HEARTBEAT_MS], `ms=${labelOf(v)} ⇒ 預設`)
            }
        })

        it('NI07c 不變式:任何輸入交給 setInterval 之延遲皆有限且在 [1000, 2147483647]', () => {
            for (let v of [undefined, null, 0, 1, 999, 1000, 2147483647, 2147483648, 1e300, Infinity, NaN, -1, true, 'x', '9999999999', {}, []]) {
                let [d] = delaysOf({ ms: v })
                assert.ok(Number.isFinite(d) && d >= 1000 && d <= 2147483647, `ms=${labelOf(v)} 之延遲 ${d} 須在 [1000, 2147483647]`)
            }
        })
    })

    //---------------------------------------------------------------------------------------------------------------------
    describe('eval/runner:reclaimDays', () => {
        const P = (x, y) => ({ kind: 'point', x, y })
        let c = 0
        //夾具:jobs 夾內四個逾期程度不同之舊夾(10 / 7.5 / 6 / 3 日;7.5 日者夾在預設 7 與其鄰值 8 之間,使預設值本身有鑑別);tag 夾內已有該 job 之完成列 ⇒ 不起 worker,只走到回收
        let AGES = [['old10', 10], ['half7', 7.5], ['mid6', 6], ['young3', 3]]
        let setup = () => {
            let dir = path.join(t.dir, `rc${c++}`)
            let fdJobs = path.join(dir, 'jobs')
            for (let [name, age] of AGES) {
                let d = path.join(fdJobs, name)
                fs.mkdirSync(d, { recursive: true })
                let f = path.join(d, 'out_w0.jsonl'), ts = new Date(Date.now() - age * 86400e3)
                fs.writeFileSync(f, '{}\n'); fs.utimesSync(f, ts, ts)
            }
            let job = { id: 'a', spec: P(1, 1) }
            let fdTag = path.join(fdJobs, 'z')
            fs.mkdirSync(fdTag, { recursive: true })
            fs.writeFileSync(path.join(fdTag, 'out_w0.jsonl'), JSON.stringify({ id: 'a', key: jobKey(job), ok: true, raw: {} }) + '\n')
            return { dir, fdJobs, job }
        }
        let run = async (reclaimDays) => {
            let s = setup()
            let r = await runJobs([s.job], { mode: 'spawn', evaluatorModule: path.join(t.dir, 'unused.mjs'), workers: 1, tmpDir: s.dir, tag: 'z', keepDir: false, ...(reclaimDays === undefined ? {} : { reclaimDays }) })
            assert.strictEqual(r.results.get('a').ok, true, '前提:該 job 已有完成列 ⇒ 不起 worker')
            return AGES.map(([n]) => n).filter((n) => fs.existsSync(path.join(s.fdJobs, n)))
        }
        let ALL = AGES.map(([n]) => n)
        let DEFAULT7 = ['mid6', 'young3'] //預設 7 日 ⇒ 回收 10 與 7.5 日者、保留 6 與 3 日者

        it('NI08a 有效數字照舊:未給 ⇒ 7 日;數字與數字字串依其值;0 與負數 ⇒ 不回收(文件所載之關閉方式)', async () => {
            assert.deepStrictEqual(await run(undefined), DEFAULT7, '預設 7 日 ⇒ 回收 10 與 7.5 日者(7.5 日者之去留即鑑別預設值為 7 而非 8)')
            assert.deepStrictEqual(await run(8), ['half7', 'mid6', 'young3'], '8 日 ⇒ 只回收 10 日者(與預設 7 日之結果不同:前提)')
            assert.deepStrictEqual(await run(5), ['young3'], '5 日 ⇒ 回收 10、7.5、6 日者')
            assert.deepStrictEqual(await run('5'), ['young3'], '數字字串用轉換值(K4)')
            assert.deepStrictEqual(await run(' 5 '), ['young3'])
            assert.deepStrictEqual(await run(2), [], '2 日 ⇒ 四者皆回收')
            assert.deepStrictEqual(await run(12), ALL, '12 日 ⇒ 皆保留')
            assert.deepStrictEqual(await run(0), ALL, '0 ⇒ 不回收')
            assert.deepStrictEqual(await run(-1), ALL, '負數 ⇒ 不回收')
            assert.deepStrictEqual(await run('0'), ALL)
        })

        it('NI08b 給了而無效之 reclaimDays(true、空字串、0x5、abc、NaN、Infinity、物件…)⇒ reject 固定訊息、舊夾皆不動、不寫標記;null ⇒ 預設 7 日', async () => {
            let msg = { message: 'invalid opt.reclaimDays: must be a valid number' }
            for (let v of [true, false, '', ' ', '0x5', 'abc', NaN, Infinity, -Infinity, '1e400', [], {}, [5], new Number(5)]) {
                let s = setup()
                await assert.rejects(runJobs([s.job], { mode: 'spawn', evaluatorModule: path.join(t.dir, 'unused.mjs'), workers: 1, tmpDir: s.dir, tag: 'z', keepDir: false, reclaimDays: v }), msg, `reclaimDays=${labelOf(v)}`)
                assert.deepStrictEqual(AGES.map(([n]) => n).filter((n) => fs.existsSync(path.join(s.fdJobs, n))), ALL, `reclaimDays=${labelOf(v)}:舊夾不得刪`)
                assert.deepStrictEqual(fs.readdirSync(path.join(s.fdJobs, 'z')), ['out_w0.jsonl'], `reclaimDays=${labelOf(v)}:拒絕先於寫入`)
            }
            assert.deepStrictEqual(await run(null), DEFAULT7, 'null ⇒ 預設 7 日')
        })

        it('NI08c 拒絕與模式 / keepDir / job 數無關:keepDir 預設、inProcess、空 job 皆 reject 而不呼叫評估器、不建工作夾', async () => {
            let msg = { message: 'invalid opt.reclaimDays: must be a valid number' }
            let dir = path.join(t.dir, `rc${c++}`)
            let calls = 0
            let evaluate = async () => {
                calls++
                return {}
            }
            let job = { id: 'a', spec: P(1, 1) }
            await assert.rejects(runJobs([job], { mode: 'spawn', evaluatorModule: path.join(t.dir, 'unused.mjs'), workers: 1, tmpDir: dir, tag: 'z', reclaimDays: 'abc' }), msg, 'keepDir 預設')
            await assert.rejects(runJobs([job], { mode: 'inProcess', evaluate, reclaimDays: 'abc' }), msg, 'inProcess')
            await assert.rejects(runJobs([], { reclaimDays: 'abc' }), msg, '空 job')
            assert.deepStrictEqual([calls, fs.existsSync(dir)], [0, false])
        })
    })

    //---------------------------------------------------------------------------------------------------------------------
    describe('core/jsonl:writeFileAtomic 之 retryMs', () => {
        let c = 0
        //注入:前 k 次改名失敗(暫時性之 EPERM)
        let attempt = (retryMs, k) => {
            let fd = path.join(t.dir, `at${c++}`); fs.mkdirSync(fd, { recursive: true })
            let fp = path.join(fd, 'a.json'); fs.writeFileSync(fp, 'old')
            let orig = fs.renameSync, n = 0
            fs.renameSync = function (a, b) { if (String(b).startsWith(fd) && n < k) { n++; throw Object.assign(new Error('EPERM: injected'), { code: 'EPERM' }) } return orig.call(this, a, b) }
            let err = null
            try { writeFileAtomic(fp, 'new', retryMs === undefined ? undefined : { retryMs }) } catch (e) { err = e } finally { fs.renameSync = orig }
            return { err, text: fs.readFileSync(fp, 'utf8'), injected: n, left: fs.readdirSync(fd).filter((f) => f.endsWith('.tmp')) }
        }

        it('NI09a 非負有效數字(含數字字串)為重試時限:0 與 \'0\' ⇒ 首次失敗即拋 ERSI_ATOMIC_RENAME(目標不變、不留暫存檔);正值 ⇒ 重試後成功', () => {
            for (let v of [0, '0', ' 0 ', '0.0', '-0']) {
                let r = attempt(v, 1)
                assert.ok(r.err && r.err.code === 'ERSI_ATOMIC_RENAME', `retryMs=${labelOf(v)} 須首敗即拋`)
                assert.deepStrictEqual([r.text, r.injected, r.left], ['old', 1, []], `retryMs=${labelOf(v)}`)
            }
            for (let v of [200, '200', ' 200 ', 15000, undefined]) {
                let r = attempt(v, 2)
                assert.deepStrictEqual([r.err, r.text, r.injected], [null, 'new', 2], `retryMs=${labelOf(v)} 須重試後成功`)
            }
        })

        it('NI09b 非預期之 retryMs(負數、數字字串之負數、NaN、Infinity、布林、空字串、0x0、物件…)⇒ 改用預設而仍重試成功', () => {
            for (let v of [-1, '-1', NaN, Infinity, -Infinity, true, false, null, '', ' ', 'x', '0x0', '1e400', [], {}, [0], new Number(0)]) {
                let r = attempt(v, 2)
                assert.deepStrictEqual([r.err, r.text, r.injected], [null, 'new', 2], `retryMs=${labelOf(v)} ⇒ 預設(15 秒)而重試成功`)
            }
        })

        //以假單調時鐘(每讀一次前進 5000 毫秒)使時限於數次嘗試內到達;改名恆失敗至 cap 次才放行 ⇒「被當成不設限」者現形為 injected = cap 而非拋錯
        let attemptTimed = (retryMs, cap) => {
            let fd = path.join(t.dir, `at${c++}`); fs.mkdirSync(fd, { recursive: true })
            let fp = path.join(fd, 'a.json'); fs.writeFileSync(fp, 'old')
            let orig = fs.renameSync, n = 0, tick = 0, hadOwn = Object.prototype.hasOwnProperty.call(performance, 'now'), ownNow = performance.now
            fs.renameSync = function (a, b) { if (String(b).startsWith(fd) && n < cap) { n++; throw Object.assign(new Error('EPERM: injected'), { code: 'EPERM' }) } return orig.call(this, a, b) }
            Object.defineProperty(performance, 'now', { value: () => 5000 * tick++, configurable: true, writable: true })
            let err = null
            try { writeFileAtomic(fp, 'new', retryMs === undefined ? undefined : { retryMs }) } catch (e) { err = e }
            finally {
                fs.renameSync = orig
                if (hadOwn) { Object.defineProperty(performance, 'now', { value: ownNow, configurable: true, writable: true }) } else { delete performance.now }
            }
            return { code: err ? err.code : null, text: fs.readFileSync(fp, 'utf8'), tries: n, left: fs.readdirSync(fd).filter((f) => f.endsWith('.tmp')) }
        }
        it('NI09c 時限之取值(假時鐘量嘗試次數):預設 15 秒 ⇒ 第 3 次失敗即放棄;有效值依其值(0 ⇒ 1 次;30000 與 \'30000\' ⇒ 6 次);無效值(Infinity、\'1e400\'、負數…)用預設而非被當成不設限', () => {
            assert.ok(typeof performance.now() === 'number', '前提:還原後 performance.now 可用')
            let cases = [[undefined, 3], [15000, 3], [0, 1], ['0', 1], [30000, 6], ['30000', 6], [' 30000 ', 6]]
            for (let v of [Infinity, '1e400', -1, '-1', NaN, true, '', 'x', '0x0', null, [], {}, new Number(0)]) { cases.push([v, 3]) }
            for (let [v, tries] of cases) {
                let r = attemptTimed(v, 40)
                assert.deepStrictEqual([r.code, r.text, r.tries, r.left], ['ERSI_ATOMIC_RENAME', 'old', tries, []], `retryMs=${labelOf(v)} ⇒ 第 ${tries} 次失敗即放棄`)
            }
            assert.ok(typeof performance.now() === 'number' && performance.now() < 1e9, '還原:performance.now 為真時鐘')
        })
    })

    //---------------------------------------------------------------------------------------------------------------------
    describe('loop/auto:cfg.dream.minIntervalMs', () => {
        let fresh = (name, minIntervalMs) => createRsi({ root: path.join(t.dir, name), domain: toy.makeDomain({}), budget: { arms: 6, novelty: 2, workers: 3 }, dream: { minIntervalMs } }).init()
        //連跑兩輪:第二輪是否因「同批已做」而略過做夢
        let second = async (name, v) => {
            let rsi = fresh(name, v)
            let a = await rsi.auto({})
            assert(a.dream && !a.dreamSkip, `前提:第一輪做夢(minIntervalMs=${labelOf(v)})`)
            let b = await rsi.auto({})
            return b.dreamSkip ? b.dreamSkip.why : (b.dream ? 'dream' : 'none')
        }
        it('NI10a 有效數字照舊:正值(數字、數字字串)⇒ 第二輪略過「同批已做」', async function () {
            this.timeout(180000)
            assert.strictEqual(await second('mi1', 3600000), '同批已做')
            assert.strictEqual(await second('mi2', '3600000'), '同批已做', '數字字串用轉換值(K4)')
        })
        it('NI10b 0、負數與無效(Infinity、布林、空字串、0x10…)⇒ 視為 0 = 每輪做夢,第二輪照做(原 Infinity ⇒ 做夢永遠略過)', async function () {
            this.timeout(240000)
            for (let [i, v] of [0, -1, Infinity, '0x10', true, ''].entries()) {
                assert.strictEqual(await second(`mz${i}`, v), 'dream', `minIntervalMs=${labelOf(v)}`)
            }
        })
        //他方持有做夢互斥之租約時跑一輪:回 { skip: dreamSkip.why, dreamed }
        let withHeldLease = async (name, v) => {
            let rsi = fresh(name, v)
            fs.mkdirSync(rsi.paths.policies, { recursive: true })
            let h = tryAcquireSlots(path.join(rsi.paths.policies, DREAM_MUTEX), { want: 1, max: 1 })
            assert.strictEqual(h.length, 1, '前提:本測試先取得做夢互斥之唯一租約(模擬同批另一 session 正在做夢)')
            try {
                let r = await rsi.auto({})
                return { skip: r.dreamSkip ? r.dreamSkip.why : null, dreamed: !!r.dream }
            }
            finally { releaseSlots(h) }
        }
        it('NI10c 互斥之啟用僅限正值:他方持有租約時,正值 ⇒ 略過「同批進行中」;0、負數與無效值 ⇒ 不經互斥而照做夢(無效值不得被當成 1 等正值)', async function () {
            this.timeout(240000)
            for (let [i, v] of [3600000, '3600000', 1].entries()) {
                assert.deepStrictEqual(await withHeldLease(`mh${i}`, v), { skip: '同批進行中', dreamed: false }, `minIntervalMs=${labelOf(v)}`)
            }
            for (let [i, v] of [0, -1, Infinity, '0x10', true, ''].entries()) {
                assert.deepStrictEqual(await withHeldLease(`mn${i}`, v), { skip: null, dreamed: true }, `minIntervalMs=${labelOf(v)} ⇒ 每輪做夢、不經互斥`)
            }
        })
    })
})
