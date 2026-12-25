import assert from 'assert'
import fs from 'fs'
import path from 'path'
import { spawn } from 'child_process'
import { acquireSlots, tryAcquireSlots, releaseSlots, slotsInUse, pidAlive, maxOfDir } from '../src/core/slots.mjs'
import { makeTmp, FD_TEST, FD_PACK } from './tools/tmpdir.mjs'


let run = (args) => new Promise((resolve) => { let p = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }); let out = '', err = ''; p.stdout.on('data', (d) => { out += d }); p.stderr.on('data', (d) => { err += d }); p.on('exit', (code) => resolve({ code, out, err })) })

describe('core/slots:全域 worker 槽位(跨 session 計數信號量)', function () {
    let t
    before(() => { t = makeTmp('slots') })
    after(() => { t.cleanup() })

    it('pidAlive:自己活著、不存在之 pid 為死', () => { assert(pidAlive(process.pid)); assert(!pidAlive(999999)) })
    //置於最前:want / max 之讀取改壞時, 此案不等待即轉紅(其後各案之 acquireSlots 會同步等到逾時)
    it('SL00 不等待之取得:want 3、max 4 ⇒ 得 3 格;皆未給 ⇒ 得 1 格、上限記 8', () => {
        let dir = path.join(t.dir, 'sl00'), dirD = path.join(t.dir, 'sl00-dflt')
        let h = tryAcquireSlots(dir, { want: 3, max: 4 }), hD = tryAcquireSlots(dirD)
        assert.deepStrictEqual([h.length, hD.length], [3, 1])
        assert.deepStrictEqual([dir, dirD].map((d) => fs.readFileSync(path.join(d, '.max'), 'utf8')), ['4', '8'])
        releaseSlots(h); releaseSlots(hD)
    })
    it('同程序:max 4, 先取 3 再要 3 只得 1;釋放後歸零', () => {
        let dir = path.join(t.dir, 'a')
        let a = acquireSlots(dir, { want: 3, max: 4 })
        assert.equal(a.length, 3)
        let b = acquireSlots(dir, { want: 3, max: 4, timeoutMs: 2000 })
        assert.equal(b.length, 1)
        assert.equal(slotsInUse(dir, { max: 4 }), 4)
        releaseSlots(a); releaseSlots(b)
        assert.equal(slotsInUse(dir, { max: 4 }), 0)
    })
    it('全部占用時逾時拋錯', () => {
        let dir = path.join(t.dir, 'b')
        let a = acquireSlots(dir, { want: 2, max: 2 })
        assert.throws(() => acquireSlots(dir, { want: 1, max: 2, timeoutMs: 400 }), /逾時/)
        releaseSlots(a)
    })
    it('死行程遺留之槽可回收', () => {
        let dir = path.join(t.dir, 'c')
        fs.mkdirSync(path.join(dir, 's0'), { recursive: true })
        fs.writeFileSync(path.join(dir, 's0', 'owner'), `999999 ${new Date(Date.now() - 60000).toISOString()}`)
        assert.equal(slotsInUse(dir, { max: 1 }), 0)
        let h = acquireSlots(dir, { want: 1, max: 1, timeoutMs: 2000 })
        assert.equal(h[0].i, 0)
        releaseSlots(h)
    })
    it('owner 空檔 / 半寫(他程序建槽之瞬間)不視為死槽;逾 2 秒寬限才回收(2026-09-25 修同槽雙持有之競態)', () => {
        let dir = path.join(t.dir, 'e')
        fs.mkdirSync(path.join(dir, 's0'), { recursive: true })
        fs.writeFileSync(path.join(dir, 's0', 'owner'), '')
        assert.equal(slotsInUse(dir, { max: 1 }), 1, '空 owner 於寬限內算占用')
        assert.equal(tryAcquireSlots(dir, { want: 1, max: 1 }).length, 0, '不得回收他人剛建之槽')
        //寫到一半之每個截斷位置(含「2026」「2026-09-2」等可被 Date.parse 解析為較早日期者)皆不得回收;他程序之 pid 用 999999(死)亦同
        for (let pid of [process.pid, 999999]) {
            let full = `${pid} ${new Date().toISOString()}`
            for (let n = 0; n < full.length; n++) {
                fs.writeFileSync(path.join(dir, 's0', 'owner'), full.slice(0, n))
                assert.equal(tryAcquireSlots(dir, { want: 1, max: 1 }).length, 0, `半寫 '${full.slice(0, n)}' 被回收`)
            }
        }
        let old = new Date(Date.now() - 3000)
        fs.utimesSync(path.join(dir, 's0'), old, old)
        let h = tryAcquireSlots(dir, { want: 1, max: 1 })
        assert.equal(h.length, 1, '逾寬限 ⇒ 視為遺留而回收')
        releaseSlots(h)
    })
    it('租約:存活之持有者不論持有多久皆不回收;釋放只刪自己的槽(token);want / max 非整數即拋錯(2026-09-26)', () => {
        let dir = path.join(t.dir, 'lease')
        fs.mkdirSync(path.join(dir, 's0'), { recursive: true })
        fs.writeFileSync(path.join(dir, 's0', 'owner'), `${process.pid} ${new Date(Date.now() - 7 * 3600e3).toISOString()} tokOld`)
        assert.equal(tryAcquireSlots(dir, { want: 1, max: 1 }).length, 0, '存活者持有 7 小時仍不被奪')
        fs.rmSync(path.join(dir, 's0'), { recursive: true, force: true })
        let h = tryAcquireSlots(dir, { want: 1, max: 1 })
        assert.equal(h.length, 1)
        fs.writeFileSync(path.join(dir, 's0', 'owner'), `${process.pid} ${new Date().toISOString()} notMine`) //模擬:槽被他方回收並取得
        releaseSlots(h)
        assert(fs.existsSync(path.join(dir, 's0')), '他方之槽保留')
        fs.rmSync(path.join(dir, 's0'), { recursive: true, force: true })
        assert.throws(() => acquireSlots(dir, { want: NaN, max: 4, timeoutMs: 100 }), { message: 'invalid opt.want: must be a non-negative integer' })
        assert.throws(() => tryAcquireSlots(dir, { want: 1, max: NaN }), { message: 'invalid opt.max: must be a positive integer' })
    })

    //取槽上限(want、max 寫入 <槽位夾>/.max 而影響其他行程):給了而無效即拒, 不退回預設;規則帳本 REC-25〈共用上限〉
    //  SL00(檔首)want / max 明給與未給皆生效, 不等待
    //  SL01 want / max 給了而無效 ⇒ 拋固定訊息、不含給入值、槽位夾未建;兩者皆無效時先報 want
    //  SL02 數字字串取轉換後之值;null = 未給(want 1、max 8)
    //  SL03 opt 給了而非一般物件 ⇒ 拋錯、槽位夾未建
    //  SL04 opt 未給、空物件、無原型物件 ⇒ 預設;want 0 不取而仍記上限;minWant、timeoutMs 無效仍取預設(行為保持)
    //  SL05 .max 檔只採正整數, 其餘視為無紀錄;與現存最大槽號 + 1 取大
    const FNS = [['acquireSlots', acquireSlots], ['tryAcquireSlots', tryAcquireSlots]]
    const MARK = 'zzMARKzz'
    let withThrowingGetter = (key) => Object.defineProperty({}, key, { enumerable: true, get() { throw new Error(MARK) } })
    let thrownBy = (fn) => { try { fn() } catch (e) { return e } return null }

    it('SL01 want / max 給了而無效 ⇒ 拋固定訊息(不含給入值)且槽位夾未建;兩者皆無效時先報 want', () => {
        let bads = [NaN, '', MARK, 1.5, -1, true, Infinity, 1e20, { [MARK]: 1 }, Symbol(MARK)]
        for (let [name, fn] of FNS) {
            for (let [key, list, msg] of [['want', bads, 'invalid opt.want: must be a non-negative integer'], ['max', [...bads, 0], 'invalid opt.max: must be a positive integer']]) {
                for (let [i, bad] of list.entries()) {
                    let dir = path.join(t.dir, `sl01-${name}-${key}-${i}`)
                    let e = thrownBy(() => fn(dir, { [key]: bad, timeoutMs: 100 }))
                    assert.ok(e instanceof Error, `${name} ${key} 第 ${i} 值須拋錯`)
                    assert.strictEqual(e.message, msg, `${name} ${key} 第 ${i} 值`)
                    assert.ok(!fs.existsSync(dir), `${name} ${key} 第 ${i} 值:槽位夾未建`)
                }
                let dirG = path.join(t.dir, `sl01-${name}-${key}-getter`)
                assert.throws(() => fn(dirG, withThrowingGetter(key)), { message: msg }, `${name} ${key} 為拋錯之存取器`)
                assert.ok(!fs.existsSync(dirG))
            }
            assert.throws(() => fn(path.join(t.dir, `sl01-${name}-both`), { want: 'x', max: 'x' }), { message: 'invalid opt.want: must be a non-negative integer' })
        }
    })
    it('SL02 want / max 收數字字串並用轉換後之值;null = 未給(want 1、max 8)', () => {
        for (let [name, fn] of FNS) {
            let dir = path.join(t.dir, `sl02-${name}`)
            let h = fn(dir, { want: '2', max: ' 3 ' })
            assert.strictEqual(h.length, 2, name)
            assert.strictEqual(fs.readFileSync(path.join(dir, '.max'), 'utf8'), '3', name)
            releaseSlots(h)
            let dirN = path.join(t.dir, `sl02-${name}-null`)
            let hN = fn(dirN, { want: null, max: null })
            assert.strictEqual(hN.length, 1, name)
            assert.strictEqual(fs.readFileSync(path.join(dirN, '.max'), 'utf8'), '8', name)
            releaseSlots(hN)
        }
    })
    it('SL03 opt 給了而非一般物件(陣列、字串、數字、函數、Map、類別實例、繼承而得之物件)⇒ 拋錯且槽位夾未建', () => {
        class Opt { constructor() { this.want = 2 } }
        let bads = [[], 'x', 5, () => {}, new Map(), new Opt(), Object.create({ want: 2 })]
        for (let [name, fn] of FNS) {
            for (let [i, bad] of bads.entries()) {
                let dir = path.join(t.dir, `sl03-${name}-${i}`)
                assert.throws(() => fn(dir, bad), { message: 'invalid opt: must be a readable object' }, `${name} 第 ${i} 值`)
                assert.ok(!fs.existsSync(dir), `${name} 第 ${i} 值:槽位夾未建`)
            }
        }
    })
    it('SL04 opt 未給、null、空物件、無原型物件 ⇒ 取 1 格、上限記 8;want 0 / -0 不取而仍記上限;minWant、timeoutMs 無效仍取預設(行為保持)', () => {
        for (let [name, fn] of FNS) {
            for (let [i, opt] of [undefined, null, {}, Object.create(null)].entries()) {
                let dir = path.join(t.dir, `sl04-${name}-${i}`)
                let h = fn(dir, opt)
                assert.deepStrictEqual([h.length, fs.readFileSync(path.join(dir, '.max'), 'utf8')], [1, '8'], `${name} 第 ${i} 值`)
                releaseSlots(h)
            }
            for (let [i, want] of [0, -0].entries()) {
                let dir = path.join(t.dir, `sl04-${name}-zero-${i}`)
                assert.deepStrictEqual(fn(dir, { want, max: 5 }), [], name)
                assert.strictEqual(fs.readFileSync(path.join(dir, '.max'), 'utf8'), '5', name)
            }
        }
        let dirM = path.join(t.dir, 'sl04-minWant')
        let h = acquireSlots(dirM, { want: 2, max: 2, minWant: 'x', timeoutMs: 'x' })
        assert.strictEqual(h.length, 2, 'minWant、timeoutMs 無效 ⇒ 預設, 照常取得')
        releaseSlots(h)
    })
    it('SL05 .max 檔只採正整數(十進位寫法、頭尾空白與 BOM 可), 其餘視為無紀錄;與現存最大槽號 + 1 取大', () => {
        let dir = path.join(t.dir, 'sl05')
        fs.mkdirSync(dir)
        let cases = [
            ['3', 3], [' 5\n', 5], ['1e2', 100], ['\ufeff6', 6], ['1', 1],
            ['3.5', 8], ['0x10', 8], ['1e20', 8], ['12345678901234567890', 8],
            ['', 8], ['abc', 8], ['-1', 8], ['0', 8], ['Infinity', 8], ['3\n4', 8],
        ]
        for (let [text, want] of cases) {
            fs.writeFileSync(path.join(dir, '.max'), text)
            assert.strictEqual(maxOfDir(dir), want, JSON.stringify(text))
        }
        fs.writeFileSync(path.join(dir, '.max'), '3.5')
        fs.mkdirSync(path.join(dir, 's8'))
        assert.strictEqual(maxOfDir(dir), 9, '無紀錄而有 s8 ⇒ 9')
        fs.writeFileSync(path.join(dir, '.max'), '3')
        assert.strictEqual(maxOfDir(dir), 9, '紀錄 3 而有 s8 ⇒ 取大')
    })
    it('上限記錄(2026-09-25;某次回報):取槽記 .max, CLI 未帶 --max 時據之顯示與回收(s8 / s9 可見);無記錄時取現存最大槽號 + 1 與 8 之大者', async function () {
        this.timeout(30000)
        let dir = path.join(t.dir, 'm')
        assert.equal(maxOfDir(dir), 8, '目錄不存在 ⇒ 預設 8')
        let h = tryAcquireSlots(dir, { want: 10, max: 10 })
        assert.equal(h.length, 10)
        assert.equal(fs.readFileSync(path.join(dir, '.max'), 'utf8'), '10')
        assert.equal(maxOfDir(dir), 10)
        let cli = path.join(FD_PACK, 'src', 'core', 'slotsCli.mjs')
        let r = await run([cli, '--status', dir])
        assert.equal(r.code, 0, r.err)
        assert(/占用 10 \/ 10/.test(r.out) && /\bs9 pid/.test(r.out), r.out)
        releaseSlots(h)
        //無記錄:遺留之 s9(死行程)⇒ 上限推為 10, --reclaim 回收得到
        let dir2 = path.join(t.dir, 'm2')
        fs.mkdirSync(path.join(dir2, 's9'), { recursive: true })
        fs.writeFileSync(path.join(dir2, 's9', 'owner'), `999999 ${new Date(Date.now() - 60000).toISOString()}`)
        assert.equal(maxOfDir(dir2), 10)
        let r2 = await run([cli, '--reclaim', dir2])
        assert(/回收死槽 1 個/.test(r2.out), r2.out)
        assert(!fs.existsSync(path.join(dir2, 's9')))
        //明示 --max 優先
        let r3 = await run([cli, '--status', dir, '--max', '4'])
        assert(/\/ 4/.test(r3.out), r3.out)
    })
    it('SL06 命令列之逐字輸出:存活、已死、持有逾 6 小時、無 owner 之槽與輔助夾各一列;--reclaim 只去已死者;參數不合 ⇒ 離開碼 2 而無標準輸出(對照)', async function () {
        this.timeout(120000)
        let dir = path.join(t.dir, 'sl06'), cli = path.join(FD_PACK, 'src', 'core', 'slotsCli.mjs'), me = process.pid
        let put = (name, owner) => { fs.mkdirSync(path.join(dir, name), { recursive: true }); if (owner) { fs.writeFileSync(path.join(dir, name, 'owner'), owner) } }
        let at = new Date().toISOString(), old = new Date(Date.now() - 7 * 3600000).toISOString()
        put('s0', `${me} ${at} k0`); put('s1', `${me} ${old} k1`); put('s2', `999999 ${at} k2`); put('s3', `999999 ${old} k3`); put('s4')
        let later = new Date(Date.now() + 3600000)
        fs.utimesSync(path.join(dir, 's4'), later, later) //無 owner 者逾寬限即判死 ⇒ 時刻設於未來, 不隨本案之快慢而變
        let auxLive = `s0.tmp-${me}.a`, auxDead = ['s2.rel-999999.b', `s3.dead-999999.${'c'.repeat(40)}`]
        for (let n of [auxLive, ...auxDead]) { put(n) }
        let live = [`  s0 pid ${me} 存活 ${at}`, `  s1 pid ${me} 存活(持有逾 6 小時) ${old}`], bare = '  s4 pid null 已死 '
        let auxHead = (n, d) => `  輔助夾 ${n}(建槽暫存 / 釋放 / 回收之中途;名內 pid 已死者 ${d}, 取槽或 --reclaim 時刪):`
        //輔助夾之次序依檔案系統 ⇒ 末列拆成固定之前段與排序後之各名
        let linesOf = (out) => { let ls = out.split('\n'); let i = ls.findIndex((l) => l.startsWith('  輔助夾')); let [head, names] = ls[i].split('):'); return [...ls.slice(0, i), `${head}):`, names.split(' ').sort(), ...ls.slice(i + 1)] }
        let r = await run([cli, '--status', dir])
        assert.deepStrictEqual([r.code, r.err, ...linesOf(r.out)], [0, '', `槽位 ${dir}:占用 3 / 8(另有死槽 2, 取槽時自動回收;或加 --reclaim)`, ...live,
            `  s2 pid 999999 已死 ${at}`, `  s3 pid 999999 已死(持有逾 6 小時) ${old}`, bare, auxHead(3, 2), [auxLive, `${auxDead[0]}(已死)`, `${auxDead[1].slice(0, 40)}(已死)`].sort(), ''])
        let r2 = await run([cli, '--reclaim', dir, '--max', '1024'])
        assert.deepStrictEqual([r2.code, r2.err, ...linesOf(r2.out)], [0, '', '回收死槽 2 個', `槽位 ${dir}:占用 3 / 1024`, ...live, bare, auxHead(1, 0), [auxLive], ''])
        assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['s0', auxLive, 's1', 's4'].sort())
        let none = path.join(t.dir, 'sl06-none')
        assert.deepStrictEqual(await run([cli, '--status', none, '--max', '1']), { code: 0, out: `槽位 ${none}:占用 0 / 1\n`, err: '' })
        const USAGE = '用法:node w-recursi/src/core/slotsCli.mjs --status <dir> [--max N] | --reclaim <dir> [--max N](未帶 --max ⇒ 取槽時所記之上限 / 現存最大槽號 + 1 / 8 之大者)'
        let tail = '(未執行任何動作;完整用法:node w-recursi/src/core/slotsCli.mjs --help)\n'
        let either = `須 --status <dir> 或 --reclaim <dir> 之一(未執行任何動作)\n${USAGE}\n`
        for (let [args, err] of [[[], either], [['--status', dir, '--reclaim', dir], either], [['--status', dir, '--max', '0'], `--max 須 ≥ 1${tail}`], [['--status', dir, '--max', '1025'], `--max 須 ≤ 1024${tail}`]]) {
            assert.deepStrictEqual(await run([cli, ...args]), { code: 2, out: '', err }, args.join(' '))
        }
        let h = await run([cli, '--help'])
        assert.deepStrictEqual([h.code, h.err, h.out.split('\n').includes(USAGE)], [0, '', true], h.out)
    })
    it('跨程序:3 子程序各要 3 槽、max 4 → 任一時刻總持有 ≤ 4, 且每個都拿到 ≥ 1', async function () {
        this.timeout(60000)
        let dir = path.join(t.dir, 'd')
        let log = path.join(t.dir, 'd.log')
        let rs = await Promise.all([1, 2, 3].map(() => run([path.join(FD_TEST, 'tools', 'slotChild.mjs'), dir, '4', '3', '500', log])))
        assert.deepEqual(rs.map((r) => r.code), [0, 0, 0], rs.map((r) => r.err).join('\n'))
        let rows = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => { let [pid, t0, t1, n] = l.split(' ').map(Number); return { pid, t0, t1, n } })
        assert.equal(rows.length, 3)
        for (let r of rows) { assert(r.n >= 1 && r.n <= 3, `held ${r.n}`) }
        //掃描線:同一時刻持有總數 ≤ 4(同時刻先釋放後取得)
        let ev = []
        for (let r of rows) { ev.push([r.t0, +r.n]); ev.push([r.t1, -r.n]) }
        ev.sort((a, b) => a[0] - b[0] || a[1] - b[1])
        let cur = 0, peak = 0
        for (let [, d] of ev) { cur += d; peak = Math.max(peak, cur) }
        assert(peak <= 4, `peak ${peak}`)
        assert.equal(slotsInUse(dir, { max: 4 }), 0)
    })
})
