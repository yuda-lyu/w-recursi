import assert from 'assert'
import fs from 'fs'
import path from 'path'
import { parseCli } from '../src/core/cli.mjs'
import { makeTmp } from './tools/tmpdir.mjs'


//parseCli 之明給之鍵 given(2026-10-09;審查:領域端掃 process.argv 判「是否明給」⇒ --args-file 所給者漏偵)
//  CG01 命令列:長名 / 短名 / --k=v / 旗標皆算;預設值不算;模式鍵(明給時)居首, 其餘依 spec.options 之序(與命令列之序無關)
//  CG02 --args-file 之鍵亦算(與命令列並用時為聯集);有預設值之選項經檔給 ⇒ 在 given
//  CG03 values / mode / positionals 與舊回傳逐欄同(只多 given);無模式之 spec 亦有 given;--help 之回傳不變
//  CG04 同一選項逾一次(長名、短名、--k=v、開關、清單、模式鍵)⇒ 拒;CG05、CG06 既有訊息與不算重複者之對照(REC-14)
describe('core/cli:parseCli 之 given', () => {
    let t
    before(() => { t = makeTmp('cliGiven') })
    after(() => { t.cleanup() })
    let SPEC = {
        name: 'x.mjs', usage: '用法:node x.mjs',
        options: { workers: { type: 'int', min: 1, max: 9, default: 2, short: 'w' }, dry: { type: 'flag' }, ids: { type: 'list' }, why: { type: 'str', default: 'none' }, force: { type: 'flag' } },
        mode: { key: 'mode', required: false, default: 'look', modes: { run: ['workers', 'dry', 'ids', 'why', 'force'], look: ['workers', 'why'] } },
    }
    let fj = (name, obj) => { let fp = path.join(t.dir, `${name}.json`); fs.writeFileSync(fp, JSON.stringify(obj)); return fp }
    let parse = (argv, spec = SPEC) => parseCli(argv, spec, { exit: false })

    it('CG01 命令列之明給之鍵(長名 / 短名 / --k=v / 旗標);預設不算;模式鍵居首、其餘依 spec 之序', () => {
        let r = parse(['--force', '--ids', 'a,b', '--mode', 'run', '-w', '3'])
        assert.deepEqual(r.given, ['mode', 'workers', 'ids', 'force'])
        assert.equal(r.values.workers, 3); assert.equal(r.values.why, 'none')
        let r2 = parse(['--workers=4'])
        assert.deepEqual(r2.given, ['workers'], '未給 --mode(用預設 look)⇒ 模式鍵不在 given')
        assert.equal(r2.mode, 'look')
        let r3 = parse([])
        assert.deepEqual(r3.given, [], '全用預設 ⇒ 空')
        assert.equal(r3.values.workers, 2)
    })
    it('CG02 --args-file 之鍵亦算;與命令列並用為聯集', () => {
        let r = parse(['--args-file', fj('a', { mode: 'run', workers: 5 })])
        assert.deepEqual(r.given, ['mode', 'workers'], '有預設值之 workers 經檔給 ⇒ 在 given(原掃 argv 漏偵)')
        let r2 = parse(['--dry', `--args-file=${fj('b', { mode: 'run', why: 'x' })}`])
        assert.deepEqual(r2.given, ['mode', 'dry', 'why'])
        assert.equal(r2.values.why, 'x')
    })
    it('CG03 其餘回傳不變;無模式之 spec;--help', () => {
        let r = parse(['--mode', 'run', '--dry'])
        assert.deepEqual(Object.keys(r).sort(), ['given', 'help', 'mode', 'positionals', 'values'])
        assert.equal(r.help, false); assert.deepEqual(r.positionals, []); assert.equal(r.values.dry, true); assert.equal(r.values.force, false)
        let r2 = parse(['--n', '7'], { name: 'y', options: { n: { type: 'int', default: 1 }, m: { type: 'int', default: 2 } } })
        assert.deepEqual(r2.given, ['n'])
        assert.equal(r2.values.m, 2)
        let h = parse(['--help'])
        assert.equal(h.help, true); assert.equal(h.given, undefined)
    })

    //CG04 同一選項逾一次 ⇒ 拒(REC-14);訊息只列選項名, 不列值
    let msgOf = (argv) => { try { return parse(argv) } catch (e) { return [e.constructor.name, e.code, e.message] } }
    let dup = (k) => ['CliError', 2, `--${k} 只可給一次`]
    for (let [name, argv, k] of [
        ['長名兩次', ['--mode', 'run', '--workers', '3', '--workers', '4'], 'workers'],
        ['短名加長名', ['--mode', 'run', '-w', '3', '--workers', '4'], 'workers'],
        ['--k=v 兩次', ['--mode=run', '--why=甲', '--why=乙'], 'why'],
        ['同值兩次', ['--mode', 'run', '--why', '甲', '--why', '甲'], 'why'],
        ['開關兩次', ['--mode', 'run', '--dry', '--dry'], 'dry'],
        ['清單兩次', ['--mode', 'run', '--ids', 'a', '--ids', 'b'], 'ids'],
        ['模式鍵兩次', ['--mode', 'run', '--mode', 'look'], 'mode'],
        ['三次而中間隔著他項', ['--mode', 'run', '--dry', '--why', '甲', '--dry', '--force', '--dry'], 'dry'],
        ['兩項皆重複 ⇒ 列先重複出現者之名', ['--mode', 'run', '--force', '--dry', '--force', '--dry'], 'force'],
        ['另有位置參數 ⇒ 重複之訊息優先', ['--mode', 'run', '甲', '--dry', '--dry'], 'dry'],
        ['重複者之值不合型別 ⇒ 重複之訊息優先', ['--mode', 'run', '--workers', 'x', '--workers', 'y'], 'workers'],
    ]) {
        it(`CG04 ${name} ⇒ 拒`, () => { assert.deepStrictEqual(msgOf(argv), dup(k)) })
    }
    it('CG04 收位置參數之規格:兩個位置參數之後同一選項給兩次 ⇒ 拒(位置參數不計入選項名之比對)', () => {
        let spec = { ...SPEC, positionals: { min: 0, max: 2 } }
        assert.throws(() => parse(['--mode', 'run', '甲', '乙', '--why', '1', '--why', '2'], spec), { name: 'Error', code: 2, message: '--why 只可給一次' })
    })
    it('CG04 另帶 --args-file 而命令列自身重複 ⇒ 拒', () => {
        assert.deepStrictEqual(msgOf(['--dry', '--dry', '--args-file', fj('c', { mode: 'run' })]), dup('dry'))
    })
    it('CG05 --help 重複 ⇒ 用法;未知參數、--args-file 重複、檔內之鍵與命令列同鍵之訊息不變;清單以逗號給多個值照收(對照)', () => {
        assert.deepStrictEqual([msgOf(['--help', '--help']).help, msgOf(['-h', '--dry', '--dry', '--help']).help], [true, true])
        assert.deepStrictEqual(msgOf(['--dry', '--dry', '--nope'])[2].split('(')[0], '第 3 個引數為未知參數')
        let a = fj('d', { mode: 'run', dry: true })
        assert.deepStrictEqual(msgOf(['--args-file', a, '--args-file', a]), dup('args-file'))
        assert.deepStrictEqual(msgOf(['--dry', '--args-file', a]), ['CliError', 2, '--dry 同時見於命令列與 --args-file(擇一)'])
        assert.deepStrictEqual(msgOf(['--mode', 'run', '--ids', 'a,b']).values.ids, ['a', 'b'])
    })
    it('CG06 位置參數之文字與選項名相同、選項之值與選項名相同 ⇒ 不算重複(對照)', () => {
        let spec = { ...SPEC, positionals: { min: 0, max: 2 } }
        let r = parseCli(['--mode', 'run', 'why', '--why', 'why', 'why'], spec, { exit: false })
        assert.deepStrictEqual([r.positionals, r.values.why, r.given], [['why', 'why'], 'why', ['mode', 'why']])
    })
})
