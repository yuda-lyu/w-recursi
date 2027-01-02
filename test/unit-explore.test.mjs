import assert from 'assert'
import fs from 'fs'
import path from 'path'
import _ from 'lodash-es'
import { createRsi, roundDirs, STATUS } from '../src/index.mjs'
import { reportOf } from '../src/loop/report.mjs'
import { makeDomain, evaluate, createContext, carriers } from './tools/toy.mjs'
import { makeTmp } from './tools/tmpdir.mjs'


let P = (x, y) => ({ kind: 'point', x, y })

describe('loop/explore:一輪探索之全流程', function () {
    let t
    before(() => { t = makeTmp('explore') })
    after(() => { t.cleanup() })
    let fresh = (name, over = {}) => createRsi({ root: path.join(t.dir, name), domain: makeDomain(over.domain || {}), budget: { arms: 6, novelty: 2, workers: 3 }, ...(over.cfg || {}) }).init()

    it('plan.global(2026-09-27):全域臂以 kindOf global 入樹(根節點, origin.topic global、originExtra 併入);不計入新區域欠額(生成請求照常);ctxExtra 併入策略 ctx', async () => {
        let rsi = fresh('global', { domain: { ctxExtra: () => ({ sampleGlobal: (n) => _.range(n).map((i) => ({ spec: P(3 + i, 3), specHash: rsi.specHash(P(3 + i, 3)), op: 'G.sample', reason: 'g', origin: { topic: 'global', operator: 'G.sample' }, originExtra: { sampler: { mode: 'uniform', draw: i } } })) }) }, cfg: { budget: { arms: 6, novelty: 2, global: 2, workers: 3 } } })
        fs.writeFileSync(path.join(rsi.paths.policies, 'vg.mjs'), "export const meta = { name: 'vg' }\nexport default function policy(view, budget, ctx) { return { expand: [], novelty: [], global: ctx.sampleGlobal(budget.global, { round: view.round }), notes: [] } }\n")
        fs.writeFileSync(rsi.paths.current, "export { default, meta } from './vg.mjs'\n")
        let ex = await rsi.explore({ by: 'me' })
        assert.equal(ex.items.length, 2); assert(ex.items.every((it) => it.kindOf === 'global' && it.parentId === 'root'))
        for (let i of [0, 1]) {
            let n = rsi.store.getNode(rsi.idOf(P(3 + i, 3)))
            assert.equal(n.status, 'executed'); assert.equal(n.parent, 'root')
            assert.equal(n.origin.topic, 'global'); assert.equal(n.origin.operator, 'G.sample'); assert.equal(n.origin.sampler.draw, i)
        }
        let plan = JSON.parse(fs.readFileSync(path.join(ex.fd, 'plan.json'), 'utf8'))
        assert(plan.items.every((it) => it.kindOf === 'global'))
        assert.equal(ex.debt.need, 2); assert.equal(ex.debt.got, 0); assert.equal(ex.debt.debt, 2, '全域臂不抵新區域額度')
        assert(fs.existsSync(path.join(ex.fd, 'GENERATION_REQUEST.md')), '欠額 ⇒ 生成請求照常')
        assert.match(fs.readFileSync(path.join(ex.fd, 'report.md'), 'utf8'), /全域 2/)
    })
    it('乾跑:不建輪次夾、不寫節點、不認領;計畫仍可見', async () => {
        let rsi = fresh('dry')
        let ex = await rsi.explore({ dry: true })
        assert(ex.dry); assert.equal(ex.round, 1); assert.equal(ex.items.length, 2)
        assert.equal(roundDirs(rsi.paths).length, 0)
        assert.equal(rsi.store.listIndex().length, 0)
    })
    it('第一輪:輪號 r001;plan / summary / report 落地;id = idOf(spec);節點 executed 且 claim 清空', async () => {
        let rsi = fresh('one')
        let ex = await rsi.explore({ by: 'me' })
        assert.equal(ex.round, 1)
        assert(fs.existsSync(path.join(ex.fd, 'plan.json')) && fs.existsSync(path.join(ex.fd, 'summary.json')) && fs.existsSync(path.join(ex.fd, 'report.md')))
        assert.equal(ex.summary.nExecuted, 2); assert.equal(ex.summary.by, 'me')
        for (let n of ex.nodes) { assert.equal(n.id, rsi.idOf(n.spec)); assert.equal(n.status, 'executed'); assert.equal(n.claim, null); assert.equal(n.round, 1); assert.equal(n.origin.policy.name, 'v0') }
        assert.equal(rsi.store.getNode(rsi.idOf(carriers.origin)).origin.operator, 'root')
        let rep = fs.readFileSync(path.join(ex.fd, 'report.md'), 'utf8')
        assert(rep.includes('P(0,0)') && rep.includes('| train |'), '報告含領域加欄')
        //第二輪:不重提已執行;展開有父;輪號 r002
        let ex2 = await rsi.explore({})
        assert.equal(ex2.round, 2)
        let firstHashes = new Set(ex.nodes.map((n) => n.specHash))
        assert(ex2.items.every((it) => !firstHashes.has(it.specHash)))
        assert(ex2.nodes.every((n) => n.parent !== 'root'))
        assert(ex2.nodes.every((n) => _.includes(rsi.store.getNode(n.parent).children, n.id)), '父之 children 含子')
        assert.deepEqual(roundDirs(rsi.paths), ['r001', 'r002'])
    })
    it('前緣:無效規格 → rejectedByGate 節點(附理由);有效 arm 被執行並標 executed', async () => {
        let rsi = fresh('frontier')
        rsi.store.pushFrontier([{ kind: 'arm', spec: P(99, 0), specHash: rsi.specHash(P(99, 0)), reason: 'bad', priority: 1 }, { kind: 'arm', spec: P(7, 7), specHash: rsi.specHash(P(7, 7)), reason: 'good', priority: 2 }])
        let ex = await rsi.explore({})
        let rej = rsi.store.listIndex().find((r) => r.status === STATUS.REJECTED)
        assert(rej, '應有 rejectedByGate 節點'); assert.match(rsi.store.getNode(rej.id).notes.why, /超出範圍/)
        assert.equal(ex.rejected.length, 1)
        let good = rsi.store.getNode(rsi.idOf(P(7, 7)))
        assert.equal(good.status, 'executed'); assert.equal(good.origin.topic, 'policy')
        assert.equal(rsi.store.listFrontier().find((f) => f.specHash === rsi.specHash(P(7, 7))).status, 'executed')
    })
    it('評估失敗 → error 節點(附錯誤);error 不占用規格, 下輪可重提', async () => {
        let rsi = fresh('err', { domain: { evaluator: { mode: 'inProcess', evaluate, createContext, ctxOpt: { failIf: 'P\\(-15,15\\)' } } } })
        let ex = await rsi.explore({})
        assert.equal(ex.summary.nError, 1); assert.equal(ex.summary.nExecuted, 1)
        let far = rsi.store.getNode(rsi.idOf(carriers.far))
        assert.equal(far.status, 'error'); assert.match(far.notes.error, /模擬評估失敗/)
        let ex2 = await rsi.explore({})
        assert(ex2.items.some((it) => it.id === far.id), 'error 節點下輪重提')
        assert.equal(rsi.store.getNode(far.id).status, 'error')
    })
    it('post gate 拒絕 → rejectedByGate(不入已執行)', async () => {
        let rsi = fresh('post', { domain: { gates: { post: (n) => (n.score.components.train < -50 ? { ok: false, why: 'train 太低' } : { ok: true }) } } })
        let ex = await rsi.explore({})
        let far = rsi.store.getNode(rsi.idOf(carriers.far))
        assert.equal(far.status, STATUS.REJECTED); assert.equal(far.notes.why, 'train 太低')
        assert.equal(rsi.store.getNode(rsi.idOf(carriers.origin)).status, 'executed')
        assert.equal(ex.summary.nExecuted, 1)
    })
    it('評估層整體失敗:認領釋放為 stale, 例外上拋;之後可被正常實例重新認領', async () => {
        let root = path.join(t.dir, 'fail')
        let bad = createRsi({ root, domain: makeDomain({ evaluator: { mode: 'spawn', module: null } }), budget: { arms: 6, novelty: 2, workers: 2 } }).init()
        await assert.rejects(bad.explore({}), /evaluatorModule/)
        let rows = bad.store.listIndex()
        assert.equal(rows.length, 2); assert(rows.every((r) => r.status === STATUS.STALE && r.claim === null))
        let good = createRsi({ root, domain: makeDomain(), budget: { arms: 6, novelty: 2, workers: 2 } }).init()
        let ex = await good.explore({})
        assert.equal(ex.summary.nExecuted, 2); assert.equal(ex.round, 2)
        assert(good.store.listIndex().every((r) => r.status === 'executed'))
    })
    it('認領衝突(真競態):計畫算好、認領前被他 session 領走 ⇒ 以更新之已占用集合重新出計畫, 不空轉', async () => {
        //以 pre gate 注入競態:本輪計畫出來後(逐臂過閘時)才由「他 session」搶先認領全部臂
        let rsi, dry = null, raced = false
        let pre = () => { if (dry && !raced) { raced = true; rsi.store.claimNodes(dry.items.map((it) => ({ id: it.id, spec: it.spec, specHash: it.specHash, parentId: it.parentId })), { round: 99, by: 'other' }) } return { ok: true } }
        rsi = fresh('replan', { domain: { gates: { pre } } })
        await rsi.explore({})
        dry = await rsi.explore({ dry: true })
        assert(dry.items.length >= 3)
        let ex = await rsi.explore({})
        assert(raced)
        assert(ex.skipped.length >= dry.items.length, '第一次計畫全部被跳過')
        assert(ex.replans >= 1)
        assert(ex.items.length > 0 && ex.summary.nExecuted > 0, '重新出計畫後仍有臂可跑')
        let dryIds = new Set(dry.items.map((it) => it.id))
        assert(ex.items.every((it) => !dryIds.has(it.id)), '重出之臂與被領走者互斥')
        assert(dry.items.every((it) => rsi.store.getNode(it.id).claim.by === 'other'), '他 session 之認領原封不動')
    })
    it('遺留認領(死行程)於下輪開始時回收並可重提', async () => {
        let rsi = fresh('stale')
        let id = rsi.idOf(P(9, 9))
        rsi.store.claimNodes([{ id, spec: P(9, 9) }], { round: 99, by: 'ghost' })
        let n = rsi.store.getNode(id); n.claim.pid = 999999; rsi.store.putNode(n)
        let ex = await rsi.explore({})
        assert.deepEqual(ex.reclaimed, [id])
        assert.equal(rsi.store.getNode(id).status, STATUS.STALE)
        rsi.store.pushFrontier([{ kind: 'arm', spec: P(9, 9), specHash: rsi.specHash(P(9, 9)), reason: 'retry', priority: 0 }])
        let ex2 = await rsi.explore({})
        assert(ex2.nodes.some((x) => x.id === id && x.status === 'executed'))
    })
    it('載體可為函式(每次出計畫時求值;領域自既有工件自動登錄):其成員被新區域額度取用並執行', async () => {
        let calls = 0
        let rsi = fresh('carrierFn', { domain: { carriers: () => { calls++; return { dyn: P(5, 5), far: P(-15, 15) } } } })
        assert.deepEqual(_.keys(rsi.carriers()).sort(), ['dyn', 'far'])
        assert(_.has(rsi.makeCtx().carriers, 'dyn'))
        let ex = await rsi.explore({})
        assert(calls >= 3, '每次 makeCtx 皆重新求值')
        let dyn = rsi.store.getNode(rsi.idOf(P(5, 5)))
        assert(dyn && dyn.status === 'executed' && dyn.origin.operator === 'root', '函式載體之成員作為新區域根被執行')
        assert.equal(ex.summary.nExecuted, 2)
        //非物件回傳 ⇒ 視為無載體(不拋錯)
        let r0 = fresh('carrierBad', { domain: { carriers: () => null } })
        assert.deepEqual(r0.carriers(), {})
    })
})

//報告之單行列(2026-12-24;規則帳本 REC-27):表格列與清單列之變動文字含換行時, 原會截斷該列(表格欄含 | 時另多出欄)
//  各變動文字皆含「甲§乙」:平文把 § 換為一格空白, 髒文換為「空白 | 換行 空行 空白」⇒ 髒文之報告去除此差異後須與平文逐字同(任一站點漏套即多出列)
describe('loop/report:報告之表格列與清單列不被變動文字截斷', () => {
    const RE_BAR = /(?<!\\)\|/ //欄之分隔:未跳脫之 |
    let plain = (s) => s.replaceAll('§', ' ')
    let dirty = (s) => s.replaceAll('§', ' |\r\n\n  ')
    let node = (w, over = {}) => ({ id: 'n1aaaaaaaa', parent: 'root', spec: { v: 1 }, status: 'executed', origin: { operator: w('算子甲§乙') }, score: { S: 1.234, ladder: 2, flags: { vetoed: false } }, cost: { replays: 3, wallSec: 4.4 }, ...over })
    //which 'a':做夢、已寫生成請求、治理有待審;'b':略過做夢、早退之 why 與升級、生成已清除、治理讀取失敗
    let build = (w, which) => {
        let a = which === 'a'
        let domain = {
            summarize: () => w('摘要甲§乙'),
            evaluatorVersion: w('評甲§乙'),
            reportColumns: [{ header: w('欄甲§乙'), of: () => w('值甲§乙') }, { header: '拋', of: () => { throw new Error('x') } }, { of: () => null }],
            reportExtra: () => { throw new Error(w('尾段甲§乙')) },
            aliasShortOf: (n) => (n.id.startsWith('n1') ? { of: 'n0bbbbbbbb', what: w('回放甲§乙') } : null),
        }
        let governance = {
            exists: () => true,
            pending: () => { if (a) { return [{ id: 'P001', kind: w('類甲§乙') }] } throw new Error(w('帳壞甲§乙').replace(/\r?\n/g, '\r')) },
            extensions: () => { if (!a) { throw new Error(w('擴充壞甲§乙').replace(/\r?\n/g, '\r')) } },
        }
        let plan = {
            nArms: { expand: 1, novelty: 1, global: 0 }, policy: { name: w('策略甲§乙'), version: 'v1' }, notes: [w('備註甲§乙'), '備註二'],
            requests: [{ kind: w('前類甲§乙'), topic: w('題甲§乙'), title: w('名甲§乙'), priority: 1, needs: w('需甲§乙'), reason: w('由甲§乙') }],
        }
        let nodes = [node(w), node(w, { id: 'n2aaaaaaaa', parent: 'n1aaaaaaaa', status: 'error', score: null, cost: null, notes: { error: w('錯誤甲§乙') } })]
        let rejected = [{ id: 'r1', spec: {}, why: w('拒甲§乙'), stubSkipped: w('佔甲§乙') }]
        let extra = {
            by: w('者甲§乙'), skipped: [{ id: 's1', spec: {}, why: w('領甲§乙') }], useArms: ['A01'], armsReopen: w('重啟甲§乙'), aliasShort: 1,
            turning: {
                nEdges: 3, nProductive: 1, proposals: [{ origin: { operator: w('轉甲§乙') }, spec: {}, reason: w('因甲§乙') }],
                avoid: [{ op: w('負甲§乙'), parentId: 'p1aaaaaaaa', gain: 0.5 }], nBlocked: 2, nProposalBlocked: 1,
                blocked: [{ op: w('搬甲§乙'), params: { k: 1 }, from: ['f1', 'f2', 'f3'], why: w('擋一甲§乙') }, { op: w('產甲§乙'), from: ['f4', 'f5'], why: w('擋二甲§乙'), by: 'proposalBlock' }],
            },
            debt: { need: 2, got: 1, debt: 1 },
            policyDev: w('開發甲§乙'),
        }
        if (a) {
            extra.dream = { rows: [{ name: w('版甲§乙'), error: w('夢錯甲§乙') }, { name: w('版二甲§乙'), score: { inSample: { J: 1, revealed: 2, unknown: 3 }, heldOutMean: 4, nCuts: 5, targetsFound: 6, nTargets: 7 } }], scoresSkipped: w('未寫甲§乙') }
            extra.generation = { fp: w('請求甲§乙'), replaced: { round: 'r001', at: 'T0', why: w('接手甲§乙') } }
            extra.genClear = { cleared: false, why: w('未清甲§乙') }
        }
        else {
            extra.dreamSkip = { why: w('略甲§乙'), last: 'T1', gapMin: 1, minIntervalMin: 9, holder: w('持甲§乙') }
            extra.generation = { why: w('早退甲§乙'), escalate: true, streak: 3, escalateRounds: 3, existing: { round: w('輪甲§乙') } }
            extra.genClear = { cleared: true, marker: { round: w('標甲§乙') } }
        }
        return reportOf({ domain, cfg: {}, governance, store: { getNode: () => null } }, 7, plan, nodes, rejected, extra).replace(/時間:\d{4}-\d\d-\d\dT[\d:.]+Z;/, '時間:T;').split('\n')
    }
    const HEAD = [
        '# RSI 第 7 輪報告', '',
        '- 時間:T;策略:策略甲 乙 v1;評估器 評甲 乙;執行者 者甲 乙',
        '- 計畫 2 臂(展開 1 / 新區域 1 / 全域 0);認領 2;他 session 已認領而跳過 1;執行 1;錯誤 1;閘門拒絕 1', '',
        '- 策略備註:備註甲 乙;備註二', '',
        '- 臂限制:A01(重啟理由:重啟甲 乙)', '',
    ]
    const BODY = [
        '## 前緣待實作(策略無法自行執行)', '',
        '- [前類甲 乙] 題甲 乙 名甲 乙(優先 1;需 需甲 乙):由甲 乙', '',
        '## 各臂', '',
        '| id | 父 | 算子 | 規格 | S | 階梯 | veto | 欄甲 乙 | 拋 |  | 回放 | 秒 | 狀態 |',
        '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
        '| n1aaaaaaaa | root | 算子甲 乙 | 摘要甲 乙 | 1.23 | 2 | false | 值甲 乙 | - | - | 3 | 4 | executed |',
        '| n2aaaaaaaa | n1aaaa | 算子甲 乙 | 摘要甲 乙 | - | - | - | 值甲 乙 | - | - | - | - | error 錯誤甲 乙 |',
        '', '## 閘門拒絕(未執行)', '',
        '- r1 摘要甲 乙:拒甲 乙(同 id 節點已 佔甲 乙, 拒絕存根未寫)',
        '', '- 行為別名短路 1(本臂原料指紋與其父相同 ⇒ 略過回放甲 乙:n1aaaaaa ≡ n0bbbbbb)',
        '', '## 他 session 已認領而跳過', '', '- s1 摘要甲 乙:領甲 乙',
        '', '(reportExtra 失敗:尾段甲 乙)',
        '', '## 做夢(策略重放打分)', '',
    ]
    const TURN = [
        '', '## 轉折點提取(由樹推導之新臂 → 前緣;策略之新區域額度取用)', '',
        '- 邊 3;有效轉折(S 提升 ≥ 門檻)1;提案 1',
        '- [轉甲 乙] 摘要甲 乙:因甲 乙',
        '- 負向轉折(避免重複):負甲 乙@p1aaaa(+50%)',
        '- 搬移相容鉤子擋下 1:搬甲 乙 {"k":1} f1 ⇒ f3(擋一甲 乙)',
        '- 產生端守門(proposalBlock)擋下 1:[產甲 乙] f4 → f5(擋二甲 乙)',
        '', '## 新區域額度', '',
    ]
    const WANT = {
        a: [
            ...HEAD,
            '- 治理:待審之提案 1 筆(P001 類甲 乙);主控審定後生效(提案帳 governance/PROPOSALS.md)', '',
            ...BODY,
            '- 版甲 乙:✗ 夢錯甲 乙',
            '- 版二甲 乙:全樣本 J 1、留出均 4(切分 5)、揭露 2、未知 3、回溯 6/7',
            '', '- 分數未寫入 scores.jsonl(未寫甲 乙)',
            ...TURN,
            '- 需 2、得 1、欠 1;**已寫生成請求** 請求甲 乙(本輪須生成新算子 / 載體 / 條件變數)',
            '- 接手失效之全域生成請求標記:r001(T0;接手甲 乙)',
            '- 生成已兌現:全域生成請求標記未清除 —— 未清甲 乙',
            '', '## 策略開發請求', '', '- 已寫 開發甲 乙', '',
        ],
        b: [
            ...HEAD,
            '- 治理:提案帳無法讀取(帳壞甲 乙)', '', '- 治理:擴充檔無法讀取(擴充壞甲 乙)', '',
            ...BODY,
            '- 略過:略甲 乙(上次做夢 T1, 距今 1 分 < 門檻 9 分)(進行中:持甲 乙)',
            ...TURN,
            '- 需 2、得 1、欠 1;早退甲 乙',
            '- 連續欠額 3 輪 ⇒ **已達 3 輪, 路線須重構(換載體 / 換終點層), 不得只換參數再跑**(全域生成請求標記 輪甲 乙 之 debt / streak 已更新;請求文見該輪夾之 GENERATION_REQUEST.md)',
            '- 生成已兌現:已清除全域生成請求標記(標甲 乙)',
            '', '## 策略開發請求', '', '- 已寫 開發甲 乙', '',
        ],
    }
    for (let which of ['a', 'b']) {
        it(`變動文字不含換行與 | 者:報告逐字為固定之列(行為保持;情境 ${which})`, () => {
            assert.deepStrictEqual(build(plain, which), WANT[which])
        })
        it(`變動文字含 | 與換行:總列數與平文相同、每列只差該處之 |(清單照留、表格為 \\|)、表格各列之欄數等於表頭(情境 ${which})`, () => {
            let got = build(dirty, which)
            assert.deepStrictEqual(got.map((l) => l.replace(l.startsWith('|') ? /甲 \\\| 乙/g : /甲 \| 乙/g, '甲 乙')), WANT[which])
            let rows = got.filter((l) => l.startsWith('|'))
            assert.strictEqual(rows.length, 4)
            assert.deepStrictEqual(rows.map((l) => l.split(RE_BAR).length), [15, 15, 15, 15])
            assert.ok(got.some((l) => l.startsWith('- ') && l.includes('甲 | 乙')), '清單列之 | 照留')
            assert.ok(got.every((l) => !l.includes('\r')))
        })
    }

    //以下:未給之欄之預設字樣、筆數與字數之上限、其餘分支(皆行為保持;期望值依 reportOf 之 JSDoc 與各列之格式手算)
    let report = (over = {}, { plan = {}, nodes = [], rejected = [], extra } = {}) => reportOf({ domain: {}, cfg: {}, store: { getNode: (id) => `取 ${id}` }, ...over }, 7, plan, nodes, rejected, extra).replace(/時間:\d{4}-\d\d-\d\dT[\d:.]+Z;/, '時間:T;').split('\n')
    let headOf = (n) => ['# RSI 第 7 輪報告', '', `- 時間:T;策略:- ;評估器 -;執行者 pid${process.pid}`, n, '']
    const ZERO = '- 計畫 0 臂(展開 0 / 新區域 0 / 全域 0);認領 0;他 session 已認領而跳過 0;執行 0;錯誤 0;閘門拒絕 0'
    const TABLE = ['## 各臂', '', '| id | 父 | 算子 | 規格 | S | 階梯 | veto | 回放 | 秒 | 狀態 |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |']
    //表格以後之列(無節點時)
    let tailOf = (extra, over) => {
        let r = report(over, { extra })
        assert.deepStrictEqual(r.slice(5, 9), TABLE)
        return r.slice(9)
    }

    it('各欄皆未給或為空 ⇒ 只有標題、統計與空表;節點與計畫項之未給欄列預設字樣', () => {
        let want = [...headOf(ZERO), ...TABLE, '']
        assert.deepStrictEqual(report(), want)
        assert.deepStrictEqual(report({ governance: { exists: () => true, pending: () => [], extensions: () => ({}) } }, { plan: { notes: [], requests: [] }, extra: { skipped: [], useArms: [], replans: 0, hook: {} } }), want)
        assert.deepStrictEqual(report({ governance: { exists: () => false, pending: () => { throw new Error('不應讀') }, extensions: () => { throw new Error('不應讀') } } }), want)
        //三個節點(執行 2、錯誤 1):規格摘要取 JSON 之前 80 字、錯誤訊息取前 80 字、父取前 6 字
        let nodes = [
            { id: 'n1', parent: 'root', spec: { v: 1 }, status: 'executed' },
            { id: 'n2', parent: 'p1234567', spec: { v: 'x'.repeat(100) }, status: 'executed', score: { S: 0, ladder: 0, flags: { vetoed: true } }, cost: { replays: 0, wallSec: 0 } },
            { id: 'n3', parent: 'root', spec: {}, status: 'error' },
            { id: 'n4', parent: 'root', spec: {}, status: 'error', notes: { error: 'e'.repeat(81) } },
            { id: 'n5', parent: 'root', spec: {}, status: 'executed' },
        ]
        let plan = { expand: [1, 2], novelty: [1], global: [1, 2, 3], requests: [{ kind: 'K' }, { kind: 'K', priority: 0 }] }
        assert.deepStrictEqual(report({}, { plan, nodes, rejected: [{ id: 'r1', spec: { v: 2 }, why: '由' }], extra: { skipped: [{ id: 's1', spec: { v: 3 }, why: '佔' }, { id: 's2', spec: {}, why: '佔' }] } }), [
            ...headOf('- 計畫 6 臂(展開 2 / 新區域 1 / 全域 3);認領 5;他 session 已認領而跳過 2;執行 3;錯誤 2;閘門拒絕 1'),
            '## 前緣待實作(策略無法自行執行)', '', '- [K]  (優先 -;需 -):', '- [K]  (優先 0;需 -):', '',
            ...TABLE,
            '| n1 | root |  | {"v":1} | - | - | - | - | - | executed |',
            `| n2 | p12345 |  | {"v":"${'x'.repeat(74)} | 0 | 0 | true | 0 | 0 | executed |`,
            '| n3 | root |  | {} | - | - | - | - | - | error |',
            `| n4 | root |  | {} | - | - | - | - | - | error ${'e'.repeat(80)} |`,
            '| n5 | root |  | {} | - | - | - | - | - | executed |',
            '', '## 閘門拒絕(未執行)', '', '- r1 {"v":2}:由',
            '', '## 他 session 已認領而跳過', '', '- s1 {"v":3}:佔', '- s2 {}:佔', '',
        ])
    })

    it('臂限制、治理、重計畫:只列有值者;讀取失敗之訊息取首行前 200 字', () => {
        let mid = (over, extra) => report(over, { extra }).slice(5, -5)
        assert.deepStrictEqual(mid({}, { useArms: ['A01', 'A02'] }), ['- 臂限制:A01, A02', ''])
        let gov = (pending, extensions = () => ({})) => ({ governance: { exists: () => true, pending, extensions } })
        assert.deepStrictEqual(mid(gov(() => [{ id: 'P001', kind: 'arm' }, { id: 'P002', kind: 'rule' }])), ['- 治理:待審之提案 2 筆(P001 arm、P002 rule);主控審定後生效(提案帳 governance/PROPOSALS.md)', ''])
        let bad = (v) => () => { throw v }
        let long = new Error(`${'帳'.repeat(201)}\n第二行`), two = new Error('首行\n第二行')
        assert.deepStrictEqual(mid(gov(bad(long), bad(long))), [`- 治理:提案帳無法讀取(${'帳'.repeat(200)})`, '', `- 治理:擴充檔無法讀取(${'帳'.repeat(200)})`, ''])
        assert.deepStrictEqual(mid(gov(bad(two), bad(two))), ['- 治理:提案帳無法讀取(首行)', '', '- 治理:擴充檔無法讀取(首行)', ''])
        //拋出物取不到文字者為 unknown error(規則帳本 REC-29)
        assert.deepStrictEqual(mid(gov(bad('字串'), bad(null))), ['- 治理:提案帳無法讀取(字串)', '', '- 治理:擴充檔無法讀取(unknown error)', ''])
        assert.deepStrictEqual(mid(gov(bad(null), bad('字串'))), ['- 治理:提案帳無法讀取(unknown error)', '', '- 治理:擴充檔無法讀取(字串)', ''])
        let re = (how, n, e, v, g) => [`- 重計畫 2 次(認領衝突;${how}):實得 ${n} 臂(展開 ${e} / 新區域 ${v} / 全域 ${g});各次重計畫之策略備註見 plan.json 之 notesReplans`, '']
        let items = ['expand', 'expand', 'expand', 'novelty', 'novelty', 'global'].map((kindOf) => ({ kindOf }))
        assert.deepStrictEqual(mid({}, { replans: 2 }), re('新計畫之臂全收', 0, 0, 0, 0))
        assert.deepStrictEqual(mid({ cfg: { claims: { replanFillOnly: 'x' } } }, { replans: 2, items }), re('新計畫之臂全收', 6, 3, 2, 1))
        assert.deepStrictEqual(mid({ cfg: { claims: { replanFillOnly: true } } }, { replans: 2, items }), re('只補被他 session 先領之額', 6, 3, 2, 1))
    })

    it('行為別名短路與領域尾段:無命中、未給 of / what、同語合併;reportExtra 收到 { items, getNode }, 回傳逐列附上', () => {
        assert.deepStrictEqual(tailOf({ aliasShort: 0 }), ['', '- 行為別名短路 0(本臂原料指紋與其父相同 ⇒ 略過部分計算)', ''])
        let al = { n1aaaaaaaa: { of: 'n0bbbbbbbb', what: '回放' }, n2aaaaaaaa: { what: '回放' }, n3aaaaaaaa: { of: 7, what: '診斷' }, n4aaaaaaaa: { of: 'x' } }
        let nodes = [...Object.keys(al), 'n5aaaaaaaa'].map((id) => ({ id, parent: 'root', spec: {}, status: 'executed' }))
        let r = report({ domain: { aliasShortOf: (n) => al[n.id] } }, { nodes, extra: { aliasShort: 4 } })
        assert.deepStrictEqual(r.slice(-3), ['', '- 行為別名短路 4(本臂原料指紋與其父相同 ⇒ 略過回放;診斷:n1aaaaaa ≡ n0bbbbbb、n2aaaaaa ≡ ?、n3aaaaaa ≡ 7、n4aaaaaa ≡ x)', ''])
        let reportExtra = (ns, plan, o) => [`${ns.length} ${JSON.stringify(plan)} ${Object.keys(o).join()}`, `${JSON.stringify(o.items)} ${o.getNode('k')}`]
        assert.deepStrictEqual(tailOf({ items: [1, 2] }, { domain: { reportExtra } }), ['', '0 {} items,getNode', '[1,2] 取 k', ''])
        assert.deepStrictEqual(tailOf({ items: 'x' }, { domain: { reportExtra } }), ['', '0 {} items,getNode', 'null 取 k', ''])
        assert.deepStrictEqual(tailOf({}, { domain: { reportExtra: () => null } }), ['', ''])
        //領域之自訂欄:of 收到該節點;未給標題者為空、回傳 undefined 者為 -
        let c = report({ domain: { reportColumns: [{ header: '號', of: (n) => `${n.id}x` }, { of: () => undefined }] } }, { nodes: nodes.slice(0, 1) })
        assert.deepStrictEqual([c[7], c[9]], ['| id | 父 | 算子 | 規格 | S | 階梯 | veto | 號 |  | 回放 | 秒 | 狀態 |', '| n1aaaaaaaa | root |  | {} | - | - | - | n1aaaaaaaax | - | - | - | executed |'])
    })

    it('階梯、veto、回放三欄含 | 與換行 ⇒ 仍為一列而欄數等於表頭;現行文未能產生之原因含換行 ⇒ 仍為一列(規則帳本 REC-27)', () => {
        const DIRTY = '甲 |\r\n\n  # 乙'
        let nd = (over) => ({ id: 'n1aaaaaaaa', parent: 'root', spec: {}, status: 'executed', origin: {}, ...over })
        let nodes = [
            nd({ score: { S: 1, ladder: DIRTY, flags: { vetoed: DIRTY } }, cost: { replays: DIRTY, wallSec: 1 } }),
            nd({ score: { S: 1, ladder: 0, flags: { vetoed: true } }, cost: { replays: 0, wallSec: 1 } }),
        ]
        let r = report({}, { nodes })
        let i = r.findIndex((l) => l.startsWith('| id |'))
        assert.deepStrictEqual(r.slice(i + 2), [
            '| n1aaaaaaaa | root |  | {} | 1 | 甲 \\| # 乙 | 甲 \\| # 乙 | 甲 \\| # 乙 | 1 | executed |',
            '| n1aaaaaaaa | root |  | {} | 1 | 0 | true | 0 | 1 | executed |', '',
        ])
        assert.ok(r.slice(i).filter(Boolean).every((l) => l.split(RE_BAR).length === r[i].split(RE_BAR).length))
        let e = tailOf({ debt: { need: 2, got: 1, debt: 1 }, generation: { streak: 4, embed: { error: DIRTY } } }).slice(4, -1)
        assert.deepStrictEqual(e, ['- 現行請求文未能產生(甲 | # 乙);本輪必須做的事以全域生成請求標記 ? 之請求文與主代理通知為準'])
    })

    it('做夢、前緣結案、領域鉤子、各段牆鐘:只列有值者', () => {
        const DREAM = ['', '## 做夢(策略重放打分)', '']
        assert.deepStrictEqual(tailOf({ dream: { rows: [], decision: { accept: true } }, dreamSkip: { why: '不應列' } }), [...DREAM, '- 接受判定:{"accept":true}', ''])
        assert.deepStrictEqual(tailOf({ dreamSkip: { why: '略' } }), [...DREAM, '- 略過:略', ''])
        let zero = { executed: 0, rejected: 0, retried: 0, blocked: 0 }
        assert.deepStrictEqual(tailOf({ frontierRes: zero }), [''])
        for (let k of [...Object.keys(zero), 'transient']) {
            let f = { ...zero, [k]: 3 }
            assert.deepStrictEqual(tailOf({ frontierRes: f }), ['', '## 前緣結案', '', `- 執行 ${f.executed}、閘門拒絕 ${f.rejected}、評估錯誤待重試 ${f.retried}、錯誤達上限封鎖(status blocked)${f.blocked}${k === 'transient' ? '、暫時性失敗(不計重試)3' : ''}`, ''], k)
        }
        assert.deepStrictEqual(tailOf({ hook: { lines: ['甲', '乙'] } }), ['', '甲', '乙', ''])
        assert.deepStrictEqual(tailOf({ stagesSec: { explore: 1.26, dream: null, hook: 3 } }), ['', '## 各段牆鐘(秒)', '', '- 探索 1.3、做夢 -、領域鉤子 3、策略開發判定 -', ''])
        assert.deepStrictEqual(tailOf({ stagesSec: { dream: 2.04, policyDev: 0.15 } }), ['', '## 各段牆鐘(秒)', '', '- 探索 -、做夢 2、領域鉤子 -、策略開發判定 0.2', ''])
    })

    it('轉折點提取:提案至多 12 筆、負向轉折與兩種擋下各至多 5 筆;未給 blocked / nProposalBlocked 者自計', () => {
        let turn = (t) => tailOf({ turning: { nEdges: 9, nProductive: 4, proposals: [], avoid: [], ...t } }).slice(3, -1)
        assert.deepStrictEqual(turn({}), ['- 邊 9;有效轉折(S 提升 ≥ 門檻)4;提案 0'])
        assert.deepStrictEqual(turn({ blocked: [null] }), ['- 邊 9;有效轉折(S 提升 ≥ 門檻)4;提案 0'])
        let proposals = _.range(13).map((i) => ({ origin: { operator: `op${i}` }, spec: { v: `${i}|a|b` }, reason: `由${i}` }))
        let avoid = [0.5, 0, -0.25, 1, 0.01, 0.9].map((gain, i) => ({ op: `av${i}`, parentId: `p${i}aaaaaaa`, gain }))
        let blocked = [
            ..._.range(6).map((i) => ({ op: `mv${i}`, from: [`s${i}aaaaaaa`, 'mid', `d${i}aaaaaaa`], why: `擋${i}` })),
            { op: 'pb0', why: '產0', by: 'proposalBlock' },
            ..._.range(1, 6).map((i) => ({ op: `pb${i}`, from: [`s${i}aaaaaaa`, 5], why: `產${i}`, by: 'proposalBlock' })),
        ]
        assert.deepStrictEqual(turn({ proposals, avoid, blocked, nBlocked: 12 }), [
            '- 邊 9;有效轉折(S 提升 ≥ 門檻)4;提案 13',
            ..._.range(12).map((i) => `- [op${i}] {"v":"${i}|a|b"}:由${i}`),
            '- 負向轉折(避免重複):av0@p0aaaa(+50%)、av1@p1aaaa(0%)、av2@p2aaaa(-25%)、av3@p3aaaa(+100%)、av4@p4aaaa(+1%)',
            '- 搬移相容鉤子擋下 6:mv0 s0aaaa ⇒ d0aaaa(擋0)、mv1 s1aaaa ⇒ d1aaaa(擋1)、mv2 s2aaaa ⇒ d2aaaa(擋2)、mv3 s3aaaa ⇒ d3aaaa(擋3)、mv4 s4aaaa ⇒ d4aaaa(擋4)',
            '- 產生端守門(proposalBlock)擋下 6:[pb0] (產0)、[pb1] s1aaaa → 5(產1)、[pb2] s2aaaa → 5(產2)、[pb3] s3aaaa → 5(產3)、[pb4] s4aaaa → 5(產4)',
        ])
        assert.deepStrictEqual(turn({ nBlocked: 3, nProposalBlocked: 1 }).slice(1), ['- 搬移相容鉤子擋下 2:', '- 產生端守門(proposalBlock)擋下 1:'])
    })

    it('新區域額度與生成請求:第一次計畫之值並列;已寫請求者不列升級與現行文;現行文以引用區塊列出', () => {
        let debt = { need: 2, got: 1, debt: 1 }
        let gen = (generation, d = debt) => tailOf({ debt: d, generation }).slice(3, -1)
        const D = '- 需 2、得 1、欠 1'
        assert.deepStrictEqual(gen(undefined), [D])
        assert.deepStrictEqual(gen({}), [D])
        assert.deepStrictEqual(gen(undefined, { ...debt, firstPlan: { got: 0, debt: 2 } }), [`${D}(以認領 / 重計畫後之實得計;第一次計畫得 0、欠 2)`])
        assert.deepStrictEqual(gen({ fp: '檔', why: '不應列', replaced: { why: '失效' }, escalate: true, streak: 3, escalateRounds: 3, embed: { must: '不應列' } }),
            [`${D};**已寫生成請求** 檔(本輪須生成新算子 / 載體 / 條件變數)`, '- 接手失效之全域生成請求標記:?(?;失效)'])
        let esc = (s) => `- 連續欠額 4 輪 ⇒ **已達 3 輪, 路線須重構(換載體 / 換終點層), 不得只換參數再跑**(全域生成請求標記 ? 之 debt / streak 已更新;${s})`
        assert.deepStrictEqual(gen({ escalate: true, streak: 4, escalateRounds: 3 }), [D, esc('請求文見該輪夾之 GENERATION_REQUEST.md')])
        let now = (rd, at, dm) => `- 現行請求文之「本輪必須做的事」(早退不寫請求文 ⇒ 以本輪之連續欠額 4 輪與前緣即時產生${dm};全域生成請求標記 ${rd} 之請求文寫於 ${at}, 與下列不同者以下列為準):`
        assert.deepStrictEqual(gen({ escalate: true, streak: 4, escalateRounds: 3, embed: { must: '甲\n\n乙', domainMust: true } }), [D, esc('本輪必須做的事見下列現行文'), now('?', '?', ';領域已改寫此段'), '', '> 甲', '>', '> 乙', ''])
        assert.deepStrictEqual(gen({ streak: 4, existing: { round: 'r002', at: 'T2' }, embed: {} }), [D, now('r002', 'T2', ''), ''])
        assert.deepStrictEqual(gen({ streak: 4, escalate: true, escalateRounds: 3, embed: { error: '壞' } }), [D, esc('請求文見該輪夾之 GENERATION_REQUEST.md'), '- 現行請求文未能產生(壞);本輪必須做的事以全域生成請求標記 ? 之請求文與主代理通知為準'])
        assert.deepStrictEqual(tailOf({ genClear: { cleared: true } }), ['- 生成已兌現:已清除全域生成請求標記(?)', ''])
    })

    //以下:引用區塊、單行值、規格與路徑、表格格值(規則帳本 REC-27;註明「對照」者為行為保持)
    let genLines = (generation) => { let r = report({}, { extra: { debt: { need: 2, got: 1, debt: 1 }, generation } }); return r.slice(r.indexOf('## 新區域額度') + 2, -1) } //不經 tailOf:其斷言表格之寫法
    let nd1 = (over) => ({ id: 'n1aaaaaaaa', parent: 'root', spec: {}, status: 'executed', ...over })
    let rowOf = (over, node) => report(over, { nodes: [nd1(node)] })[9]

    it('現行請求文以單獨之 CR、U+2028 分列而尾端有空行 ⇒ 每列皆以 > 起首, 尾端空行去掉', () => {
        assert.deepStrictEqual(genLines({ streak: 4, embed: { must: '## 本輪必須做的事\r\r1. 甲\u2028## 假標題\n\n' } }).slice(2), ['', '> ## 本輪必須做的事', '>', '> 1. 甲', '> ## 假標題', ''])
    })
    it('現行請求文以 CRLF 分列而含只有空白之列 ⇒ 各列無殘留之 CR, 空白列為 >', () => {
        assert.deepStrictEqual(genLines({ streak: 4, embed: { must: '甲\r\n \t\r\n乙' } }).slice(2), ['', '> 甲', '>', '> 乙', ''])
    })
    it('現行請求文為數字 ⇒ 轉文字後照列(對照)', () => {
        assert.deepStrictEqual(genLines({ streak: 4, embed: { must: 5 } }).slice(2), ['', '> 5', ''])
    })
    it('標記之 round、at 含換行而有現行文 ⇒ 該列仍為一列', () => {
        assert.deepStrictEqual(genLines({ streak: 4, existing: { round: 'r1\n# x', at: 'T\r\n- y' }, embed: { must: '甲' } }), [
            '- 需 2、得 1、欠 1',
            '- 現行請求文之「本輪必須做的事」(早退不寫請求文 ⇒ 以本輪之連續欠額 4 輪與前緣即時產生;全域生成請求標記 r1 # x 之請求文寫於 T - y, 與下列不同者以下列為準):',
            '', '> 甲', '',
        ])
    })
    it('標記之 round 含換行而現行文未能產生、已達升級門檻 ⇒ 兩列仍各為一列(對照)', () => {
        assert.deepStrictEqual(genLines({ streak: 4, escalate: true, escalateRounds: 3, existing: { round: 'r1\n# x' }, embed: { error: '壞' } }).slice(1), [
            '- 連續欠額 4 輪 ⇒ **已達 3 輪, 路線須重構(換載體 / 換終點層), 不得只換參數再跑**(全域生成請求標記 r1 # x 之 debt / streak 已更新;請求文見該輪夾之 GENERATION_REQUEST.md)',
            '- 現行請求文未能產生(壞);本輪必須做的事以全域生成請求標記 r1 # x 之請求文與主代理通知為準',
        ])
    })
    it('接手標記之 round 與 at、上次做夢之時刻、策略版號、別名之對象、臂限制、請求之優先含換行 ⇒ 各列仍為一列(對照)', () => {
        let nl = (s) => `${s}\r\n# x`
        assert.deepStrictEqual(genLines({ fp: '檔', replaced: { round: nl('r1'), at: nl('T0'), why: '由' } })[1], '- 接手失效之全域生成請求標記:r1 # x(T0 # x;由)')
        assert.deepStrictEqual(report({}, { extra: { dreamSkip: { why: '略', last: nl('T1'), gapMin: 1, minIntervalMin: 9 } } }).slice(-3), ['', '- 略過:略(上次做夢 T1 # x, 距今 1 分 < 門檻 9 分)', ''])
        let r = report({ domain: { aliasShortOf: () => ({ of: 'a\n# x', what: '回放' }) } }, { plan: { policy: { name: 'v1', version: nl('2') }, requests: [{ kind: 'K', priority: nl('1') }] }, nodes: [nd1()], extra: { aliasShort: 1, useArms: [nl('A01')], by: '者' } })
        assert.deepStrictEqual([r[2], r[5], r[9], r.at(-2)], [
            '- 時間:T;策略:v1 2 # x;評估器 -;執行者 者', '- 臂限制:A01 # x', '- [K]  (優先 1 # x;需 -):',
            '- 行為別名短路 1(本臂原料指紋與其父相同 ⇒ 略過回放:n1aaaaaa ≡ a # x)',
        ])
        assert.ok(r.every((l) => !l.startsWith('# x')))
    })
    it('自由文字之值含連續空白、Tab、全形空格與頭尾空白 ⇒ 壓成一格半形空格並去頭尾', () => {
        assert.deepStrictEqual(report({}, { plan: { notes: [' 甲  乙\t丙　丁 ', '戊'] } })[5], '- 策略備註:甲 乙 丙 丁;戊')
    })
    it('備註含 null、undefined 與數字(對照)⇒ 前二者印為空、數字照印', () => {
        assert.deepStrictEqual(report({}, { plan: { notes: [null, 0, undefined, '戊'] } })[5], '- 策略備註:;0;;戊')
    })
    //規格與路徑:三處清單列(閘門拒絕、他 session 跳過、轉折點提案)與兩個路徑(生成請求檔、策略開發請求)
    let keepLines = (spec, fp) => report({ domain: { summarize: (s) => s.t } }, {
        rejected: [{ id: 'r1', spec: { t: spec }, why: '由' }],
        extra: { skipped: [{ id: 's1', spec: { t: spec }, why: '由' }], turning: { nEdges: 1, nProductive: 1, proposals: [{ origin: { operator: 'op' }, spec: { t: spec }, reason: '由' }], avoid: [] }, debt: { need: 2, got: 1, debt: 1 }, generation: { fp }, policyDev: fp },
    }).filter((l) => /^- (?:r1|s1|\[op\]|需|已寫) /.test(l))
    let keepWant = (spec, fp) => [`- r1 ${spec}:由`, `- s1 ${spec}:由`, `- [op] ${spec}:由`, `- 需 2、得 1、欠 1;**已寫生成請求** ${fp}(本輪須生成新算子 / 載體 / 條件變數)`, `- 已寫 ${fp}`]
    it('三處清單列之規格與兩個路徑含連續空白、全形空格、頭尾空白 ⇒ 原樣(對照)', () => {
        let spec = ' {"v":"a  b　c"} ', fp = './我的  專案/甲　乙/檔.md'
        assert.deepStrictEqual(keepLines(spec, fp), keepWant(spec, fp))
    })
    for (let [tag, nl] of [['LF', '\n'], ['CR', '\r'], ['CRLF', '\r\n']]) {
        it(`三處清單列之規格與兩個路徑含 ${tag} ⇒ 壓成一列(對照)`, () => {
            assert.deepStrictEqual(keepLines(`{"v":1}${nl}# x`, `甲${nl}# y`), keepWant('{"v":1} # x', '甲 # y'))
        })
    }
    it('領域之 summarize 回傳非字串 ⇒ 三處清單列照列其文字', () => {
        assert.deepStrictEqual(keepLines(7, '檔'), keepWant('7', '檔'))
    })

    it('自訂欄回傳陣列、數字 0、false、null、undefined 與拋錯 ⇒ a,b、0、false、-、-、-(對照)', () => {
        let of = [() => ['a', 'b'], () => 0, () => false, () => null, () => undefined, () => { throw new Error('x') }]
        assert.deepStrictEqual(rowOf({ domain: { reportColumns: of.map((f) => ({ header: '欄', of: f })) } }), '| n1aaaaaaaa | root |  | {} | - | - | - | a,b | 0 | false | - | - | - | - | - | executed |')
    })
    it('規格含 | 與連續空白 ⇒ 跳脫為 \\| 而可還原為原值', () => {
        let row = rowOf({}, { spec: { v: 'a|b  c' } })
        assert.deepStrictEqual(row, '| n1aaaaaaaa | root |  | {"v":"a\\|b  c"} | - | - | - | - | - | executed |')
        assert.strictEqual(row.split(RE_BAR)[4].trim().replaceAll('\\|', '|'), JSON.stringify({ v: 'a|b  c' }))
    })
    it('節點錯誤含 HTML 標籤 ⇒ 其 < 寫為 &lt; 而不生效', () => {
        assert.deepStrictEqual(rowOf({}, { status: 'error', notes: { error: 'E <img src=x>' } }), '| n1aaaaaaaa | root |  | {} | - | - | - | - | - | error E &lt;img src=x> |')
    })
    it('自訂欄之欄名含 | 與標籤 ⇒ 跳脫而不多出欄', () => {
        assert.deepStrictEqual(report({ domain: { reportColumns: [{ header: '甲|<b>', of: () => 1 }, { header: 5, of: () => 2 }] } })[7], '| id | 父 | 算子 | 規格 | S | 階梯 | veto | 甲\\|&lt;b> | 5 | 回放 | 秒 | 狀態 |')
    })
    for (let [name, over, node, row] of [
        ['階梯為 null', {}, { score: { S: 1, ladder: null } }, '| n1aaaaaaaa | root |  | {} | 1 | - | - | - | - | executed |'],
        ['veto 為 null', {}, { score: { S: 1, ladder: 0, flags: { vetoed: null } } }, '| n1aaaaaaaa | root |  | {} | 1 | 0 | - | - | - | executed |'],
        ['回放為 null', {}, { cost: { replays: null, wallSec: 2 } }, '| n1aaaaaaaa | root |  | {} | - | - | - | - | 2 | executed |'],
        ['summarize 回傳 undefined', { domain: { summarize: () => undefined } }, {}, '| n1aaaaaaaa | root |  | - | - | - | - | - | - | executed |'],
    ]) {
        it(`${name} ⇒ 該格為 -`, () => { assert.deepStrictEqual(rowOf(over, node), row) })
    }
    it('origin.operator 為 null ⇒ 空格(同未給者)', () => {
        assert.deepStrictEqual([rowOf({}, { origin: { operator: null } }), rowOf({}, { origin: {} })], Array(2).fill('| n1aaaaaaaa | root |  | {} | - | - | - | - | - | executed |'))
    })
})
