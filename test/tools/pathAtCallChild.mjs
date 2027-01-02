import fs from 'fs'
import path from 'path'
import { pathToFileURL } from 'url'


//路徑於呼叫當時定案之子行程(unit-pathAtCall 用;REC-28):工作目錄屬整個行程, 故各案另起一個行程
//  用法: node pathAtCallChild.mjs <src 夾> <案名> <甲夾> <乙夾>;起始工作目錄 = 甲夾, 各案於呼叫之後(或取得之後)切到乙夾
//    <src 夾> 由參數給:同一份腳本可對另一版之 src 執行(先紅後綠之對照)
//  結束前以一行 `@@<JSON>` 印出結果(其前之輸出為被測物自己之 stderr / stdout)
let [fdSrc, name, fdA, fdB] = process.argv.slice(2)
let imp = (rel) => import(pathToFileURL(path.join(fdSrc, rel)).href)
let out = (o) => process.stdout.write(`\n@@${JSON.stringify(o)}\n`)
let job = (id, spec = {}) => ({ id, spec })
let base = { mode: 'spawn', evaluatorModule: './ev.mjs', workers: 1, tag: 'T1' }
let rowOf = (r, id) => {
    let { ok, raw = null, error = null } = r.results.get(id)
    return { ok, raw, error }
}

let cases = {
    //結果已讀回, 提交之前才切換(commit 刪工作夾、歸檔日誌)
    commit: async () => {
        let { runJobs } = await imp('eval/runner.mjs')
        let r = await runJobs([job('a')], { ...base, tmpDir: 't', keepDir: false, logDir: 'logs', reclaimDays: 0 })
        process.chdir(fdB)
        return { fd: r.fd, a: rowOf(r, 'a'), commit: r.commit() }
    },
    //呼叫後立即切換(讀回、釋放槽位、撤標記、提交皆在其後)
    switch: async () => {
        let { runJobs } = await imp('eval/runner.mjs')
        let p = runJobs([job('a')], { ...base, tmpDir: 't', keepDir: false, logDir: 'logs', reclaimDays: 0, slots: { dir: 'slots', max: 1 } })
        process.chdir(fdB)
        let r = await p
        return { fd: r.fd, a: rowOf(r, 'a'), commit: r.commit() }
    },
    //各路徑皆給絕對路徑(對照:切換與否無關)
    absolute: async () => {
        let { runJobs } = await imp('eval/runner.mjs')
        let j = (...s) => path.join(fdA, ...s)
        let p = runJobs([job('a')], { ...base, evaluatorModule: j('ev.mjs'), tmpDir: j('t'), cwd: fdA, keepDir: false, logDir: j('logs'), reclaimDays: 0, slots: { dir: j('slots'), max: 1 } })
        process.chdir(fdB)
        let r = await p
        return { fd: r.fd, a: rowOf(r, 'a'), commit: r.commit() }
    },
    //切換之後才補起之 worker(第一件使 worker 以非 0 結束):其工作目錄(未給 cwd)亦為呼叫當時者
    replace: async () => {
        let { runJobs } = await imp('eval/runner.mjs')
        let p = runJobs([job('x', { exit: true }), job('b')], { ...base, tmpDir: path.join(fdA, 't') })
        process.chdir(fdB)
        let r = await p
        return { nWorkers: r.nWorkers, b: rowOf(r, 'b') }
    },
    //cwd 給相對路徑:相對之 tmpDir 不因 worker 之工作目錄不同而失聯;切換之後才補起者仍在原來之 cwd
    cwd: async () => {
        let { runJobs } = await imp('eval/runner.mjs')
        let p = runJobs([job('x', { exit: true }), job('b')], { ...base, tmpDir: 't', cwd: 'sub' })
        process.chdir(fdB)
        let r = await p
        return { nWorkers: r.nWorkers, b: rowOf(r, 'b') }
    },
    //運行中補槽(計時器內之試取):切換之後取的仍是呼叫當時之槽位夾
    expand: async () => {
        let { runJobs } = await imp('eval/runner.mjs')
        let { acquireSlots, releaseSlots } = await imp('core/slots.mjs')
        let held = acquireSlots(path.join(fdA, 'slots'), { want: 1, max: 2 })
        //第一件等到第二個 worker 起來才完成(以 go 檔為訊號)
        let onTrace = (e) => {
            if (e.type === 'spawn' && e.worker === 1) {
                fs.writeFileSync(path.join(fdA, 'go'), '')
            }
        }
        let p = runJobs([job('w', { waitFor: path.join(fdA, 'go') }), job('b')], { ...base, workers: 2, tmpDir: path.join(fdA, 't'), slots: { dir: 'slots', max: 2 }, expandMs: 30, onTrace })
        process.chdir(fdB)
        releaseSlots(held)
        let r = await p
        return { nWorkers: r.nWorkers, w: rowOf(r, 'w'), b: rowOf(r, 'b') }
    },
    //槽位之取得與釋放之間切換
    slots: async () => {
        let { acquireSlots, tryAcquireSlots, releaseSlots } = await imp('core/slots.mjs')
        let hs = [...acquireSlots('slots', { want: 1, max: 1 }), ...tryAcquireSlots('slots2', { want: 1, max: 1 })]
        process.chdir(fdB)
        releaseSlots(hs)
        return { fds: hs.map((h) => h.fd), keys: hs.map((h) => Object.keys(h)) }
    },
    //臨界區之函數切換了工作目錄
    lock: async () => {
        let { withLock } = await imp('core/lock.mjs')
        let fn = () => {
            process.chdir(fdB)
            return 7
        }
        return { r: withLock(fn, { dir: 'lk', name: 'x' }) }
    },
    //心跳:計時器觸發與停止刪檔皆在切換之後(截下計時器之回調, 不等實際間隔)
    heartbeat: async () => {
        let beats = []
        let setIntervalReal = globalThis.setInterval
        globalThis.setInterval = (f) => {
            beats.push(f)
            return { unref() {} }
        }
        let { startHeartbeat } = await imp('loop/generation.mjs')
        let hb = startHeartbeat('r1')
        globalThis.setInterval = setIntervalReal
        let read = () => fs.readFileSync(path.join(fdA, 'r1', '.alive.json'), 'utf8')
        fs.writeFileSync(path.join(fdA, 'r1', '.alive.json'), 'old')
        process.chdir(fdB)
        for (let f of beats) {
            f()
        }
        let beaten = read() !== 'old'
        hb.stop(true)
        return { fp: hb.fp, n: beats.length, beaten, left: fs.existsSync(path.join(fdA, 'r1', '.alive.json')) }
    },
    //createRsi 建立之後才組 runner 之選項
    rsi: async () => {
        let { createRsi } = await imp('index.mjs')
        let { makeDomain } = await import('./toy.mjs')
        let mk = (ev) => createRsi({ root: 'rt', domain: makeDomain({ evaluator: { module: './ev.mjs', ...ev } }), runner: { logDir: 'logs' } })
        let rs = [mk({}), mk({ cwd: 'sub' })]
        process.chdir(fdB)
        return rs.map((rsi) => {
            let { cwd, logDir, tmpDir } = rsi.runnerOpt()
            return { cwd, logDir, tmpDir }
        })
    },
}

out(await cases[name]())
