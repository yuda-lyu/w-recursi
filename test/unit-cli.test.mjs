import assert from 'assert'
import fs from 'fs'
import path from 'path'
import { spawnSync } from 'child_process'
import { pathToFileURL } from 'url'
import { isMainModule } from '../src/core/cli.mjs'
import { makePaths } from '../src/core/paths.mjs'
import { makeStore } from '../src/tree/store.mjs'
import { makeDomain } from './tools/toy.mjs'
import { makeTmp, FD_TEST, FD_PACK } from './tools/tmpdir.mjs'


describe('cli:真實呼叫端用法(node src/cli.mjs --config <cfg.mjs> --mode …)', function () {
    let t, cli, store
    before(() => {
        t = makeTmp('cli')
        cli = (...args) => { let r = spawnSync(process.execPath, [path.join(FD_PACK, 'src', 'cli.mjs'), '--config', path.join(FD_TEST, 'tools', 'toyConfig.mjs'), ...args], { env: { ...process.env, RSI_ROOT: t.dir }, encoding: 'utf8', cwd: FD_PACK, windowsHide: true }); return { code: r.status, out: (r.stdout || '') + (r.stderr || '') } }
        store = makeStore({ paths: makePaths(t.dir), domain: makeDomain() })
    })
    after(() => { t.cleanup() })

    it('init:建 policies/current.mjs 與 v0.mjs', () => {
        let r = cli('--mode', 'init')
        assert.equal(r.code, 0, r.out); assert.match(r.out, /已初始化/)
        assert(fs.existsSync(path.join(t.dir, 'policies', 'current.mjs')) && fs.existsSync(path.join(t.dir, 'policies', 'v0.mjs')))
    })
    it('explore --dry 不佔輪號;explore 落地 r001 並印計畫與完成行', function () {
        this.timeout(60000)
        let d = cli('--mode', 'explore', '--dry')
        assert.equal(d.code, 0, d.out); assert.match(d.out, /乾跑/)
        assert(!fs.existsSync(path.join(t.dir, 'rounds', 'r001')))
        let r = cli('--mode', 'explore', '--by', 'tester')
        assert.equal(r.code, 0, r.out); assert.match(r.out, /第 1 輪:計畫 2 臂/); assert.match(r.out, /第 1 輪完成:執行 2/)
        assert(fs.existsSync(path.join(t.dir, 'rounds', 'r001', 'report.md')))
        assert.equal(JSON.parse(fs.readFileSync(path.join(t.dir, 'rounds', 'r001', 'summary.json'), 'utf8')).by, 'tester')
    })
    it('auto / status / dream 之輸出', function () {
        this.timeout(120000)
        let a = cli('--mode', 'auto')
        assert.equal(a.code, 0, a.out); assert.match(a.out, /第 2 輪完成/); assert.match(a.out, /current\(v0\)/); assert.match(a.out, /樹:\d+ 節點/)
        let s = cli('--mode', 'status')
        assert.equal(s.code, 0, s.out); assert.match(s.out, /已完成輪次 2/); assert.match(s.out, /最佳節點/)
        let dr = cli('--mode', 'dream', '--rounds', '3')
        assert.equal(dr.code, 0, dr.out); assert.match(dr.out, /留出均/)
    })
    it('evidence --set(2026-10-01):k=v 與別名同效;未宣告於 cfg.evidenceKeys 之鍵、格式錯、同鍵重複 ⇒ exit 2 且未寫', function () {
        this.timeout(60000)
        let row = store.listIndex().find((r) => r.status === 'executed' && r.ladder !== 4) //不動下一案所需之階梯 4 節點
        assert(row, '應有已執行之非階梯 4 節點')
        let e = cli('--mode', 'evidence', '--node', row.id, '--set', 'mech=true,usability=false', '--ref', 'proof/set')
        assert.equal(e.code, 0, e.out)
        let n = store.getNode(row.id)
        assert.equal(n.evidence.mech, true); assert.equal(n.evidence.usability, false)
        let nRefs = n.evidence.refs.length
        for (let [args, re] of [[['--set', 'mechh=true'], /未於 cfg\.evidenceKeys 宣告/], [['--set', 'mech'], /須為 k=v/], [['--set', 'mech=false', '--mech', 'true'], /重複給定/]]) {
            let r = cli('--mode', 'evidence', '--node', row.id, ...args, '--ref', 'proof/bad')
            assert.equal(r.code, 2, r.out); assert.match(r.out, re)
        }
        let n2 = store.getNode(row.id)
        assert.equal(n2.evidence.mech, true, '被拒者未寫'); assert.equal(n2.evidence.refs.length, nRefs)
    })
    it('evidence 寫回:階梯 4 → 5(btcOK);invalidate;reclaim', function () {
        this.timeout(60000)
        let row = store.listIndex().find((r) => r.status === 'executed' && r.ladder === 4)
        assert(row, '應有階梯 4 節點')
        let e = cli('--mode', 'evidence', '--node', row.id, '--btcOK', 'true', '--ref', 'proof/x', '--note', 'test')
        assert.equal(e.code, 0, e.out); assert.match(e.out, /階梯 5/)
        let n = store.getNode(row.id)
        assert.equal(n.evidence.btcOK, true); assert.equal(n.evidence.refs.length, 1); assert.equal(n.score.ladder, 5)
        let inv = cli('--mode', 'invalidate', '--ids', row.id, '--why', 'test')
        assert.equal(inv.code, 0, inv.out); assert.match(inv.out, /標無效 1/)
        assert.equal(store.getNode(row.id).status, 'invalid')
        let rc = cli('--mode', 'reclaim')
        assert.equal(rc.code, 0, rc.out); assert.match(rc.out, /回收遺留認領 0/)
        let bad = cli('--mode', 'nope')
        assert.notEqual(bad.code, 0)
    })
    it('旗標 --rounds(1 至 100)、--stale-ms(非負整數)、--accept、--no-dream、--push 之收受;--help 載 --stale-ms 之用途', function () {
        this.timeout(120000)
        let root = path.join(t.dir, 'flags')
        let run = (...args) => { let r = spawnSync(process.execPath, [path.join(FD_PACK, 'src', 'cli.mjs'), '--config', path.join(FD_TEST, 'tools', 'toyConfig.mjs'), ...args], { env: { ...process.env, RSI_ROOT: root }, encoding: 'utf8', cwd: FD_PACK, windowsHide: true }); return { code: r.status, out: `${r.stdout}${r.stderr}` } }
        assert.equal(run('--mode', 'init').code, 0)
        for (let [args, code] of [
            [['auto', '--no-dream'], 0],
            [['dream', '--rounds', '1'], 0],
            [['dream', '--rounds', '100'], 0],
            [['dream', '--rounds', '0'], 2],
            [['dream', '--rounds', '101'], 2],
            [['dream', '--rounds', '1.5'], 2],
            [['dream', '--accept'], 0],
            [['turning', '--push'], 0],
            [['reclaim', '--stale-ms', '0'], 0],
            [['reclaim', '--stale-ms', '-1'], 2],
            [['reclaim', '--stale-ms=-1'], 2],
            [['reclaim', '--stale-ms', 'x'], 2],
        ]) {
            let r = run('--mode', ...args)
            assert.equal(r.code, code, `${args.join(' ')}\n${r.out}`)
        }
        assert.match(run('--help').out, /--stale-ms .*沒有行程編號之舊認領逾此毫秒數才回收/)
    })
    it('auto 之領域鉤子失敗 ⇒ 離開碼 1、印錯誤, 報告仍落地(2026-09-26 審查:原離開碼 0)', function () {
        this.timeout(120000)
        let root = path.join(t.dir, 'hookfail')
        let run = (...args) => { let r = spawnSync(process.execPath, [path.join(FD_PACK, 'src', 'cli.mjs'), '--config', path.join(FD_TEST, 'tools', 'toyConfig.mjs'), ...args], { env: { ...process.env, RSI_ROOT: root, RSI_TOY_HOOK_FAIL: '1' }, encoding: 'utf8', cwd: FD_PACK, windowsHide: true }); return { code: r.status, out: (r.stdout || '') + (r.stderr || '') } }
        assert.equal(run('--mode', 'init').code, 0)
        let a = run('--mode', 'auto')
        assert.equal(a.code, 1, a.out)
        assert.match(a.out, /第 1 輪完成/)
        assert.match(a.out, /領域鉤子失敗:toy 鉤子失敗/)
        assert.match(fs.readFileSync(path.join(root, 'rounds', 'r001', 'report.md'), 'utf8'), /## 領域鉤子失敗/)
    })
    it('寫入類模式之前置守門 cfg.beforeWrite:explore / evidence / reclaim 被擋(exit 3、未寫);乾跑與唯讀不經守門(2026-09-26)', function () {
        this.timeout(120000)
        let root = path.join(t.dir, 'guard')
        let run = (env, ...args) => { let r = spawnSync(process.execPath, [path.join(FD_PACK, 'src', 'cli.mjs'), '--config', path.join(FD_TEST, 'tools', 'toyConfig.mjs'), ...args], { env: { ...process.env, RSI_ROOT: root, ...env }, encoding: 'utf8', cwd: FD_PACK, windowsHide: true }); return { code: r.status, out: (r.stdout || '') + (r.stderr || '') } }
        assert.equal(run({}, '--mode', 'init').code, 0)
        let G = { RSI_TOY_GUARD: '1' }
        let e = run(G, '--mode', 'explore', '--by', 'g')
        assert.equal(e.code, 3, e.out); assert.match(e.out, /toy 守門拒絕:w-recursi cli --mode explore/)
        assert(!fs.existsSync(path.join(root, 'rounds', 'r001')), '被擋 ⇒ 未落輪次')
        assert.equal(run(G, '--mode', 'reclaim').code, 3)
        assert.equal(run(G, '--mode', 'evidence', '--node', 'x', '--ref', 'proof/x').code, 3)
        let d = run(G, '--mode', 'explore', '--dry')
        assert.equal(d.code, 0, d.out)
        assert.equal(run(G, '--mode', 'status').code, 0)
        assert.equal(run(G, '--mode', 'turning').code, 0, '唯讀之 turning 不經守門')
        assert.equal(run(G, '--mode', 'turning', '--push').code, 3, '--push 寫前緣 ⇒ 經守門')
    })

    //—— 2026-12-24:訊息不回顯給入值、以自有鍵判定(規則帳本 REC-14、REC-26)——
    const MARK = 'zzMARKzz'
    let tailOf = (r) => r.out.split(/\r?\n/)[0]
    let nodeFile = () => { let row = store.listIndex().find((r) => r.status === 'executed'); assert(row, '應有已執行之節點'); return { id: row.id, fp: path.join(makePaths(t.dir).nodes, `${row.id}.json.gz`) } }
    it('evidence --set 格式錯、constructor=1、未宣告之鍵、同鍵重複 ⇒ 離開碼 2, 訊息為固定文字而不含給入之鍵與值, 節點檔位元組未變', function () {
        this.timeout(60000)
        let { id, fp } = nodeFile()
        let b0 = fs.readFileSync(fp)
        let undeclared = '有證據鍵未於 cfg.evidenceKeys 宣告(已宣告:mech, usability, btcOK)'
        for (let [args, msg] of [
            [['--set', MARK], '--set 之第 1 組須為 k=v'], [['--set', `mech=true,1${MARK}=true`], '--set 之第 2 組須為 k=v'],
            //--set 重複給 ⇒ 拒(多組以逗號給於同一次)
            [['--set', 'mech=true', '--set', MARK], '--set 只可給一次'], [['--set=mech=true,usability=true', `--set=btcOK=1,${MARK}`], '--set 只可給一次'],
            [['--set', 'constructor=1'], undeclared], [['--set', 'toString=1'], undeclared], [['--set', `${MARK}=${MARK}`], undeclared], [['--set', `mech=true,${MARK}=1`], undeclared],
            [['--set', `mech=${MARK},mech=${MARK}`], '--set 之第 2 組之證據鍵重複給定(--set 與別名旗標擇一)'],
            [['--mech', 'true', '--set', `usability=1,mech=${MARK}`], '--set 之第 2 組之證據鍵重複給定(--set 與別名旗標擇一)'],
        ]) {
            let r = cli('--mode', 'evidence', '--node', id, ...args, '--ref', 'proof/bad')
            assert.strictEqual(r.code, 2, r.out)
            assert.ok(tailOf(r).startsWith(`${msg}(未執行任何動作`), `${args.join(' ')}:${r.out}`)
            assert.ok(!r.out.includes(MARK), r.out)
        }
        assert.ok(fs.readFileSync(fp).equals(b0), '節點檔未變')
    })
    it('evidence --set __proto__=1 ⇒ 離開碼 2, 訊息「--set 之第 1 組之鍵不可為 __proto__」, 節點檔位元組未變(cfg.evidenceKeys 有無皆同;原無者以離開碼 0 結束而未寫入)', function () {
        this.timeout(60000)
        let { id, fp } = nodeFile()
        let b0 = fs.readFileSync(fp)
        //無 evidenceKeys 之設定檔:沿用玩具設定而去除該鍵
        let fpCfg = path.join(t.dir, 'noKeysConfig.mjs')
        fs.writeFileSync(fpCfg, `import base from ${JSON.stringify(pathToFileURL(path.join(FD_TEST, 'tools', 'toyConfig.mjs')).href)}\nlet { evidenceKeys, ...cfg } = base\nexport default cfg\n`)
        let withCfg = (fpCfg) => (...args) => { let r = spawnSync(process.execPath, [path.join(FD_PACK, 'src', 'cli.mjs'), '--config', fpCfg, ...args], { env: { ...process.env, RSI_ROOT: t.dir }, encoding: 'utf8', cwd: FD_PACK, windowsHide: true }); return { code: r.status, out: (r.stdout || '') + (r.stderr || '') } }
        let noKeys = withCfg(fpCfg)
        for (let [name, run] of [['有', cli], ['無', noKeys]]) {
            let r = run('--mode', 'evidence', '--node', id, '--set', '__proto__=1', '--ref', 'proof/bad')
            assert.strictEqual(r.code, 2, `${name}:${r.out}`)
            assert.ok(tailOf(r).startsWith('--set 之第 1 組之鍵不可為 __proto__(未執行任何動作'), `${name}:${r.out}`)
        }
        //宣告為空清單 ⇒ 任何鍵皆未宣告, 已宣告處列「無」
        let fpEmpty = path.join(t.dir, 'emptyKeysConfig.mjs')
        fs.writeFileSync(fpEmpty, `import base from ${JSON.stringify(pathToFileURL(path.join(FD_TEST, 'tools', 'toyConfig.mjs')).href)}\nexport default { ...base, evidenceKeys: [] }\n`)
        let e0 = withCfg(fpEmpty)('--mode', 'evidence', '--node', id, '--set', 'k=1', '--ref', 'proof/bad')
        assert.strictEqual(e0.code, 2, e0.out)
        assert.ok(tailOf(e0).startsWith('有證據鍵未於 cfg.evidenceKeys 宣告(已宣告:無)(未執行任何動作'), e0.out)
        assert.ok(fs.readFileSync(fp).equals(b0), '節點檔未變')
        //無 evidenceKeys 者:與原型鏈同名之鍵為一般之鍵(原誤判為重複給定)
        let ok = noKeys('--mode', 'evidence', '--node', id, '--set', 'constructor=1', '--ref', 'proof/ok')
        assert.strictEqual(ok.code, 0, ok.out)
        assert.strictEqual(store.getNode(id).evidence.constructor, 1)
    })
    it('evidence --node 之節點不存在 ⇒ 離開碼 2、stderr 一行「--node 之節點不存在」而不含給入值與路徑, 節點檔未增;--set 有誤者先報 --set', function () {
        this.timeout(60000)
        let { id, fp } = nodeFile()
        let ls = () => fs.readdirSync(path.dirname(fp)).sort()
        let l0 = ls()
        let b0 = fs.readFileSync(fp)
        for (let node of [MARK, `../${MARK}`, id.toUpperCase() === id ? id.toLowerCase() : id.toUpperCase()]) {
            let r = cli('--mode', 'evidence', '--node', node, '--set', 'mech=true', '--ref', 'proof/x')
            assert.strictEqual(r.code, 2, r.out)
            assert.match(r.out, /^--node 之節點不存在\(未執行任何動作[^\r\n]*\)\r?\n$/, `${node}:${r.out}`)
            assert.ok(!r.out.includes(node) && !r.out.includes(t.dir), r.out)
        }
        let r = cli('--mode', 'evidence', '--node', MARK, '--set', MARK, '--ref', 'proof/x')
        assert.ok(tailOf(r).startsWith('--set 之第 1 組須為 k=v(未執行任何動作'), r.out)
        //全新之狀態根:被拒者不建夾(訊息稱未執行任何動作)
        let fdNew = path.join(t.dir, 'fresh-evidence')
        for (let args of [['--node', MARK, '--set', 'mech=true'], ['--node', id, '--set', MARK], ['--node', id, '--set', 'nope=1']]) {
            let r = spawnSync(process.execPath, [path.join(FD_PACK, 'src', 'cli.mjs'), '--config', path.join(FD_TEST, 'tools', 'toyConfig.mjs'), '--mode', 'evidence', ...args, '--ref', 'proof/x'], { env: { ...process.env, RSI_ROOT: fdNew }, encoding: 'utf8', cwd: FD_PACK, windowsHide: true })
            assert.strictEqual(r.status, 2, r.stderr)
            assert.ok(!fs.existsSync(fdNew), args.join(' '))
        }
        assert.deepStrictEqual(ls(), l0)
        assert.ok(fs.readFileSync(fp).equals(b0), '節點檔未變')
    })
    it('--config 之檔不存在(或為資料夾)⇒ 離開碼 2、stderr 一行「--config 之檔不存在」而不含路徑;檔存在而其內容拋錯者照拋(離開碼 1)', function () {
        this.timeout(60000)
        let run = (cfg, ...args) => {
            let r = spawnSync(process.execPath, [path.join(FD_PACK, 'src', 'cli.mjs'), '--config', cfg, ...args], { env: { ...process.env, RSI_ROOT: t.dir }, encoding: 'utf8', cwd: FD_PACK, windowsHide: true })
            return { code: r.status, out: r.stdout, err: r.stderr }
        }
        let fd = path.join(t.dir, `${MARK}dir`)
        fs.mkdirSync(fd)
        for (let cfg of [path.join(t.dir, `${MARK}.mjs`), fd, `./${MARK}/none.mjs`]) {
            let r = run(cfg, '--mode', 'status')
            assert.deepStrictEqual([r.code, r.out], [2, ''], r.err)
            assert.match(r.err, /^--config 之檔不存在\(未執行任何動作[^\r\n]*\)\r?\n$/)
            assert.ok(!r.err.includes(MARK), r.err)
        }
        //內容拋錯、內容引用不存在之模組:照拋
        for (let [name, text, re] of [['throws', 'throw new Error(\'設定檔自拋\')\n', /設定檔自拋/], ['badImport', 'import \'./none-of-this.mjs\'\nexport default {}\n', /ERR_MODULE_NOT_FOUND/]]) {
            let fp = path.join(t.dir, `${name}Config.mjs`)
            fs.writeFileSync(fp, text)
            let r = run(fp, '--mode', 'status')
            assert.strictEqual(r.code, 1, r.err)
            assert.match(r.err, re)
        }
    })
    it('decide 不存在之提案 ⇒ 離開碼 2, 訊息「提案帳無此筆」而不含給入之 id, 未建治理之檔', function () {
        this.timeout(60000)
        let fd = path.join(t.dir, 'governance')
        let ls = () => (fs.existsSync(fd) ? fs.readdirSync(fd, { recursive: true }).sort() : null)
        let l0 = ls()
        let r = cli('--mode', 'decide', '--id', MARK, '--accept', '--why', MARK)
        assert.strictEqual(r.code, 2, r.out)
        assert.ok(tailOf(r).startsWith('提案帳無此筆(未執行任何動作'), r.out)
        assert.ok(!r.out.includes(MARK), r.out)
        assert.deepStrictEqual(ls(), l0)
    })
})

//進入點判定(2026-12-24):經目錄連結執行時 argv[1] 為連結路徑而 import.meta.url 為實際路徑 ⇒ 原比對路徑文字即判為非進入點, 命令列無輸出而離開碼 0
describe('core/cli isMainModule:經目錄連結執行亦為進入點;判不出者 false 而不拋', function () {
    this.timeout(60000)
    let t, link
    before(() => { t = makeTmp('cliLink'); link = path.join(t.dir, 'pkg'); fs.symlinkSync(FD_PACK, link, 'junction') })
    after(() => {
        //先拆連結並確認目標仍在, 才遞迴刪除
        fs.rmdirSync(link)
        assert.ok(!fs.existsSync(link) && fs.existsSync(path.join(FD_PACK, 'package.json')), '連結已拆而目標完好')
        t.cleanup()
    })
    let run = (args, cwd = FD_PACK) => { let r = spawnSync(process.execPath, args, { encoding: 'utf8', cwd, windowsHide: true }); return { code: r.status, out: r.stdout || '', err: r.stderr || '' } }
    it('以目錄連結之路徑起 slotsCli.mjs --help ⇒ 有輸出、離開碼 0, 與實際路徑者同', () => {
        let real = run([path.join(FD_PACK, 'src', 'core', 'slotsCli.mjs'), '--help'])
        let viaLink = run([path.join(link, 'src', 'core', 'slotsCli.mjs'), '--help'])
        assert.strictEqual(real.code, 0, real.err); assert.match(real.out, /--status/)
        assert.deepStrictEqual(viaLink, real)
    })
    it('非 file: 之 URL、空字串、undefined、數字 ⇒ false 不拋', () => {
        for (let v of ['https://example.com/a.mjs', '', undefined, null, 5, {}, 'file://']) { assert.strictEqual(isMainModule(v), false, String(v)) }
    })
    it('被匯入者 false、進入檔 true、無 argv[1] ⇒ false(行為保持)', () => {
        let entry = pathToFileURL(process.argv[1]).href
        assert.strictEqual(isMainModule(entry), true)
        assert.strictEqual(isMainModule(import.meta.url), false, '本檔為被匯入者')
        let argv = process.argv
        try { process.argv = [argv[0]]; assert.strictEqual(isMainModule(entry), false) }
        finally { process.argv = argv }
    })
})
