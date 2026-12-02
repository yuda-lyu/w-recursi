import assert from 'assert'
import fs from 'fs'
import path from 'path'
import * as P from '../src/core/paths.mjs' //命名空間匯入:改前之碼無新匯出時本檔仍可載入(RI04 / RI05 以既有 API 於改前之碼上以斷言失敗)
import { createRsi, roundDirs, peekRound, allocateRound, loadSummaries } from '../src/index.mjs'
import { debtStreakOf } from '../src/loop/generation.mjs'
import { makeDomain } from './tools/toy.mjs'
import { makeTmp } from './tools/tmpdir.mjs'


//輪夾之名與數值序(2026-10-09;審查:explore 之 roundDirs 原以字典序排 ⇒ r1000 起 [r1000, r998, r999] 之末為 r999, 摘要之序亂)
//  RI01 isRoundDir:正規名(r001 … r999、r1000 …)是;r000、4 位以上之前導零(r0999 / r01000)、r52 / r1、大寫、空白、非數字、空、非字串 否
//  RI02 雙射:n = 1 … 12,000 之 roundNameOf 皆為輪夾名且 roundNumOf 還原;r + 3 ~ 5 位數字之全部字串(111,000 個)⇒ isRoundDir ⟺ (數值 ≥ 1 ∧ roundNameOf(數值) = 原字串);ROUND_NAME_SRC 可組他形
//  RI03 listRoundDirs:r998 / r999 / r1000 / r1001 與非正規名、他檔 ⇒ [r998, r999, r1000, r1001];夾不存在 ⇒ []
//  RI04 roundDirs / peekRound / allocateRound / loadSummaries 跨 r1000:依輪號(peek 1002、取號 r1002、摘要 998 → 1001);fdRound 與 roundNameOf 同式
//  RI05 消費者:連續欠額 debtStreakOf(loadSummaries) 以輪號序之末尾計(字典序之末為 r999 ⇒ 欠額之連續中斷);createRsi 之 summaries() 同序
//  RI06 ~ RI09 allocateRound 撞號後之取號(第 810 項;原 n = peekRound + k:撞號後他方之輪夾已使 peekRound 前進, 再加 k 即重複計入而跳號):
//    RI06 撞號一次 ⇒ 取撞號之下一號(不跳號);RI07 連續撞號 ⇒ 每圈只前進 1 而不跳號;
//    RI08 peekRound 看不見之占用(peek 之視野停滯;真 fs 上如大小寫不分之檔案系統之 R003)⇒ 仍每圈前進、不原地重試(修前亦綠:行為保持);RI09 全部取不到 ⇒ 拋錯條件不變(試 10000 號、各一次)
//    他行程之搶號以真實檔案操作模擬(於 fdRound 被呼叫之時、即 peekRound 之後 mkdirSync 之前, 真的建同名夾 ⇒ 真的 EEXIST;不令任何查詢謊報)
describe('core/paths:輪夾之名與數值序', function () {
    let { ROUND_NAME_SRC, isRoundDir, roundNumOf, roundNameOf, listRoundDirs, makePaths } = P
    let t
    before(() => { t = makeTmp('roundId') })
    after(() => { t.cleanup() })
    let mkRounds = (root, specs) => {
        let paths = makePaths(root)
        paths.ensure()
        for (let [name, sum] of specs) { let fd = path.join(paths.rounds, name); fs.mkdirSync(fd, { recursive: true }); if (sum) { fs.writeFileSync(path.join(fd, 'summary.json'), JSON.stringify(sum)) } }
        return paths
    }

    it('RI01 isRoundDir:正規名是、前導零 / r000 / 非法名否', () => {
        for (let s of ['r001', 'r052', 'r099', 'r100', 'r177', 'r999', 'r1000', 'r1001', 'r12345', 'r999999999999999']) { assert.equal(isRoundDir(s), true, s) }
        for (let s of ['r000', 'r0000', 'r0001', 'r0999', 'r01000', 'r52', 'r1', 'r', 'R052', ' r052', 'r052 ', 'r05a', 'r1000.tmp', 'rr100', '052', '', 'r1000000000000000', 'r-01', 'r1e3']) { assert.equal(isRoundDir(s), false, JSON.stringify(s)) }
        for (let x of [null, undefined, 52, ['r052'], { r: 1 }]) { assert.equal(isRoundDir(x), false, String(x)); assert.equal(roundNumOf(x), null) }
        assert.equal(roundNumOf('r0999'), null)
        assert.equal(roundNumOf('r1000'), 1000)
    })
    it('RI02 雙射:roundNameOf ↔ roundNumOf;3 ~ 5 位之全部字串與正規形之判定一致;ROUND_NAME_SRC 可組他形', () => {
        for (let n = 1; n <= 12000; n++) { let s = roundNameOf(n); assert.equal(isRoundDir(s), true, s); assert.equal(roundNumOf(s), n) }
        let nOk = 0
        for (let len = 3; len <= 5; len++) {
            for (let k = 0; k < 10 ** len; k++) {
                let s = `r${String(k).padStart(len, '0')}`
                let want = k >= 1 && roundNameOf(k) === s
                if (isRoundDir(s) !== want) { assert.fail(`${s}:isRoundDir ${isRoundDir(s)} ≠ 正規形判定 ${want}`) }
                if (want) { nOk++ }
            }
        }
        assert.equal(nOk, 999 + 9000 + 90000, '3 位 999 個(r001 ~ r999)+ 4 位 9,000 個 + 5 位 90,000 個')
        let re = new RegExp(`^(${ROUND_NAME_SRC})_(\\d+)\\.log$`)
        assert.deepEqual('r1000_123.log'.match(re).slice(1), ['r1000', '123'])
        assert.equal(re.test('r0999_1.log'), false)
    })
    it('RI03 listRoundDirs:依輪號升冪;非正規名與他檔不列;夾不存在 ⇒ []', () => {
        let fd = path.join(t.dir, 'list')
        for (let d of ['r1001', 'r998', 'r1000', 'r999', 'r0999', 'r000', 'notes', 'r1000.tmp']) { fs.mkdirSync(path.join(fd, d), { recursive: true }) }
        fs.writeFileSync(path.join(fd, 'r997'), 'x') //同名之檔亦列(與舊行為同:只依名)
        assert.deepEqual(listRoundDirs(fd), ['r997', 'r998', 'r999', 'r1000', 'r1001'])
        assert.deepEqual(listRoundDirs(path.join(t.dir, 'nope')), [])
    })
    it('RI04 roundDirs / peekRound / allocateRound / loadSummaries 跨 r1000(字典序會取 r999 為末)', () => {
        let paths = mkRounds(path.join(t.dir, 'cross'), [['r998', { round: 998 }], ['r999', { round: 999 }], ['r1000', { round: 1000 }], ['r1001', { round: 1001 }]])
        assert.deepEqual(roundDirs(paths), ['r998', 'r999', 'r1000', 'r1001'])
        assert.equal(peekRound(paths), 1002)
        let a = allocateRound(paths)
        assert.equal(a.round, 1002); assert.equal(path.basename(a.fd), 'r1002'); assert(fs.existsSync(a.fd))
        assert.equal(paths.fdRound(1002), path.join(paths.rounds, roundNameOf(1002)))
        assert.equal(path.basename(paths.fdRound(7)), 'r007')
        assert.deepEqual(loadSummaries(paths).map((s) => s.round), [998, 999, 1000, 1001], '無 summary 之 r1002 不列;其餘依輪號')
        //r999 → r1000 之交界:只有 r999 時 peek = 1000、取號 r1000
        let p2 = mkRounds(path.join(t.dir, 'edge'), [['r998', { round: 998 }], ['r999', { round: 999 }]])
        assert.equal(peekRound(p2), 1000)
        assert.equal(path.basename(allocateRound(p2).fd), 'r1000')
        assert.equal(peekRound(p2), 1001)
    })
    it('RI05 消費者:連續欠額以輪號序之末尾計;createRsi().summaries() 同序', () => {
        let root = path.join(t.dir, 'streak')
        mkRounds(root, [['r998', { round: 998, noveltyDebt: 1 }], ['r999', { round: 999, noveltyDebt: 0 }], ['r1000', { round: 1000, noveltyDebt: 2 }], ['r1001', { round: 1001, noveltyDebt: 3 }]])
        let rsi = createRsi({ root, domain: makeDomain() })
        let sums = rsi.summaries()
        assert.deepEqual(sums.map((s) => s.round), [998, 999, 1000, 1001])
        assert.equal(debtStreakOf(sums), 3, '末尾 r1001 / r1000 皆欠 ⇒ 2 + 本輪 1;字典序之末為 r999(欠 0)⇒ 1')
    })

    //包裝 paths(淺複製):記下 allocateRound 試過之輪號(fdRound 之引數);onTry(n, fd, 第幾次試)可於 peekRound 之後、mkdirSync 之前動手腳
    let tapPaths = (paths, onTry, over = {}) => {
        let tried = []
        let P2 = { ...paths, ...over, fdRound: (n) => { let fd = (over.fdRound || paths.fdRound)(n); tried.push(n); onTry(n, fd, tried.length); return fd } }
        return { P2, tried }
    }
    let dirNames = (paths) => fs.readdirSync(paths.rounds).sort()

    it('RI06 allocateRound 撞號一次:取撞號之下一號,不跳號(他方於 peek 後搶得同號 ⇒ 取其後一號而非 +2)', () => {
        let paths = mkRounds(path.join(t.dir, 'race1'), [['r001'], ['r002']])
        let raced = 0
        let { P2, tried } = tapPaths(paths, (n, fd, i) => { if (i === 1) { fs.mkdirSync(fd); raced++ } })
        let a = allocateRound(P2)
        assert.equal(raced, 1, '競爭確實發生一次(他方真的建了 r003 ⇒ 本方 mkdir 真的 EEXIST)')
        assert.deepEqual(tried, [3, 4], '第一次試 r003(撞號)、第二次試 r004(撞號之下一號;原 peek + k 取 r005)')
        assert.equal(a.round, 4)
        assert.equal(path.basename(a.fd), 'r004')
        assert.deepEqual(dirNames(paths), ['r001', 'r002', 'r003', 'r004'], '輪夾連續無洞')
        assert.equal(peekRound(paths), 5)
    })
    it('RI07 allocateRound 連續撞號:每圈只前進 1(他方連搶 3 號 ⇒ 取第 4 號之後一號,不跳號)', () => {
        let paths = mkRounds(path.join(t.dir, 'race3'), [['r001'], ['r002']])
        let raced = 0
        let { P2, tried } = tapPaths(paths, (n, fd, i) => { if (i <= 3) { fs.mkdirSync(fd); raced++ } })
        let a = allocateRound(P2)
        assert.equal(raced, 3)
        assert.deepEqual(tried, [3, 4, 5, 6], '依序 r003 / r004 / r005(皆被搶)、r006 取得')
        assert.equal(a.round, 6)
        assert.deepEqual(dirNames(paths), ['r001', 'r002', 'r003', 'r004', 'r005', 'r006'])
        //取到之後續取:仍接續
        assert.equal(allocateRound(paths).round, 7)
    })
    it('RI08 peekRound 看不見之占用(peek 視野停滯,如大小寫不分之檔案系統上之 R003):仍每圈前進 1,不原地重試', () => {
        let real = mkRounds(path.join(t.dir, 'blind'), [['r001'], ['r002']])
        fs.writeFileSync(path.join(real.rounds, 'r003'), 'x') //同名之檔:mkdir ⇒ EEXIST(真 fs 上 peekRound 照列同名檔;此處以另一視野夾使 peek 看不見)
        fs.writeFileSync(path.join(real.rounds, 'r004'), 'x')
        //peek 之視野:另一夾(只有 r001 / r002)⇒ peekRound 永遠回 3(模擬 peek 不列之占用,如大小寫不分之檔案系統上之 R003);fdRound 仍指向 real
        let view = path.join(t.dir, 'blind_view')
        for (let d of ['r001', 'r002']) { fs.mkdirSync(path.join(view, d), { recursive: true }) }
        let { P2, tried } = tapPaths(real, () => {}, { rounds: view })
        assert.equal(peekRound(P2), 3, '前提:peek 看不見 r003 / r004 之占用')
        let a = allocateRound(P2)
        assert.deepEqual(tried, [3, 4, 5], '每圈 +1:r003(撞)→ r004(撞)→ r005(得)')
        assert.equal(a.round, 5)
        assert.equal(fs.statSync(path.join(real.rounds, 'r003')).isFile(), true, '被占之同名檔未動')
        assert.equal(fs.statSync(path.join(real.rounds, 'r005')).isDirectory(), true)
    })
    it('RI09 allocateRound 全部取不到:拋「取不到輪號」,試 10000 號各一次(拋錯條件不變)', () => {
        let paths = mkRounds(path.join(t.dir, 'allbusy'), [['r001'], ['r002']])
        let busy = paths.fdRound(1) //既存之夾 ⇒ 每次 mkdir 皆 EEXIST
        let { P2, tried } = tapPaths(paths, () => {}, { fdRound: () => busy })
        let msg = null
        try { allocateRound(P2) } catch (e) { msg = e.message }
        assert.equal(msg, 'allocateRound: 取不到輪號')
        assert.equal(tried.length, 10000)
        assert.equal(new Set(tried).size, 10000, '各試一個不同之號(不原地重試)')
        assert(tried.every((n, i) => i === 0 || n === tried[i - 1] + 1), '每圈 +1')
    })
})
