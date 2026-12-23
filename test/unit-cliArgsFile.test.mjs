import assert from 'assert'
import fs from 'fs'
import path from 'path'
import util from 'util'
import { syncBuiltinESMExports } from 'module'
import { parseCli, CliError } from '../src/core/cli.mjs'
import { makeTmp } from './tools/tmpdir.mjs'


//--args-file(2026-10-01):
//  以 JSON 物件給參數(鍵 = 選項名或模式鍵), 免 shell 引號之包裝(對話紀錄自製 cliRun.mjs 24 次);展開後與命令列走同一驗證(型別 / 範圍 / 模式可用旗標 / 未知鍵)
describe('core/cli:--args-file', () => {
    let t
    before(() => { t = makeTmp('cliArgsFile') })
    after(() => { t.cleanup() })
    let SPEC = {
        name: 'x.mjs', usage: '用法:node x.mjs',
        options: { n: { type: 'int', min: 1, max: 9 }, dry: { type: 'flag' }, ids: { type: 'list' }, why: { type: 'str' }, ok: { type: 'bool' }, kind: { type: 'enum', values: ['a', 'b'] } },
        mode: { key: 'mode', modes: { run: ['n', 'dry', 'ids', 'why', 'ok', 'kind'], look: ['n'] } },
    }
    let fj = (name, obj) => { let fp = path.join(t.dir, `${name}.json`); fs.writeFileSync(fp, typeof obj === 'string' ? obj : JSON.stringify(obj)); return fp }
    let parse = (argv) => parseCli(argv, SPEC, { exit: false })
    it('AF01 檔內之鍵與命令列同效:型別轉換、清單陣列、旗標、模式鍵;字串含引號 / 反引號 / 前導減號 / 空白原樣', () => {
        let why = 'a "q" `b` $(c) -lead ;x'
        let fp = fj('ok', { mode: 'run', n: 3, ids: ['p', 'q'], dry: true, why, ok: false, kind: 'b' })
        let r = parse(['--args-file', fp])
        assert.equal(r.mode, 'run'); assert.equal(r.values.n, 3); assert.deepEqual(r.values.ids, ['p', 'q']); assert.equal(r.values.dry, true)
        assert.equal(r.values.why, why); assert.equal(r.values.ok, false); assert.equal(r.values.kind, 'b')
        let r2 = parse([`--args-file=${fp}`])
        assert.deepEqual(r2.values, r.values, '--args-file=<路徑> 形同效')
        let r3 = parse(['--mode', 'run', '--args-file', fj('part', { n: 2 }), '--dry'])
        assert.equal(r3.values.n, 2); assert.equal(r3.values.dry, true, '命令列與檔可並用(不同鍵)')
    })
    it('AF02 與命令列同鍵 ⇒ 拒(免歧義);未知鍵 ⇒ 拒;只可給一次', () => {
        assert.throws(() => parse(['--mode', 'run', '--n', '4', '--args-file', fj('dup', { n: 3 })]), (e) => e instanceof CliError && /同時見於命令列與 --args-file/.test(e.message))
        assert.throws(() => parse(['--args-file', fj('unk', { mode: 'run', nn: 3 })]), (e) => e instanceof CliError && /--args-file 有 1 個未知之鍵/.test(e.message))
        assert.throws(() => parse(['--args-file', fj('a1', { mode: 'run' }), '--args-file', fj('a2', { n: 1 })]), (e) => e instanceof CliError && /只可給一次/.test(e.message))
    })
    it('AF03 值錯走同一驗證:整數 / 範圍 / 列舉 / 布林;旗標只收 true;模式不可用之旗標 ⇒ 拒', () => {
        assert.throws(() => parse(['--args-file', fj('int', { mode: 'run', n: 'abc' })]), /須為整數/)
        assert.throws(() => parse(['--args-file', fj('rng', { mode: 'run', n: 99 })]), /須 ≤ 9/)
        assert.throws(() => parse(['--args-file', fj('en', { mode: 'run', kind: 'z' })]), /須為 a \| b 之一/)
        assert.throws(() => parse(['--args-file', fj('bo', { mode: 'run', ok: 'yes' })]), /只收 true \/ false/)
        assert.throws(() => parse(['--args-file', fj('fl', { mode: 'run', dry: false })]), /旗標 dry 只收 true/)
        assert.throws(() => parse(['--args-file', fj('st', { mode: 'look', dry: true })]), /不適用於 --mode look/)
        assert.throws(() => parse(['--args-file', fj('obj', { mode: 'run', why: { a: 1 } })]), /須為純量/)
        assert.throws(() => parse(['--args-file', fj('comma', { mode: 'run', ids: ['a,b'] })]), /不得含逗號/)
    })
    it('AF04 檔缺 / 非 JSON / 非物件 ⇒ 拒;--help 照常', () => {
        assert.throws(() => parse(['--args-file', path.join(t.dir, 'nope.json')]), /讀取 \/ 解析失敗/)
        assert.throws(() => parse(['--args-file', fj('bad', '{oops')]), /讀取 \/ 解析失敗/)
        assert.throws(() => parse(['--args-file', fj('arr', [1, 2])]), /須為 JSON 物件/)
        assert.throws(() => parse(['--args-file']), /須給 JSON 檔路徑/)
        let h = parse(['--help'])
        assert.equal(h.help, true); assert.match(h.usage, /--args-file/)
    })
})

//命令列錯誤訊息只寫規則、允許集合、程式定義之選項名與個數, 不回顯給入值(規則帳本 REC-14);鍵名與模式名以自有鍵判定(REC-26)
//  AF05 各型別之錯值、未知旗標、位置參數、未知模式、程式定義之選項設定不合 ⇒ 全等訊息而不含給入值
//  AF06 --args-file:讀不到、壞 JSON、含 NUL 之路徑、未知之鍵 ⇒ 全等訊息而不含路徑與檔案內容;帶 BOM 之檔可讀
//  AF07 原型鏈上之名(constructor、toString)不當成已知之鍵 / 模式
//  AF10 未知參數之位置(由 1 起, 依使用者所給之引數):中間、短旗標併寫、值所占之位、與 --args-file 並用;AF11 --args-file 之未知鍵之個數
//  AF08 可用清單之次序與去重;AF09 位置參數之個數、解析器拋出無錯誤碼之錯誤
describe('core/cli:錯誤訊息不回顯給入值', () => {
    let t
    before(() => { t = makeTmp('cliNoEcho') })
    after(() => { t.cleanup() })
    const MARK = 'zzMARKzz'
    let SPEC = {
        name: 'x.mjs', usage: '用法:node x.mjs',
        options: { n: { type: 'int', min: 1, max: 5 }, q: { type: 'num', min: 0, max: 9 }, s: { type: 'str' }, e: { type: 'enum', values: ['a', 'b'] }, l: { type: 'list' }, b: { type: 'bool' }, dry: { type: 'flag' } },
        mode: { key: 'mode', modes: { run: ['n', 'q', 's', 'e', 'l', 'b', 'dry'], status: [] } },
    }
    let parse = (argv, spec = SPEC) => parseCli(argv, spec, { exit: false })
    let refuse = (argv, msg, spec) => {
        assert.throws(() => parse(argv, spec), (e) => {
            assert.ok(e instanceof CliError, `${e.name}: ${e.message}`)
            assert.strictEqual(e.code, 2)
            assert.strictEqual(e.message, msg)
            assert.ok(!e.message.includes(MARK), '不含給入值')
            return true
        })
    }

    it('AF05 各型別之錯值、未知旗標、位置參數、未知模式 ⇒ 全等訊息而不含給入值', () => {
        let bads = [
            [`--n=${MARK}`, '--n 須為整數'],
            ['--n=99999999999999999999', '--n 須為整數且在安全範圍內(絕對值不超過 9007199254740991)'],
            ['--n=77', '--n 須 ≤ 5'],
            ['--n=-77', '--n 須 ≥ 1'],
            [`--q=${MARK}`, '--q 須為有限數值'],
            ['--q=77', '--q 須 ≤ 9'],
            ['--q=-77', '--q 須 ≥ 0'],
            ['--s=', '--s 不得為空'],
            [`--e=${MARK}`, '--e 須為 a | b 之一'],
            [`--l=${MARK},,`, '--l 須為逗號分隔之非空清單'],
            [`--b=${MARK}`, '--b 只收 true / false'],
        ]
        for (let [arg, msg] of bads) {
            refuse(['--mode', 'run', arg], msg)
        }
        refuse(['--mode', 'run', `--${MARK}`, 'x'], '第 3 個引數為未知參數(可用:--mode --n --q --s --e --l --b --dry --args-file --help)')
        refuse([`-${MARK[0]}`], '第 1 個引數為未知參數(可用:--n --args-file --help)', { name: 'x.mjs', options: { n: { type: 'int' } } })
        refuse([`--${MARK}`], '第 1 個引數為未知參數(可用:--args-file --help)', { name: 'x.mjs' })
        refuse(['--mode', MARK], '未知之 --mode(可用:run | status)')
        refuse([MARK, MARK], '不收位置參數(收到 2 個)')
        refuse([MARK], '不收位置參數(收到 1 個)')
        refuse([MARK], '不收位置參數(收到 1 個)', { name: 'x.mjs', options: { n: { type: 'int' } } })
        refuse(['run'], '不收位置參數(收到 1 個)(是要 --mode run 嗎?)')
        refuse(['run', 'run'], '不收位置參數(收到 2 個)')
        //其他解析錯誤只列錯誤碼(程式定義之 short 不合)
        refuse(['--n', '1'], '參數錯(ERR_INVALID_ARG_VALUE)', { name: 'x.mjs', options: { n: { type: 'int', short: 'ab' } } })
        //缺值 / 旗標帶值:訊息只含已定義之選項名
        refuse(['--mode', 'run', '--n'], '參數值錯:Option \'--n <value>\' argument missing')
        //缺值而下一項以減號起首:node 之訊息為多行, 併成一行
        assert.throws(() => parse(['--mode', 'run', '--n', '--dry']), (e) => e instanceof CliError && /^參數值錯:.*ambiguous.* Did you forget .*$/.test(e.message) && !/[\r\n]/.test(e.message))
        assert.throws(() => parse(['--mode', 'run', `--dry=${MARK}`]), (e) => e instanceof CliError && e.message.startsWith('參數值錯:') && !e.message.includes(MARK))
    })
    it('AF06 --args-file 之讀取 / 解析失敗與未知之鍵 ⇒ 全等訊息而不含路徑與檔案內容;帶 BOM 之檔可讀', () => {
        let fpBad = path.join(t.dir, `${MARK}.json`)
        fs.writeFileSync(fpBad, `{"s": ${MARK}`)
        refuse(['--args-file', path.join(t.dir, `${MARK}-none.json`)], '--args-file 讀取 / 解析失敗(operation failed (code ENOENT))')
        refuse(['--args-file', fpBad], '--args-file 讀取 / 解析失敗(invalid json: must be a valid JSON text)')
        refuse([`--args-file=${MARK}\0`], '--args-file 讀取 / 解析失敗(invalid fp: must not contain a NUL character)')
        let fpKey = path.join(t.dir, 'key.json')
        fs.writeFileSync(fpKey, JSON.stringify({ mode: 'run', [MARK]: 1 }))
        refuse(['--args-file', fpKey], '--args-file 有 1 個未知之鍵(可用:mode n q s e l b dry)')
        refuse(['--args-file', fpKey], '--args-file 有 2 個未知之鍵(可用:n)', { name: 'x.mjs', options: { n: { type: 'int' } } })
        refuse(['--args-file', fpKey], '--args-file 有 2 個未知之鍵(可用:)', { name: 'x.mjs' })
        let fpBom = path.join(t.dir, 'bom.json')
        fs.writeFileSync(fpBom, '\ufeff' + JSON.stringify({ mode: 'run', n: 3 }))
        let r = parse(['--args-file', fpBom])
        assert.deepStrictEqual([r.mode, r.values.n, r.given], ['run', 3, ['mode', 'n']])
    })
    it('AF07 原型鏈上之名(constructor、toString)不當成已知之鍵、模式:三處皆 CliError、離開碼 2', () => {
        for (let name of ['constructor', 'toString']) {
            let fp = path.join(t.dir, `${name}.json`)
            fs.writeFileSync(fp, JSON.stringify({ mode: 'run', [name]: 'x' }))
            refuse(['--args-file', fp], '--args-file 有 1 個未知之鍵(可用:mode n q s e l b dry)')
            refuse([name], '不收位置參數(收到 1 個)')
            refuse(['--mode', name], '未知之 --mode(可用:run | status)')
        }
    })
    it('AF08 spec.options 另列模式鍵者, 可用清單之模式鍵居首而不重複', () => {
        let spec = { name: 'x.mjs', options: { n: { type: 'int' }, act: { type: 'str' } }, mode: { key: 'act', modes: { run: ['n'] } } }
        refuse([`--${MARK}`], '第 1 個引數為未知參數(可用:--act --n --args-file --help)', spec)
    })
    it('AF10 未知參數之位置:由 1 起、選項與其值各算一個, 依使用者所給之順序(--args-file 與其路徑亦計入);多個未知者列第一個', () => {
        const AVAIL = '(可用:--mode --n --q --s --e --l --b --dry --args-file --help)'
        let at = (argv, n) => refuse(argv, `第 ${n} 個引數為未知參數${AVAIL}`)
        at([`--${MARK}`, '--mode', 'run'], 1)
        at(['--mode', 'run', '--dry', `--${MARK}=${MARK}`, '--n', '3'], 4)
        at(['--mode=run', '--n', '3', `--${MARK}`, `--${MARK}2`], 4)
        at(['--mode', 'run', '--constructor'], 3)
        at(['--mode', 'run', `--no-${MARK}`], 3)
        //短旗標:單一、與已知者併寫
        let short = { name: 'x.mjs', options: { dry: { type: 'flag', short: 'd' }, v: { type: 'flag', short: 'v' } } }
        refuse(['-d', '-z'], '第 2 個引數為未知參數(可用:--dry --v --args-file --help)', short)
        refuse(['--v', '-dz'], '第 2 個引數為未知參數(可用:--dry --v --args-file --help)', short)
        //與 --args-file 並用:分離形占兩個、內嵌形占一個, 在前或在後皆同使用者所給之序
        let fp = path.join(t.dir, 'at.json')
        fs.writeFileSync(fp, JSON.stringify({ mode: 'run', n: 3 }))
        at(['--args-file', fp, '--dry', `--${MARK}`], 4)
        at([`--args-file=${fp}`, '--dry', `--${MARK}`], 3)
        at(['--dry', `--${MARK}`, '--args-file', fp], 2)
        at(['--dry', '--args-file', fp, `--${MARK}`], 4)
        assert.strictEqual(parse(['--dry', '--args-file', fp]).values.n, 3, '皆已知者照收')
    })
    it('AF11 --args-file 有多個未知之鍵 ⇒ 列個數而不含鍵名;已知之鍵不計', () => {
        let fp = path.join(t.dir, 'multi.json')
        fs.writeFileSync(fp, JSON.stringify({ [MARK]: 1, mode: 'run', n: 3, [`${MARK}2`]: 1, constructor: 1 }))
        refuse(['--args-file', fp], '--args-file 有 3 個未知之鍵(可用:mode n q s e l b dry)')
    })
    it('AF09 位置參數之個數:少於 min、多於 max(未給視為 0)⇒ 各自之固定訊息;解析器拋出無錯誤碼之錯誤 ⇒ 列 error', () => {
        refuse([], '位置參數不足(須 1:)', { name: 'x.mjs', positionals: { min: 1 } })
        refuse(['a'], '位置參數不足(須 2:<甲> <乙>)', { name: 'x.mjs', positionals: { min: 2, max: 3, names: ['<甲>', '<乙>'] } })
        refuse([MARK], '不收位置參數(收到 1 個)', { name: 'x.mjs', positionals: {} })
        refuse([MARK, MARK, MARK], '不收位置參數(收到 3 個)', { name: 'x.mjs', positionals: { max: 2 } })
        let orig = util.parseArgs
        try {
            util.parseArgs = () => { throw new Error(MARK) }
            syncBuiltinESMExports()
            refuse(['--n', '1'], '參數錯(error)', { name: 'x.mjs', options: { n: { type: 'int' } } })
        }
        finally {
            util.parseArgs = orig
            syncBuiltinESMExports()
        }
        assert.strictEqual(parse(['--mode', 'run']).mode, 'run', '已還原')
    })
})
