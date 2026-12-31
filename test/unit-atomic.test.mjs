import assert from 'assert'
import fs from 'fs'
import path from 'path'
import util from 'util'
import zlib from 'zlib'
import { spawn, spawnSync } from 'child_process'
import { pathToFileURL } from 'url'
import { readJsonl, writeJsonl, writeJson, readJson, writeFileAtomic, atomicStats } from '../src/core/jsonl.mjs'
import * as J from '../src/core/jsonl.mjs'
import { makeTmp, FD_TEST, FD_PACK } from './tools/tmpdir.mjs'


let run = (args) => new Promise((resolve) => { let p = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }); let out = '', err = ''; p.stdout.on('data', (d) => { out += d }); p.stderr.on('data', (d) => { err += d }); p.on('exit', (code) => resolve({ code, out, err })) })
let tmpLeft = (dir) => fs.readdirSync(dir).filter((f) => f.endsWith('.tmp'))

describe('core/jsonl:原子寫檔(2026-09-24;某次實測重現之鎖外讀競態)', function () {
    let t
    before(() => { t = makeTmp('atomic') })
    after(() => { t.cleanup() })

    it('writeJsonl / writeJson / writeFileAtomic(Buffer):內容完整、可覆寫、不留暫存檔', () => {
        let fpL = path.join(t.dir, 'a.jsonl'), fpJ = path.join(t.dir, 'b.json'), fpG = path.join(t.dir, 'c.json.gz')
        writeJsonl(fpL, [{ a: 1 }, { a: 2 }])
        writeJsonl(fpL, [{ a: 3 }])
        assert.deepEqual(readJsonl(fpL), [{ a: 3 }])
        writeJsonl(fpL, [])
        assert.deepEqual(readJsonl(fpL), [])
        writeJson(fpJ, { k: 'v' })
        assert.deepEqual(readJson(fpJ), { k: 'v' })
        writeFileAtomic(fpG, zlib.gzipSync(Buffer.from(JSON.stringify({ id: 'n1' }), 'utf8')))
        assert.deepEqual(JSON.parse(zlib.gunzipSync(fs.readFileSync(fpG)).toString('utf8')), { id: 'n1' })
        assert.deepEqual(tmpLeft(t.dir), [])
    })

    it('他程序反覆整檔改寫時, 鎖外讀者不讀到截斷或空檔(0 解析錯、列數恆完整)', async function () {
        this.timeout(90000)
        let fp = path.join(t.dir, 'race.jsonl'), nRows = 300
        writeJsonl(fp, Array.from({ length: nRows }, (_, i) => ({ i, round: 0, pad: 'x'.repeat(200) })))
        //寫者子程序反覆整檔改寫, 讀者同時反覆讀;以事件同步決定何時停(讀者讀到第 MIN_ROUNDS 輪且讀滿 MIN_READS 次 ⇒ 建停止檔), 不以固定時長:
        //  原以固定 4 秒(不足再 8 秒)換取「寫入 > 20 輪」, 排程降級之子程序只寫 16 輪即紅(2026-10-02)⇒ 慢機只是跑久而非紅;MAX_MS 只是懸置之上限
        const MIN_ROUNDS = 50, MIN_READS = 200, MAX_MS = 60000
        let fpStop = path.join(t.dir, 'race.stop')
        let child = run([path.join(FD_TEST, 'tools', 'atomicWriterChild.mjs'), fp, String(nRows), fpStop, String(MAX_MS)])
        let reads = 0, seen = 0, parseErrors = 0, short = 0, sample = null, ended = false
        child.then(() => { ended = true })
        let t0 = Date.now()
        while (!ended && (seen < MIN_ROUNDS || reads < MIN_READS) && Date.now() - t0 < MAX_MS) {
            try { let rows = readJsonl(fp); reads++; if (rows.length !== nRows) { short++ } else { seen = rows[0].round } }
            catch (e) { parseErrors++; if (!sample) { sample = String(e.message).slice(0, 120) } }
            await new Promise((r) => setImmediate(r))
        }
        fs.writeFileSync(fpStop, '')
        let r = await child
        assert.equal(r.code, 0, r.err)
        let st = JSON.parse(r.out.trim().split(/\r?\n/).pop())
        //寫者之統計(writes / retries / giveUps)附於失敗訊息, 供判讀(2026-11-14;第 429 項:原退回直寫之次數無從得知)
        assert.equal(parseErrors, 0, `解析錯 ${parseErrors} / ${reads}:${sample}(寫者 ${JSON.stringify(st)})`)
        assert.equal(short, 0, `列數不足 ${short} / ${reads}(寫者 ${JSON.stringify(st)})`)
        //試驗夠強(讀者看過寫者推進至少 MIN_ROUNDS 輪)
        assert(seen >= MIN_ROUNDS && reads >= MIN_READS, `試驗未達強度:讀到第 ${seen} 輪、讀 ${reads} 次(寫者 ${JSON.stringify(st)})`)
        assert.deepEqual(tmpLeft(t.dir), [])
    })
    //第 429 項(2026-11-14):改名(rename 覆蓋)持續失敗時不退回非原子之直接覆寫
    //  原:Windows 上目標檔被讀者持有 ⇒ rename 回 EPERM, 遞增重試約 2 秒用盡即 writeFileSync(目標)= 截斷再寫 ⇒ 高負載下鎖外讀者讀到截斷檔(列數不足 21 / 1322)
    //  AT10 / AT11 以真實之占用(本程序以 'r' 開啟目標檔;Windows 之 rename 因此回 EPERM, 直接覆寫則成功 —— 2026-11-14 實測)重現觸發條件;非 Windows 無此占用語意 ⇒ 略過
    //  同步一律以觀察回調之事件(opt.onTrace:retry / renamed / giveUp), 不以延時;「直接覆寫」以攔截 fs.writeFileSync 之目標路徑判定
    let spyDirect = (fp) => {
        let calls = [], orig = fs.writeFileSync
        fs.writeFileSync = function (f, ...rest) { if (typeof f === 'string' && path.resolve(f) === path.resolve(fp)) { calls.push(f) } return orig.call(this, f, ...rest) }
        return { calls, restore: () => { fs.writeFileSync = orig } }
    }
    it('AT10 目標被持有而改名持續失敗 ⇒ 拋 ERSI_ATOMIC_RENAME、目標維持原內容、從未直接覆寫目標、不留暫存檔(第 429 項)', function () {
        if (process.platform !== 'win32') { this.skip() }
        let fd = path.join(t.dir, 'at10'), fp = path.join(fd, 'held.json')
        fs.mkdirSync(fd)
        fs.writeFileSync(fp, '{"v":"old"}')
        let h = fs.openSync(fp, 'r'), ev = [], err = null, spy = spyDirect(fp)
        try { writeFileAtomic(fp, '{"v":"new"}', { retryMs: 200, onTrace: (e) => { ev.push(e) } }) }
        catch (e) { err = e }
        finally { spy.restore(); fs.closeSync(h) }
        //規格:重試用盡 ⇒ 拋錯交呼叫端(不退回非原子之直接覆寫);讀者只見舊檔或新檔之完整內容 ⇒ 此時須仍為舊檔
        assert.equal(err && err.code, 'ERSI_ATOMIC_RENAME', `應拋 ERSI_ATOMIC_RENAME(實得 ${err ? err.code : '未拋錯'})`)
        assert.deepEqual(spy.calls, [], '不得以 writeFileSync 直接覆寫目標檔(非原子)')
        assert.equal(fs.readFileSync(fp, 'utf8'), '{"v":"old"}', '目標檔維持原內容')
        assert.deepEqual(tmpLeft(fd), [], '不留暫存檔')
        //事件:最後為 giveUp(錯誤碼為占用之 EPERM、attempts = 事件數), 其前皆為 EPERM 之 retry(次數隨負載而變, 不斷言)
        let last = ev[ev.length - 1]
        assert.ok(last && last.type === 'giveUp' && last.code === 'EPERM' && last.attempts === ev.length, JSON.stringify(ev))
        assert.ok(ev.slice(0, -1).every((e, i) => e.type === 'retry' && e.code === 'EPERM' && e.attempt === i + 1), JSON.stringify(ev))
        assert.ok(Object.isFrozen(last), '事件為凍結物件')
    })
    it('AT11 目標被持有、於第 3 次重試之事件中釋放 ⇒ 下一次改名成功、內容為新、從未直接覆寫目標(事件同步)', function () {
        if (process.platform !== 'win32') { this.skip() }
        let fd = path.join(t.dir, 'at11'), fp = path.join(fd, 'held.json')
        fs.mkdirSync(fd)
        fs.writeFileSync(fp, '{"v":"old"}')
        let h = fs.openSync(fp, 'r'), closed = false, ev = [], spy = spyDirect(fp)
        try {
            writeFileAtomic(fp, '{"v":"new"}', { onTrace: (e) => { ev.push(e); if (e.type === 'retry' && e.attempt === 3 && !closed) { fs.closeSync(h); closed = true } } })
        }
        finally { spy.restore(); if (!closed) { fs.closeSync(h) } }
        assert.deepEqual(spy.calls, [], '不得以 writeFileSync 直接覆寫目標檔(非原子)')
        assert.equal(fs.readFileSync(fp, 'utf8'), '{"v":"new"}')
        assert.deepEqual(ev.slice(0, 3).map((e) => [e.type, e.attempt, e.code]), [['retry', 1, 'EPERM'], ['retry', 2, 'EPERM'], ['retry', 3, 'EPERM']], JSON.stringify(ev))
        let last = ev[ev.length - 1]
        assert.ok(last.type === 'renamed' && last.attempts === ev.length && last.attempts >= 4, JSON.stringify(ev))
        assert.deepEqual(tmpLeft(fd), [])
    })
    it('AT12 改名之暫時性失敗(注入):觀察回調五種(未傳 / 紀錄器 / 拋錯 / 回 rejection / 非函數)結果相同;retryMs 非預期之值改用預設、0 ⇒ 首敗即拋;非暫時性錯誤原樣拋出不重試;寫暫存檔中途失敗不留半寫暫存檔;暫存檔刪不掉 ⇒ tmpLeft', async () => {
        let fd = path.join(t.dir, 'at12')
        fs.mkdirSync(fd)
        //注入:對 fd 下之改名, 前 k 次拋暫時性錯誤(EPERM / EACCES / EBUSY 輪替)或指定之錯誤碼
        let inject = (k, code = null) => {
            let orig = fs.renameSync, n = 0, codes = ['EPERM', 'EACCES', 'EBUSY']
            fs.renameSync = function (a, b) { if (String(b).startsWith(fd) && n < k) { n++; throw Object.assign(new Error(`${code || codes[(n - 1) % 3]}: injected`), { code: code || codes[(n - 1) % 3] }) } return orig.call(this, a, b) }
            return { restore: () => { fs.renameSync = orig }, n: () => n }
        }
        let unhandled = []
        let onUnhandled = (e) => { unhandled.push(String(e)) }
        process.on('unhandledRejection', onUnhandled)
        try {
            let recorded = []
            let variants = [undefined, (e) => { recorded.push(e) }, () => { throw new Error('cb 拋錯') }, () => Promise.reject(new Error('cb rejection')), 'not-a-function']
            for (let [i, cb] of variants.entries()) {
                let fp = path.join(fd, `v${i}.json`)
                fs.writeFileSync(fp, 'old')
                let r0 = { ...atomicStats }, inj = inject(2)
                try { writeFileAtomic(fp, `new${i}`, cb === undefined ? undefined : { onTrace: cb }) }
                finally { inj.restore() }
                assert.equal(fs.readFileSync(fp, 'utf8'), `new${i}`, `variant ${i}`)
                assert.deepEqual([inj.n(), atomicStats.retries - r0.retries, atomicStats.giveUps - r0.giveUps], [2, 2, 0], `variant ${i}`)
            }
            //紀錄器收到之事件:2 次暫時性失敗(碼依注入之序)後改名成功;事件凍結、type 外無名為 type 之欄
            assert.deepStrictEqual(recorded.map((e) => [e.type, e.attempt || e.attempts, e.code || null]), [['retry', 1, 'EPERM'], ['retry', 2, 'EACCES'], ['renamed', 3, null]])
            assert.ok(recorded.every((e) => Object.isFrozen(e)) && recorded.filter((e) => e.type === 'retry').every((e) => Number.isInteger(e.waitMs) && e.waitMs >= 1))
            await new Promise((r) => setImmediate(r))
            assert.deepEqual(unhandled, [], '回調之 rejection 不成為未處理之 rejection')
            //retryMs:非預期之值(字串、負數、NaN、null)⇒ 改用預設(仍重試而成功);0 ⇒ 首次失敗即拋(目標不變)
            for (let bad of ['x', -1, NaN, null]) {
                let fp = path.join(fd, 'rm.json'), inj = inject(2)
                try { writeFileAtomic(fp, String(bad), { retryMs: bad }) }
                finally { inj.restore() }
                assert.equal(fs.readFileSync(fp, 'utf8'), String(bad))
            }
            let fp0 = path.join(fd, 'zero.json'), ev = [], inj0 = inject(1)
            fs.writeFileSync(fp0, 'old')
            try { assert.throws(() => writeFileAtomic(fp0, 'new', { retryMs: 0, onTrace: (e) => ev.push(e) }), (e) => e.code === 'ERSI_ATOMIC_RENAME') }
            finally { inj0.restore() }
            assert.deepEqual([fs.readFileSync(fp0, 'utf8'), ev.map((e) => e.type)], ['old', ['giveUp']])
            //非暫時性(如 EXDEV)⇒ 原錯拋出、不重試、不留暫存檔
            let fpX = path.join(fd, 'x.json'), evX = [], injX = inject(1, 'EXDEV')
            fs.writeFileSync(fpX, 'old')
            try { assert.throws(() => writeFileAtomic(fpX, 'new', { onTrace: (e) => evX.push(e) }), (e) => e.code === 'EXDEV') }
            finally { injX.restore() }
            assert.deepEqual([fs.readFileSync(fpX, 'utf8'), evX], ['old', []])
            //寫暫存檔中途失敗(注入:寫一半後拋 ENOSPC)⇒ 原錯拋出、目標不變、半寫之暫存檔已刪
            let fpW = path.join(fd, 'w.json'), origW = fs.writeFileSync
            origW(fpW, 'old')
            fs.writeFileSync = function (f, d, ...rest) { if (String(f).startsWith(path.join(fd, '.w.json.')) && String(f).endsWith('.tmp')) { origW.call(this, f, String(d).slice(0, 1), ...rest); throw Object.assign(new Error('ENOSPC: injected'), { code: 'ENOSPC' }) } return origW.call(this, f, d, ...rest) }
            try { assert.throws(() => writeFileAtomic(fpW, 'new-content'), (e) => e.code === 'ENOSPC') }
            finally { fs.writeFileSync = origW }
            assert.equal(fs.readFileSync(fpW, 'utf8'), 'old')
            assert.deepEqual(tmpLeft(fd), [])
            //暫存檔刪不掉(注入:rmSync 對暫存檔恆拋 EPERM)⇒ 不靜默:錯誤帶 tmpLeft = 殘留之路徑(外審 terra #14)
            let fpR = path.join(fd, 'r.json'), origRm = fs.rmSync, injR = inject(1, 'EXDEV'), errR = null
            fs.writeFileSync(fpR, 'old')
            fs.rmSync = function (p, ...rest) { if (String(p).startsWith(path.join(fd, '.r.json.'))) { throw Object.assign(new Error('EPERM: injected rm'), { code: 'EPERM' }) } return origRm.call(this, p, ...rest) }
            try { writeFileAtomic(fpR, 'new') } catch (e) { errR = e } finally { fs.rmSync = origRm; injR.restore() }
            assert.ok(errR && errR.code === 'EXDEV' && typeof errR.tmpLeft === 'string' && fs.existsSync(errR.tmpLeft), String(errR))
            fs.rmSync(errR.tmpLeft)
            assert.deepEqual(tmpLeft(fd), [])
        }
        finally { process.off('unhandledRejection', onUnhandled) }
    })
    it('readJsonl:最後一列為追加中之半列 ⇒ 略過;中間列損壞 ⇒ 拋錯(2026-09-26)', () => {
        let fp = path.join(t.dir, 'partial.jsonl')
        fs.writeFileSync(fp, '{"a":1}\n{"a":2}\n{"a":')
        assert.deepEqual(readJsonl(fp), [{ a: 1 }, { a: 2 }])
        fs.writeFileSync(fp, '{"a":1}\n{"a":\n{"a":3}\n')
        assert.throws(() => readJsonl(fp), /第 2 列非 JSON/)
    })
    it('readJsonl opt.skipBad(2026-09-29):中間壞列略過、onBad 收列號、真實呼叫端之 stderr 恰一行警示;預設行為不變', () => {
        let fp = path.join(t.dir, 'skip.jsonl')
        fs.writeFileSync(fp, '{"a":1}\n{"a":\n{"a":3}\nxx\n{"a":5}\n{"a":')
        assert.throws(() => readJsonl(fp), /第 2 列非 JSON/, '預設:中間壞列仍拋錯')
        assert.throws(() => readJsonl(fp, {}), /第 2 列非 JSON/)
        let got = []
        assert.deepEqual(readJsonl(fp, { skipBad: true, onBad: (ls) => got.push(...ls) }), [{ a: 1 }, { a: 3 }, { a: 5 }])
        assert.deepEqual(got, [2, 4], '中間壞列之列號(末列之半列不計)')
        assert.deepEqual(readJsonl(path.join(t.dir, 'nope.jsonl'), { skipBad: true }), [])
        //真實呼叫端:子程序以 skipBad 讀之 ⇒ stdout 為好列、stderr 恰一行警示(含壞列數與列號)
        let code = `import { readJsonl } from ${JSON.stringify(pathToFileURL(path.join(FD_PACK, 'src', 'core', 'jsonl.mjs')).href)}; console.log(JSON.stringify(readJsonl(${JSON.stringify(fp)}, { skipBad: true })))`
        let r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', windowsHide: true })
        assert.equal(r.status, 0, r.stderr)
        assert.deepEqual(JSON.parse(r.stdout.trim()), [{ a: 1 }, { a: 3 }, { a: 5 }])
        let lines = r.stderr.split(/\r?\n/).filter(Boolean)
        assert.equal(lines.length, 1, r.stderr)
        assert(lines[0].includes('略過非 JSON 之中間列 2 列') && lines[0].includes('第 2、4 列'), lines[0])
    })
    //檔尾缺換行之附寫(2026-12-24;規則帳本 REC-02):前次追加中斷之半列, 或外部寫入而缺換行之完整列 —— 直接附寫會與第一筆新列黏成一列而兩者皆失
    //  以命名空間取用新匯出:修前版無此匯出者只有該案失敗
    let rowsOf = (n) => [{ n: `${n}a` }, { n: `${n}b` }]
    it('AT13 readJsonl 遇中間壞列 ⇒ 訊息全等「<檔> 第 N 列非 JSON」, 不含該列內容', () => {
        const MARK = 'zzMARKzz'
        let fp = path.join(t.dir, 'at13.jsonl')
        fs.writeFileSync(fp, `{"a":1}\n${MARK}\n{"a":3}\n`)
        assert.throws(() => readJsonl(fp), { message: `${fp} 第 2 列非 JSON` })
    })
    it('AT14 appendJsonl 於檔尾缺換行(完整列、半列、切在中文字中間)⇒ 先補換行:原有好列與新列全在', () => {
        let half = Buffer.from('{"a":1}\n{"t":"中', 'utf8')
        let cases = [
            ['完整列', '{"a":1}\n{"a":2}', [{ a: 1 }, { a: 2 }], 0],
            ['單一完整列', '{"a":1}', [{ a: 1 }], 0],
            ['半列', '{"a":1}\n{"a":', [{ a: 1 }], 1],
            ['中文字切半', half.subarray(0, half.length - 1), [{ a: 1 }], 1],
        ]
        for (let [i, [name, text, good, nBad]] of cases.entries()) {
            let fp = path.join(t.dir, `at14_${i}.jsonl`)
            fs.writeFileSync(fp, text)
            for (let r of rowsOf(i)) { J.appendJsonl(fp, r) }
            let bad = []
            assert.deepStrictEqual(readJsonl(fp, { skipBad: true, onBad: (ls) => bad.push(...ls) }), [...good, ...rowsOf(i)], name)
            assert.strictEqual(bad.length, nBad, `${name}:殘列自成一列`)
            //附寫只補一個換行:原有位元組不變
            let buf = fs.readFileSync(fp)
            assert.ok(buf.subarray(0, Buffer.byteLength(text)).equals(Buffer.from(text)), `${name}:原有內容不變`)
            assert.strictEqual(buf.subarray(Buffer.byteLength(text)).toString('utf8'), `\n${rowsOf(i).map((r) => JSON.stringify(r)).join('\n')}\n`, name)
            if (nBad) { assert.throws(() => readJsonl(fp), { message: `${fp} 第 2 列非 JSON` }, `${name}:嚴格讀者報該列`) }
        }
    })
    it('AT15 appendJsonl 於正常檔、空檔、無檔、CRLF 檔 ⇒ 位元組為原內容 + 新列, 不多空行(行為保持)', () => {
        for (let [i, [name, text]] of [['正常', '{"a":1}\n'], ['空檔', ''], ['無檔', null], ['CRLF', '{"a":1}\r\n{"a":2}\r\n']].entries()) {
            let fp = path.join(t.dir, `at15_${i}.jsonl`)
            if (text !== null) { fs.writeFileSync(fp, text) }
            for (let r of rowsOf(i)) { J.appendJsonl(fp, r) }
            assert.strictEqual(fs.readFileSync(fp, 'utf8'), `${text ?? ''}${rowsOf(i).map((r) => JSON.stringify(r)).join('\n')}\n`, name)
        }
    })
    it('AT16 appendLine / dropTornTail:開不起檔(非檔案不存在)⇒ appendLine 拋固定訊息帶原 code、dropTornTail 拋原錯, 皆不寫;dropTornTail 之回傳與截斷位置;不留開啟之檔', () => {
        //檔存在而開不起來(注入:對該檔之 openSync 拋 EPERM)⇒ 不當成「不缺換行」而附寫
        let fp = path.join(t.dir, 'at16.jsonl')
        fs.writeFileSync(fp, '{"a":1}\n{"a":')
        let orig = fs.openSync
        let inject = (flag, f) => {
            fs.openSync = function (p, ...rest) { if (String(p) === fp && rest[0] === flag) { throw Object.assign(new Error('EPERM: injected'), { code: 'EPERM' }) } return orig.call(this, p, ...rest) }
            try { f() }
            finally { fs.openSync = orig }
        }
        inject('a+', () => assert.throws(() => J.appendLine(fp, '{}'), { message: 'appendLine: can not append line', code: 'EPERM' }))
        inject('r', () => assert.throws(() => J.dropTornTail(fp), { message: 'EPERM: injected', code: 'EPERM' }))
        assert.strictEqual(fs.readFileSync(fp, 'utf8'), '{"a":1}\n{"a":')
        //截斷位置以位元組計(前列含中文)
        let fpT = path.join(t.dir, 'at16t.jsonl')
        for (let [text, cut, after] of [
            ['{"t":"中文"}\n{"t":"半', true, '{"t":"中文"}\n'], ['{"t":"中文"}\n{"t":1}', false, '{"t":"中文"}\n{"t":1}'],
            ['{"t":', true, ''], ['{"t":1}\n', false, '{"t":1}\n'], ['', false, ''], ['{"t":1}\n\n{"t"', true, '{"t":1}\n\n'],
        ]) {
            fs.writeFileSync(fpT, text)
            assert.strictEqual(J.dropTornTail(fpT), cut, JSON.stringify(text))
            assert.strictEqual(fs.readFileSync(fpT, 'utf8'), after, JSON.stringify(text))
        }
        assert.strictEqual(J.dropTornTail(path.join(t.dir, 'at16-none.jsonl')), false)
        assert.ok(!fs.existsSync(path.join(t.dir, 'at16-none.jsonl')), '無檔 ⇒ 不建')
        //檔尾之檢查用畢即關檔
        let opened = [], closed = [], oC = fs.closeSync
        fs.openSync = function (...a) { let fd = orig.apply(this, a); opened.push(fd); return fd }
        fs.closeSync = function (fd) { closed.push(fd); return oC.call(this, fd) }
        try { J.appendLine(fpT, '{}') }
        finally { fs.openSync = orig; fs.closeSync = oC }
        assert.ok(opened.length > 0 && opened.every((fd) => closed.includes(fd)), JSON.stringify([opened, closed]))
    })
    //規則帳本 REC-02:只含空白之列視同空行;檔首之 BOM 不屬內容而不改寫原檔;內容毀損之訊息固定而不含內容
    const B = '\ufeff'
    it('AT17 檔尾只有空白或 Tab(缺換行)⇒ 附寫後仍可讀, 不成壞列;中間之空白列同空行, 列號以其餘之列計', () => {
        for (let [i, tail] of [' ', '    ', '\t', ' \t ', '\r\n  ', '\n\t\n '].entries()) {
            let fp = path.join(t.dir, `at17_${i}.jsonl`)
            fs.writeFileSync(fp, `{"a":1}\n${tail}`)
            assert.deepStrictEqual(readJsonl(fp), [{ a: 1 }], JSON.stringify(tail))
            for (let r of rowsOf(i)) {
                J.appendJsonl(fp, r)
            }
            let bad = []
            assert.deepStrictEqual(readJsonl(fp), [{ a: 1 }, ...rowsOf(i)], `${JSON.stringify(tail)}:嚴格讀者可讀`)
            assert.deepStrictEqual(readJsonl(fp, { skipBad: true, onBad: (ls) => bad.push(...ls) }), [{ a: 1 }, ...rowsOf(i)])
            assert.deepStrictEqual(bad, [], '不計為壞列')
        }
        let fp = path.join(t.dir, 'at17.jsonl')
        fs.writeFileSync(fp, '{"a":1}\n  \n\n{"a":\n{"a":2}\n')
        assert.throws(() => readJsonl(fp), { message: `${fp} 第 2 列非 JSON` }, '真損壞之中間列仍拋錯')
        fs.writeFileSync(fp, ' \n\t\n')
        assert.deepStrictEqual(readJsonl(fp), [])
    })
    it('AT18 readJsonl 於檔首有 BOM 者:單列(缺換行)、多列、只有 BOM 皆可讀而原檔不變;只去一個, 檔中之 BOM 不去', () => {
        let fp = path.join(t.dir, 'at18.jsonl')
        for (let [text, want] of [
            [`${B}{"a":1}`, [{ a: 1 }]], [`${B}{"a":1}\n`, [{ a: 1 }]], [`${B}{"a":1}\r\n{"a":2}\r\n`, [{ a: 1 }, { a: 2 }]],
            [`${B}{"a":1}\n{"a":`, [{ a: 1 }]], [B, []], [`${B}\n{"a":2}\n`, [{ a: 2 }]],
        ]) {
            fs.writeFileSync(fp, text)
            assert.deepStrictEqual(readJsonl(fp), want, JSON.stringify(text))
            assert.strictEqual(fs.readFileSync(fp, 'utf8'), text, '原檔不變')
        }
        for (let [text, n] of [[`${B}${B}{"a":1}\n{"a":2}\n`, 1], [`{"a":1}\n${B}{"a":2}\n{"a":3}\n`, 2]]) {
            fs.writeFileSync(fp, text)
            assert.throws(() => readJsonl(fp), { message: `${fp} 第 ${n} 列非 JSON` }, JSON.stringify(text))
        }
    })
    it('AT19 dropTornTail 於檔首有 BOM 者:單一完整列不截;半列截去而 BOM 保留, 其後附寫可讀;只有空白之尾段截去', () => {
        let fp = path.join(t.dir, 'at19.jsonl')
        for (let [text, cut, after] of [
            [`${B}{"t":"甲"}`, false, `${B}{"t":"甲"}`], [`${B}{"t":"甲"}\n`, false, `${B}{"t":"甲"}\n`], [`${B}{"t":"甲"}\n{"t":1}`, false, `${B}{"t":"甲"}\n{"t":1}`],
            [`${B}{"t":"甲`, true, B], [`${B}{"t":"甲"}\n{"t"`, true, `${B}{"t":"甲"}\n`], [B, false, B],
            [`{"t":1}\n${B}{"t":2}`, true, '{"t":1}\n'], ['{"t":1}\n \t', true, '{"t":1}\n'], ['  ', true, ''],
        ]) {
            fs.writeFileSync(fp, text)
            assert.strictEqual(J.dropTornTail(fp), cut, JSON.stringify(text))
            assert.strictEqual(fs.readFileSync(fp, 'utf8'), after, JSON.stringify(text))
            let rows = readJsonl(fp)
            J.appendJsonl(fp, { z: 1 })
            assert.deepStrictEqual(readJsonl(fp), [...rows, { z: 1 }], `${JSON.stringify(text)}:其後附寫可讀`)
        }
    })
    it('AT20 readJson 之內容毀損 ⇒ 訊息全等「<檔> 非 JSON」而不帶原訊息與 cause;帶 BOM 者可讀;系統錯誤拋出原錯;檔不存在回預設值', () => {
        const MARK = 'zzMARKzz'
        let fp = path.join(t.dir, 'at20.json')
        for (let text of [`{"k": ${MARK}`, MARK, '', '  ', `${B}${B}{}`]) {
            fs.writeFileSync(fp, text)
            assert.throws(() => readJson(fp), (e) => {
                assert.strictEqual(e.message, `${fp} 非 JSON`, JSON.stringify(text))
                assert.ok(!Object.hasOwn(e, 'cause'), '不帶 cause')
                assert.ok(!util.inspect(e).includes(MARK), '印出之錯誤不含檔案內容')
                return true
            })
        }
        fs.writeFileSync(fp, `${B}{"k":"v"}`)
        assert.deepStrictEqual(readJson(fp), { k: 'v' })
        assert.strictEqual(fs.readFileSync(fp, 'utf8'), `${B}{"k":"v"}`, '原檔不變')
        assert.strictEqual(readJson(path.join(t.dir, 'at20-none.json'), 'dflt'), 'dflt')
        //資料夾、讀取時被占用 ⇒ 原錯(code 照帶)
        assert.throws(() => readJson(t.dir), (e) => e.code === 'EISDIR')
        let orig = fs.readFileSync
        let busy = Object.assign(new Error('EBUSY: injected'), { code: 'EBUSY' })
        fs.readFileSync = function (p, ...rest) {
            if (p === fp) {
                throw busy
            }
            return orig.call(this, p, ...rest)
        }
        try {
            assert.throws(() => readJson(fp), (e) => e === busy)
        }
        finally {
            fs.readFileSync = orig
        }
    })

    //appendLine 之契約(規則帳本 REC-02;wsemi fsAppendLine):可寫者之結果、拒收者不寫、錯誤只帶固定訊息與系統錯誤碼;一格一案, 使改前各格之紅各自可見
    let seqFp = 0
    let newFp = (...parts) => path.join(t.dir, `at21_${++seqFp}`, ...parts)
    let putFp = (text, name = 'zzFILEzz.jsonl') => {
        let fp = newFp(name)
        fs.mkdirSync(path.dirname(fp), { recursive: true })
        fs.writeFileSync(fp, text)
        return fp
    }
    //錯誤:訊息全等、code 全等(不帶者無此鍵)、不帶 path 與 cause、印出者不含檔名
    //系統錯誤只帶 code;輸入無效者不帶 code 而帶 reason(= 訊息去掉函數名之固定說明)
    let refused = (f, message, code) => {
        let reason = (/^appendLine: (invalid [^]*)$/.exec(message) || [])[1]
        assert.throws(f, (e) => {
            assert.ok(e instanceof Error)
            assert.strictEqual(e.message, message)
            assert.deepStrictEqual(Object.keys(e), code !== undefined ? ['code'] : reason !== undefined ? ['reason'] : [], '只帶系統錯誤碼或無效之說明')
            assert.strictEqual(e.code, code)
            assert.strictEqual(e.reason, reason)
            assert.ok(!('path' in e) && !('cause' in e))
            assert.ok(!util.inspect(e).includes('zzFILEzz'), util.inspect(e))
            return true
        })
    }
    it('AT21 appendLine(對照):回傳 undefined;檔尾缺換行先補一個;CRLF 檔之既有位元組不變', () => {
        for (let [text, want] of [['a\n', 'a\nx\n'], ['a', 'a\nx\n'], ['a\r\nb', 'a\r\nb\nx\n'], ['a\r\n', 'a\r\nx\n'], ['', 'x\n']]) {
            let fp = putFp(text)
            assert.strictEqual(J.appendLine(fp, 'x'), undefined)
            assert.strictEqual(fs.readFileSync(fp, 'utf8'), want, JSON.stringify(text))
        }
    })
    it('AT22 appendLine:上層資料夾(兩層)不存在 ⇒ 自動建立而寫入', () => {
        let fp = newFp('a', 'b', 'c.jsonl')
        J.appendLine(fp, 'x')
        assert.strictEqual(fs.readFileSync(fp, 'utf8'), 'x\n')
    })
    it('AT23 appendLine:text 為字串陣列 ⇒ 每個元素一列', () => {
        let fp = putFp('a')
        J.appendLine(fp, ['x', 'y'])
        assert.strictEqual(fs.readFileSync(fp, 'utf8'), 'a\nx\ny\n')
    })
    const MSG_EOL = 'appendLine: invalid text: must not contain a CR or LF character'
    const MSG_TEXT = 'appendLine: invalid text: must be a non-empty string or a non-empty array of non-empty strings'
    for (let [name, v, msg] of [
        ['含 LF', 'a\nb', MSG_EOL], ['含 CR', 'a\rb', MSG_EOL], ['含 CRLF', 'a\r\nb', MSG_EOL], ['尾端帶 LF', 'a\n', MSG_EOL],
        ['空字串', '', MSG_TEXT], ['數字', 5, MSG_TEXT], ['undefined', undefined, MSG_TEXT], ['null', null, MSG_TEXT], ['空陣列', [], MSG_TEXT],
        ['陣列之第 2 項含 LF', ['a', 'b\nc'], 'appendLine: invalid text[1]: must not contain a CR or LF character'],
    ]) {
        it(`AT24 appendLine:text 為${name} ⇒ 拋固定訊息(無 code);既有檔不變、無檔者不建立亦不建上層資料夾`, () => {
            let fp = putFp('a\nhalf'), fpNone = newFp('zzFILEzz.jsonl')
            refused(() => J.appendLine(fp, v), msg)
            assert.strictEqual(fs.readFileSync(fp, 'utf8'), 'a\nhalf')
            refused(() => J.appendLine(fpNone, v), msg)
            assert.ok(!fs.existsSync(path.dirname(fpNone)))
        })
    }
    it('AT25 appendJsonl(fp, undefined) ⇒ 同 appendLine 之固定訊息, 檔案不變', () => {
        let fp = putFp('{"a":1}\n')
        refused(() => J.appendJsonl(fp, undefined), MSG_TEXT)
        assert.strictEqual(fs.readFileSync(fp, 'utf8'), '{"a":1}\n')
    })
    const MSG_FAIL = 'appendLine: can not append line'
    //讀寫失敗以注入造成:對 fs 之同名方法換上替身, 只在該次呼叫期間
    let withFs = (key, f, run) => {
        let orig = fs[key]
        fs[key] = f(orig)
        try { return run() }
        finally { fs[key] = orig }
    }
    let boom = (code) => () => () => { throw Object.assign(new Error(`${code}: injected zzFILEzz`), { code, errno: -1, syscall: 'x', path: 'zzFILEzz' }) }
    for (let [name, key, f, code] of [
        ['讀檔尾失敗', 'readSync', boom('EIO'), 'EIO'], ['寫入失敗', 'writeSync', boom('ENOSPC'), 'ENOSPC'],
        ['讀檔尾得 0 位元組(非系統錯誤)', 'readSync', () => () => 0, 'E_READ_TAIL'],
        ['只寫入一部分(非系統錯誤)', 'writeSync', (orig) => (fd, buf, off, len, pos) => orig(fd, buf, off, len - 1, pos), 'E_WRITE_PARTIAL'],
    ]) {
        it(`AT26 appendLine:${name} ⇒ 拋固定訊息, 只帶 code ${code};既有內容不變`, () => {
            let fp = putFp('{"a":1}\n')
            withFs(key, f, () => refused(() => J.appendLine(fp, '{"b":1}'), MSG_FAIL, code))
            assert.strictEqual(fs.readFileSync(fp, 'utf8'), name.startsWith('只寫入') ? '{"a":1}\n{"b":1}' : '{"a":1}\n')
        })
    }
    for (let [name, mk, code] of [
        ['直接上層為檔案', (fp) => path.join(fp, 'zzFILEzz.jsonl'), 'ENOTDIR'], ['更上層為檔案', (fp) => path.join(fp, 'b', 'zzFILEzz.jsonl'), 'ENOTDIR'],
        ['路徑為資料夾', (fp) => path.dirname(fp), 'EISDIR'],
    ]) {
        it(`AT27 appendLine:${name} ⇒ 拋固定訊息, 只帶 code ${code};既有檔不變`, () => {
            let fp = putFp('a\n')
            refused(() => J.appendLine(mk(fp), 'x'), MSG_FAIL, code)
            assert.strictEqual(fs.readFileSync(fp, 'utf8'), 'a\n')
            assert.deepStrictEqual(fs.readdirSync(path.dirname(fp)), [path.basename(fp)])
        })
    }
    const NOT_STR = 'must be a non-empty string', NOT_FILE = 'must be a file path'
    for (let [name, mk, why] of [
        ['空字串', () => '', NOT_STR], ['含 NUL', (fp) => `${fp}\0x`, 'must not contain a NUL character'], ['「.」', () => '.', NOT_FILE],
        ['以 / 結尾', (fp) => `${fp}/`, NOT_FILE], ['以 \\ 結尾', (fp) => `${fp}\\`, NOT_FILE], ['Buffer', (fp) => Buffer.from(fp), NOT_STR],
    ]) {
        it(`AT28 appendLine:路徑為${name} ⇒ 拋 appendLine: invalid fp(無 code), 不寫`, () => {
            let fp = putFp('a\n')
            refused(() => J.appendLine(mk(fp), 'x'), `appendLine: invalid fp: ${why}`)
            assert.strictEqual(fs.readFileSync(fp, 'utf8'), 'a\n')
            assert.deepStrictEqual(fs.readdirSync(path.dirname(fp)), [path.basename(fp)])
        })
    }
    //套件自寫之紀錄檔寫不進時指名是哪個檔(規則帳本 REC-02):<上層資料夾名>/<檔名> 寫不進(<原因>)<說明>;各呼叫處之接線案在 unit-auto、unit-store、unit-worker
    it('AT29 appendLineNamed、appendJsonlNamed:寫得進 ⇒ 結果同 appendLine、appendJsonl(回 undefined、檔尾缺換行先補)', () => {
        let fp = putFp('{"a":1}')
        assert.strictEqual(J.appendLineNamed(fp, '{"b":2}', ';說明'), undefined)
        assert.strictEqual(J.appendJsonlNamed(fp, { c: 3 }), undefined)
        assert.strictEqual(fs.readFileSync(fp, 'utf8'), '{"a":1}\n{"b":2}\n{"c":3}\n')
    })
    for (let [name, key, f, code, why] of [
        ['系統錯誤', 'writeSync', boom('ENOSPC'), 'ENOSPC', 'ENOSPC'],
        ['只寫入一部分(非系統錯誤)', 'writeSync', (orig) => (fd, buf, off, len, pos) => orig(fd, buf, off, len - 1, pos), 'E_WRITE_PARTIAL', 'E_WRITE_PARTIAL'],
    ]) {
        it(`AT30 appendLineNamed、appendJsonlNamed:${name} ⇒ 訊息指名上層資料夾名與檔名, 保留 code, 不帶完整路徑與 cause`, () => {
            let fp = newFp('policies', 'x.jsonl')
            fs.mkdirSync(path.dirname(fp), { recursive: true })
            withFs(key, f, () => {
                refused(() => J.appendLineNamed(fp, 'x'), `policies/x.jsonl 寫不進(${why})`, code)
                refused(() => J.appendLineNamed(fp, 'x', ';說明'), `policies/x.jsonl 寫不進(${why});說明`, code)
                refused(() => J.appendJsonlNamed(fp, { a: 1 }), `policies/x.jsonl 寫不進(${why})`, code)
            })
        })
    }
    it('AT30b appendJsonlNamed:寫域守門與序列化之錯誤原樣拋出, 不改寫為「寫不進」', () => {
        let fp = newFp('policies', 'x.jsonl')
        let boomRow = new Error('列之存取器')
        let row = {
            get a() {
                throw boomRow
            }
        }
        assert.throws(() => J.appendJsonlNamed(fp, row), (e) => e === boomRow)
        let old = process.env.RSI_WRITE_ROOT
        process.env.RSI_WRITE_ROOT = newFp('allowed')
        try {
            assert.throws(() => J.appendJsonlNamed(fp, { a: 1 }), (e) => e.code === 'ERSI_WRITE_ROOT' && e.message.includes(`:appendJsonl 之目標 ${path.resolve(fp)} `))
        }
        finally {
            if (old === undefined) {
                delete process.env.RSI_WRITE_ROOT
            }
            else {
                process.env.RSI_WRITE_ROOT = old
            }
        }
        assert.ok(!fs.existsSync(path.dirname(fp)))
    })
})
