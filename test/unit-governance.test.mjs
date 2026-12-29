import assert from 'assert'
import fs from 'fs'
import path from 'path'
import { spawnSync } from 'child_process'
import { pathToFileURL } from 'url'
import { createRsi, CFG_KEYS, checkCfg, ARM_KEYS, validateCatalog, checkGovernanceCfg, checkProposals, applyArmExtensions, readArmExtensions, lenientIdsOf, lenientNamesOf, effectiveCatalogOf, nextArmId, nextLayerId, renderProposals, PROPOSAL_KINDS, GOVERNANCE_DEFAULTS, makePaths } from '../src/index.mjs'
import { reportOf } from '../src/loop/report.mjs'
import { makeDomain } from './tools/toy.mjs'
import { CATALOG } from './tools/toyArms.mjs'
import { DERIVED_BASE, derivedDomainOf } from './tools/derivedDomain.mjs'
import { spawnWatch } from './tools/childEvents.mjs'
import { makeTmp, FD_PACK, FD_TEST } from './tools/tmpdir.mjs'


//治理(2026-11-14;使用端 Gitea #138;search/governance.mjs):代理之三層(節點 / 做夢 / 主控)之第三層 —— 下層提案、主控審定、臂目錄以擴充演進、逾期未審即不開新輪
//  規格出處:README §2c、規則帳本 REC-21
//  GV01 純函式:checkProposals 之每一類錯誤;applyArmExtensions 之新層 / 新臂 / 修訂 / 停用(不改入參;空擴充回原物件);結構不合拋錯;nextArmId / nextLayerId
//  GV02 提案帳:propose 入帳(不合格列 invalid、同鍵之待審者記 repeated 不另立、同臂之不同修訂另立、所指之臂不在目錄者註記);渲染檔隨寫入更新;
//    提案帳損壞(非 JSON、頂層、逐列:seq、id、kind、status、decision)⇒ 拋錯不覆寫;items 非陣列 ⇒ 拋
//  GV03 審定:不採只記帳;通過新層 + 新臂 ⇒ 寫擴充檔、本程序之 rsi.arms 已重載(可 pick、選單可見、origin 記出處);修訂與停用;已審定者不得再審;缺 why / arm ⇒ 拋錯且不寫檔
//  GV04 目錄結構不合之審定(缺 realize、id 重複、patch 未知欄、空 patch)⇒ 拋錯, 擴充檔與提案帳皆不變(提案仍待審)
//  GV05 生效之目錄 = 基底 + 狀態根之擴充(另一實例、effectiveCatalogOf);擴充檔損壞即拋;擴充之臂之落成名未登錄 ⇒ 組裝不拋、該臂不可選;只改 title 之修訂不放寬基底
//  GV06 審定之提交點(擴充檔)與中斷:寫提案帳失敗 ⇒ RSI_GOVERNANCE_PARTIAL;重審補記(擴充檔逐字不變, 後續依賴之審定不受影響);改判不採 ⇒ 拒;渲染檔失敗不使審定失敗
//  GV07 起跑之把關:requireReview 預設 false ⇒ 有待審亦照常開輪;true ⇒ 逾期者 explore 拋 RSI_GOVERNANCE_PENDING 且不取輪號;ackPending / 乾跑 / 審定後 ⇒ 放行;
//    maxPendingRounds 與 gateKinds(note 不計);早檢後、取號前才提交之提案 ⇒ 取號時之終檢仍擋且不留輪夾
//  GV08 收件匣與 status / 報告:inbox 匯總待審之提案與生成請求、策略開發請求之標記;status 之 governance 欄;有待審時報告多一行;
//    提案帳或擴充檔損壞 ⇒ status 之 error 欄、報告一行(不中斷);擴充檔損壞 ⇒ 起跑即拋、不開輪
//  GV09 未用治理者之可觀察面不變:無提案帳、無擴充檔、requireReview 未設 ⇒ rsi.arms 之臂即基底之同一物件、無 governance 夾、status 無此欄、報告無治理行
//  GV10 cfg:CFG_KEYS 含 governance;cfg.governance 之未知鍵 / 型別不符 ⇒ createRsi 拋錯;null / undefined 之鍵取預設;ARM_KEYS 含 origin(須為物件)
//  GV11 CLI:--mode proposals 印提案帳;--mode decide 通過 / 不採;缺 --why 或無此筆 ⇒ exit 2 且未寫檔;把關下之 --mode explore ⇒ exit 2, 加 --ack-pending 放行;
//    --out 不得指向 governance 夾;修訂只改明給之欄;全新狀態根之 proposals / 被拒之 decide 不初始化狀態根
//  GV12 他實例之過期目錄(起跑即重載)、停用或使 cfg.arms.use 之臂不可選之審定 ⇒ 拒、以 name 配號於鎖內
//  —— 2026-11-14 使用端 Gitea #144(規格出處:README §2c、規則帳本 REC-21 ⑪ ~ ⑬)——
//  GV13 停用、或改了 selectable / status 之審定 ⇒ 由「生效目錄之可選臂」推導算子之領域(README §2c)下一次組裝不拋錯(第 1 項;§6 之情境);本就不可選者不警告;基底仍嚴格
//  GV14 修訂之 patch 以 null 刪除非必填鍵;必填鍵給 null ⇒ 拋錯;undefined 之鍵視同未給;寫入擴充檔之項須為純資料(第 2 項)
//  GV15 以 name 配號時 realize 之佔位字串 {id} 代換為鎖內配出之 id;給 arm.id 者、修訂亦同;CLI --realize 可用(第 3 項)
//  GV16 兩程序同時審定不同之新臂提案(皆以 name 配號、realize 以 {id})⇒ 皆通過、id 不同、落成名各含其 id(第 3 項;事件同步:兩程序皆已在等同一把鎖才放行)
//  GV17 共用落成名之他臂(基底、未被觸及):停用或改落成名其一 ⇒ 下一次組裝不拋錯(第 1 項之同類;外審 terra 中途所提, 主責實測確認;lenientNamesOf);非共用之名仍嚴格
//  GV18 預設選臂之落成名因本次審定而登錄與否可能改變 ⇒ 拒(外審 Argon #3);GV19 undefined 之鍵(Argon #5)與 nextArmId 不重複(Argon #7);GV20 中斷後之補記於其後另有審定時仍成功(Argon #6)
//  GV21 CLI --mode proposals --out 之路徑內判定(REC-22):governance 夾本身與其下任一項(含以 .. 起首之名;字面路徑與經連結解析之實際路徑)⇒ exit 2;在外者放行
//  GV22 CLI --mode arms --out 套同一道守門(表列同 GV21;未給臂目錄者同守;被拒不初始化全新之狀態根;在外者照常)
//  GV23 applyArmExtensions 之訊息以索引與鍵名定位, 不回顯給入值(REC-15);層以自有鍵判定(REC-26)
//  GV25 renderProposals:每筆一列, 各欄之換行不截斷該列(REC-27);不含換行者逐字不變
//  GV24 maxPendingRounds 之數字字串照收並轉為數字(把關之輪數為相加, 非字串串接);無效者照拒
//  GV26 renderProposals 各值逐一含換行仍為一列, 值內空白之正規化(REC-27)
describe('search/governance:提案帳、審定、臂目錄之擴充、起跑之把關、收件匣、CLI', function () {
    this.timeout(180000)
    let t
    before(() => { t = makeTmp('governance') })
    after(() => { t.cleanup() })
    let fresh = (name, over = {}) => createRsi({ root: path.join(t.dir, name), domain: makeDomain(), budget: { arms: 4, novelty: 2, workers: 2 }, arms: { catalog: CATALOG }, ...over }).init()
    const NEW = { kind: 'new', layer: 'P', title: 'z 步進', mechanism: '對 z 軸步進', boundary: '與 px / py 不同軸', evidence: '節點 n1', sources: ['n1'] }
    const ARM_Z = { id: 'pz', layer: 'P', title: 'z 步進', desc: '對 z 軸步進', realize: [{ kind: 'manual', how: '待實作' }] }

    it('GV01 純函式', () => {
        assert.deepEqual(PROPOSAL_KINDS, ['new', 'layer', 'revise', 'retire', 'note'])
        //checkProposals:每類皆合格者 0 錯;每一類錯誤各一
        assert.deepEqual(checkProposals([NEW, { kind: 'layer', title: '資訊源層', mechanism: '以資訊源為軸' }, { kind: 'revise', arm: 'px', mechanism: '只留 ±1' }, { kind: 'retire', arm: 'tag', mechanism: '與 px 重疊' }, { kind: 'note', title: '量尺', mechanism: '評估輸出缺一欄' }]).errors, [])
        let e = checkProposals([{ kind: 'merge', mechanism: 'm' }, { kind: 'new', title: 't' }, { kind: 'new', mechanism: 'm' }, { kind: 'retire', mechanism: 'm' }, { kind: 'note', mechanism: 'm' }, { kind: 'revise', arm: 'px', mechanism: 'm', sources: 'x' }]).errors
        assert.equal(e.length, 6)
        let has = (s, pre, frag) => s.startsWith(pre) && s.includes(frag)
        assert.ok(has(e[0], '提案[0]', 'kind') && has(e[1], '提案[1]', 'mechanism') && has(e[2], '提案[2]', 'kind new 須附 title') && has(e[3], '提案[3]', 'kind retire 須附 arm') && has(e[4], '提案[4]', 'kind note 須附 title') && e[5].startsWith('提案[5]'), e.join('\n'))
        assert.deepEqual(checkProposals(null).errors, ['提案須為陣列'])
        //applyArmExtensions:空擴充 ⇒ 原物件;新層 / 新臂 / 修訂 / 停用;不改入參
        let snap = JSON.stringify(CATALOG)
        assert.strictEqual(applyArmExtensions(CATALOG, null), CATALOG)
        assert.strictEqual(applyArmExtensions(CATALOG, { layers: [], arms: [] }), CATALOG)
        //目錄頂層之其他鍵原樣保留
        assert.equal(applyArmExtensions({ ...CATALOG, note: 'n1' }, { arms: [{ op: 'revise', id: 'px', patch: { title: 't' } }] }).note, 'n1')
        let out = applyArmExtensions(CATALOG, {
            layers: [{ id: 'K', title: '資訊源層' }],
            arms: [
                { op: 'add', arm: { id: 'kz', layer: 'K', title: 'z 來源', realize: [{ kind: 'manual', how: '待實作' }] }, origin: { proposal: 'P001', by: 'c' } },
                { op: 'revise', id: 'py', patch: { desc: '只留 ±1', grid: { y: [-1, 1] } }, origin: { proposal: 'P002' } },
                { op: 'retire', id: 'pair', why: '併入 px', origin: { proposal: 'P003' } },
            ],
        })
        assert.equal(JSON.stringify(CATALOG), snap, '不改入參')
        let by = Object.fromEntries(out.arms.map((a) => [a.id, a]))
        assert.equal(out.layers.K, '資訊源層')
        assert.deepEqual(by.kz, { n: 9, status: 'proposed', id: 'kz', layer: 'K', title: 'z 來源', realize: [{ kind: 'manual', how: '待實作' }], origin: { proposal: 'P001', by: 'c' } })
        assert.ok(by.py.desc === '只留 ±1' && by.py.id === 'py' && by.py.n === 2 && by.py.origin.revised.proposal === 'P002', '出處記於 origin.revised')
        assert.ok(by.pair.status === 'blocked' && by.pair.blockedBy.startsWith('停用') && by.pair.blockedBy.endsWith('併入 px') && by.pair.requires === undefined && by.pair.origin.retired.proposal === 'P003')
        assert.deepEqual(validateCatalog(out).errors, [], '套用後之目錄仍合格(停用者為 blocked 且附來源、不留 requires)')
        //結構不合 ⇒ 拋錯:層重複 / 層 id 非識別字 / 臂重複 / 層不存在 / add 缺 arm / 修訂不存在之臂 / 空 patch / patch 含不可改之欄(id、n、origin)或未知欄 / 停用不存在之臂 / op 不明 / 基底無層表而新增層
        let bads = [{ layers: [{ id: 'P', title: 'x' }] }, { layers: [{ id: '9', title: 'x' }] }, { arms: [{ op: 'add', arm: { id: 'px', layer: 'P' } }] }, { arms: [{ op: 'add', arm: { id: 'q1', layer: 'Z' } }] }, { arms: [{ op: 'add' }] },
            { arms: [{ op: 'revise', id: 'nope', patch: { desc: 'x' } }] }, { arms: [{ op: 'revise', id: 'px', patch: {} }] }, { arms: [{ op: 'revise', id: 'px', patch: { desc: 'x', id: 'hack' } }] }, { arms: [{ op: 'revise', id: 'px', patch: { n: 99 } }] }, { arms: [{ op: 'revise', id: 'px', patch: { tittle: 'x' } }] },
            { arms: [{ op: 'retire', id: 'nope' }] }, { arms: [{ op: 'merge', id: 'px' }] }]
        for (let bad of bads) { assert.throws(() => applyArmExtensions(CATALOG, bad), /^Error: 臂目錄之擴充/, JSON.stringify(bad)) }
        assert.throws(() => applyArmExtensions({ arms: CATALOG.arms.map((a) => ({ ...a })) }, { layers: [{ id: 'K', title: 'x' }] }), /基底目錄無層表/)
        assert.equal(nextArmId(CATALOG, 'K', 'z src'), 'K09_zsrc')
        assert.equal(nextArmId([{ id: 'a' }, { id: 'b' }], 'A', 'x'), 'A03_x')
        assert.equal(nextLayerId(CATALOG), 'A')
        assert.equal(nextLayerId({ layers: { A: 1, B: 1 }, arms: [] }), 'C')
    })

    it('GV02 提案帳', () => {
        let rsi = fresh('gv02')
        assert.equal(rsi.governance.exists(), false)
        assert.deepEqual(rsi.governance.pending(), [])
        let r = rsi.governance.propose({ round: 3, from: 'dream', items: [NEW, { kind: 'retire', arm: 'nope', mechanism: '不存在之臂' }, { kind: 'bogus', mechanism: 'm' }, { kind: 'note', title: '量尺', mechanism: '評估輸出缺一欄' }] })
        assert.deepStrictEqual(r.added.map((x) => [x.id, x.kind, x.status, x.round, x.from, x.note]), [['P001', 'new', 'pending', 3, 'dream', null], ['P002', 'retire', 'pending', 3, 'dream', '所指之臂不在目錄'], ['P003', 'note', 'pending', 3, 'dream', null]])
        assert.deepEqual(r.invalid.map((x) => x.index), [2])
        assert.ok(r.invalid[0].why.startsWith('kind 須為'), r.invalid[0].why)
        //同鍵(類別 + 臂 + 層 + 名稱;空白與大小寫不計)之待審者 ⇒ 不另立, 原列補記再提(含不同之機制描述與依據)
        let r2 = rsi.governance.propose({ round: 4, from: 'node:n7', items: [{ kind: 'new', layer: 'P', title: 'z  步進', mechanism: '同一件事', evidence: '再一例' }] })
        assert.deepEqual([r2.added.length, r2.repeated.map((x) => x.id)], [0, ['P001']])
        let note = rsi.governance.list({ kind: 'new' })[0].note
        assert.ok(note.includes('第 4 輪再提(node:n7)') && note.includes('同一件事') && note.endsWith('再一例'), note)
        //同名而不同層之新臂 ⇒ 另立;同一臂之不同修訂 ⇒ 另立;同一修訂再提 ⇒ 不另立
        let r3 = rsi.governance.propose({ round: 4, from: 'dream', items: [{ kind: 'new', layer: 'X', title: 'z 步進', mechanism: '條件層之 z' }, { kind: 'revise', arm: 'py', mechanism: '只留 ±1' }, { kind: 'revise', arm: 'py', mechanism: '改為 ±3' }, { kind: 'revise', arm: 'py', mechanism: '只留  ±1' }] })
        assert.deepEqual([r3.added.map((x) => x.id), r3.repeated.map((x) => x.id)], [['P004', 'P005', 'P006'], ['P005']])
        assert.deepEqual(rsi.governance.list({ status: 'pending' }).map((x) => x.id), ['P001', 'P002', 'P003', 'P004', 'P005', 'P006'])
        let md = fs.readFileSync(rsi.paths.govProposalsMd, 'utf8')
        assert.equal(md, rsi.governance.render())
        assert.ok(md.includes('## 待審(6 筆)') && md.includes('**P001**') && md.includes('## 已審定(0 筆;新者在前)'))
        assert.equal(renderProposals(null).includes('## 待審(0 筆)'), true)
        //提案帳損壞 ⇒ propose / decide / list 拋錯, 檔案不被覆寫(不當成空帳)
        fs.writeFileSync(rsi.paths.govProposals, '{bad')
        assert.throws(() => rsi.governance.propose({ round: 5, from: 'dream', items: [NEW] }), /提案帳非 JSON/)
        assert.throws(() => rsi.governance.decide('P001', { accept: false, why: 'x' }), /提案帳非 JSON/)
        assert.throws(() => rsi.governance.pending(), /提案帳非 JSON/)
        assert.equal(fs.readFileSync(rsi.paths.govProposals, 'utf8'), '{bad')
        fs.writeFileSync(rsi.paths.govProposals, '{"seq":1}')
        assert.throws(() => rsi.governance.propose({ round: 5, from: 'dream', items: [NEW] }), /提案帳須為/)
        //逐列之形(外審 terra #5):seq 缺 / 小於最大編號 ⇒ 會重用編號;status 不在值域 ⇒ 待審被略過而把關放行;id 重複;已審定而無 decision ⇒ 皆拋、檔不動
        let row = (o = {}) => ({ id: 'P001', kind: 'new', mechanism: 'm', status: 'pending', decision: null, ...o })
        let okDec = { at: '2026-11-14T00:00:00.000Z', by: 'c', why: '理由' }
        for (let led of [{ items: [row()] }, { seq: 0, items: [row()] }, { seq: 1, items: [row({ status: 'pendng' })] }, { seq: 2, items: [row(), row()] }, { seq: 1, items: [row({ status: 'accepted' })] }, { seq: 1, items: [row({ id: 'X1' })] }, { seq: 1, items: [row({ kind: 'merge' })] },
            { seq: 1, items: [row({ status: 'rejected', decision: {} })] }, { seq: 1, items: [row({ status: 'rejected', decision: { ...okDec, why: '' } })] }, { seq: 1, items: [row({ decision: okDec })] }]) {
            let txt = JSON.stringify(led)
            fs.writeFileSync(rsi.paths.govProposals, txt)
            assert.throws(() => rsi.governance.propose({ round: 5, from: 'dream', items: [NEW] }), /提案帳須為/, txt)
            assert.throws(() => rsi.governance.gate({ round: 9 }) || rsi.governance.pending(), /提案帳須為/, txt)
            assert.equal(fs.readFileSync(rsi.paths.govProposals, 'utf8'), txt)
        }
        //序號達安全整數上限 ⇒ 入帳前拒(帳不動、仍可讀;terra 第二輪 #8)
        let maxLed = JSON.stringify({ seq: Number.MAX_SAFE_INTEGER, items: [] })
        fs.writeFileSync(rsi.paths.govProposals, maxLed)
        assert.throws(() => rsi.governance.propose({ round: 5, from: 'dream', items: [NEW] }), /編號已達上限/)
        assert.deepEqual([fs.readFileSync(rsi.paths.govProposals, 'utf8'), rsi.governance.pending()], [maxLed, []])
        //items:給了而非陣列 ⇒ 拋(不與空陣列混同);未給 / null ⇒ 空
        fs.rmSync(rsi.paths.govProposals)
        assert.throws(() => rsi.governance.propose({ round: 5, items: NEW }), /items 須為提案陣列/)
        assert.throws(() => rsi.governance.propose({ round: 5, items: 'x' }), /items 須為提案陣列/)
        assert.deepEqual(rsi.governance.propose({ round: 5, items: null }), { added: [], repeated: [], invalid: [] })
        assert.deepEqual(rsi.governance.propose({ round: 5 }), { added: [], repeated: [], invalid: [] })
        assert.equal(fs.existsSync(rsi.paths.govProposals), false, '無入帳 ⇒ 不寫帳')
    })

    it('GV03 審定:不採、通過新層 / 新臂 / 修訂 / 停用', () => {
        let rsi = fresh('gv03')
        rsi.governance.propose({ round: 1, from: 'dream', items: [NEW, { kind: 'layer', title: '資訊源層', mechanism: '以資訊源為軸' }, { kind: 'revise', arm: 'py', mechanism: '只留 ±1' }, { kind: 'retire', arm: 'pair', mechanism: '與 px 重疊' }, { kind: 'note', title: '量尺', mechanism: '評估輸出缺一欄' }] })
        assert.throws(() => rsi.governance.decide('P001', { accept: true }), /why/)
        assert.throws(() => rsi.governance.decide('P001', { accept: true, why: '好' }), /arm/)
        assert.throws(() => rsi.governance.decide('P099', { accept: false, why: 'x' }), /無此筆/)
        assert.throws(() => rsi.governance.decide('P003', { accept: true, why: '好', arm: { id: 'px', desc: 'x' } }), { message: 'governance.decide: 修訂之 arm.id 須同提案所指之臂' })
        assert.equal(fs.existsSync(rsi.paths.govExtensions), false, '拋錯者不寫擴充檔')
        let n0 = rsi.arms.size
        let d5 = rsi.governance.decide('P005', { accept: false, why: '已另案處理', by: '審定者甲' })
        assert.deepStrictEqual([d5.item.status, d5.extension, d5.item.decision.by, d5.item.decision.why, fs.existsSync(rsi.paths.govExtensions)], ['rejected', null, '審定者甲', '已另案處理', false])
        let d2 = rsi.governance.decide('P002', { accept: true, why: '七層容不下' })
        assert.deepEqual([d2.item.decision.ref, d2.reloaded, rsi.arms.layers.A], ['A', true, '資訊源層'])
        let d1 = rsi.governance.decide('P001', { accept: true, why: '機制獨立', arm: { ...ARM_Z, layer: 'A' } })
        assert.deepEqual([d1.item.status, d1.item.decision.ref, d1.reloaded, rsi.arms.size], ['accepted', 'pz', true, n0 + 1])
        let pz = rsi.arms.get('pz')
        assert.ok(pz.layer === 'A' && pz.status === 'proposed' && pz.n === 9 && pz.origin.proposal === 'P001' && pz.origin.from === 'dream' && pz.origin.round === 1 && pz.origin.by === 'controller')
        assert.deepEqual(rsi.arms.pick(['pz']).ok.map((a) => a.id), ['pz'], '新臂可選')
        assert.ok(rsi.arms.menu().includes('| pz |'))
        let d3 = rsi.governance.decide('P003', { accept: true, why: '範圍過寬', arm: { id: 'py', desc: '只留 ±1', grid: { y: [-1, 1] } } })
        assert.ok(d3.reloaded && rsi.arms.get('py').desc === '只留 ±1' && rsi.arms.get('py').origin.revised.proposal === 'P003')
        let d4 = rsi.governance.decide('P004', { accept: true, why: '與 px 重疊' })
        assert.ok(d4.reloaded && rsi.arms.get('pair').status === 'blocked' && rsi.arms.pick(['pair']).rejected.length === 1 && rsi.arms.size === n0 + 1, '停用者留在目錄、不可選')
        assert.throws(() => rsi.governance.decide('P001', { accept: false, why: 'x' }), /已審定/)
        let ext = rsi.governance.extensions()
        assert.deepEqual([ext.layers.map((l) => l.id), ext.arms.map((a) => a.op)], [['A'], ['add', 'revise', 'retire']])
        assert.deepEqual(rsi.governance.pending(), [])
        let md = rsi.governance.render()
        assert.ok(md.includes('## 待審(0 筆)') && md.includes('## 已審定(5 筆;新者在前)') && md.includes('**P001** 〔通過 ⇒ `pz`〕') && md.includes('**P005** 〔不採〕') && md.indexOf('**P005**') < md.indexOf('**P004**'), '已審定者依編號新者在前')
    })

    it('GV04 目錄結構不合之審定 ⇒ 拋錯, 擴充檔與提案帳皆不變', () => {
        let rsi = fresh('gv04')
        rsi.governance.propose({ round: 1, from: 'dream', items: [NEW, { kind: 'revise', arm: 'py', mechanism: '改欄' }] })
        let before = fs.readFileSync(rsi.paths.govProposals, 'utf8')
        assert.throws(() => rsi.governance.decide('P001', { accept: true, why: '好', arm: { id: 'pz', layer: 'P', title: 'z' } }), /realize 至少一項/)
        assert.throws(() => rsi.governance.decide('P001', { accept: true, why: '好', arm: { id: 'px', layer: 'P', title: 'z', realize: [{ kind: 'manual', how: 'x' }] } }), /已存在/)
        assert.throws(() => rsi.governance.decide('P002', { accept: true, why: '好', arm: { tittle: 'x' } }), /不可改或未知/)
        assert.throws(() => rsi.governance.decide('P002', { accept: true, why: '好' }), /須附 patch/)
        assert.equal(fs.existsSync(rsi.paths.govExtensions), false)
        assert.equal(fs.readFileSync(rsi.paths.govProposals, 'utf8'), before)
        assert.equal(rsi.governance.pending().length, 2)
        assert.equal(rsi.arms.get('pz'), null)
    })

    it('GV05 生效之目錄 = 基底 + 狀態根之擴充(另一實例、effectiveCatalogOf);擴充檔損壞即拋;擴充之臂之落成名未登錄 ⇒ 組裝不拋、不可選', () => {
        let a = fresh('gv05')
        a.governance.propose({ round: 1, from: 'dream', items: [NEW, { kind: 'new', layer: 'P', title: 'w 步進', mechanism: '對 w 軸步進(算子待領域實作)' }] })
        a.governance.decide('P001', { accept: true, why: '機制獨立', arm: ARM_Z })
        let b = createRsi({ root: a.paths.root, domain: makeDomain(), arms: { catalog: CATALOG } })
        assert.ok(b.arms.get('pz') && b.arms.size === CATALOG.arms.length + 1, '另一實例組裝時即套用擴充')
        assert.deepEqual(effectiveCatalogOf(makePaths(a.paths.root), CATALOG).arms.map((x) => x.id), b.arms.arms.map((x) => x.id))
        assert.strictEqual(b.baseCatalog, CATALOG)
        //擴充之臂之落成算子未登錄(領域尚未實作)⇒ 審定與組裝皆不拋;該臂不可選、pick 拒並說明;警告列出
        let d2 = a.governance.decide('P002', { accept: true, why: '待實作', arm: { id: 'pw', realize: [{ kind: 'operator', op: 'P.w' }] } })
        assert.equal(d2.reloaded, true)
        let c = createRsi({ root: a.paths.root, domain: makeDomain(), arms: { catalog: CATALOG } })
        assert.equal(c.arms.get('pw').selectable, false)
        assert.ok(c.arms.pick(['pw']).rejected[0].why.includes('尚未登錄'))
        assert.ok(c.arms.warnings.some((w) => w.includes(' pw:realize[0] 之算子不在登錄表') && w.includes('治理之擴充')), c.arms.warnings.join('\n'))
        assert.ok(c.arms.menu().includes('| pw | proposed | 否 |'))
        //基底之臂仍嚴格:基底目錄之算子未登錄 ⇒ 組裝拋錯(與改前同)
        assert.throws(() => createRsi({ root: path.join(t.dir, 'gv05base'), domain: makeDomain(), arms: { catalog: { layers: CATALOG.layers, arms: [...CATALOG.arms, { id: 'qq', layer: 'P', title: 'q', status: 'sparse', realize: [{ kind: 'operator', op: 'P.q' }] }] } } }), / qq:realize\[0\] 之算子不在登錄表/)
        //只改 title 之修訂不放寬基底之落成名(外審 terra #9):領域少了 P.x ⇒ 有無此修訂皆拋;修訂了 realize 者才寬鬆
        let noPx = () => { let d = makeDomain(); return { ...d, operators: d.operators.filter((o) => o.name !== 'P.x') } }
        let r9 = path.join(t.dir, 'gv05rev'), p9 = makePaths(r9)
        fs.mkdirSync(p9.governance, { recursive: true })
        fs.writeFileSync(p9.govExtensions, JSON.stringify({ arms: [{ op: 'revise', id: 'px', patch: { title: '新名' }, origin: { proposal: 'P001' } }] }))
        assert.throws(() => createRsi({ root: r9, domain: noPx(), arms: { catalog: CATALOG } }), / px:realize\[0\] 之算子不在登錄表/)
        fs.writeFileSync(p9.govExtensions, JSON.stringify({ arms: [{ op: 'revise', id: 'px', patch: { realize: [{ kind: 'operator', op: 'P.x' }] }, origin: { proposal: 'P001' } }] }))
        assert.equal(createRsi({ root: r9, domain: noPx(), arms: { catalog: CATALOG } }).arms.get('px').selectable, false)
        //effectiveCatalogOf:擴充所加之臂結構不合(缺 title / realize)⇒ 拋(外審 terra #10;與 createRsi 一致)
        fs.writeFileSync(p9.govExtensions, JSON.stringify({ arms: [{ op: 'add', arm: { id: 'zz', layer: 'P' } }] }))
        assert.throws(() => effectiveCatalogOf(p9, CATALOG), /套用後之目錄不合/)
        assert.throws(() => createRsi({ root: r9, domain: makeDomain(), arms: { catalog: CATALOG } }), /臂目錄不合/)
        //擴充檔被外部改壞(指向不存在之臂)⇒ 組裝期拋錯(不靜默略過);重載失敗 ⇒ rsi.arms 維持原樣
        fs.writeFileSync(a.paths.govExtensions, JSON.stringify({ arms: [{ op: 'retire', id: 'nope' }] }))
        assert.throws(() => createRsi({ root: a.paths.root, domain: makeDomain(), arms: { catalog: CATALOG } }), /臂目錄之擴充/)
        assert.throws(() => a.reloadArms(), /臂目錄之擴充/)
        assert.ok(a.arms.get('pz'), '重載失敗 ⇒ rsi.arms 維持原樣')
        //擴充檔非 JSON 或形不合 ⇒ 同樣拋錯(不當成「無擴充」)
        fs.writeFileSync(a.paths.govExtensions, '{bad')
        assert.throws(() => createRsi({ root: a.paths.root, domain: makeDomain(), arms: { catalog: CATALOG } }), /擴充檔非 JSON/)
        assert.throws(() => effectiveCatalogOf(a.paths, CATALOG), /擴充檔非 JSON/)
        fs.writeFileSync(a.paths.govExtensions, '{"arms":{}}')
        assert.throws(() => readArmExtensions(a.paths), /擴充檔須為/)
    })

    it('GV06 審定之提交點與中斷:寫提案帳失敗 ⇒ RSI_GOVERNANCE_PARTIAL、已生效;重審補記(不重寫、不搬動,後續依賴之審定不受影響);改判不採 ⇒ 拒;渲染檔失敗不使審定失敗', () => {
        let rsi = fresh('gv06')
        rsi.governance.propose({ round: 1, from: 'dream', items: [NEW, { kind: 'revise', arm: 'pz', mechanism: '改為 z 之 ±1' }, { kind: 'layer', title: '資訊源層', mechanism: '以資訊源為軸' }] })
        //注入:寫提案帳(proposals.json 之改名)失敗一次(非暫時性 EXDEV)⇒ 擴充檔已寫入(提交點)而提案帳仍待審(外審 terra #1 之情境)
        let origRename = fs.renameSync, failOnce = true
        fs.renameSync = function (a, b) { if (failOnce && String(b) === rsi.paths.govProposals) { failOnce = false; throw Object.assign(new Error('EXDEV: injected'), { code: 'EXDEV' }) } return origRename.call(this, a, b) }
        let err = null
        try { rsi.governance.decide('P001', { accept: true, why: '機制獨立', arm: ARM_Z }) } catch (e) { err = e } finally { fs.renameSync = origRename }
        assert.equal(err && err.code, 'RSI_GOVERNANCE_PARTIAL', String(err))
        assert.equal(rsi.governance.list().find((x) => x.id === 'P001').status, 'pending', '提案帳未寫入')
        assert.ok(createRsi({ root: rsi.paths.root, domain: makeDomain(), arms: { catalog: CATALOG } }).arms.get('pz'), '擴充已提交 ⇒ 新實例即見')
        //後續之審定依賴已生效之 pz(修訂 pz)⇒ 可通過
        assert.equal(rsi.governance.decide('P002', { accept: true, why: '收窄', arm: { desc: 'z 之 ±1' } }).item.status, 'accepted')
        //改判不採 ⇒ 拒(已生效者須另提 retire / revise 撤回);兩檔不變
        let extBefore = fs.readFileSync(rsi.paths.govExtensions, 'utf8')
        assert.throws(() => rsi.governance.decide('P001', { accept: false, why: '改判' }), (e) => e.code === 'RSI_GOVERNANCE_COMMITTED')
        //重審另給不同之臂 ⇒ 拒(不把不同之請求當成原決定;terra 第二輪 #4)
        assert.throws(() => rsi.governance.decide('P001', { accept: true, why: '另案', by: '審定者乙', arm: { ...ARM_Z, desc: '不同之定義' } }), (e) => e.code === 'RSI_GOVERNANCE_COMMITTED')
        //重審之 accept ⇒ 只補記提案帳(擴充檔逐字不變:不重寫、不搬動;P002 之修訂仍在其後);決定取原決定(審定者、理由),本次呼叫記於 recovered
        let d1 = rsi.governance.decide('P001', { accept: true, why: '補記', by: '審定者乙' })
        assert.deepEqual([d1.item.status, d1.recovered, d1.item.decision.ref, d1.reloaded], ['accepted', true, 'pz', true])
        assert.deepEqual([d1.item.decision.by, d1.item.decision.why, d1.item.decision.recovered.by, d1.item.decision.recovered.why], ['controller', '機制獨立', '審定者乙', '補記'])
        assert.equal(fs.readFileSync(rsi.paths.govExtensions, 'utf8'), extBefore)
        assert.equal(rsi.arms.get('pz').desc, 'z 之 ±1')
        //渲染檔(PROPOSALS.md)寫入失敗 ⇒ 審定照常完成並回 renderError(衍生檔;外審 terra #7)
        let origW = fs.renameSync
        fs.renameSync = function (a, b) { if (String(b) === rsi.paths.govProposalsMd) { throw Object.assign(new Error('EXDEV: injected md'), { code: 'EXDEV' }) } return origW.call(this, a, b) }
        let d3 = null
        try { d3 = rsi.governance.decide('P003', { accept: true, why: '七層容不下' }) } finally { fs.renameSync = origW }
        assert.deepEqual([d3.item.status, d3.reloaded, typeof d3.renderError], ['accepted', true, 'string'])
        assert.equal(rsi.governance.list().find((x) => x.id === 'P003').status, 'accepted')
        assert.equal(rsi.arms.layers.A, '資訊源層')
    })

    it('GV07 起跑之把關', async () => {
        let off = fresh('gv07off')
        off.governance.propose({ round: 0, from: 'dream', items: [NEW] })
        assert.deepStrictEqual([GOVERNANCE_DEFAULTS.requireReview, off.governance.gate({ round: 1 })], [false, null])
        assert.equal((await off.explore()).round, 1, '預設不把關:有待審亦照常開輪')
        let on = fresh('gv07on', { governance: { requireReview: true } })
        assert.equal((await on.explore()).round, 1)
        on.governance.propose({ round: 1, from: 'dream', items: [NEW, { kind: 'note', title: '量尺', mechanism: 'm' }] })
        let err = null
        try { await on.explore() } catch (e) { err = e }
        assert.ok(err && err.code === 'RSI_GOVERNANCE_PENDING' && /P001/.test(err.message), String(err))
        assert.deepEqual(err.pending, ['P001'], 'note 不計入把關')
        assert.equal(fs.existsSync(on.paths.fdRound(2)), false, '不取輪號、不建輪夾')
        assert.equal((await on.explore({ dry: true })).dry, true, '乾跑不經把關')
        assert.equal((await on.explore({ ackPending: true })).round, 2, '明示越過')
        on.governance.decide('P001', { accept: false, why: '不採' })
        assert.equal(on.governance.gate({ round: 3 }), null)
        assert.equal((await on.explore()).round, 3, '審定後放行(只剩 note 待審)')
        let lax = fresh('gv07lax', { governance: { requireReview: true, maxPendingRounds: 1, gateKinds: ['new', 'note'] } })
        lax.governance.propose({ round: 1, from: 'dream', items: [{ kind: 'note', title: '量尺', mechanism: 'm' }] })
        assert.equal(lax.governance.gate({ round: 2 }), null, '可待審 1 輪')
        assert.deepEqual(lax.governance.gate({ round: 3 }).pending.map((p) => p.id), ['P001'], '逾期;gateKinds 含 note 則計入')
        lax.governance.propose({ items: [{ kind: 'new', layer: 'P', title: 'u', mechanism: 'm' }] })
        assert.deepEqual(lax.governance.gate({ round: 1 }).pending.map((p) => p.id), ['P002'], '輪號不明之提案一律視為逾期')
        //早檢之後、取號之前才提交之提案(外審 terra #3;事件同步:於 explore 呼叫 loadPolicy 之當下提案)⇒ 取號時之終檢仍擋,剛建之輪夾已刪
        let race = fresh('gv07race', { governance: { requireReview: true } })
        assert.equal((await race.explore()).round, 1)
        let origLoad = race.loadPolicy, injected = 0
        race.loadPolicy = async () => { injected++; race.governance.propose({ round: 1, from: 'dream', items: [NEW] }); return origLoad() }
        let e2 = null
        try { await race.auto({ noDream: true }) } catch (e) { e2 = e } finally { race.loadPolicy = origLoad }
        assert.ok(injected === 1 && e2 && e2.code === 'RSI_GOVERNANCE_PENDING' && e2.pending.join() === 'P001', String(e2))
        assert.deepEqual(fs.readdirSync(race.paths.rounds), ['r001'], '不留 r002')
        //終檢讀提案帳即失敗(其間帳被改壞)⇒ 終檢先於建輪夾 ⇒ 拋錯且不建輪夾(terra 第二輪 #5)
        race.governance.decide('P001', { accept: false, why: '不採' })
        race.loadPolicy = async () => { fs.writeFileSync(race.paths.govProposals, '{bad'); return origLoad() }
        let e3 = null
        try { await race.explore() } catch (e) { e3 = e } finally { race.loadPolicy = origLoad }
        assert.ok(e3 && /提案帳非 JSON/.test(e3.message), String(e3))
        assert.deepEqual(fs.readdirSync(race.paths.rounds), ['r001'], '不建 r002')
    })

    it('GV08 收件匣、status、報告', async () => {
        let rsi = fresh('gv08')
        await rsi.auto({ noDream: true })
        rsi.governance.propose({ round: 1, from: 'dream', items: [NEW, { kind: 'note', title: '量尺', mechanism: 'm' }] })
        fs.writeFileSync(rsi.paths.genRequest, JSON.stringify({ at: new Date().toISOString(), round: 'r001' }))
        let ib = rsi.governance.inbox()
        assert.deepStrictEqual([ib.proposals.length, ib.byKind, ib.generation.round, ib.policyDev, ib.n], [2, { new: 1, note: 1 }, 'r001', null, 3])
        let st = await rsi.status({ print: false })
        assert.deepEqual(st.governance, { pending: 2, byKind: { new: 1, note: 1 }, extensions: 0 })
        let ex2 = await rsi.auto({ noDream: true })
        assert.ok(fs.readFileSync(path.join(ex2.fd, 'report.md'), 'utf8').includes('- 治理:待審之提案 2 筆(P001 new、P002 note)'))
        //提案帳損壞 ⇒ status 之 error 欄、報告一行(不中斷)
        fs.writeFileSync(rsi.paths.govProposals, '{bad')
        let st2 = await rsi.status({ print: false })
        assert.ok(st2.governance.error.includes('提案帳非 JSON'), JSON.stringify(st2.governance))
        let ex3 = await rsi.auto({ noDream: true })
        assert.ok(fs.readFileSync(path.join(ex3.fd, 'report.md'), 'utf8').includes('- 治理:提案帳無法讀取'))
        //擴充檔損壞(外審 terra #12)⇒ status 之 error 欄、報告一行;起跑時之重載即拋 ⇒ 不以舊目錄開輪
        fs.writeFileSync(rsi.paths.govProposals, JSON.stringify({ seq: 0, items: [] }))
        fs.writeFileSync(rsi.paths.govExtensions, '{bad')
        let st3 = await rsi.status({ print: false })
        assert.ok(st3.governance.error.includes('擴充檔非 JSON'), JSON.stringify(st3.governance))
        assert.ok(reportOf(rsi, 9, {}, [], [], {}).includes('- 治理:擴充檔無法讀取'))
        let nr = fs.readdirSync(rsi.paths.rounds).length
        await assert.rejects(() => rsi.auto({ noDream: true }), /擴充檔非 JSON/)
        assert.equal(fs.readdirSync(rsi.paths.rounds).length, nr, '不開輪')
        //擴充檔為合法 JSON 而深層結構不合(新臂缺 title / realize;terra 第二輪 #6)⇒ status、報告、生效目錄一致識別為損壞
        fs.writeFileSync(rsi.paths.govExtensions, JSON.stringify({ arms: [{ op: 'add', arm: { id: 'zz', layer: 'P' }, origin: { proposal: 'P009' } }] }))
        let st4 = await rsi.status({ print: false })
        assert.ok(st4.governance.error && st4.governance.error.includes('套用後之目錄不合'), JSON.stringify(st4.governance))
        assert.ok(reportOf(rsi, 9, {}, [], [], {}).includes('- 治理:擴充檔無法讀取'))
        assert.throws(() => rsi.governance.effectiveCatalog(), /套用後之目錄不合/)
    })

    it('GV09 未用治理者之可觀察面不變:臂即基底之同一物件、無 governance 夾、status 無此欄、報告無治理行、唯讀查詢不建夾(逐字之改前改後對拍為測試外之實跑證據)', async () => {
        let rsi = fresh('gv09')
        assert.ok(rsi.arms.arms.length === CATALOG.arms.length && rsi.arms.arms.every((a, i) => a === CATALOG.arms[i]), '無擴充 ⇒ makeArms 收到基底目錄本身')
        assert.strictEqual(effectiveCatalogOf(rsi.paths, CATALOG), CATALOG)
        assert.deepEqual(rsi.arms.warnings, [])
        let st0 = await rsi.status({ print: false })
        assert.equal(st0.governance, undefined, '未用治理 ⇒ status 無此欄')
        let ex1 = await rsi.auto({ noDream: true })
        assert.ok(!fs.readFileSync(path.join(ex1.fd, 'report.md'), 'utf8').includes('治理:'))
        assert.equal(fs.existsSync(rsi.paths.governance), false, '未用治理 ⇒ 不建夾')
        assert.deepEqual(fs.readdirSync(rsi.paths.root).sort(), ['policies', 'rounds', 'tmp', 'tree'], '狀態根之頂層與改前同')
        //把關未開時, 唯讀之查詢不建夾
        rsi.governance.pending(); rsi.governance.inbox(); rsi.governance.gate({ round: 9 })
        assert.equal(fs.existsSync(rsi.paths.governance), false)
    })

    it('GV10 cfg 與 ARM_KEYS', () => {
        assert.ok(CFG_KEYS.includes('governance') && ARM_KEYS.includes('origin'))
        assert.deepEqual(checkGovernanceCfg({ requireReview: true, maxPendingRounds: 2, gateKinds: ['new'] }).errors, [])
        assert.deepEqual(checkGovernanceCfg({ requireReview: null, maxPendingRounds: undefined, gateKinds: null }).errors, [], 'null / undefined 取預設')
        assert.equal(checkGovernanceCfg({ requireReview: 'yes', maxPendingRounds: -1, gateKinds: ['x'], foo: 1 }).errors.length, 4)
        assert.equal(checkGovernanceCfg({ maxPendingRounds: 1.5 }).errors.length, 1)
        assert.equal(checkGovernanceCfg([]).errors.length, 1)
        assert.ok(checkCfg({ governance: { foo: 1 } }).notes.some((n) => n.key === 'cfg.governance' && n.fatal))
        assert.throws(() => createRsi({ root: path.join(t.dir, 'gv10'), domain: makeDomain(), governance: { requireReview: 1 } }), /cfg\.governance\.requireReview/)
        let r = createRsi({ root: path.join(t.dir, 'gv10b'), domain: makeDomain(), governance: { requireReview: true, gateKinds: undefined, maxPendingRounds: null } })
        assert.deepEqual(r.governance.opt, { requireReview: true, maxPendingRounds: 0, gateKinds: ['new', 'layer', 'revise', 'retire'] })
        assert.ok(validateCatalog([{ id: 'a', title: 't', status: 'sparse', realize: [{ kind: 'manual', how: 'x' }], origin: 'x' }]).errors.some((e) => /origin 須為物件/.test(e)))
    })

    it('GV11 CLI:proposals / decide / 把關下之 explore', () => {
        let root = path.join(t.dir, 'gv11')
        let cfgFp = path.join(t.dir, 'cfgGov.mjs')
        fs.writeFileSync(cfgFp, `import { makeDomain } from ${JSON.stringify(pathToFileURL(path.join(FD_PACK, 'test', 'tools', 'toy.mjs')).href)}\nimport { CATALOG } from ${JSON.stringify(pathToFileURL(path.join(FD_PACK, 'test', 'tools', 'toyArms.mjs')).href)}\nexport default { root: ${JSON.stringify(root)}, domain: makeDomain(), budget: { arms: 4, novelty: 2, workers: 2 }, arms: { catalog: CATALOG }, governance: { requireReview: true } }\n`)
        let cli = (...a) => spawnSync(process.execPath, [path.join(FD_PACK, 'src', 'cli.mjs'), '--config', cfgFp, ...a], { encoding: 'utf8', windowsHide: true })
        let rsi = createRsi({ root, domain: makeDomain(), arms: { catalog: CATALOG }, governance: { requireReview: true } }).init()
        rsi.governance.propose({ round: 0, from: 'dream', items: [NEW, { kind: 'retire', arm: 'pair', mechanism: '與 px 重疊' }] })
        let p = cli('--mode', 'proposals')
        assert.ok(p.status === 0 && p.stdout.includes('## 待審(2 筆)') && p.stdout.includes('收件匣:待審之提案 2 筆'), p.stdout + p.stderr)
        let blocked = cli('--mode', 'explore')
        assert.ok(blocked.status === 2 && /治理待審/.test(blocked.stderr) && !fs.existsSync(path.join(root, 'rounds', 'r001')), blocked.stdout + blocked.stderr)
        for (let bad of [['--id', 'P001', '--accept'], ['--id', 'P001', '--why', 'x'], ['--id', 'P001', '--why', 'x', '--accept', '--reject'], ['--id', 'P009', '--why', 'x', '--reject'], ['--id', 'P001', '--why', 'x', '--accept'], ['--id', 'P001', '--why', 'x', '--accept', '--name', 'pz', '--realize', 'bogus:x']]) {
            let r = cli('--mode', 'decide', ...bad)
            assert.equal(r.status, 2, `${bad.join(' ')}\n${r.stdout}${r.stderr}`)
        }
        assert.equal(fs.existsSync(path.join(root, 'governance', 'extensions.json')), false, '被拒之審定不寫擴充檔')
        let ok = cli('--mode', 'decide', '--id', 'P001', '--accept', '--why', '機制獨立', '--name', 'zStep', '--title', 'z 步進', '--realize', 'manual:待實作', '--by', '審定者甲')
        assert.ok(ok.status === 0 && ok.stdout.includes('P001 accepted ⇒ P09_zStep;擴充已寫入、目錄已重載'), ok.stdout + ok.stderr)
        let rej = cli('--mode', 'decide', '--id', 'P002', '--reject', '--why', '仍在用')
        assert.ok(rej.status === 0 && rej.stdout.includes('P002 rejected'), rej.stdout + rej.stderr)
        let again = createRsi({ root, domain: makeDomain(), arms: { catalog: CATALOG } })
        assert.ok(again.arms.get('P09_zStep') && again.arms.get('P09_zStep').origin.by === '審定者甲' && again.arms.get('pair').status !== 'blocked')
        let run = cli('--mode', 'explore')
        assert.ok(run.status === 0 && fs.existsSync(path.join(root, 'rounds', 'r001')), run.stdout + run.stderr)
        rsi.governance.propose({ round: 1, from: 'dream', items: [{ kind: 'layer', title: '資訊源層', mechanism: '以資訊源為軸' }] })
        assert.equal(cli('--mode', 'explore').status, 2)
        assert.equal(cli('--mode', 'explore', '--ack-pending').status, 0, '--ack-pending 放行')
        let st = cli('--mode', 'status')
        assert.ok(st.status === 0 && st.stdout.includes('治理:待審之提案 1 筆'), st.stdout + st.stderr)
        //--out 不得指向 governance 夾(外審 terra #6);修訂只改明給之欄(terra #11)
        let bo = cli('--mode', 'proposals', '--out', path.join(root, 'governance', 'proposals.json'))
        assert.ok(bo.status === 2 && JSON.parse(fs.readFileSync(path.join(root, 'governance', 'proposals.json'), 'utf8')).items.length === 3, bo.stdout + bo.stderr)
        //經 junction 別名指向 governance 夾 ⇒ 同樣拒(實際路徑之比對;terra 第二輪 #3);只拆連結本身
        let jl = path.join(t.dir, 'govLink'), made = true
        try { fs.symlinkSync(path.join(root, 'governance'), jl, 'junction') } catch (e) { made = false }
        if (made) {
            let bj = cli('--mode', 'proposals', '--out', path.join(jl, 'proposals.json'))
            try { fs.unlinkSync(jl) } catch (e) { fs.rmdirSync(jl) }
            assert.ok(bj.status === 2 && JSON.parse(fs.readFileSync(path.join(root, 'governance', 'proposals.json'), 'utf8')).items.length === 3, bj.stdout + bj.stderr)
        }
        let okOut = path.join(t.dir, 'proposals-out.md')
        assert.ok(cli('--mode', 'proposals', '--out', okOut).status === 0 && fs.readFileSync(okOut, 'utf8').startsWith('# 治理:提案帳'), '一般路徑可寫')
        rsi.governance.propose({ round: 2, from: 'dream', items: [{ kind: 'revise', arm: 'py', mechanism: '提案之新定義' }] })
        let rv = cli('--mode', 'decide', '--id', 'P004', '--accept', '--why', '改名', '--title', 'y 步進(新)')
        let py = createRsi({ root, domain: makeDomain(), arms: { catalog: CATALOG } }).arms.get('py')
        assert.ok(rv.status === 0 && py.title === 'y 步進(新)' && py.desc === '±1 / ±2', rv.stdout + rv.stderr + JSON.stringify(py))
        //全新之狀態根:proposals(唯讀)與被拒之 decide 不初始化狀態根(terra #15)
        let root2 = path.join(t.dir, 'gv11fresh'), cfg2 = path.join(t.dir, 'cfgGov2.mjs')
        fs.writeFileSync(cfg2, fs.readFileSync(cfgFp, 'utf8').replace(JSON.stringify(root), JSON.stringify(root2)))
        let cli2 = (...a) => spawnSync(process.execPath, [path.join(FD_PACK, 'src', 'cli.mjs'), '--config', cfg2, ...a], { encoding: 'utf8', windowsHide: true })
        assert.equal(cli2('--mode', 'proposals').status, 0)
        assert.equal(cli2('--mode', 'decide', '--id', 'P999', '--why', 'x', '--reject').status, 2)
        assert.equal(fs.existsSync(root2), false, '未建狀態根')
    })

    it('GV12 他實例之過期目錄與預設選臂:審定後他實例起跑即重載;停用 cfg.arms.use 之臂之審定 ⇒ 拒(不使下一次組裝失敗)', async () => {
        //外審 terra #2:B 組裝於 A 之審定前 ⇒ B 之 explore 起跑時比對擴充檔而重載, 不以過期之目錄選臂
        let A = fresh('gv12')
        let B = createRsi({ root: A.paths.root, domain: makeDomain(), budget: { arms: 4, novelty: 2, workers: 2 }, arms: { catalog: CATALOG } })
        let D = createRsi({ root: A.paths.root, domain: makeDomain(), budget: { arms: 4, novelty: 2, workers: 2 }, arms: { catalog: CATALOG } })
        A.governance.propose({ round: 0, from: 'dream', items: [{ kind: 'retire', arm: 'px', mechanism: '停用' }] })
        A.governance.decide('P001', { accept: true, why: '停用' })
        assert.equal(B.arms.get('px').status, 'partial', '前提:B 之目錄為審定前')
        //乾跑不取輪號 ⇒ 沒有取號前之再比對, 只靠起跑時之比對
        assert.equal(D.arms.get('px').status, 'partial', '前提:D 之目錄為審定前')
        await assert.rejects(() => D.explore({ dry: true, useArms: ['px'] }), { code: 'RSI_ARMS_REJECTED' })
        let err = null
        try { await B.explore({ useArms: ['px'] }) } catch (e) { err = e }
        assert.ok(err && err.code === 'RSI_ARMS_REJECTED' && B.arms.get('px').status === 'blocked', String(err))
        assert.equal(fs.existsSync(B.paths.fdRound(1)), false)
        assert.equal(B.syncArms(), false, '已同步 ⇒ 不再重載')
        //審定發生於 B 起跑之同步後、取輪號前(terra 第二輪 #2;事件同步:於 B 呼叫 loadPolicy 之當下審定)⇒ 取號前再比對而重驗選臂 ⇒ 拒、不開輪
        A.governance.propose({ round: 0, from: 'dream', items: [{ kind: 'retire', arm: 'py', mechanism: '停用' }] })
        let origLoadB = B.loadPolicy
        B.loadPolicy = async () => { A.governance.decide('P002', { accept: true, why: '停用' }); return origLoadB() }
        let err2 = null
        try { await B.explore({ useArms: ['py'] }) } catch (e) { err2 = e } finally { B.loadPolicy = origLoadB }
        assert.ok(err2 && err2.code === 'RSI_ARMS_REJECTED' && /py/.test(err2.message), String(err2))
        assert.equal(fs.existsSync(B.paths.fdRound(1)), false, '不開輪')
        //外審 terra #4:停用(或使不可選)cfg.arms.use 所列之臂 ⇒ 審定於寫入前被拒, 擴充檔不寫, 原設定仍可組裝
        let U = fresh('gv12use', { arms: { catalog: CATALOG, use: ['py'] } })
        U.governance.propose({ round: 0, from: 'dream', items: [{ kind: 'retire', arm: 'py', mechanism: '停用' }, { kind: 'revise', arm: 'py', mechanism: '改落成' }] })
        assert.throws(() => U.governance.decide('P001', { accept: true, why: '停用' }), /cfg\.arms\.use 被拒/)
        assert.throws(() => U.governance.decide('P002', { accept: true, why: '改落成', arm: { realize: [{ kind: 'operator', op: 'P.unregistered' }] } }), /cfg\.arms\.use 被拒/)
        assert.equal(fs.existsSync(U.paths.govExtensions), false)
        assert.ok(createRsi({ root: U.paths.root, domain: makeDomain(), arms: { catalog: CATALOG, use: ['py'] } }).arms.get('py').status === 'sparse')
        //兩個審定者以 name 配號(terra #8):配號於鎖內依最新目錄 ⇒ 依序得不同之 id
        A.governance.propose({ round: 1, from: 'dream', items: [NEW, { kind: 'new', layer: 'P', title: 'w 步進', mechanism: '對 w 軸步進' }] })
        let d2 = A.governance.decide('P003', { accept: true, why: '一', name: 'same', arm: { realize: [{ kind: 'manual', how: '—' }] } })
        let d3 = B.governance.decide('P004', { accept: true, why: '二', name: 'same', arm: { realize: [{ kind: 'manual', how: '—' }] } })
        assert.deepEqual([d2.item.decision.ref, d3.item.decision.ref], ['P09_same', 'P10_same'])
    })

    //由「生效目錄之可選臂」推導算子之領域(README §2c 之用法)之實例
    let derived = (root, arms = {}) => createRsi({ root, domain: derivedDomainOf(effectiveCatalogOf(makePaths(root), DERIVED_BASE)), arms: { catalog: DERIVED_BASE, ...arms } })

    it('GV13 停用、或改了 selectable / status 之審定 ⇒ 由目錄推導算子之領域下一次組裝不拋錯(Gitea #144 第 1 項;§6 之情境);本就不可選者不警告;基底仍嚴格;預設選臂仍受核對', () => {
        const CASES = [
            ['retire', { kind: 'retire', arm: 'A01_x', mechanism: '併入他臂' }, null],
            ['unsel', { kind: 'revise', arm: 'A01_x', mechanism: '改為不可選' }, { selectable: false }],
            ['block', { kind: 'revise', arm: 'A01_x', mechanism: '封鎖' }, { status: 'blocked', blockedBy: '暫停', selectable: null }],
        ]
        for (let [tag, item, patch] of CASES) {
            let root = path.join(t.dir, `gv13${tag}`)
            let rsi = derived(root)
            assert.ok(rsi.registry.names.includes('add:A01_x'), `${tag}:前提 —— 本程序之登錄表含 add:A01_x`)
            let p = rsi.governance.propose({ round: 1, from: 'dream', items: [item] })
            let d = rsi.governance.decide(p.added[0].id, { accept: true, why: tag, ...(patch ? { arm: patch } : {}) })
            assert.equal(d.item.status, 'accepted', tag)
            assert.deepEqual(lenientIdsOf(readArmExtensions(makePaths(root))), ['A01_x'], `${tag}:lenient 含之`)
            //下一次組裝:領域依生效目錄已不登錄 add:A01_x ⇒ 不拋錯;該臂不可選、不警告;他臂照常
            let again = derived(root)
            assert.ok(!again.registry.names.includes('add:A01_x'), `${tag}:前提 —— 下一次組裝之登錄表已無 add:A01_x`)
            assert.equal(again.arms.pick(['A01_x']).ok.length, 0, tag)
            assert.deepEqual(again.arms.warnings, [], `${tag}:本就不可選者不警告`)
            assert.deepEqual(again.arms.pick(['A02_y']).ok.map((a) => a.id), ['A02_y'], tag)
            assert.ok(again.arms.get('A01_x').realize[0].op === 'add:A01_x', `${tag}:落成名保留(樹上之節點仍對得到)`)
        }
        //改了 selectable(以 null 刪除 ⇒ 依 status 可選)而領域未登錄 ⇒ 不拋、不可選且警告(可選者才警告)
        let rd = path.join(t.dir, 'gv13del')
        let r4 = derived(rd)
        r4.governance.propose({ round: 1, from: 'dream', items: [{ kind: 'revise', arm: 'A01_x', mechanism: '改回預設' }] })
        r4.governance.decide('P001', { accept: true, why: '改回預設', arm: { selectable: null } })
        let a4 = derived(rd)
        assert.equal(a4.arms.pick(['A01_x']).ok.length, 0)
        assert.ok(a4.arms.warnings.some((w) => w.includes(' A01_x:realize[0] 之算子不在登錄表') && w.includes('治理之擴充')), a4.arms.warnings.join('\n'))
        assert.equal('selectable' in effectiveCatalogOf(makePaths(rd), DERIVED_BASE).arms[0], false)
        //預設選臂(cfg.arms.use)仍受試建之核對:停用 / 改為不可選 ⇒ 拒、不寫擴充檔
        let ru = path.join(t.dir, 'gv13use')
        let u = derived(ru, { use: ['A01_x'] })
        u.governance.propose({ round: 1, from: 'dream', items: [CASES[0][1], CASES[1][1]] })
        assert.throws(() => u.governance.decide('P001', { accept: true, why: '停用' }), /cfg\.arms\.use 被拒/)
        assert.throws(() => u.governance.decide('P002', { accept: true, why: '不可選', arm: { selectable: false } }), /cfg\.arms\.use 被拒/)
        assert.equal(fs.existsSync(u.paths.govExtensions), false)
        //基底仍嚴格:只改 title 之修訂不放寬(領域未登錄 ⇒ 拋錯, 與改前同)
        let rt = path.join(t.dir, 'gv13title')
        let tt = derived(rt)
        tt.governance.propose({ round: 1, from: 'dream', items: [{ kind: 'revise', arm: 'A01_x', mechanism: '改名' }] })
        tt.governance.decide('P001', { accept: true, why: '改名', arm: { title: '新名' } })
        assert.throws(() => createRsi({ root: rt, domain: derivedDomainOf({ arms: [] }), arms: { catalog: DERIVED_BASE } }), / A01_x:realize\[0\] 之算子不在登錄表/)
    })

    it('GV14 修訂之 patch 以 null 刪除非必填鍵;必填鍵給 null ⇒ 拋錯;undefined 之鍵視同未給;寫入擴充檔之項須為純資料(Gitea #144 第 2 項)', () => {
        let rsi = fresh('gv14')
        rsi.governance.propose({ round: 1, from: 'dream', items: [
            { kind: 'revise', arm: 'px', mechanism: '移除格點與判定' },
            { kind: 'revise', arm: 'py', mechanism: '刪必填' },
            { kind: 'revise', arm: 'blk', mechanism: '刪封鎖來源' },
            { kind: 'revise', arm: 'tag', mechanism: '只給 undefined' },
            NEW,
            { kind: 'revise', arm: 'py', mechanism: '空格點' },
        ] })
        let files = () => [fs.existsSync(rsi.paths.govExtensions) ? fs.readFileSync(rsi.paths.govExtensions, 'utf8') : null, fs.readFileSync(rsi.paths.govProposals, 'utf8')]
        let f0 = files()
        //必填欄給 null ⇒ 拋錯(有層表時 layer 亦必填)
        for (let k of ['title', 'status', 'realize', 'layer']) { assert.throws(() => rsi.governance.decide('P002', { accept: true, why: 'x', arm: { [k]: null } }), new RegExp(`必填欄 ${k} 不得刪除`), k) }
        //刪後之目錄不合(blocked 之臂刪 blockedBy)⇒ 由試建之結構檢查擋
        assert.throws(() => rsi.governance.decide('P003', { accept: true, why: 'x', arm: { blockedBy: null } }), /blocked 須附 blockedBy/)
        //undefined 之鍵視同未給 ⇒ patch 為空 ⇒ 拒(原:通過而擴充檔記成空 patch, 下一次組裝即拋)
        assert.throws(() => rsi.governance.decide('P004', { accept: true, why: 'x', arm: { desc: undefined } }), /須附 patch/)
        //非純資料(函數、Date)⇒ 拒
        assert.throws(() => rsi.governance.decide('P005', { accept: true, why: 'x', arm: { ...ARM_Z, realize: () => [{ kind: 'manual', how: 'x' }] } }), /純資料/)
        assert.throws(() => rsi.governance.decide('P005', { accept: true, why: 'x', arm: { ...ARM_Z, refs: { at: new Date() } } }), /純資料/)
        assert.deepEqual(files(), f0, '拋錯者兩檔不變')
        assert.equal(rsi.governance.pending().length, 6)
        //通過:grid / used / verdict 刪除、desc 改寫;擴充檔記 null(= 刪除);本程序與他實例之目錄一致
        let d = rsi.governance.decide('P001', { accept: true, why: '格點已無意義', arm: { grid: null, used: null, verdict: null, desc: '只留 ±1' } })
        assert.deepEqual(d.extension.patch, { grid: null, used: null, verdict: null, desc: '只留 ±1' })
        for (let a of [rsi.arms.get('px'), createRsi({ root: rsi.paths.root, domain: makeDomain(), arms: { catalog: CATALOG } }).arms.get('px'), effectiveCatalogOf(rsi.paths, CATALOG).arms.find((x) => x.id === 'px')]) {
            assert.ok(!('grid' in a) && !('used' in a) && !('verdict' in a) && a.desc === '只留 ±1' && a.title === 'x 步進' && a.refs.lore[0] === 1, JSON.stringify(a))
        }
        //既有之空格點 grid: {} 仍合法
        assert.equal(rsi.governance.decide('P006', { accept: true, why: '空格點', arm: { grid: {} } }).item.status, 'accepted')
        assert.deepEqual(rsi.arms.get('py').grid, {})
    })

    it('GV15 以 name 配號時 realize 之佔位字串 {id} 代換為鎖內配出之 id;給 arm.id 者、修訂亦同;CLI --realize 可用(Gitea #144 第 3 項)', () => {
        let root = path.join(t.dir, 'gv15')
        let rsi = derived(root)
        rsi.governance.propose({ round: 1, from: 'dream', items: [{ kind: 'new', layer: 'A', title: '新臂甲', mechanism: '甲' }, { kind: 'new', layer: 'A', title: '新臂乙', mechanism: '乙' }, { kind: 'revise', arm: 'A02_y', mechanism: '改落成' }, { kind: 'new', layer: 'A', title: '新臂丙', mechanism: '丙' }] })
        let d1 = rsi.governance.decide('P001', { accept: true, why: '甲', name: 'foo', layer: 'A', arm: { selectable: true, realize: [{ kind: 'operator', op: 'add:{id}' }, { kind: 'manual', how: '見 {id} 之說明' }] } })
        assert.equal(d1.item.decision.ref, 'A03_foo')
        assert.deepEqual(d1.extension.arm.realize, [{ kind: 'operator', op: 'add:A03_foo' }, { kind: 'manual', how: '見 A03_foo 之說明' }])
        let d2 = rsi.governance.decide('P002', { accept: true, why: '乙', arm: { id: 'B1_bar', selectable: true, realize: [{ kind: 'operator', op: 'add:{id}' }] } })
        assert.deepEqual(d2.extension.arm.realize, [{ kind: 'operator', op: 'add:B1_bar' }])
        let d3 = rsi.governance.decide('P003', { accept: true, why: '改', arm: { realize: [{ kind: 'operator', op: 'add:{id}' }] } })
        assert.deepEqual(d3.extension.patch.realize, [{ kind: 'operator', op: 'add:A02_y' }])
        //下一次組裝:領域依生效目錄登錄 add:A03_foo、add:B1_bar ⇒ 皆可選、無警告;擴充檔為純資料(無佔位字串殘留)
        let again = derived(root)
        assert.deepEqual(again.arms.pick(['A03_foo', 'B1_bar', 'A02_y']).ok.map((a) => a.id), ['A03_foo', 'B1_bar', 'A02_y'])
        assert.deepEqual(again.arms.warnings, [])
        assert.equal(fs.readFileSync(rsi.paths.govExtensions, 'utf8').includes('{id}'), false)
        //CLI:--name 由引擎配號、--realize 之 {id} 代換
        let cfgFp = path.join(t.dir, 'cfgGv15.mjs')
        let url = (p) => JSON.stringify(pathToFileURL(p).href)
        fs.writeFileSync(cfgFp, `import { effectiveCatalogOf, makePaths } from ${url(path.join(FD_PACK, 'src', 'index.mjs'))}\nimport { DERIVED_BASE, derivedDomainOf } from ${url(path.join(FD_TEST, 'tools', 'derivedDomain.mjs'))}\nlet root = ${JSON.stringify(root)}\nexport default { root, domain: derivedDomainOf(effectiveCatalogOf(makePaths(root), DERIVED_BASE)), arms: { catalog: DERIVED_BASE } }\n`)
        let r = spawnSync(process.execPath, [path.join(FD_PACK, 'src', 'cli.mjs'), '--config', cfgFp, '--mode', 'decide', '--id', 'P004', '--accept', '--why', '丙', '--name', 'baz', '--layer', 'A', '--selectable', 'true', '--realize', 'operator:add:{id}'], { encoding: 'utf8', windowsHide: true })
        assert.ok(r.status === 0 && r.stdout.includes('P004 accepted ⇒ A05_baz'), r.stdout + r.stderr)
        assert.deepEqual(readArmExtensions(makePaths(root)).arms.find((e) => (e.arm || {}).id === 'A05_baz').arm.realize, [{ kind: 'operator', op: 'add:A05_baz' }])
        assert.deepEqual(derived(root).arms.pick(['A05_baz']).ok.map((a) => a.id), ['A05_baz'])
    })

    it('GV16 兩程序同時審定不同之新臂提案(以 name 配號、realize 以 {id})⇒ 皆通過、id 不同、落成名各含其 id(Gitea #144 第 3 項;事件同步:兩程序皆已在等同一把鎖才放行)', async function () {
        this.timeout(120000)
        let root = path.join(t.dir, 'gv16')
        let rsi = derived(root)
        rsi.governance.propose({ round: 1, from: 'dream', items: [{ kind: 'new', layer: 'A', title: '新臂甲', mechanism: '甲' }, { kind: 'new', layer: 'A', title: '新臂乙', mechanism: '乙' }] })
        //本程序先占住 governance 鎖(持有者 = 本程序, 存活)⇒ 兩子程序皆於取鎖處等候
        let fdLock = path.join(rsi.paths.governance, '.lock_governance')
        fs.mkdirSync(fdLock)
        fs.writeFileSync(path.join(fdLock, 'owner'), `${process.pid} ${new Date().toISOString()} gv16parent`)
        let child = path.join(FD_TEST, 'tools', 'governChild.mjs')
        let kids = [spawnWatch([child, root, 'P001', 'same']), spawnWatch([child, root, 'P002', 'same'])]
        try {
            await Promise.all(kids.map((k, i) => k.waitFor((c) => c.out.includes('waiting'), `子程序 ${i} 之 waiting`)))
            //兩者皆在等同一把鎖 ⇒ 放行(本程序釋放:刪本方之鎖夾)
            fs.rmSync(fdLock, { recursive: true, force: true })
            await Promise.all(kids.map((k) => k.closed))
        }
        finally { kids.forEach((k) => k.kill()) }
        assert.deepEqual(kids.map((k) => k.code), [0, 0], kids.map((k) => k.out + k.err).join('\n'))
        let res = kids.map((k) => JSON.parse(k.out.trim().split('\n').pop()))
        assert.deepEqual(res.map((x) => x.status), ['accepted', 'accepted'])
        assert.deepEqual(res.map((x) => x.ref).sort(), ['A03_same', 'A04_same'], '鎖內依序配號 ⇒ id 不同')
        for (let x of res) { assert.equal(x.op, `add:${x.ref}`, '落成名含鎖內配出之 id') }
        //提案帳與生效目錄一致;下一次組裝兩新臂皆可選
        assert.deepEqual(rsi.governance.list().map((x) => [x.id, x.status, x.decision.ref]), [['P001', 'accepted', res[0].ref], ['P002', 'accepted', res[1].ref]])
        assert.deepEqual(derived(root).arms.pick(['A03_same', 'A04_same']).ok.map((a) => a.id), ['A03_same', 'A04_same'])
    })

    it('GV17 共用落成名之他臂(基底、未被審定觸及):停用 / 改落成名其一 ⇒ 下一次組裝不拋錯;他臂不可選者不警告、可選者警告且不可選(Gitea #144 第 1 項之同類;lenientNamesOf)', () => {
        let arm = (id, n, extra = {}) => ({ id, n, layer: 'A', title: `臂 ${id}`, status: 'proposed', selectable: true, realize: [{ kind: 'operator', op: `add:${id}` }], ...extra })
        //以「可選臂之 realize」推導登錄之領域(README §2c 之另一種推導)
        let byRealize = (cat) => ({ name: 'r', score: () => ({ S: 0, ladder: 0, flags: {} }), operators: [...new Set(cat.arms.filter((a) => a.selectable === true).flatMap((a) => a.realize.filter((r) => r.kind === 'operator').map((r) => r.op)))].map((op) => ({ name: op, family: 'A', applies: () => false, children: () => [] })) })
        const CASES = [
            //[標籤, 基底, 領域推導, 提案, patch, Z 是否應可選]
            ['retireUnsel', [arm('X', 1), arm('Z', 2, { selectable: false, realize: [{ kind: 'operator', op: 'add:X' }] })], derivedDomainOf, { kind: 'retire', arm: 'X', mechanism: '停用' }, null, false],
            ['retireSel', [arm('X', 1), arm('Z', 2, { realize: [{ kind: 'operator', op: 'add:X' }] })], derivedDomainOf, { kind: 'retire', arm: 'X', mechanism: '停用' }, null, false],
            ['reviseRealize', [arm('X', 1), arm('Z', 2, { selectable: false, realize: [{ kind: 'operator', op: 'add:X' }] })], byRealize, { kind: 'revise', arm: 'X', mechanism: '改落成' }, { realize: [{ kind: 'operator', op: 'add:X2' }] }, false],
        ]
        for (let [tag, arms, domainOf, item, patch, zSel] of CASES) {
            let base = { layers: { A: '層 A' }, arms }
            let root = path.join(t.dir, `gv17${tag}`)
            let mk = () => createRsi({ root, domain: domainOf(effectiveCatalogOf(makePaths(root), base)), arms: { catalog: base } })
            let rsi = mk()
            let p = rsi.governance.propose({ round: 1, from: 'dream', items: [item] })
            assert.equal(rsi.governance.decide(p.added[0].id, { accept: true, why: tag, ...(patch ? { arm: patch } : {}) }).item.status, 'accepted', tag)
            assert.ok(lenientNamesOf(readArmExtensions(makePaths(root)), base).includes('add:X'), `${tag}:寬鬆之名含 add:X`)
            let again = mk()
            assert.ok(!again.registry.names.includes('add:X'), `${tag}:前提 —— 下一次組裝之登錄表已無 add:X`)
            assert.equal(again.arms.pick(['Z']).ok.length > 0, zSel, tag)
            let zWarn = again.arms.warnings.filter((w) => w.includes(' Z:realize[') && w.includes('之算子不在登錄表'))
            assert.equal(zWarn.length, arms[1].selectable === false ? 0 : 1, `${tag}:${again.arms.warnings.join(' / ')}`)
        }
        //基底未被觸及之臂之「非共用名」仍嚴格:領域少了 add:Z(與審定無關)⇒ 仍拋
        let base = { layers: { A: '層 A' }, arms: [arm('X', 1), arm('Z', 2)] }
        let root = path.join(t.dir, 'gv17strict')
        let rsi = createRsi({ root, domain: derivedDomainOf(base), arms: { catalog: base } })
        rsi.governance.propose({ round: 1, from: 'dream', items: [{ kind: 'retire', arm: 'X', mechanism: '停用' }] })
        rsi.governance.decide('P001', { accept: true, why: '停用' })
        assert.throws(() => createRsi({ root, domain: derivedDomainOf({ arms: [] }), arms: { catalog: base } }), / Z:realize\[0\] 之算子不在登錄表/)
    })

    it('GV18 預設選臂(cfg.arms.use)之落成名因本次審定而登錄與否可能改變 ⇒ 拒(試建之登錄表不能代表下一次組裝;外審 Argon #3);未觸及者照常', () => {
        let files = (r) => (fs.existsSync(r.paths.govExtensions) ? fs.readFileSync(r.paths.govExtensions, 'utf8') : null)
        //3A:use 含 A01_x;修訂 A01_x 之 selectable(以 null 刪除)⇒ 由目錄推導登錄之領域下一次組裝不登錄 ⇒ 拒
        let ra = path.join(t.dir, 'gv18a')
        let ua = derived(ra, { use: ['A01_x'] })
        ua.governance.propose({ round: 1, from: 'dream', items: [{ kind: 'revise', arm: 'A01_x', mechanism: '改回預設' }, { kind: 'revise', arm: 'A01_x', mechanism: '改名' }] })
        assert.throws(() => ua.governance.decide('P001', { accept: true, why: 'x', arm: { selectable: null } }), /cfg\.arms\.use 被拒.*A01_x/)
        assert.equal(files(ua), null, '被拒 ⇒ 不寫擴充檔')
        assert.equal(ua.governance.decide('P002', { accept: true, why: '改名', arm: { title: '新名' } }).item.status, 'accepted', '未觸及落成名 / 可選與否者照常')
        assert.ok(derived(ra, { use: ['A01_x'] }).arms.get('A01_x').title === '新名')
        //3B:先停用 A02_y(use 不含之 ⇒ 通過)、再修訂 A01_x 改用 add:A02_y ⇒ 拒
        let rb = path.join(t.dir, 'gv18b')
        let ub = derived(rb, { use: ['A01_x'] })
        ub.governance.propose({ round: 1, from: 'dream', items: [{ kind: 'retire', arm: 'A02_y', mechanism: '停用' }, { kind: 'revise', arm: 'A01_x', mechanism: '改落成' }] })
        assert.equal(ub.governance.decide('P001', { accept: true, why: '停用' }).item.status, 'accepted')
        let before = files(ub)
        assert.throws(() => ub.governance.decide('P002', { accept: true, why: '改落成', arm: { realize: [{ kind: 'operator', op: 'add:A02_y' }] } }), /cfg\.arms\.use 被拒.*A01_x/)
        assert.equal(files(ub), before)
        assert.doesNotThrow(() => derived(rb, { use: ['A01_x'] }), '狀態根仍可組裝')
        //共用落成名:use 含 Z(與 X 共用 add:X)⇒ 停用 X 之審定被拒
        let arm = (id, n, extra = {}) => ({ id, n, layer: 'A', title: `臂 ${id}`, status: 'proposed', selectable: true, realize: [{ kind: 'operator', op: `add:${id}` }], ...extra })
        let base = { layers: { A: '層 A' }, arms: [arm('X', 1), arm('Z', 2, { realize: [{ kind: 'operator', op: 'add:X' }] })] }
        let rc = path.join(t.dir, 'gv18c')
        let uc = createRsi({ root: rc, domain: derivedDomainOf(base), arms: { catalog: base, use: ['Z'] } })
        uc.governance.propose({ round: 1, from: 'dream', items: [{ kind: 'retire', arm: 'X', mechanism: '停用' }] })
        assert.throws(() => uc.governance.decide('P001', { accept: true, why: '停用' }), /cfg\.arms\.use 被拒.*Z/)
        assert.equal(files(uc), null)
        //不過嚴(外審 hydrogen 第二輪 #3):新增共用預設選臂之落成名之新臂、修訂他臂改用該名 ⇒ 不會使其登錄消失 ⇒ 照常
        let ud = fresh('gv18d', { arms: { catalog: CATALOG, use: ['py'] } })
        ud.governance.propose({ round: 1, from: 'dream', items: [{ kind: 'new', layer: 'P', title: 'y 另一法', mechanism: '共用 P.y' }, { kind: 'revise', arm: 'px', mechanism: '改用 P.y' }] })
        assert.equal(ud.governance.decide('P001', { accept: true, why: '共用', name: 'y2', arm: { realize: [{ kind: 'operator', op: 'P.y' }] } }).item.status, 'accepted')
        assert.equal(ud.governance.decide('P002', { accept: true, why: '改用', arm: { realize: [{ kind: 'operator', op: 'P.y' }] } }).item.status, 'accepted')
    })

    it('GV19 undefined 之鍵視同未給(decide 之新臂、applyArmExtensions 之 add / revise;外審 Argon #5);nextArmId 不配出既有之 id(外審 Argon #7)', () => {
        let root = path.join(t.dir, 'gv19')
        let rsi = derived(root)
        rsi.governance.propose({ round: 1, from: 'dream', items: [{ kind: 'new', layer: 'A', title: '提案之名', mechanism: '甲' }, { kind: 'new', layer: 'A', title: '顯式 id', mechanism: '乙' }, { kind: 'new', layer: 'A', title: '自動配號', mechanism: '丙' }] })
        //顯式 id A04_dup(其 n 配為 3)後, 以 name 'dup' 配號(下一個序號 4)⇒ 不得配出既有之 A04_dup
        rsi.governance.decide('P002', { accept: true, why: '乙', arm: { id: 'A04_dup', realize: [{ kind: 'manual', how: '—' }] } })
        let d3 = rsi.governance.decide('P003', { accept: true, why: '丙', name: 'dup', arm: { realize: [{ kind: 'manual', how: '—' }] } })
        assert.deepEqual([d3.item.status, d3.item.decision.ref], ['accepted', 'A05_dup'])
        //新臂之 title / layer 給 undefined ⇒ 取提案者
        let d1 = rsi.governance.decide('P001', { accept: true, why: '甲', arm: { id: 'A09_u', title: undefined, layer: undefined, selectable: true, realize: [{ kind: 'operator', op: 'add:{id}' }] } })
        assert.deepEqual([d1.extension.arm.title, d1.extension.arm.layer], ['提案之名', 'A'])
        assert.equal(nextArmId({ arms: [{ id: 'A01_a', n: 1 }, { id: 'A03_dup', n: 2 }] }, 'A', 'dup'), 'A04_dup')
        assert.equal(nextArmId({ arms: [{ id: 'A01_a', n: 0 }, { id: 'A02_foo', n: 1 }] }, 'A', 'foo'), 'A03_foo', 'n 為 0 之目錄亦不重複')
        //applyArmExtensions:revise 之 undefined 不覆寫;只有 undefined ⇒ 須附 patch;add 之 undefined 之鍵不入目錄
        let out = applyArmExtensions(DERIVED_BASE, { arms: [{ op: 'revise', id: 'A01_x', patch: { title: undefined, desc: 'd' } }, { op: 'add', arm: { id: 'B1', layer: 'A', title: 'b', desc: undefined, realize: [{ kind: 'manual', how: '—' }] } }] })
        assert.equal(out.arms[0].title, '臂 A01_x')
        assert.equal(out.arms[0].desc, 'd')
        assert.equal('desc' in out.arms.find((a) => a.id === 'B1'), false)
        assert.throws(() => applyArmExtensions(DERIVED_BASE, { arms: [{ op: 'revise', id: 'A01_x', patch: { desc: undefined } }] }), /須附 patch/)
    })

    it('GV20 中斷後之補記:其後另有審定通過(新臂之自動配號、新層與其上之臂)⇒ 以原參數重跑仍補記成功(外審 Argon #6)', () => {
        let rsi = fresh('gv20')
        rsi.governance.propose({ round: 1, from: 'dream', items: [NEW, { kind: 'new', layer: 'P', title: 'w 步進', mechanism: '對 w 軸' }, { kind: 'layer', title: '資訊源層', mechanism: '以資訊源為軸' }, { kind: 'new', layer: 'P', title: 'v 步進', mechanism: '對 v 軸' }] })
        let failOnce = (fn) => {
            let orig = fs.renameSync, once = true, err = null
            fs.renameSync = function (a, b) { if (once && String(b) === rsi.paths.govProposals) { once = false; throw Object.assign(new Error('EXDEV: injected'), { code: 'EXDEV' }) } return orig.call(this, a, b) }
            try { fn() } catch (e) { err = e } finally { fs.renameSync = orig }
            return err
        }
        //6A:P001 以 name 配號、寫提案帳時中斷;其後 P002(另一新臂)通過;以原參數重跑 P001 ⇒ 補記(id 沿用已生效者)
        let p1 = { accept: true, why: '機制獨立', name: 'zStep', arm: { realize: [{ kind: 'manual', how: '待實作' }] } }
        assert.equal(failOnce(() => rsi.governance.decide('P001', p1)).code, 'RSI_GOVERNANCE_PARTIAL')
        rsi.governance.decide('P002', { accept: true, why: '乙', name: 'wStep', arm: { realize: [{ kind: 'manual', how: '—' }] } })
        let r1 = rsi.governance.decide('P001', p1)
        assert.deepEqual([r1.item.status, r1.recovered, r1.item.decision.ref], ['accepted', true, 'P09_zStep'])
        //6B:P003 新層(自動配層 id)中斷;其後 P004 之新臂落在該層;以原參數重跑 P003 ⇒ 補記
        let p3 = { accept: true, why: '七層容不下', layer: { title: '資訊源層' } }
        assert.equal(failOnce(() => rsi.governance.decide('P003', p3)).code, 'RSI_GOVERNANCE_PARTIAL')
        let lid = rsi.governance.extensions().layers[0].id
        rsi.governance.decide('P004', { accept: true, why: '丁', arm: { id: 'kv', layer: lid, realize: [{ kind: 'manual', how: '—' }] } })
        let r3 = rsi.governance.decide('P003', p3)
        assert.deepEqual([r3.item.status, r3.recovered, r3.item.decision.ref], ['accepted', true, lid])
        //另給不同之內容仍拒(不把不同之請求當成原決定)
        rsi.governance.propose({ round: 2, from: 'dream', items: [{ kind: 'new', layer: 'P', title: 'u 步進', mechanism: '對 u 軸' }] })
        let p5 = { accept: true, why: '戊', name: 'uStep', arm: { realize: [{ kind: 'manual', how: '甲' }] } }
        assert.equal(failOnce(() => rsi.governance.decide('P005', p5)).code, 'RSI_GOVERNANCE_PARTIAL')
        assert.throws(() => rsi.governance.decide('P005', { ...p5, arm: { realize: [{ kind: 'manual', how: '乙' }] } }), (e) => e.code === 'RSI_GOVERNANCE_COMMITTED')
    })

    //寫入使用者所給路徑之模式(proposals / arms 之 --out)之路徑內判定表列案;head = 該模式印出之首段;extra = 模式專屬之追加列
    let outGuardTable = (mode, head, extra = null) => {
        let tag = `out-${mode}`
        let root = path.join(t.dir, tag)
        let cfgFp = path.join(t.dir, `cfg-${tag}.mjs`)
        let cfgText = (fdRoot, withArms = true) => `import { makeDomain } from ${JSON.stringify(pathToFileURL(path.join(FD_PACK, 'test', 'tools', 'toy.mjs')).href)}\nimport { CATALOG } from ${JSON.stringify(pathToFileURL(path.join(FD_PACK, 'test', 'tools', 'toyArms.mjs')).href)}\nexport default { root: ${JSON.stringify(fdRoot)}, domain: makeDomain()${withArms ? ', arms: { catalog: CATALOG }' : ''} }\n`
        fs.writeFileSync(cfgFp, cfgText(root))
        let rsi = createRsi({ root, domain: makeDomain(), arms: { catalog: CATALOG } }).init()
        rsi.governance.propose({ round: 0, from: 'dream', items: [NEW] })
        let gov = path.join(root, 'governance')
        let ledger = path.join(gov, 'proposals.json')
        let before = fs.readFileSync(ledger, 'utf8')
        let sep = path.sep
        let away = path.join(t.dir, `${tag}-away`)
        //寫域守門指向無關之夾:放行至寫入者於寫入原語被其拒(正向證據「已通過 --out 守門」;不實際落檔)
        let cli = (args, writeRoot = '', cfg = cfgFp, pre = []) => spawnSync(process.execPath, [...pre, path.join(FD_PACK, 'src', 'cli.mjs'), '--config', cfg, '--mode', mode, ...args], { encoding: 'utf8', timeout: 30000, windowsHide: true, env: { ...process.env, RSI_WRITE_ROOT: writeRoot } })
        let rejected = (r) => r.status === 2 && r.stderr.includes('--out 不得指向狀態根之 governance 夾(提案帳正本與擴充檔由治理寫入)(未執行任何動作)') && !r.stdout.includes(head)
        let passedGuard = (r) => r.status === 1 && r.stderr.includes('寫域守門') && r.stdout.includes(head)
        let bad = []
        let check = (name, judge, r) => {
            if (!judge(r)) {
                bad.push(`${name}(exit ${r.status})`)
            }
        }
        //夾本身與子項 ⇒ 拒
        let rowsIn = [
            ['夾本身', gov],
            ['夾本身(尾端分隔)', gov + sep],
            ['夾本身(經 a/..)', `${gov}${sep}a${sep}..`],
            ['子項:提案帳正本', ledger],
            ['子項:深層', path.join(gov, 'a', 'b.md')],
            ['子項:名為 ..foo', `${gov}${sep}..foo`],
            ['子項:名為 ..foo 之夾下', `${gov}${sep}..foo${sep}x.md`],
            ['子項:名為 ...', `${gov}${sep}...`],
            ['子項:名以 .. 起首之副檔名檔', `${gov}${sep}..proposals.md`],
            ['子項:中段之名以 .. 起首', `${gov}${sep}sub${sep}..foo`],
            //path.relative 把伺服器名寫成磁碟代號形之 UNC 視同本機磁碟路徑;守門照此拒收(僅字面判定即拒, 不觸及該 UNC)
            ...(process.platform === 'win32' ? [['子項:UNC 伺服器名寫成磁碟代號形', `${sep}${sep}${ledger}`]] : []),
        ]
        for (let [name, out] of rowsIn) {
            check(name, rejected, cli(['--out', out], away))
        }
        //在外 ⇒ 放行至寫入
        let otherDrive = process.platform === 'win32' ? [...'ZYXWVUTSRQ'].find((d) => d.toLowerCase() !== root[0].toLowerCase() && !fs.existsSync(`${d}:${sep}`)) : null
        let rowsOut = [
            ['..(夾之上層)', `${gov}${sep}..`],
            ['../x', `${gov}${sep}..${sep}x.md`],
            ['同前綴兄弟 governance-x', `${gov}-x${sep}a.md`],
            ['同前綴兄弟 governance..', path.join(root, 'governance..', 'a.md')],
            ['絕對路徑在外', path.join(t.dir, `${tag}-outside.md`)],
            ...(process.platform === 'win32' ? [['另一磁碟同尾段', `${otherDrive}:${gov.slice(2)}${sep}a.md`]] : []),
        ]
        for (let [name, out] of rowsOut) {
            check(name, passedGuard, cli(['--out', out], away))
        }
        if (process.platform === 'win32') {
            //他機分享之 UNC ⇒ 在外。子行程內擋下對 UNC 之 realpath / lstat / stat(不觸及網路;主機名取保留之 .invalid)
            let noUnc = path.join(t.dir, `${tag}-nounc.mjs`)
            fs.writeFileSync(noUnc, 'import fs from "fs"\nlet block = (fn) => (p, ...a) => {\n    if (/^[\\\\/]{2}/.test(String(p))) {\n        throw Object.assign(new Error("unc blocked in test"), { code: "ENOENT" })\n    }\n    return fn(p, ...a)\n}\nfs.realpathSync.native = block(fs.realpathSync.native)\nfs.lstatSync = block(fs.lstatSync)\nfs.statSync = block(fs.statSync)\n')
            check('他機分享之 UNC', passedGuard, cli(['--out', `${sep}${sep}nohost.invalid${sep}share${sep}a.md`], away, cfgFp, ['--import', pathToFileURL(noUnc).href]))
        }
        if (process.platform === 'win32') {
            assert.ok(otherDrive, '前提:找得到未使用之磁碟代號')
            check('Windows 大小寫不同之子項', rejected, cli(['--out', path.join(gov, 'x.md').toUpperCase()], away))
            check('Windows 大小寫不同之夾本身', rejected, cli(['--out', gov.toUpperCase()], away))
        }
        //相對路徑依 cwd(= 本程序之 cwd)解析
        check('相對路徑指向 ..foo', rejected, cli(['--out', path.relative(process.cwd(), `${gov}${sep}..rel.md`)], away))
        //含 NUL 之路徑(只能經 --args-file 帶入):指向夾內者以守門之訊息拒;在外者放行而由寫入原語拒(同改前)
        let argsFp = path.join(t.dir, `${tag}-args.json`)
        fs.writeFileSync(argsFp, JSON.stringify({ out: `${gov}${sep}a\0b` }))
        check('含 NUL 之子項', rejected, cli(['--args-file', argsFp], away))
        fs.writeFileSync(argsFp, JSON.stringify({ out: `${t.dir}${sep}${tag}-nul\0b` }))
        check('含 NUL 之在外路徑', passedGuard, cli(['--args-file', argsFp], away))
        //實際路徑之比對(經 junction):別名下以 .. 起首之名亦拒;夾內指向外之連結依字面路徑拒;只拆連結本身
        let alias = path.join(t.dir, `${tag}-link`)
        let outLink = path.join(gov, 'outlink')
        let outDir = path.join(t.dir, `${tag}-outdir`)
        fs.mkdirSync(outDir)
        try {
            fs.symlinkSync(gov, alias, 'junction')
            fs.symlinkSync(outDir, outLink, 'junction')
            check('經 junction 別名之子項', rejected, cli(['--out', path.join(alias, 'a.md')], away))
            check('經 junction 別名之 ..foo', rejected, cli(['--out', `${alias}${sep}..foo.md`], away))
            check('經 junction 別名之夾本身', rejected, cli(['--out', alias], away))
            check('夾內指向外之連結(字面在內)', rejected, cli(['--out', path.join(outLink, 'a.md')], away))
        }
        finally {
            for (let l of [alias, outLink]) {
                fs.rmSync(l, { force: true })
            }
        }
        //實際位置讀不到(懸空連結)⇒ 無從判定是否在夾內 ⇒ 拒(訊息另立), 不論指向何處;含 NUL 者取 NUL 段之前之部分比對實際路徑
        let unreadable = (r) => r.status === 2 && r.stderr.includes('--out 之實際位置無法讀取(懸空連結、無權限等), 無從判定是否在狀態根之 governance 夾內(未執行任何動作)') && !r.stdout.includes(head)
        let alias2 = path.join(t.dir, `${tag}-link2`)
        let toOut = path.join(t.dir, `${tag}-dangle-out`)
        let toGov = path.join(t.dir, `${tag}-dangle-gov`)
        try {
            fs.symlinkSync(gov, alias2, 'junction')
            fs.symlinkSync(path.join(outDir, 'nodir'), toOut, 'junction')
            fs.symlinkSync(path.join(gov, 'nodir'), toGov, 'junction')
            check('懸空連結(指向夾外)之下', unreadable, cli(['--out', path.join(toOut, 'a.md')], away))
            check('懸空連結(指向夾內不存在處)之下', unreadable, cli(['--out', path.join(toGov, 'a.md')], away))
            check('懸空連結本身', unreadable, cli(['--out', toOut], away))
            fs.writeFileSync(argsFp, JSON.stringify({ out: `${alias2}${sep}a\0b` }))
            check('經 junction 別名之含 NUL 子項', rejected, cli(['--args-file', argsFp], away))
            fs.writeFileSync(argsFp, JSON.stringify({ out: `${toOut}${sep}a\0b` }))
            check('懸空連結下之含 NUL 路徑', unreadable, cli(['--args-file', argsFp], away))
        }
        finally {
            for (let l of [alias2, toOut, toGov]) {
                fs.rmSync(l, { force: true })
            }
        }
        //懸空之檔案符號連結(本機不可建立者以子行程替身模擬:lstat 有該項目而 realpath 回不存在)
        let fileLink = path.join(t.dir, `${tag}-filelink.md`)
        let pre = []
        let realLink = true
        try { fs.symlinkSync(path.join(outDir, 'gone.md'), fileLink, 'file') } catch (e) { realLink = false }
        if (!realLink) {
            let stub = path.join(t.dir, `${tag}-filelink-stub.mjs`)
            fs.writeFileSync(stub, `import fs from "fs"\nimport path from "path"\nlet fake = ${JSON.stringify(fileLink)}\nlet is = (p) => path.resolve(String(p)) === fake\nlet rp = fs.realpathSync.native\nlet ls = fs.lstatSync\nfs.realpathSync.native = (p, ...a) => {\n    if (is(p)) {\n        throw Object.assign(new Error("stub"), { code: "ENOENT" })\n    }\n    return rp(p, ...a)\n}\nfs.lstatSync = (p, ...a) => ls(is(p) ? process.execPath : p, ...a)\n`)
            pre = ['--import', pathToFileURL(stub).href]
        }
        try {
            check('懸空檔案符號連結本身', unreadable, cli(['--out', fileLink], away, cfgFp, pre))
        }
        finally {
            if (realLink) {
                fs.rmSync(fileLink, { force: true })
            }
        }
        //../x 與 ..foo 之同名兄弟:未設寫域守門時在外者實際寫出
        let up = path.join(root, `..${tag}-up.md`)
        let w = cli(['--out', `${gov}${sep}..${sep}..${tag}-up.md`])
        check('../..foo(上層之 .. 起首名)實際寫出', (r) => r.status === 0 && fs.existsSync(up) && fs.readFileSync(up, 'utf8').startsWith(head), w)
        //未設寫域守門:指向提案帳正本與擴充檔仍拒(拒於 --out 守門, 非拒於寫域)
        check('未設寫域守門:提案帳正本', rejected, cli(['--out', ledger]))
        check('未設寫域守門:擴充檔', rejected, cli(['--out', path.join(gov, 'extensions.json')]))
        if (extra) {
            extra({ tag, gov, ledger, cli, check, rejected, cfgText })
        }
        assert.deepStrictEqual(bad, [])
        assert.equal(fs.readFileSync(ledger, 'utf8'), before, '提案帳正本逐字不變')
        assert.deepStrictEqual(fs.readdirSync(gov).sort(), ['PROPOSALS.md', 'proposals.json'], 'governance 夾內未多出任何檔')
        assert.deepStrictEqual(fs.readdirSync(outDir), [], '連結指向處未被寫入')
    }

    it('GV21 proposals --out 之路徑內判定(表列;wsemi isPathInside + 同一路徑):夾本身與子項(含以 .. 起首之名)⇒ exit 2;上層、同前綴兄弟、他處、另一磁碟 ⇒ 放行至寫入', function () {
        this.timeout(180000)
        outGuardTable('proposals', '# 治理:提案帳')
    })

    it('GV22 arms --out 套同一道守門(表列同 GV21):governance 夾內(含提案帳正本)⇒ exit 2、正本逐字不變、不初始化狀態根;夾外照常寫出', function () {
        this.timeout(180000)
        outGuardTable('arms', '# 可用臂選單', ({ tag, gov, ledger, cli, check, rejected, cfgText }) => {
            //未給臂目錄之設定:同守
            let cfgNoArms = path.join(t.dir, `cfg-${tag}-noarms.mjs`)
            fs.writeFileSync(cfgNoArms, cfgText(path.dirname(gov), false))
            check('未給臂目錄:提案帳正本', (r) => rejected(r) && !r.stdout.includes('無臂目錄'), cli(['--out', ledger], '', cfgNoArms))
            //全新之狀態根:被拒 ⇒ 未做任何事(不初始化狀態根);放行 ⇒ 照舊初始化狀態根並寫出
            let fresh = path.join(t.dir, `${tag}-fresh`)
            let cfgFresh = path.join(t.dir, `cfg-${tag}-fresh.mjs`)
            fs.writeFileSync(cfgFresh, cfgText(fresh))
            check('全新狀態根:被拒', rejected, cli(['--out', path.join(fresh, 'governance', 'x.md')], '', cfgFresh))
            check('全新狀態根:被拒後不建夾', () => !fs.existsSync(fresh), { status: '-' })
            let menu = path.join(t.dir, `${tag}-menu.md`)
            let ok = cli(['--out', menu], '', cfgFresh)
            check('全新狀態根:夾外照常寫出並初始化', (r) => r.status === 0 && r.stdout.includes(`已寫 ${menu}`) && fs.readFileSync(menu, 'utf8').startsWith('# 可用臂選單') && fs.existsSync(path.join(fresh, 'policies', 'current.mjs')), ok)
            check('未給 --out:照舊印選單', (r) => r.status === 0 && r.stdout.startsWith('# 可用臂選單'), cli([]))
        })
    })

    it('GV23 applyArmExtensions 之訊息以索引與鍵名定位, 不含給入值;層名 constructor 可新增, 臂之層為 constructor 而未新增 ⇒ 拒', () => {
        const MARK = 'zzMARKzz'
        const REV = ARM_KEYS.filter((k) => !['id', 'n', 'origin'].includes(k)).join(', ')
        let realize = [{ kind: 'manual', how: '—' }]
        //每則目標列皆為索引 1(索引 0 為合格項)
        let ok = { op: 'revise', id: 'px', patch: { desc: 'x' } }
        let add = (id, layer) => ({ op: 'add', arm: { id, layer, title: 't', realize } })
        let rows = [
            [{ layers: [{ id: 'K', title: 'k' }, { id: 'P', title: MARK }] }, 'layers[1] 之層已存在'],
            [{ layers: [{ id: 'K', title: 'k' }, { id: 'K', title: MARK }] }, 'layers[1] 之層已存在'],
            [{ arms: [add(MARK, 'P'), add(MARK, 'P')] }, 'arms[1] 所加之臂已存在'],
            [{ arms: [ok, add('q1', MARK)] }, 'arms[1] 之層不存在(先提新層)'],
            [{ arms: [ok, add('q1', 'constructor')] }, 'arms[1] 之層不存在(先提新層)'],
            [{ arms: [ok, { op: 'revise', id: MARK, patch: { desc: 'x' } }] }, 'arms[1] 要修訂之臂不存在'],
            [{ arms: [ok, { op: 'revise', id: 'py', patch: { desc: MARK, tittle: MARK, n: MARK } }] }, `arms[1] 之修訂之欄 tittle, n 不可改或未知(可改之欄 ${REV})`],
            [{ arms: [ok, { op: 'revise', id: 'py', patch: {} }] }, `arms[1] 之修訂須附 patch(可改之欄 ${REV})`],
            [{ arms: [ok, { op: 'revise', id: 'py', patch: { desc: MARK, title: null, layer: null } }] }, 'arms[1] 之修訂之必填欄 title, layer 不得刪除(null)'],
            [{ arms: [ok, { op: 'revise', id: 'py', patch: { layer: MARK } }] }, 'arms[1] 之 patch.layer 不存在'],
            [{ arms: [ok, { op: 'revise', id: 'py', patch: { layer: 'toString' } }] }, 'arms[1] 之 patch.layer 不存在'],
            [{ arms: [ok, { op: 'retire', id: MARK }] }, 'arms[1] 要停用之臂不存在'],
        ]
        for (let [ext, msg] of rows) {
            assert.throws(() => applyArmExtensions(CATALOG, ext), { message: `臂目錄之擴充:${msg}` }, msg)
        }
        //層名 constructor:未在層表 ⇒ 可新增, 其後之臂可用之
        let out = applyArmExtensions(CATALOG, { layers: [{ id: 'constructor', title: '層名' }], arms: [add('q1', 'constructor'), { op: 'revise', id: 'py', patch: { layer: 'constructor' } }] })
        assert.deepStrictEqual([Object.hasOwn(out.layers, 'constructor'), out.layers.constructor, out.arms.at(-1).layer, out.arms.find((a) => a.id === 'py').layer], [true, '層名', 'constructor', 'constructor'])
        assert.deepStrictEqual(validateCatalog(out).errors, [])
        //審定:無此筆、arm.id 不同於所指之臂 ⇒ 固定訊息而不含給入值, 不寫擴充檔
        let rsi = fresh('gv23')
        rsi.governance.propose({ round: 1, from: 'dream', items: [{ kind: 'revise', arm: 'py', mechanism: 'm' }] })
        assert.throws(() => rsi.governance.decide(MARK, { accept: false, why: 'x' }), { message: 'governance.decide: 提案帳無此筆' })
        assert.throws(() => rsi.governance.decide('P001', { accept: true, why: 'x', arm: { id: MARK, desc: 'x' } }), { message: 'governance.decide: 修訂之 arm.id 須同提案所指之臂' })
        assert.strictEqual(fs.existsSync(rsi.paths.govExtensions), false)
    })

    it('GV24 maxPendingRounds 為數字字串 ⇒ 收而轉為數字, 把關逐輪同數字;無效者照拒(訊息不變)', () => {
        for (let v of ['2', ' 2 ', '0', 2, 0, null, undefined]) {
            assert.deepStrictEqual(checkGovernanceCfg({ maxPendingRounds: v }).errors, [], `maxPendingRounds=${JSON.stringify(v)}`)
        }
        for (let v of [-1, 1.5, 'abc', '', true, Infinity, 1e20, '1.5', '-1', {}, []]) {
            assert.deepStrictEqual(checkGovernanceCfg({ maxPendingRounds: v }).errors, ['cfg.governance.maxPendingRounds 須為非負整數'], `maxPendingRounds=${String(v)}`)
        }
        let gates = [2, '2', ' 2 '].map((v, i) => {
            let rsi = fresh(`gv24_${i}`, { governance: { requireReview: true, maxPendingRounds: v } })
            assert.strictEqual(rsi.governance.opt.maxPendingRounds, 2, `第 ${i} 值之 opt 為數字`)
            rsi.governance.propose({ round: 1, from: 'dream', items: [NEW] })
            return [1, 2, 3, 4, 5, 12, 13].map((round) => rsi.governance.gate({ round }) !== null)
        })
        assert.deepStrictEqual(gates[0], [false, false, false, true, true, true, true], '第 1 輪之提案於第 3 輪可起跑、第 4 輪被擋')
        assert.deepStrictEqual(gates[1], gates[0], "'2' 同 2")
        assert.deepStrictEqual(gates[2], gates[0], "' 2 ' 同 2")
        assert.strictEqual(fresh('gv24_def').governance.opt.maxPendingRounds, 0)
        assert.strictEqual(fresh('gv24_null', { governance: { maxPendingRounds: null } }).governance.opt.maxPendingRounds, 0)
    })

    it('GV25 提案清單每筆一列:各欄含換行者壓成一格空白, 不多出標題或清單列;不含換行者逐字為固定之列;PROPOSALS.md 同', () => {
        let itemsOf = (w) => [
            { id: 'P001', round: 3, from: w('者甲§乙'), kind: 'new', layer: 'P', title: w('名甲§乙'), mechanism: w('機甲§乙'), boundary: w('界甲§乙'), evidence: w('據甲§乙'), sources: [w('源甲§乙')], note: w('註甲§乙'), status: 'pending', decision: null },
            { id: 'P002', from: null, kind: 'revise', arm: 'py', mechanism: w('修甲§乙'), status: 'accepted', decision: { by: w('審甲§乙'), why: w('由甲§乙'), ref: 'E1' } },
            { id: 'P003', round: 4, from: 'dream', kind: 'note', mechanism: '丙', status: 'pending', decision: null },
        ]
        let ledger = (w) => ({ seq: 3, items: itemsOf(w) })
        const WANT = [
            '# 治理:提案帳', '', '> 由引擎產生,不手改(正本 proposals.json)。下層提案、主控審定;通過之臂目錄變更寫入 extensions.json,下一次組裝(或 reloadArms)起生效。', '',
            '## 待審(2 筆)', '',
            '- **P001**(第 3 輪;者甲 乙)〔新臂〕名甲 乙(層:P):機甲 乙;與既有臂之界線:界甲 乙(依據:據甲 乙)(出處:源甲 乙)〔註甲 乙〕',
            '- **P003**(第 4 輪;dream)〔上呈〕:丙', '',
            '## 已審定(1 筆;新者在前)', '',
            '- **P002** 〔通過 ⇒ `E1`〕(未註明;修訂)py :修甲 乙 —— 審定(審甲 乙):由甲 乙', '',
        ]
        let plain = renderProposals(ledger((s) => s.replaceAll('§', ' '))).split('\n')
        assert.deepStrictEqual(plain, WANT)
        assert.deepStrictEqual(renderProposals(ledger((s) => s.replaceAll('§', '\r\n\n  '))).split('\n'), WANT)
        assert.strictEqual(renderProposals(ledger((s) => s.replaceAll('§', '\n## '))).split('\n').length, WANT.length)
        //經 propose 入帳而寫出之 PROPOSALS.md
        let rsi = fresh('gv25')
        rsi.governance.propose({ round: 1, from: 'dream', items: [{ kind: 'note', title: '事\n項', mechanism: '甲\n## 乙\n- 丙' }] })
        let md = fs.readFileSync(rsi.paths.govProposalsMd, 'utf8').split('\n')
        assert.deepStrictEqual(md.filter((l) => /^(?:## |- )/.test(l)), ['## 待審(1 筆)', '- **P001**(第 1 輪;dream)〔上呈〕事 項:甲 ## 乙 - 丙', '## 已審定(0 筆;新者在前)'])
    })

    //GV26 之輸入:待審、已審定各一筆;回傳清單列
    let rowsOf = (over) => renderProposals({ seq: 2, items: ['pending', 'accepted'].map((status, i) => ({ id: `P00${i + 1}`, round: 1, from: 'dream', kind: 'note', title: '題', mechanism: '機', status, decision: { by: '審', why: '由' }, ...over })) }).split('\n').filter((l) => !/^(?:# |> |## |$)/.test(l))
    it('GV26 標題含全形空格與連續空白 ⇒ 壓成一格半形空格', () => {
        assert.deepStrictEqual(rowsOf({ title: '甲　乙  丙' }), ['- **P001**(第 1 輪;dream)〔上呈〕甲 乙 丙:機', '- **P002** 〔通過〕(第 1 輪;dream;上呈)甲 乙 丙:機 —— 審定(審):由'])
    })
    for (let [name, over, want] of [
        ['round', { round: '1\n- x' }, ['- **P001**(第 1 - x 輪;dream)〔上呈〕題:機', '- **P002** 〔通過〕(第 1 - x 輪;dream;上呈)題:機 —— 審定(審):由']],
        ['kind(查無標籤者之原值)', { kind: 'k\n- x' }, ['- **P001**(第 1 輪;dream)〔k - x〕題:機', '- **P002** 〔通過〕(第 1 輪;dream;k - x)題:機 —— 審定(審):由']],
        ['arm、layer', { arm: 'a\n- x', layer: 'L\n- y' }, ['- **P001**(第 1 輪;dream)〔上呈〕a - x 題(層:L - y):機', '- **P002** 〔通過〕(第 1 輪;dream;上呈)a - x 題:機 —— 審定(審):由']],
        ['title、decision.why', { title: '題\r\n## x', decision: { by: '審', why: '由\r- y' } }, ['- **P001**(第 1 輪;dream)〔上呈〕題 ## x:機', '- **P002** 〔通過〕(第 1 輪;dream;上呈)題 ## x:機 —— 審定(審):由 - y']],
    ]) {
        it(`GV26 ${name} 含換行 ⇒ 每筆仍為一列(對照)`, () => { assert.deepStrictEqual(rowsOf(over), want) })
    }
    it('GV26 出處多項以「、」相隔;已審定兩筆 ⇒ 新者在前、各一列;審定者與理由未給 ⇒ - 與空;機制留至第 160 字(對照)', () => {
        assert.strictEqual(rowsOf({ sources: ['甲', '乙'] })[0], '- **P001**(第 1 輪;dream)〔上呈〕題:機(出處:甲、乙)')
        let mk = (id, over) => ({ id, round: 1, from: 'dream', kind: 'note', title: '題', mechanism: '機', status: 'rejected', ...over })
        let md = renderProposals({ seq: 2, items: [mk('P001', { decision: {} }), mk('P002', { mechanism: `${'機'.repeat(159)}終棄`, decision: { by: '審', why: '由' } })] })
        assert.deepStrictEqual(md.split('\n').slice(-4), ['', `- **P002** 〔不採〕(第 1 輪;dream;上呈)題:${'機'.repeat(159)}終 —— 審定(審):由`, '- **P001** 〔不採〕(第 1 輪;dream;上呈)題:機 —— 審定(-):', ''])
    })
    it('GV26 狀態查無標籤而含換行 ⇒ 該筆仍為一列;機制於第 160 字後截斷, 截斷處之換行不留多餘空白(對照)', () => {
        let x = { id: 'P009', round: 1, from: 'dream', kind: 'note', title: '題', mechanism: `${'機'.repeat(159)}\n乙`, status: 's\n- x', decision: { by: '審', why: '由' } }
        assert.deepStrictEqual(renderProposals({ seq: 1, items: [x] }).split('\n').slice(-2), [`- **P009** 〔s - x〕(第 1 輪;dream;上呈)題:${'機'.repeat(159)} —— 審定(審):由`, ''])
    })
})
