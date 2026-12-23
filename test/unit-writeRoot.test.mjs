import assert from 'assert'
import fs from 'fs'
import path from 'path'
import { spawnSync } from 'child_process'
import { pathToFileURL } from 'url'
import * as J from '../src/core/jsonl.mjs'
import { createRsi, makePaths } from '../src/index.mjs'
import { makeStore } from '../src/tree/store.mjs'
import { makeDomain } from './tools/toy.mjs'
import { makeTmp, FD_PACK } from './tools/tmpdir.mjs'


//寫域守門(2026-10-09;某次事故:預寫沙箱之 CLI 經墊片指向真模組, 漏打 --dry 即以未審之碼寫生產之輪夾 / 清單)
//  環境變數 RSI_WRITE_ROOT(一或多根, path.delimiter 分隔)有值 ⇒ jsonl 原語(writeFileAtomic / writeJson / writeJsonl / appendJsonl)與引擎之輪夾 / 報告 / 請求 / 升版 / init 之寫入, 目標須在根下;未設 ⇒ 不檢
//  WR01 未設 / 空白 ⇒ 不檢(根外照寫, 與改前逐位同)
//  WR02 根內可寫;根外拋(code ERSI_WRITE_ROOT, 訊息含目標與根)且未建目標、未留暫存檔;appendJsonl / writeJson / writeJsonl 同守
//  WR03 `..` 穿越、同前綴之兄弟夾(<根>x)、根本身 ⇒ 擋;多根(path.delimiter);相對根依 cwd;Windows 不分大小寫
//  WR04 經 junction / 符號連結指出根外 ⇒ 擋(實際路徑之判定)
//  WR05 引擎之寫者:根外之狀態根 ⇒ explore 於建輪夾之前拋(不建輪夾、不寫樹);乾跑照常;init 之策略檔、生成 / 策略開發請求之文字、升版、clearGenRequest 皆守
//  WR06 真實呼叫端:w-recursi CLI 於 RSI_WRITE_ROOT 之根外跑 explore ⇒ 非 0 結束且未落輪夾;status / explore --dry(唯讀)不受影響
//  WR07 根內判定(REC-22)之表列案:.. 起首之名、.. / ../x、根本身、子項、絕對路徑在外、Windows 大小寫與另一磁碟;字面與實際路徑兩道皆嚴格
//  WR08 根內判定之邊界輸入:根不同之 UNC(伺服器名寫成磁碟代號形)、根下之磁碟代號形段、檔案系統根本身、含 NUL ⇒ 不可寫
//  WR09 取不到 process.getBuiltinModule 之執行環境:寫域守門與 CLI --out 守門之判定相同(兩處皆以 opt.path 注入 node 之 path)
//  WR10 根內之懸空目錄連結(指向不存在處)⇒ 實際位置讀不到 ⇒ 不可寫;根本身為懸空連結者同, 多根之他根照常
//  WR11 根內之懸空檔案符號連結 ⇒ 不可寫(appendJsonl 不得經連結於根外建檔)
//  WR12 appendLore 之移除檔尾殘列:先守門後截(根外 ⇒ 拋而檔案位元組不變)
//  WR13 dropTornTail 直接呼叫:須截而在根外 ⇒ 守門之錯指明寫者與目標;不須截者不拋
describe('core/writeRoot:寫域守門', function () {
    let t, W
    before(async () => { t = makeTmp('writeRoot'); W = await import('../src/core/writeRoot.mjs').catch(() => null) })
    after(() => { t.cleanup() })
    let withEnv = (v, fn) => { let o = process.env.RSI_WRITE_ROOT; if (v === undefined) { delete process.env.RSI_WRITE_ROOT } else { process.env.RSI_WRITE_ROOT = v } try { return fn() } finally { if (o === undefined) { delete process.env.RSI_WRITE_ROOT } else { process.env.RSI_WRITE_ROOT = o } } }
    let isGuard = (e) => e && e.code === 'ERSI_WRITE_ROOT'
    let tmpsIn = (d) => (fs.existsSync(d) ? fs.readdirSync(d).filter((f) => f.endsWith('.tmp')) : [])

    it('WR01 未設 / 空白 ⇒ 不檢:根外照寫', () => {
        let out = path.join(t.dir, 'free', 'a.json')
        fs.mkdirSync(path.dirname(out), { recursive: true })
        withEnv(undefined, () => { J.writeJson(out, { a: 1 }); J.appendJsonl(path.join(t.dir, 'free', 'b.jsonl'), { b: 1 }) })
        assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')), { a: 1 })
        withEnv('   ', () => { J.writeJson(out, { a: 2 }) })
        assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')), { a: 2 })
    })

    it('WR02 根內可寫;根外拋(含目標與根)且未建目標、未留暫存;四個原語同守', () => {
        let root = path.join(t.dir, 'root'), outside = path.join(t.dir, 'outside')
        fs.mkdirSync(root, { recursive: true }); fs.mkdirSync(outside, { recursive: true })
        withEnv(root, () => {
            J.writeJson(path.join(root, 'ok.json'), { ok: 1 })
            J.appendJsonl(path.join(root, 'ok.jsonl'), { ok: 1 })
            fs.mkdirSync(path.join(root, 'sub'), { recursive: true })
            J.writeJsonl(path.join(root, 'sub', 'ok2.jsonl'), [{ a: 1 }])
            let fp = path.join(outside, 'x.json')
            for (let [what, fn] of [['writeJson', () => J.writeJson(fp, { x: 1 })], ['writeFileAtomic', () => J.writeFileAtomic(fp, 'x')], ['writeJsonl', () => J.writeJsonl(fp, [{ x: 1 }])], ['appendJsonl', () => J.appendJsonl(fp, { x: 1 })]]) {
                assert.throws(fn, (e) => isGuard(e) && e.message.includes(path.resolve(fp)) && e.message.includes(path.resolve(root)), `${what} 須拋寫域守門之錯`)
            }
            assert.throws(() => J.appendJsonl(fp, { x: 1 }), (e) => e.message.includes(`:appendJsonl 之目標 ${path.resolve(fp)} `), '訊息指明寫者與目標')
            assert(!fs.existsSync(fp), '根外之目標未建')
            assert.deepEqual(tmpsIn(outside), [], '未留暫存檔')
        })
        assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, 'ok.json'), 'utf8')), { ok: 1 })
    })

    it('WR12 appendLore 於 lore 檔在允許之根外 ⇒ 拋守門之錯, 檔尾之半列亦不截(先守門後截;檔案位元組不變)', () => {
        let paths = makePaths(path.join(t.dir, 'loreRoot'))
        paths.ensure()
        let store = makeStore({ paths, domain: makeDomain() })
        let text = '{"a":1}\n{"a":'
        fs.writeFileSync(paths.lore, text)
        let other = path.join(t.dir, 'loreOther')
        fs.mkdirSync(other, { recursive: true })
        withEnv(other, () => { assert.throws(() => store.appendLore({ b: 1 }), isGuard) })
        assert.strictEqual(fs.readFileSync(paths.lore, 'utf8'), text)
    })

    it('WR13 dropTornTail 於允許之根外:須截者拋守門之錯(指明寫者與目標)而檔案不變;不須截者不拋, 回 false', () => {
        let fd = path.join(t.dir, 'tornOut'), other = path.join(t.dir, 'tornOther')
        fs.mkdirSync(fd, { recursive: true }); fs.mkdirSync(other, { recursive: true })
        let fp = path.join(fd, 'a.jsonl'), ok = path.join(fd, 'b.jsonl')
        fs.writeFileSync(fp, '{"a":1}\n{"a":'); fs.writeFileSync(ok, '{"a":1}\n{"a":2}')
        withEnv(other, () => {
            assert.throws(() => J.dropTornTail(fp), (e) => isGuard(e) && e.message.includes(`:dropTornTail 之目標 ${path.resolve(fp)} `))
            assert.strictEqual(J.dropTornTail(ok), false)
        })
        assert.deepStrictEqual([fp, ok].map((f) => fs.readFileSync(f, 'utf8')), ['{"a":1}\n{"a":', '{"a":1}\n{"a":2}'])
    })
    it('WR03 `..` 穿越、同前綴兄弟夾、根本身 ⇒ 擋;多根;相對根依 cwd;Windows 不分大小寫', () => {
        assert(W, 'core/writeRoot.mjs 須存在')
        let root = path.join(t.dir, 'r3'), sib = path.join(t.dir, 'r3x'), other = path.join(t.dir, 'r3b')
        for (let d of [root, sib, other]) { fs.mkdirSync(d, { recursive: true }) }
        let ok = (fp, v = root) => W.writeAllowed(fp, { env: { RSI_WRITE_ROOT: v } })
        assert.equal(ok(path.join(root, 'a', 'b.json')), true)
        assert.equal(ok(path.join(root, '..', 'r3x', 'b.json')), false, '`..` 穿越')
        assert.equal(ok(`${root}${path.sep}..${path.sep}outside.json`), false)
        assert.equal(ok(path.join(sib, 'b.json')), false, '同前綴之兄弟夾 r3x')
        assert.equal(ok(root), false, '根本身不作為寫入之目標')
        assert.equal(ok(path.join(other, 'b.json'), [root, other].join(path.delimiter)), true, '多根之第二根')
        assert.equal(ok(path.join(sib, 'b.json'), [root, other].join(path.delimiter)), false)
        let relRoot = path.relative(process.cwd(), root)
        assert.equal(ok(path.join(root, 'c.json'), relRoot), true, '相對根依 cwd 解析')
        assert.deepEqual(W.writeRootsOf({ RSI_WRITE_ROOT: ` ${root} ${path.delimiter}${path.delimiter} ` }), [path.resolve(root)], '去空白與空段')
        assert.equal(W.writeRootsOf({}), null)
        if (process.platform === 'win32') { assert.equal(ok(path.join(root.toUpperCase(), 'd.json'), root.toLowerCase()), true, 'Windows 不分大小寫') }
        assert.throws(() => W.assertWriteRoot(path.join(sib, 'b.json'), { env: { RSI_WRITE_ROOT: root }, what: '測試' }), (e) => isGuard(e) && /測試 之目標/.test(e.message) && e.target === path.resolve(path.join(sib, 'b.json')) && e.roots[0] === path.resolve(root))
    })

    it('WR04 經 junction / 符號連結指出根外 ⇒ 擋(實際路徑之判定)', function () {
        assert(W, 'core/writeRoot.mjs 須存在')
        let root = path.join(t.dir, 'r4'), outside = path.join(t.dir, 'r4out')
        fs.mkdirSync(root, { recursive: true }); fs.mkdirSync(outside, { recursive: true })
        let link = path.join(root, 'link')
        try { fs.symlinkSync(outside, link, 'junction') } catch (e) { this.skip() }
        let env = { RSI_WRITE_ROOT: root }
        assert.equal(W.writeAllowed(path.join(link, 'x.json'), { env }), false, 'junction 指向根外')
        assert.equal(W.writeAllowed(path.join(link, 'deeper', 'x.json'), { env }), false, '其下之未存在段亦擋')
        withEnv(root, () => { assert.throws(() => J.writeJson(path.join(link, 'x.json'), { x: 1 }), isGuard) })
        assert(!fs.existsSync(path.join(outside, 'x.json')))
        try { fs.unlinkSync(link) } catch (e) { fs.rmdirSync(link) } //只拆連結本身(不遞迴、不跟隨)
        assert(!fs.existsSync(link) && fs.existsSync(outside), '只拆連結, 不動目標')
    })

    it('WR07 根內判定之表列案(根本身不算):以 .. 起首之名在根內;.. / ../x / 根本身 / 絕對路徑在外 / 同前綴兄弟在外;Windows 大小寫與另一磁碟', () => {
        assert(W, 'core/writeRoot.mjs 須存在')
        let root = path.join(t.dir, 'r7')
        let s = path.sep
        fs.mkdirSync(path.join(root, '..inner'), { recursive: true })
        let ok = (fp, v = root) => W.writeAllowed(fp, { env: { RSI_WRITE_ROOT: v } })
        let rows = [
            ['子項', path.join(root, 'a.json'), root, true],
            ['深層子項', path.join(root, 'a', 'b', 'c.json'), root, true],
            ['名為 ..foo 之子項', `${root}${s}..foo`, root, true],
            ['名為 ..foo 之夾下', `${root}${s}..foo${s}x.json`, root, true],
            ['名為 ... 之子項', `${root}${s}...`, root, true],
            ['a/../b 回到根內', `${root}${s}a${s}..${s}b`, root, true],
            ['..(根之上層)', `${root}${s}..`, root, false],
            ['../x', `${root}${s}..${s}x.json`, root, false],
            ['../..foo(上層之 .. 起首名)', `${root}${s}..${s}..foo`, root, false],
            ['根本身', root, root, false],
            ['根本身(尾端分隔)', root + s, root, false],
            ['根本身(a/..)', `${root}${s}a${s}..`, root, false],
            ['根給尾端分隔時之根本身', root, root + s, false],
            ['絕對路徑在外', path.join(t.dir, 'r7out', 'x.json'), root, false],
            ['同前綴兄弟 r7x', `${root}x${s}a.json`, root, false],
            ['同前綴兄弟 r7..', path.join(t.dir, 'r7..', 'a.json'), root, false],
            ['檔案系統根之下', path.join(root, 'a.json'), path.parse(root).root, true],
            ['根之上層(檔案系統根)', path.parse(root).root, root, false],
        ]
        if (process.platform === 'win32') {
            let other = [...'ZYXWVUTSRQ'].find((d) => d.toLowerCase() !== root[0].toLowerCase() && !fs.existsSync(`${d}:${s}`))
            assert.ok(other, '前提:找得到未使用之磁碟代號')
            rows.push(
                ['Windows 大寫目標', path.join(root, 'a.json').toUpperCase(), root.toLowerCase(), true],
                ['Windows 大寫根本身', root.toUpperCase(), root.toLowerCase(), false],
                ['另一磁碟同尾段', `${other}:${root.slice(2)}${s}a.json`, root, false],
                ['另一磁碟之檔不在本磁碟之根下', `${other}:${s}x.json`, path.parse(root).root, false],
            )
        }
        let bad = rows.filter(([, fp, v, want]) => ok(fp, v) !== want).map(([name, , , want]) => `${name} 應 ${want}`)
        assert.deepStrictEqual(bad, [])
        //守門之拒與放(assertWriteRoot):固定之 code 與訊息前段
        let env = { RSI_WRITE_ROOT: root }
        assert.doesNotThrow(() => W.assertWriteRoot(`${root}${s}..foo`, { env }))
        let isDenied = (e) => isGuard(e) && e.message.startsWith('寫域守門(RSI_WRITE_ROOT):目標 ')
        for (let fp of [root, `${root}${s}..`, `${root}${s}..${s}x`]) {
            assert.throws(() => W.assertWriteRoot(fp, { env }), isDenied, fp)
        }
        //寫入原語實寫:名以 .. 起首之子夾可寫
        let fpOk = path.join(root, '..inner', 'ok.json')
        withEnv(root, () => J.writeJson(fpOk, { ok: 1 }))
        assert.deepEqual(JSON.parse(fs.readFileSync(fpOk, 'utf8')), { ok: 1 })
        //實際路徑之判定亦為嚴格:指向根內 .. 起首子夾之連結可寫;指向根本身之連結(實際路徑 = 根)不作為寫入之目標;只拆連結本身
        let toInner = path.join(root, 'toInner')
        let toSelf = path.join(root, 'toSelf')
        try {
            fs.symlinkSync(path.join(root, '..inner'), toInner, 'junction')
            fs.symlinkSync(root, toSelf, 'junction')
            assert.equal(ok(path.join(toInner, 'x.json')), true, '實際路徑在根內之 ..inner 下')
            assert.equal(ok(toSelf), false, '實際路徑 = 根本身')
            assert.equal(ok(path.join(toSelf, 'x.json')), true, '實際路徑為根之子項')
        }
        finally {
            for (let l of [toInner, toSelf]) {
                fs.rmSync(l, { force: true })
            }
        }
        assert.deepStrictEqual(fs.readdirSync(root).sort(), ['..inner'], '兩連結已拆')
        assert(fs.existsSync(fpOk), '只拆連結, 不動目標')
    })

    it('WR08 根內判定之邊界輸入:UNC 之伺服器名寫成磁碟代號形、根下某段恰為磁碟代號形且其下尚有段、檔案系統根本身、含 NUL ⇒ 皆不可寫;一般子項照常', () => {
        assert(W, 'core/writeRoot.mjs 須存在')
        let root = path.join(t.dir, 'r8')
        let s = path.sep
        let fsRoot = path.parse(root).root
        let rows = [
            ['一般子項', path.join(root, 'a.json'), root, true],
            ['檔案系統根之下', path.join(root, 'a.json'), fsRoot, true],
            ['檔案系統根本身', fsRoot, fsRoot, false],
            ['含 NUL 之子項', `${root}${s}a\0b`, root, false],
        ]
        if (process.platform === 'win32') {
            rows.push(
                //字面判定即拒, 不觸及該 UNC
                ['UNC 伺服器名寫成磁碟代號形', `${s}${s}${root}${s}a.json`, root, false],
                ['根下某段恰為磁碟代號形且其下尚有段', `${root}${s}${fsRoot.slice(0, 2)}${s}a.json`, root, false],
            )
        }
        let bad = rows.filter(([, fp, v, want]) => W.writeAllowed(fp, { env: { RSI_WRITE_ROOT: v } }) !== want).map(([name, , , want]) => `${name} 應 ${want}`)
        assert.deepStrictEqual(bad, [])
        //不可寫者經守門拋固定之 code 與訊息前段
        let isDenied = (e) => isGuard(e) && e.message.startsWith('寫域守門(RSI_WRITE_ROOT):目標 ')
        for (let [name, fp, v, want] of rows) {
            if (!want) {
                assert.throws(() => W.assertWriteRoot(fp, { env: { RSI_WRITE_ROOT: v } }), isDenied, name)
            }
        }
    })

    it('WR09 取不到 process.getBuiltinModule 之執行環境(較舊之 Node):寫域守門與 CLI 之 --out 守門判定相同', function () {
        this.timeout(120000)
        //於子程序啟動前移除該函數
        let noBuiltin = 'data:text/javascript,process.getBuiltinModule=undefined'
        let root = path.join(t.dir, 'r9')
        let prod = path.join(t.dir, 'r9cli')
        fs.mkdirSync(root, { recursive: true })
        let probe = path.join(t.dir, 'r9probe.mjs')
        let urlW = JSON.stringify(pathToFileURL(path.join(FD_PACK, 'src', 'core', 'writeRoot.mjs')).href)
        let child = JSON.stringify(path.join(root, 'a.json'))
        let outer = JSON.stringify(path.join(t.dir, 'x.json'))
        fs.writeFileSync(probe, `import * as W from ${urlW}\nlet env = { RSI_WRITE_ROOT: ${JSON.stringify(root)} }\nconsole.log(JSON.stringify([typeof process.getBuiltinModule, W.writeAllowed(${child}, { env }), W.writeAllowed(${outer}, { env })]))\n`)
        let run = (args) => spawnSync(process.execPath, ['--import', noBuiltin, ...args], { encoding: 'utf8', timeout: 30000, windowsHide: true, cwd: FD_PACK, env: { ...process.env, RSI_ROOT: prod, RSI_WRITE_ROOT: '' } })
        let p = run([probe])
        assert.deepStrictEqual(JSON.parse(p.stdout || 'null'), ['undefined', true, false], p.stderr)
        let cli = (...a) => run([path.join(FD_PACK, 'src', 'cli.mjs'), '--config', path.join(FD_PACK, 'test', 'tools', 'toyConfig.mjs'), ...a])
        let init = cli('--mode', 'init')
        assert.equal(init.status, 0, init.stderr)
        let fpIn = path.join(prod, 'governance', '..x.md')
        let rejected = cli('--mode', 'arms', '--out', fpIn)
        assert.ok(rejected.status === 2 && rejected.stderr.includes('--out 不得指向狀態根之 governance 夾'), `exit ${rejected.status} ${rejected.stderr}`)
        let menu = path.join(t.dir, 'r9menu.md')
        let passed = cli('--mode', 'arms', '--out', menu)
        assert.ok(passed.status === 0 && fs.existsSync(menu), `exit ${passed.status} ${passed.stderr}`)
    })

    it('WR10 根內之懸空目錄連結(指向不存在處)⇒ 實際位置讀不到 ⇒ 不可寫;根本身為懸空連結者同, 多根之他根照常', function () {
        assert(W, 'core/writeRoot.mjs 須存在')
        let root = path.join(t.dir, 'r10'), outside = path.join(t.dir, 'r10out'), other = path.join(t.dir, 'r10b')
        for (let d of [root, outside, other]) { fs.mkdirSync(d, { recursive: true }) }
        let linkOut = path.join(root, 'j') //根內, 指向根外之不存在處
        let linkIn = path.join(root, 'jin') //根內, 指向根內之不存在處
        let rootLink = path.join(t.dir, 'r10root') //根本身為懸空連結
        try {
            try { fs.symlinkSync(path.join(outside, 'nodir'), linkOut, 'junction') } catch (e) { this.skip() }
            fs.symlinkSync(path.join(root, 'nodir'), linkIn, 'junction')
            fs.symlinkSync(path.join(t.dir, 'r10gone'), rootLink, 'junction')
            let ok = (fp, v = root) => W.writeAllowed(fp, { env: { RSI_WRITE_ROOT: v } })
            let rows = [
                ['懸空連結下之子項', path.join(linkOut, 'x.json'), root, false],
                ['懸空連結下之深層子項', path.join(linkOut, 'a', 'x.json'), root, false],
                ['懸空連結本身', linkOut, root, false],
                ['指向根內不存在處之懸空連結下', path.join(linkIn, 'x.json'), root, false],
                ['根本身為懸空連結', path.join(rootLink, 'a.json'), rootLink, false],
                ['多根:懸空之根不擋他根', path.join(other, 'a.json'), [rootLink, other].join(path.delimiter), true],
                ['多根:他根下之懸空連結不因多根而放行', path.join(linkOut, 'x.json'), [root, other].join(path.delimiter), false],
                ['同根之一般子項照常', path.join(root, 'a.json'), root, true],
            ]
            let bad = rows.filter(([, fp, v, want]) => ok(fp, v) !== want).map(([name, , , want]) => `${name} 應 ${want}`)
            assert.deepStrictEqual(bad, [])
            //寫入原語皆拋守門之錯(非底層之 ENOENT)
            let fp = path.join(linkOut, 'x.json')
            withEnv(root, () => {
                for (let [what, fn] of [['writeJson', () => J.writeJson(fp, { x: 1 })], ['writeFileAtomic', () => J.writeFileAtomic(fp, 'x')], ['writeJsonl', () => J.writeJsonl(fp, [{ x: 1 }])], ['appendJsonl', () => J.appendJsonl(fp, { x: 1 })]]) {
                    assert.throws(fn, isGuard, `${what} 須拋寫域守門之錯`)
                }
            })
            assert.deepStrictEqual(fs.readdirSync(outside), [], '根外未建任何項')
        }
        finally {
            for (let l of [linkOut, linkIn, rootLink]) {
                fs.rmSync(l, { force: true })
            }
        }
        assert.deepStrictEqual(fs.readdirSync(root), [], '連結已拆')
    })

    it('WR11 根內之懸空檔案符號連結(指向根外之不存在檔)⇒ 不可寫;appendJsonl 不經連結於根外建檔', function () {
        assert(W, 'core/writeRoot.mjs 須存在')
        let root = path.join(t.dir, 'r11'), outside = path.join(t.dir, 'r11out')
        for (let d of [root, outside]) { fs.mkdirSync(d, { recursive: true }) }
        let link = path.join(root, 'log.jsonl'), target = path.join(outside, 'log.jsonl')
        let real = true
        try { fs.symlinkSync(target, link, 'file') } catch (e) { real = false }
        let restore = () => {}
        if (!real) {
            //本機不可建立檔案符號連結(Windows 需權限):以替身模擬「項目存在(lstat)而 realpath 回不存在」
            let rp = fs.realpathSync.native, ls = fs.lstatSync
            let is = (p) => path.resolve(String(p)) === link
            fs.realpathSync.native = (p, ...a) => { if (is(p)) { throw Object.assign(new Error('ENOENT: stub'), { code: 'ENOENT' }) } return rp(p, ...a) }
            fs.lstatSync = (p, ...a) => (is(p) ? ls(outside, ...a) : ls(p, ...a))
            restore = () => { fs.realpathSync.native = rp; fs.lstatSync = ls }
        }
        try {
            assert.equal(W.writeAllowed(link, { env: { RSI_WRITE_ROOT: root } }), false)
            withEnv(root, () => { assert.throws(() => J.appendJsonl(link, { a: 1 }), isGuard) })
            assert(!fs.existsSync(target), '根外未建檔')
        }
        finally {
            restore()
            if (real) {
                fs.rmSync(link, { force: true })
            }
        }
    })

    it('WR05 引擎之寫者:根外之狀態根 ⇒ explore 於建輪夾前拋(不建輪夾、不寫樹);乾跑照常;init / 請求 / 升版 / 清除標記皆守', async function () {
        this.timeout(60000)
        let sbxRoot = path.join(t.dir, 'sbxOnly'), prod = path.join(t.dir, 'prod')
        fs.mkdirSync(sbxRoot, { recursive: true })
        let rsi = createRsi({ root: prod, domain: makeDomain(), budget: { arms: 4, novelty: 2, workers: 2 } }).init() //守門未設時建好狀態根(= 生產)
        let o = process.env.RSI_WRITE_ROOT
        process.env.RSI_WRITE_ROOT = sbxRoot
        try {
            let dry = await rsi.explore({ dry: true })
            assert.equal(dry.dry, true); assert(dry.items.length > 0, '乾跑照常出計畫')
            await assert.rejects(rsi.explore({ by: 'sbx' }), isGuard)
            assert.deepEqual(fs.readdirSync(path.join(prod, 'rounds')), [], '未建輪夾')
            assert.equal(rsi.store.listIndex().length, 0, '未寫樹')
            assert.throws(() => rsi.clearGenRequest(), isGuard, '清除生成請求之標記亦守')
            fs.rmSync(rsi.paths.current)
            assert.throws(() => rsi.init(), isGuard, 'init 之策略檔亦守')
        }
        finally { if (o === undefined) { delete process.env.RSI_WRITE_ROOT } else { process.env.RSI_WRITE_ROOT = o } }
        rsi.init()
        //同一實例於根內(根 = 狀態根之上層)⇒ 照常落地
        let o2 = process.env.RSI_WRITE_ROOT
        process.env.RSI_WRITE_ROOT = t.dir
        try { let ex = await rsi.explore({ by: 'in' }); assert.equal(ex.round, 1); assert(fs.existsSync(path.join(ex.fd, 'report.md'))) }
        finally { if (o2 === undefined) { delete process.env.RSI_WRITE_ROOT } else { process.env.RSI_WRITE_ROOT = o2 } }
    })

    it('WR06 真實呼叫端:w-recursi CLI 於根外跑 explore ⇒ 非 0 且未落輪夾;status / explore --dry 不受影響', function () {
        this.timeout(120000)
        let prod = path.join(t.dir, 'cliProd'), root = path.join(t.dir, 'cliRoot')
        fs.mkdirSync(root, { recursive: true })
        let cli = (env, ...args) => { let r = spawnSync(process.execPath, [path.join(FD_PACK, 'src', 'cli.mjs'), '--config', path.join(FD_PACK, 'test', 'tools', 'toyConfig.mjs'), ...args], { env: { ...process.env, RSI_ROOT: prod, ...env }, encoding: 'utf8', cwd: FD_PACK, windowsHide: true }); return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}` } }
        assert.equal(cli({ RSI_WRITE_ROOT: '' }, '--mode', 'init').code, 0)
        let G = { RSI_WRITE_ROOT: root }
        let e = cli(G, '--mode', 'explore', '--by', 'g')
        assert.notEqual(e.code, 0, e.out)
        assert.match(e.out, /寫域守門/)
        assert.deepEqual(fs.readdirSync(path.join(prod, 'rounds')), [], '未落輪夾')
        assert.equal(cli(G, '--mode', 'status').code, 0)
        let d = cli(G, '--mode', 'explore', '--dry')
        assert.equal(d.code, 0, d.out)
    })
})
