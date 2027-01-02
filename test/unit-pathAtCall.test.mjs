import assert from 'assert/strict'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { spawnSync } from 'child_process'
import { pathToFileURL } from 'url'
import { makeTmp, FD_TEST } from './tools/tmpdir.mjs'


//檔案與資料夾路徑於呼叫當時定案(規則帳本 REC-28):相對路徑於呼叫(建構、取得)當下依當時之工作目錄定案, 其後切換工作目錄不使讀、寫、刪落到另一處之同名項目;
//  回傳值維持使用端所給之原字串
//  各案於子行程內執行(工作目錄屬整個行程):甲夾內呼叫 → 切到放有同名項目之乙夾 → 斷言結果在甲夾而乙夾逐位不變
const FD_SRC = path.join(FD_TEST, '..', 'src')
const CHILD = path.join(FD_TEST, 'tools', 'pathAtCallChild.mjs')
//評估器(甲、乙各一份而回傳值不同 ⇒ 由回傳值即知載入的是哪一份)
let evaluatorOf = (tag) => `import fs from 'fs'
export let evaluate = async (spec) => {
    if (spec.exit) { process.exit(3) }
    let t0 = Date.now()
    while (spec.waitFor && !fs.existsSync(spec.waitFor)) {
        if (Date.now() - t0 > 30000) { throw new Error('等不到訊號檔') }
        await new Promise((r) => setTimeout(r, 20))
    }
    return { from: '${tag}', cwd: process.cwd() }
}
`
let put = (fd, files) => {
    for (let [rel, s] of Object.entries(files)) {
        let fp = path.join(fd, rel)
        fs.mkdirSync(path.dirname(fp), { recursive: true })
        fs.writeFileSync(fp, s)
    }
}
//夾之內容:相對路徑 → 雜湊(夾 ⇒ 'dir')
let treeOf = (fd) => Object.fromEntries(fs.readdirSync(fd, { withFileTypes: true, recursive: true }).map((e) => {
    let fp = path.join(e.parentPath ?? e.path, e.name)
    return [path.relative(fd, fp).split(path.sep).join('/'), e.isDirectory() ? 'dir' : crypto.createHash('sha256').update(fs.readFileSync(fp)).digest('hex').slice(0, 16)]
}).sort((x, y) => (x[0] < y[0] ? -1 : 1)))

describe('檔案與資料夾路徑於呼叫當時定案(切換工作目錄)', function () {
    //各案皆起子行程(部分再起 worker)
    this.timeout(180000)
    let t
    before(() => {
        t = makeTmp('pathAtCall')
    })
    after(() => t.cleanup())

    //甲、乙兩夾:乙夾放甲夾將產生之各項之同名者
    let mkDirs = (name) => {
        let root = path.join(t.dir, name)
        for (let d of ['a', 'b']) {
            fs.mkdirSync(path.join(root, d), { recursive: true })
        }
        let fdA = fs.realpathSync(path.join(root, 'a'))
        let fdB = fs.realpathSync(path.join(root, 'b'))
        put(fdA, { 'ev.mjs': evaluatorOf('a'), 'sub/ev.mjs': evaluatorOf('a/sub'), 'r1/keep.txt': 'a' })
        put(fdB, {
            'ev.mjs': evaluatorOf('b'),
            'sub/ev.mjs': evaluatorOf('b/sub'),
            'r1/keep.txt': 'b',
            't/jobs/T1/keep.txt': 'other',
            't/jobs/T1/w0.log': 'other log\n',
            't/jobs/T1/out_w0.jsonl': '{"id":"z","key":"z","ok":true}\n',
            'logs/T1.log': 'other archive\n',
            //無持有者檔之槽:釋放時若依另一處解析, 會把它當成自己之槽刪掉
            'slots/s0/keep.txt': 'other',
            'slots2/s0/keep.txt': 'other',
            'lk/.lock_x/owner': `${process.pid} ${new Date().toISOString()} othertoken`,
            'r1/.alive.json': 'other beat',
        })
        return { fdA, fdB, treeB: treeOf(fdB) }
    }
    let spawnNode = (args, opt) => spawnSync(process.execPath, args, { encoding: 'utf8', windowsHide: true, timeout: 90000, ...opt })
    //執行一案 ⇒ { fdA, res }(乙夾逐位不變於此一律斷言)
    let run = (name) => {
        let { fdA, fdB, treeB } = mkDirs(name)
        let r = spawnNode([CHILD, FD_SRC, name, fdA, fdB], { cwd: fdA })
        let line = r.stdout.split('\n').find((s) => s.startsWith('@@'))
        assert.ok(line, `${name}:子行程未印出結果(exit ${r.status})\n${r.stderr.slice(-1500)}`)
        //規則:其後切換工作目錄不使讀、寫、刪落到另一處之同名項目
        assert.deepEqual(treeOf(fdB), treeB, `${name}:乙夾逐位不變`)
        return { fdA, res: JSON.parse(line.slice(2)) }
    }
    let inA = (fdA, ...s) => fs.existsSync(path.join(fdA, ...s))

    it('PC01 runJobs:讀回之後、提交之前切換 ⇒ commit 刪甲夾之工作夾、日誌歸檔於甲夾;回傳之 fd 與 log 為原字串', function () {
        let { fdA, res } = run('commit')
        assert.deepEqual(res.a, { ok: true, raw: { from: 'a', cwd: fdA }, error: null })
        //規則:回傳值維持使用端所給之原字串(tmpDir 't'、logDir 'logs')
        assert.equal(res.fd, path.join('t', 'jobs', 'T1'))
        assert.deepEqual(res.commit, { removed: true, why: '已提交, 全部 job 成功讀回', log: path.join('logs', 'T1.log') })
        assert.equal(inA(fdA, 't', 'jobs', 'T1'), false, '甲夾之工作夾已刪')
        assert.match(fs.readFileSync(path.join(fdA, 'logs', 'T1.log'), 'utf8'), /--- w0\.log ---/, '日誌歸檔於甲夾')
    })
    it('PC02 runJobs:呼叫後立即切換 ⇒ 讀回、釋放槽位、撤標記與提交皆在甲夾', function () {
        let { fdA, res } = run('switch')
        assert.deepEqual(res.a, { ok: true, raw: { from: 'a', cwd: fdA }, error: null })
        assert.equal(res.commit.removed, true, JSON.stringify(res.commit))
        assert.equal(inA(fdA, 't', 'jobs', 'T1'), false)
        //規則:槽位於 worker 結束時釋放(釋放之目標為取得當時之槽)
        assert.deepEqual(fs.readdirSync(path.join(fdA, 'slots')), ['.max'], '甲夾之槽位已釋放')
        assert.equal(inA(fdA, 'logs', 'T1.log'), true)
    })
    it('PC03 runJobs:路徑皆為絕對者, 切換與否結果相同;回傳之 fd 與 log 為所給之絕對路徑', function () {
        let { fdA, res } = run('absolute')
        assert.deepEqual(res.a, { ok: true, raw: { from: 'a', cwd: fdA }, error: null })
        assert.equal(res.fd, path.join(fdA, 't', 'jobs', 'T1'))
        assert.deepEqual(res.commit, { removed: true, why: '已提交, 全部 job 成功讀回', log: path.join(fdA, 'logs', 'T1.log') })
        assert.deepEqual(fs.readdirSync(path.join(fdA, 'slots')), ['.max'])
    })
    it('PC04 runJobs:切換之後才補起之 worker, 其工作目錄(未給 cwd)為呼叫當時者 ⇒ 載入甲夾之評估器', function () {
        let { fdA, res } = run('replace')
        assert.equal(res.nWorkers, 2, '第一件使 worker 非正常結束 ⇒ 補起一個')
        assert.deepEqual(res.b, { ok: true, raw: { from: 'a', cwd: fdA }, error: null })
    })
    it('PC05 runJobs:cwd 給相對路徑 ⇒ 依呼叫當時定案(補起者亦然);相對之 tmpDir 依呼叫端之工作目錄, 與 worker 之 cwd 無關', function () {
        let { fdA, res } = run('cwd')
        assert.equal(res.nWorkers, 2)
        assert.deepEqual(res.b, { ok: true, raw: { from: 'a/sub', cwd: path.join(fdA, 'sub') }, error: null })
        assert.equal(inA(fdA, 't', 'jobs', 'T1', 'out_w1.jsonl'), true, '工作夾在甲夾之 t 之下')
    })
    it('PC06 runJobs:運行中補槽(計時器內)取的是呼叫當時之槽位夾, 結束後全部釋放', function () {
        let { fdA, res } = run('expand')
        assert.equal(res.nWorkers, 2, '補槽加開一個')
        assert.equal(res.w.ok, true, res.w.error); assert.equal(res.b.ok, true, res.b.error)
        assert.deepEqual(fs.readdirSync(path.join(fdA, 'slots')), ['.max'])
    })
    it('PC07 acquireSlots / tryAcquireSlots 以相對之槽位夾取得, 切換後 releaseSlots ⇒ 釋放甲夾之槽;handle 之鍵與 fd 之字串不變', () => {
        let { fdA, res } = run('slots')
        assert.deepEqual(fs.readdirSync(path.join(fdA, 'slots')), ['.max'], 'acquireSlots 取得者已釋放')
        assert.deepEqual(fs.readdirSync(path.join(fdA, 'slots2')), ['.max'], 'tryAcquireSlots 取得者已釋放')
        //規則:回傳值維持原字串;handle 之形狀 { i, fd, token }
        assert.deepEqual(res.fds, [path.join('slots', 's0'), path.join('slots2', 's0')])
        assert.deepEqual(res.keys, [['i', 'fd', 'token'], ['i', 'fd', 'token']])
    })
    it('PC08 withLock:臨界區之函數切換了工作目錄 ⇒ 仍釋放甲夾之鎖', () => {
        let { fdA, res } = run('lock')
        assert.equal(res.r, 7)
        assert.deepEqual(fs.readdirSync(path.join(fdA, 'lk')), [], '甲夾之鎖夾已刪')
    })
    it('PC09 startHeartbeat:切換後之心跳寫於甲夾, stop(true) 刪甲夾之心跳檔;回傳之 fp 為原字串', () => {
        let { res } = run('heartbeat')
        assert.deepEqual(res, { fp: path.join('r1', '.alive.json'), n: 1, beaten: true, left: false })
    })
    it('PC10 createRsi:runnerOpt() 之 cwd(未給與相對)與 logDir 依建立當時之工作目錄定案', () => {
        let { fdA, res } = run('rsi')
        assert.deepEqual(res, [
            { cwd: fdA, logDir: path.join(fdA, 'logs'), tmpDir: path.join(fdA, 'rt', 'tmp') },
            { cwd: path.join(fdA, 'sub'), logDir: path.join(fdA, 'logs'), tmpDir: path.join(fdA, 'rt', 'tmp') },
        ])
    })
    it('PC11 cli:設定模組於載入時切換了工作目錄 ⇒ --out 仍寫於命令列執行當時之工作目錄', function () {
        let { fdA, fdB } = mkDirs('cli')
        put(fdB, { 'out.md': 'other' })
        put(fdA, { 'cfg.mjs': [`import cfg from '${pathToFileURL(path.join(FD_TEST, 'tools', 'toyConfig.mjs')).href}'`, 'process.chdir(process.env.RSI_TEST_TO)', 'export default cfg', ''].join('\n') })
        let treeB = treeOf(fdB)
        let r = spawnNode([path.join(FD_SRC, 'cli.mjs'), '--config', 'cfg.mjs', '--mode', 'arms', '--out', 'out.md'], { cwd: fdA, env: { ...process.env, RSI_ROOT: path.join(t.dir, 'cli', 'root'), RSI_TEST_TO: fdB } })
        assert.equal(r.status, 0, r.stderr.slice(-1500))
        assert.deepEqual(treeOf(fdB), treeB, '乙夾逐位不變')
        assert.match(fs.readFileSync(path.join(fdA, 'out.md'), 'utf8'), /cfg\.arms\.catalog 未給/)
        assert.ok(r.stdout.includes(`已寫 ${path.join(fdA, 'out.md')}`), r.stdout)
    })
    it('PC12 worker:評估器之 createContext 切換了工作目錄 ⇒ 佇列、認領夾、清單與 out 檔仍為啟動當時者', function () {
        let worker = path.join(FD_SRC, 'eval', 'worker.mjs')
        let files = (tag) => ({
            'evc.mjs': `export let createContext = async () => { process.chdir(process.env.RSI_TEST_TO); return {} }\nexport let evaluate = async (spec) => ({ n: spec.n })\n`,
            'q.json': JSON.stringify([{ id: `${tag}q`, key: `${tag}q`, spec: { n: 1 } }]),
            'jobs.json': JSON.stringify([{ id: `${tag}j`, key: `${tag}j`, spec: { n: 2 } }]),
        })
        let { fdA, fdB } = mkDirs('worker')
        put(fdA, files('a')); put(fdB, files('b'))
        let treeB = treeOf(fdB)
        for (let [args, fpOut, id] of [[['--queue', 'q.json', '--claims', 'cl'], 'outq.jsonl', 'aq'], [['--jobs', 'jobs.json'], 'outj.jsonl', 'aj']]) {
            let r = spawnNode([worker, '--module', './evc.mjs', ...args, '--out', fpOut], { cwd: fdA, env: { ...process.env, RSI_TEST_TO: fdB } })
            assert.equal(r.status, 0, r.stderr.slice(-1500))
            let rows = fs.readFileSync(path.join(fdA, fpOut), 'utf8').split('\n').filter(Boolean).map((s) => JSON.parse(s))
            assert.deepEqual(rows.map((x) => [x.id, x.ok]), [[id, true]], fpOut)
        }
        assert.equal(inA(fdA, 'cl', '0'), true, '認領夾在甲夾')
        assert.deepEqual(treeOf(fdB), treeB, '乙夾逐位不變')
    })
})
