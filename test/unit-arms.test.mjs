import assert from 'assert'
import fs from 'fs'
import path from 'path'
import { spawnSync } from 'child_process'
import { pathToFileURL } from 'url'
import _ from 'lodash-es'
import { createRsi, CFG_KEYS, checkCfg, makeArms, validateCatalog, checkArmsCfg, ARM_KEYS, ARMS_CFG_KEYS, unusedOf, featureOf } from '../src/index.mjs'
import * as armsMod from '../src/search/arms.mjs'
import { makeDomain, carriers, operators } from './tools/toy.mjs'
import { CATALOG, ARMS } from './tools/toyArms.mjs'
import { makeTmp, FD_PACK } from './tools/tmpdir.mjs'


//臂目錄(2026-11-07;search/arms.mjs):外部注入之多臂選單, 使 agent 於探索時自選單 / 多臂
//  AR01 validateCatalog:合法目錄無誤;未知鍵 / id 重複 / 狀態非法 / blocked 無來源 / 算子不在登錄表 / requires 指向不存在 ⇒ 列錯;used 無 grid ⇒ 警告
//  AR02 pick:目錄無此臂 / 封鎖 / 不可選 / done 未附 reopen ⇒ 拒;done + reopen 放行;conflicts 後選者拒;requires 未同選 ⇒ 拒
//  AR03 explore 之 opt.useArms:計畫只含所選臂之算子(展開)、全域與他臂之前緣 / 載體不入;計畫項與節點之 origin.arms;plan.json / summary 記 useArms;無 useArms 時 plan.json 與無目錄者逐欄同(只多 origin.arms)
//  AR04 compose:兩臂依序施用產子規格, 去重且全過 validateSpec, path 記算子序;無算子項之臂列 skipped
//  AR05 coverage / menu:樹上節點依 origin.arms ∪ origin.operator 計入;特徵口徵;選單含每臂與未用格點
//  AR06 CLI:--mode arms 印選單;--mode explore --dry --use-arms px 之計畫只含 P.x;--use-arms blk ⇒ exit 2 且未寫檔
//  AR07 cfg:CFG_KEYS 含 arms;cfg.arms 未知鍵 / use 非陣列 ⇒ createRsi 拋錯;目錄不合 ⇒ 拋錯
//  AR08 validateCatalog 之訊息以索引與鍵名定位, 不回顯給入值(REC-15);層以自有鍵判定(REC-26)
//  AR09 算子名為 constructor、toString、length 等:落成、反查、覆蓋計數、選單皆照一般名處理(REC-26)
//  AR10 選臂清單含目錄外之臂:訊息列其序而不回顯, 結構欄位 rejected 仍為原值;原型鏈上之名非已知之臂
//  AR11 臂選單之變動文字含換行與 |:每列欄數等於表頭、列數等於臂數(REC-27)
//  AR12 值不含換行與 | 者:選單逐字不變(行為保持)
//  AR13 外給之 coverage 缺某臂:以自有鍵判定(REC-26), 臂名同原型鏈上之名者亦印 -
//  AR14 格值之 | 跳脫而可還原;AR15 格值之標籤不生效;AR16 標題、層名、算子名之空白正規化;AR17 一個元素一列;AR18 層代號之換行(皆 REC-27)
describe('search/arms:臂目錄之注入、選臂、限臂、組合、覆蓋、選單、CLI', function () {
    this.timeout(180000)
    let t
    before(() => { t = makeTmp('arms') })
    after(() => { t.cleanup() })
    const OPS = operators.map((o) => o.name)
    let fresh = (name, over = {}) => createRsi({ root: path.join(t.dir, name), domain: makeDomain(), budget: { arms: 6, novelty: 2, workers: 3 }, arms: { catalog: CATALOG }, ...over }).init()
    let planOf = (ex) => JSON.parse(fs.readFileSync(path.join(ex.fd, 'plan.json'), 'utf8'))

    it('AR01 validateCatalog', () => {
        assert.deepEqual(validateCatalog(CATALOG, { operators: OPS, carriers: _.keys(carriers) }).errors, [])
        let bad = { layers: CATALOG.layers, arms: [
            { id: 'px', layer: 'P', title: 'a', status: 'partial', realize: [{ kind: 'operator', op: 'P.x' }], bogus: 1 },
            { id: 'px', layer: 'P', title: 'b', status: 'weird', realize: [{ kind: 'operator', op: 'Q.z' }] },
            { id: 'blk2', layer: 'J', title: 'c', status: 'blocked', selectable: true, realize: [{ kind: 'manual', how: 'x' }] },
            { id: 'r', layer: 'P', title: 'd', status: 'sparse', realize: [{ kind: 'fragment', mech: 'F9' }], requires: ['nope'], used: { x: [1] } },
            { id: '9bad', layer: 'Z', title: '', status: 'done', realize: [] },
        ] }
        let r = validateCatalog(bad, { operators: OPS, fragments: ['F1'] })
        let has = (re) => assert.ok(r.errors.some((e) => re.test(e)), `缺錯誤 ${re}:\n${r.errors.join('\n')}`)
        has(/未知鍵 bogus/); has(/id 重複/); has(/status 須為/); has(/^臂\[1\] px:realize\[0\] 之算子不在登錄表$/); has(/blocked 須附 blockedBy/); has(/blocked 不可 selectable/)
        has(/^臂\[3\] r:realize\[0\] 之片段不在 known\.fragments$/); has(/^臂\[3\] r:requires\[0\] 指向不存在之臂$/); has(/id 須為識別字/); has(/title 必填/); has(/^臂\[4\]:layer 不在 catalog\.layers\(/); has(/realize 至少一項/)
        assert.ok(r.warnings.some((w) => /used\.x 無對應之 grid\.x/.test(w)), r.warnings.join('\n'))
        assert.deepEqual(validateCatalog(null).errors, [])
        assert.ok(validateCatalog('x').errors.length === 1)
        assert.deepEqual(unusedOf(ARMS[0]), { x: [-2, 2] })
        assert.deepEqual(unusedOf(ARMS[1]), { y: [-2, -1, 1, 2] })
        assert.deepEqual(unusedOf(ARMS[2]), {})
        assert.equal(featureOf(ARMS[2], { kind: 'point', x: 1, y: 2, tag: 'a' }), true)
        assert.equal(featureOf(ARMS[2], { kind: 'point', x: 1, y: 2 }), false)
        assert.equal(featureOf(ARMS[2], { kind: 'cond', branches: { up: { kind: 'point', x: 1, y: 2, tag: 'a' } } }), true, 'cond 之分支遞迴')
    })

    it('AR02 pick', () => {
        let A = makeArms({ catalog: CATALOG })
        let r = A.pick(['px', 'nope', 'blk', 'eval', 'tag', 'cond'])
        assert.deepEqual(r.ok.map((a) => a.id), ['px', 'cond'])
        let why = _.fromPairs(r.rejected.map((x) => [x.id, x.why]))
        assert.match(why.nope, /目錄無此臂/); assert.match(why.blk, /封鎖:測試之裁示/); assert.match(why.eval, /不可選/); assert.match(why.tag, /須附重啟理由/)
        assert.deepEqual(A.pick(['tag'], { reopen: '別名偵測之回歸' }).ok.map((a) => a.id), ['tag'])
        let c = A.pick(['tag', 'cond'], { reopen: 'x' })
        assert.deepEqual(c.ok.map((a) => a.id), ['tag']); assert.match(c.rejected[0].why, /與已選之臂 tag 衝突/)
        let q = A.pick(['pair'])
        assert.deepEqual(q.ok, []); assert.match(q.rejected[0].why, /依賴之臂 px 未同選/)
        assert.deepEqual(A.pick(['pair', 'px']).ok.map((a) => a.id), ['pair', 'px'])
        assert.deepEqual(A.opsOf(['px', 'cond']), ['P.x', 'X.cond', 'X.condSwap', 'X.condBranch'])
        assert.deepEqual(A.armsOfOp('P.y'), ['py', 'pair'])
        assert.deepEqual(A.carriersOf(['far', 'px']), ['far'])
        assert.deepEqual(A.list({ selectable: false }).map((a) => a.id), ['eval', 'blk'])
        assert.deepEqual(A.list({ layer: 'P', status: ['partial', 'sparse'] }).map((a) => a.id), ['px', 'py', 'pair'])
    })

    it('AR03 explore 之 useArms:計畫只含所選臂;origin.arms;無 useArms 與無目錄者逐欄同', async () => {
        let a = fresh('ar03a'), b = createRsi({ root: path.join(t.dir, 'ar03b'), domain: makeDomain(), budget: { arms: 6, novelty: 2, workers: 3 } }).init()
        let ea = await a.explore({ by: 'x' }), eb = await b.explore({ by: 'x' })
        let strip = (p) => ({ ...p, at: null, items: p.items.map((it) => _.omit(it, ['arms'])) })
        assert.deepEqual(strip(planOf(ea)), strip(planOf(eb)), '無 useArms:計畫與無目錄者同(只多 origin.arms)')
        assert.equal(planOf(ea).useArms, undefined)
        //第 2 輪限臂 px:展開只 P.x;無全域 / 載體 / 他臂
        let ex = await a.explore({ by: 'x', useArms: ['px'] })
        assert.ok(ex.items.length > 0, '有臂')
        assert.ok(ex.items.every((it) => it.kindOf === 'expand' && it.op === 'P.x'), JSON.stringify(ex.items.map((it) => [it.kindOf, it.op])))
        assert.ok(ex.items.every((it) => _.isEqual(it.arms, ['px'])), 'items.arms')
        for (let n of ex.nodes) { assert.deepEqual(n.origin.arms, ['px'], `節點 ${n.id} 之 origin.arms`); assert.equal(n.origin.operator, 'P.x') }
        let pj = planOf(ex)
        assert.deepEqual(pj.useArms, ['px']); assert.ok(pj.items.every((it) => _.isEqual(it.arms, ['px'])))
        assert.ok((pj.notes || []).some((s) => /臂限制/.test(s)), `計畫備註記臂限制:${(pj.notes || []).join(';')}`)
        assert.deepEqual(ex.summary.useArms, ['px'])
        assert.ok(fs.readFileSync(path.join(ex.fd, 'report.md'), 'utf8').includes('臂限制'), '報告記臂限制')
        //載體臂 far:只放行載體 far 之新區域臂, 展開為空
        let c = fresh('ar03c')
        let ec = await c.explore({ by: 'x', useArms: ['far'] })
        assert.ok(ec.items.length >= 1 && ec.items.every((it) => it.kindOf === 'novelty' && _.isEqual(it.spec, carriers.far)), JSON.stringify(ec.items.map((it) => [it.kindOf, it.reason])))
        assert.deepEqual(ec.nodes[0].origin.arms, ['far'])
        //多臂:px + py ⇒ 展開只 P.x / P.y
        let ed = await a.explore({ by: 'x', useArms: ['px', 'py'] })
        assert.ok(ed.items.every((it) => ['P.x', 'P.y'].includes(it.op)), JSON.stringify(ed.items.map((it) => it.op)))
        //拒:封鎖 / done 未附 reopen ⇒ 拋錯, 不開輪
        let n0 = fs.readdirSync(a.paths.rounds).length
        await assert.rejects(() => a.explore({ by: 'x', useArms: ['blk'] }), /封鎖/)
        await assert.rejects(() => a.explore({ by: 'x', useArms: ['tag'] }), /重啟理由/)
        assert.equal(fs.readdirSync(a.paths.rounds).length, n0, '被拒不開輪')
        let et = await a.explore({ by: 'x', useArms: ['tag'], reopen: '回歸測試' })
        assert.deepEqual(planOf(et).armsReopen, '回歸測試')
        //cfg.arms.use 為預設之選臂(opt.useArms 覆寫)
        let e = fresh('ar03e', { arms: { catalog: CATALOG, use: ['py'] } })
        let ee = await e.explore({ by: 'x' })
        assert.ok(ee.items.every((it) => it.op === 'P.y'), JSON.stringify(ee.items.map((it) => it.op)))
        let ee2 = await e.explore({ by: 'x', useArms: ['px'] })
        assert.ok(ee2.items.every((it) => it.op === 'P.x'))
    })

    it('AR04 compose', () => {
        let a = fresh('ar04')
        let r = a.arms.compose(['px', 'py'], carriers.origin, { childrenOf: a.registry.childrenOf, validateSpec: a.domain.validateSpec })
        assert.equal(r.specs.length, 16, '4 × 4 之組合, 去重後 16')
        assert.ok(r.specs.every((s) => _.isEqual(s.path, ['P.x', 'P.y']) && _.isEqual(s.arms, ['px', 'py']) && s.spec.kind === 'point'))
        assert.equal(_.uniq(r.specs.map((s) => s.specHash)).length, 16)
        assert.deepEqual(r.skipped, [])
        let r2 = a.arms.compose(['px', 'eval', 'px'], carriers.origin, { childrenOf: a.registry.childrenOf, validateSpec: a.domain.validateSpec })
        assert.deepEqual(r2.skipped, ['eval'])
        assert.ok(r2.specs.length > 0 && r2.specs.length < 16, `去重:${r2.specs.length}`) //x±1±2 兩次 ⇒ 重疊
        assert.ok(r2.specs.every((s) => _.isEqual(s.path, ['P.x', 'P.x'])))
        let r3 = a.arms.compose(['px'], carriers.origin, { childrenOf: a.registry.childrenOf, max: 2 })
        assert.equal(r3.specs.length, 2)
        assert.throws(() => a.arms.compose(['px'], carriers.origin, {}), /須給 childrenOf/)
    })

    it('AR05 coverage / menu', async () => {
        let a = fresh('ar05')
        await a.explore({ by: 'x' })
        await a.explore({ by: 'x', useArms: ['px'] })
        let nodes = a.store.loadNodes() //正式分數(status / cli / 領域之選單同用此;策略視圖為遮蔽後之量)
        let cov = a.arms.coverage(nodes)
        assert.equal(cov.nNodes, nodes.length)
        let px = cov.byArm.px
        assert.ok(px.n >= 1 && px.byOp['P.x'] === px.n, JSON.stringify(px))
        assert.equal(cov.byArm.px.feature, nodes.filter((n) => _.get(n, 'spec.x') !== undefined && n.spec.x !== null && n.spec.x !== false).length, '特徵口徑:規格路徑 x 有值')
        assert.equal(cov.byArm.blk.n, 0)
        //origin 落成(far 之 { kind:'origin', op:'root' }):載體之根節點(origin.operator = root)計入 far 之覆蓋;origin 不入限臂之算子
        assert.ok(cov.byArm.far.n >= 1 && cov.byArm.far.byOp.root === cov.byArm.far.n, JSON.stringify(cov.byArm.far))
        assert.deepEqual(a.arms.opsOfArm(a.arms.get('far')), []); assert.deepEqual(a.arms.originsOfArm(a.arms.get('far')), ['root'])
        assert.ok(_.isPlainObject(cov.unmapped) && !('root' in cov.unmapped), 'root 已對應 far ⇒ 不在未對應')
        let menu = a.arms.menu({ coverage: cov })
        for (let id of ARMS.map((x) => x.id)) { assert.ok(menu.includes(`| ${id} |`), `選單含 ${id}`) }
        assert.ok(menu.includes('x:-2,2'), '未用格點'); assert.ok(menu.includes('封鎖:測試之裁示')); assert.ok(/\| px \| partial \| 是 \|/.test(menu))
        assert.ok(a.arms.menu({ statuses: ['sparse'], withHeader: false }).includes('| py |'))
        assert.ok(!a.arms.menu({ statuses: ['sparse'], withHeader: false }).includes('| px |'))
    })

    it('AR06 CLI:--mode arms;--use-arms;封鎖 ⇒ exit 2 不寫檔', () => {
        let root = path.join(t.dir, 'ar06')
        let cfgPath = path.join(t.dir, 'ar06_cfg.mjs')
        let toyPath = pathToFileURL(path.resolve(FD_PACK, 'test', 'tools', 'toy.mjs')).href //Windows 之絕對路徑須為 file URL(D: 會被當 scheme)
        let armsPath = pathToFileURL(path.resolve(FD_PACK, 'test', 'tools', 'toyArms.mjs')).href
        fs.writeFileSync(cfgPath, `import { makeDomain } from '${toyPath}'\nimport { CATALOG } from '${armsPath}'\nexport default { root: '${root.split(path.sep).join('/')}', domain: makeDomain(), budget: { arms: 6, novelty: 2, workers: 2 }, arms: { catalog: CATALOG } }\n`)
        let run = (args) => spawnSync(process.execPath, [path.join(FD_PACK, 'src', 'cli.mjs'), '--config', cfgPath, ...args], { encoding: 'utf8', cwd: FD_PACK, windowsHide: true })
        let i = run(['--mode', 'init']); assert.equal(i.status, 0, i.stderr)
        //播種:空樹為冷啟動(全給載體)⇒ 先跑一輪真實探索(玩具評估, 秒級)使有可展開之父, 限臂之乾跑才有展開項
        let seed = run(['--mode', 'explore', '--arms', '4', '--novelty', '2', '--workers', '2', '--by', 'seed']); assert.equal(seed.status, 0, seed.stderr)
        let m = run(['--mode', 'arms'])
        assert.equal(m.status, 0, m.stderr); assert.ok(m.stdout.includes('| px |') && m.stdout.includes('可用臂選單'), m.stdout.slice(0, 300))
        let d = run(['--mode', 'explore', '--dry', '--use-arms', 'px,py'])
        assert.equal(d.status, 0, d.stderr)
        assert.ok(/\[P\.[xy]\]/.test(d.stdout) && !/\[T\.tag\]|\[X\.cond\]|\[novelty\]/.test(d.stdout) && d.stdout.includes('臂限制 px, py'), d.stdout)
        let before = fs.readdirSync(path.join(root, 'rounds')).length
        let b = run(['--mode', 'explore', '--use-arms', 'blk'])
        assert.equal(b.status, 2, b.stdout + b.stderr); assert.match(b.stderr, /封鎖/)
        assert.equal(fs.readdirSync(path.join(root, 'rounds')).length, before, '被拒未開輪')
        let r = run(['--mode', 'explore', '--use-arms', 'tag', '--reopen', '回歸'])
        assert.equal(r.status, 0, r.stderr)
        let u = run(['--mode', 'status', '--use-arms', 'px'])
        assert.equal(u.status, 2, '旗標不適用於該模式')
    })

    it('AR07 cfg 契約:CFG_KEYS 含 arms;cfg.arms 之形與目錄不合 ⇒ 拋錯', () => {
        assert.ok(CFG_KEYS.includes('arms'))
        assert.deepEqual(ARMS_CFG_KEYS, ['catalog', 'defaults', 'use', 'known'])
        assert.deepEqual(ARM_KEYS.slice(0, 3), ['id', 'n', 'layer'])
        assert.deepEqual(checkArmsCfg({ catalog: CATALOG, bogus: 1 }).errors.length, 1)
        assert.deepEqual(checkArmsCfg({ use: 'px' }).errors.length, 1)
        assert.deepEqual(checkArmsCfg(undefined).errors, [])
        assert.deepEqual(checkCfg({ root: 'x', arms: { catalog: CATALOG } }).unknown, [])
        assert.throws(() => createRsi({ root: path.join(t.dir, 'ar07a'), domain: makeDomain(), arms: { catalog: CATALOG, bogus: 1 } }), /cfg\.arms 有未知鍵 bogus/)
        assert.throws(() => createRsi({ root: path.join(t.dir, 'ar07b'), domain: makeDomain(), arms: { catalog: [{ id: 'a', layer: 'P', title: 'a', status: 'done', realize: [{ kind: 'operator', op: 'Nope.op' }] }] } }), /臂\[0\] a:realize\[0\] 之算子不在登錄表/)
        assert.throws(() => createRsi({ root: path.join(t.dir, 'ar07c'), domain: makeDomain(), arms: { catalog: CATALOG, use: ['blk'] } }), /封鎖/)
        let ok = createRsi({ root: path.join(t.dir, 'ar07d'), domain: makeDomain(), arms: { catalog: CATALOG, known: { carriers: ['origin', 'far'] } } })
        assert.equal(ok.arms.size, ARMS.length)
        let none = createRsi({ root: path.join(t.dir, 'ar07e'), domain: makeDomain() })
        assert.equal(none.arms.size, 0, '無目錄 ⇒ 空目錄(不拋)')
    })

    const MARK = 'zzMARKzz'
    const MAN = [{ kind: 'manual', how: '—' }]

    it('AR08 validateCatalog 之訊息以索引與鍵名定位, 不含給入值;不合法之 id 不出現於訊息;層名 constructor 不在層表 ⇒ 報錯', () => {
        let cat = { layers: { P: '位置', Q: '標籤' }, arms: [
            { id: 'a0', layer: 'P', title: 'x', status: 'sparse', realize: MAN },
            { id: 'a1', layer: MARK, title: 'y', status: MARK, realize: [...MAN, { kind: 'operator', op: MARK }, { kind: 'fragment', mech: MARK }, { kind: 'generative', module: MARK }, { kind: 'carrier', name: MARK }], requires: ['a0', MARK], conflicts: ['a0', MARK] },
            { id: `9 ${MARK}`, layer: 'constructor', title: 'z', status: 'sparse', realize: MAN },
        ] }
        let r = validateCatalog(cat, { operators: ['P.x'], fragments: ['F1'], modules: ['m1'], carriers: ['origin'] })
        assert.deepStrictEqual(r.errors, [
            '臂[1] a1:status 須為 done | partial | sparse | proposed | blocked',
            '臂[1] a1:layer 不在 catalog.layers(P, Q)',
            '臂[1] a1:realize[1] 之算子不在登錄表',
            '臂[1] a1:realize[2] 之片段不在 known.fragments',
            '臂[1] a1:realize[3] 之生成模組不在 known.modules',
            '臂[1] a1:realize[4] 之載體不在 known.carriers',
            '臂[2]:id 須為識別字(/^[A-Za-z][\\w-]*$/)',
            '臂[2]:layer 不在 catalog.layers(P, Q)',
            '臂[1] a1:requires[1] 指向不存在之臂',
            '臂[1] a1:conflicts[1] 指向不存在之臂',
        ])
        assert.deepStrictEqual(r.warnings, [])
        //非物件之臂、id 非字串或為識別字開頭而含他字者:只列索引
        assert.deepStrictEqual(validateCatalog([null, { id: 5, title: 't', status: 'done', realize: MAN }, { id: `a ${MARK}`, title: 't', status: 'done', realize: MAN }]).errors.map((s) => s.slice(0, 5)), ['臂[0]:', '臂[1]:', '臂[2]:'])
        //寬鬆之臂(治理之擴充):警告同樣不含名
        let soft = validateCatalog([{ id: 'w', title: 't', status: 'sparse', realize: [{ kind: 'operator', op: MARK }] }], { operators: [], lenient: ['w'] })
        assert.deepStrictEqual(soft, { errors: [], warnings: ['臂[0] w:realize[0] 之算子不在登錄表(治理之擴充:不可選至登錄為止)'], unregistered: ['w'] })
        //寬鬆之名(lenientNames):四種落成之名皆改為警告(臂本身非擴充之臂)
        let four = [{ id: 'w', title: 't', status: 'sparse', realize: [{ kind: 'operator', op: 'o' }, { kind: 'fragment', mech: 'f' }, { kind: 'generative', module: 'm' }, { kind: 'carrier', name: 'c' }] }]
        let names = validateCatalog(four, { operators: [], fragments: [], modules: [], carriers: [], lenientNames: ['o', 'f', 'm', 'c'] })
        assert.deepStrictEqual([names.errors, names.warnings.length, names.unregistered], [[], 4, ['w']])
        //四種落成之名皆已登錄 ⇒ 無錯誤、無警告
        assert.deepStrictEqual(validateCatalog(four, { operators: ['o'], fragments: ['f'], modules: ['m'], carriers: ['c'] }), { errors: [], warnings: [] })
    })

    it('AR09 算子名為 constructor、toString、length:makeArms 不拋, 反查得該臂, 未登錄者回 [];覆蓋之計數為數字且為一般物件;選單列出 length', () => {
        let A = makeArms({ catalog: [
            { id: 'c1', title: '甲', status: 'sparse', realize: [{ kind: 'operator', op: 'constructor' }] },
            { id: 'c2', title: '乙', status: 'sparse', realize: [{ kind: 'operator', op: 'toString' }, { kind: 'origin', op: 'constructor' }] },
        ] })
        assert.deepStrictEqual([A.armsOfOp('constructor'), A.armsOfOp('toString'), A.armsOfOp('valueOf')], [['c1', 'c2'], ['c2'], []])
        let N = (op, ladder = 0, extra = {}) => ({ origin: { operator: op, ...extra }, score: { ladder } })
        let cov = A.coverage([N('constructor', 1), N('constructor', 3), N('constructor', 4), N('toString'), N('valueOf'), N('valueOf'), N('length'), N(null), N(null, 0, { arms: ['c1', 'hasOwnProperty'] })])
        assert.deepStrictEqual(cov, {
            byArm: {
                c1: { n: 4, ge1: 3, ge4: 1, byOp: { constructor: 3 }, feature: 0 },
                c2: { n: 4, ge1: 3, ge4: 1, byOp: { constructor: 3, toString: 1 }, feature: 0 },
            },
            unmapped: { valueOf: 2, length: 1 },
            nNodes: 9,
        })
        assert.ok(A.menu({ coverage: cov }).includes('- 未對應任何臂之算子(origin.operator):valueOf 2、length 1'), A.menu({ coverage: cov }))
        //目錄未登錄任何算子:反查與覆蓋不取到原型鏈上之成員
        let B = makeArms({ catalog: [{ id: 'b1', title: '甲', status: 'sparse', realize: MAN }] })
        assert.deepStrictEqual(B.armsOfOp('constructor'), [])
        assert.deepStrictEqual(B.coverage([N('constructor')]).unmapped, { constructor: 1 })
        //臂 id 為原型鏈上之名:非已知
        assert.deepStrictEqual([B.get('constructor'), B.opsOf(['constructor']), B.carriersOf(['toString']), B.pick(['constructor'])], [null, [], [], { ok: [], rejected: [{ id: 'constructor', why: '目錄無此臂' }] }])
        assert.deepStrictEqual(B.compose(['constructor'], { x: 1 }, { childrenOf: () => { throw new Error('不應呼叫') } }), { specs: [], skipped: ['constructor'] })
        assert.deepStrictEqual(B.restrict(['constructor', 'b1']).armsOfItem({ kindOf: 'expand', op: 'P.x' }), [])
        //清單、節點皆未給 ⇒ 空(臂 id 恰為 false 者亦不取到)
        let F = makeArms({ catalog: [{ id: 'false', title: '甲', status: 'sparse', realize: [{ kind: 'operator', op: 'P.x' }, { kind: 'carrier', name: 'far' }] }] })
        assert.deepStrictEqual([F.opsOf(), F.carriersOf(), F.opsOf(['false']), F.carriersOf(['false'])], [[], [], ['P.x'], ['far']])
        assert.deepStrictEqual(F.coverage(), { byArm: { false: { n: 0, ge1: 0, ge4: 0, byOp: {}, feature: 0 } }, unmapped: {}, nNodes: 0 })
        //層名為原型鏈上之名而無層表者:標題不印原型鏈上之成員
        let C = makeArms({ catalog: [{ id: 'd1', layer: 'constructor', title: '甲', status: 'sparse', realize: MAN }] })
        assert.ok(C.menuLines().includes('## constructor. '), C.menu())
    })

    it('AR10 選臂清單含目錄外之臂 ⇒ 訊息列其序(由 1 起)而不回顯, e.rejected 仍為原值;目錄內被拒之臂照列 id;原型鏈上之名非已知', async () => {
        assert.throws(() => createRsi({ root: path.join(t.dir, 'ar10a'), domain: makeDomain(), arms: { catalog: CATALOG, use: ['px', MARK, 'blk'] } }), (e) => {
            assert.strictEqual(e.message, 'createRsi: cfg.arms.use 被拒:第 2 個(目錄無此臂)、blk(封鎖:測試之裁示)')
            return true
        })
        assert.throws(() => createRsi({ root: path.join(t.dir, 'ar10b'), domain: makeDomain(), arms: { catalog: CATALOG, use: ['constructor'] } }), { message: 'createRsi: cfg.arms.use 被拒:第 1 個(目錄無此臂)' })
        let a = fresh('ar10c')
        await assert.rejects(() => a.explore({ by: 'x', dry: true, useArms: ['px', MARK, 'blk'] }), (e) => {
            assert.strictEqual(e.message, 'explore: 選臂(useArms)被拒:第 2 個(目錄無此臂)、blk(封鎖:測試之裁示)')
            assert.strictEqual(e.code, 'RSI_ARMS_REJECTED')
            assert.deepStrictEqual(e.rejected, [{ id: MARK, why: '目錄無此臂' }, { id: 'blk', why: '封鎖:測試之裁示' }])
            return true
        })
        assert.strictEqual(armsMod.rejectedTextOf(MARK, a.arms.pick(MARK).rejected), '第 1 個(目錄無此臂)', '單一字串同清單(pick 收單一 id)')
    })
    it('AR10b 目錄內被封鎖之臂:訊息照列其 id(行為保持)', async () => {
        let a = fresh('ar10d')
        await assert.rejects(() => a.explore({ by: 'x', dry: true, useArms: ['blk'] }), { message: 'explore: 選臂(useArms)被拒:blk(封鎖:測試之裁示)' })
    })

    //表格列之欄數(以未跳脫之 | 計)
    let nCols = (line) => line.split(/(?<!\\)\|/).length
    //選單中各表格之資料列(表頭與分隔列除外), 每列附其表頭之欄數
    let tableRows = (lines) => {
        let out = [], head = null
        for (let [i, l] of lines.entries()) {
            if (!l.startsWith('|')) { head = null; continue }
            if (head === null) { head = nCols(l); assert.strictEqual(nCols(lines[i + 1]), head, `分隔列欄數:${l}`); continue }
            if (/^\|(?: --- \|)+$/.test(l)) { continue }
            out.push({ line: l, head })
        }
        return out
    }

    it('AR11 臂選單之標題、層標題、title、落成、未用格點、判定、未對應算子含換行與 | ⇒ 每列欄數等於表頭、列數等於臂數, 總列數與不含換行者同', () => {
        let mk = (nl, bar) => makeArms({
            catalog: { layers: { P: `位置${nl}層` }, arms: [
                { id: 'a1', layer: 'P', title: `甲${nl}乙${bar}丙`, status: 'partial', realize: [{ kind: 'operator', op: `P${bar}x` }, { kind: 'manual', how: `手${nl}動` }], grid: { x: [`v${bar}w`, 1] }, verdict: `判${nl}定${bar}一`, reopen: `重${nl}啟` },
                { id: 'a2', layer: 'P', title: '丁', status: 'blocked', blockedBy: `來${nl}源${bar}二`, realize: MAN },
            ] },
            defaults: { menuTitle: `選${nl}單` },
        })
        let cov = (A, nl) => A.coverage([{ origin: { operator: `Q${nl}y` } }])
        let A = mk('\r\n', '|'), P = mk(' ', '|')
        let got = A.menuLines({ coverage: cov(A, '\r\n') }), want = P.menuLines({ coverage: cov(P, ' ') })
        assert.deepStrictEqual(got, want, '同以空白代換行之輸出')
        assert.ok(got.every((l) => !/[\r\n]/.test(l)), got.join('\n'))
        let rows = tableRows(got)
        assert.strictEqual(rows.length, 2, '列數等於臂數')
        for (let r of rows) { assert.strictEqual(nCols(r.line), r.head, r.line) }
        assert.strictEqual(A.menu({ coverage: cov(A, '\n') }).split('\n').length, got.length, '組成全文後之列數不增')
        assert.strictEqual(got[0], '# 選 單(2 臂;可選 1;狀態:partial 1、blocked 1)')
        assert.ok(got.includes('## P. 位置 層') && got.includes('- 未對應任何臂之算子(origin.operator):Q y 1'), got.join('\n'))
        assert.ok(got.some((l) => l.startsWith('| a1 | partial | 是 | 甲 乙\\|丙 | P\\|x / (手 動) | x:"v\\|w",1 | ') && l.endsWith(' | 判 定\\|一;重啟:重 啟 |')), got.join('\n'))
    })
    //單臂之選單:回傳 { lines, cells(該臂之列依未跳脫之 | 拆開而去頭尾空白) }
    let menu1 = (arm, over = {}) => {
        let lines = makeArms({ catalog: { layers: { P: '層' }, arms: [{ id: 'a1', layer: 'P', title: 't', status: 'sparse', realize: MAN, ...arm }] }, ...over }).menuLines()
        return { lines, cells: lines.find((l) => l.startsWith('| a1 |')).split(/(?<!\\)\|/).slice(1, -1).map((x) => x.trim()) }
    }
    it('AR14 臂名、落成、未用格點、判定含 | ⇒ 跳脫為 \\|, 還原後各等於原值(與含 / 者可分辨)', () => {
        let { cells } = menu1({ title: 'x|y', realize: [{ kind: 'operator', op: 'P|x' }], grid: { x: ['v|w'] }, verdict: '判|定' })
        assert.deepStrictEqual(cells, ['a1', 'sparse', '是', 'x\\|y', 'P\\|x', 'x:"v\\|w"', '判\\|定'])
    })
    it('AR15 臂名含 HTML 標籤 ⇒ 其 < 寫為 &lt; 而不生效', () => {
        assert.deepStrictEqual(menu1({ title: '甲 <img src=x>' }).cells[3], '甲 &lt;img src=x>')
    })
    it('AR16 選單標題、層名、未對應之算子名含連續空白與全形空格 ⇒ 壓成一格半形空格', () => {
        let A = makeArms({ catalog: { layers: { P: '位  置　層' }, arms: [{ id: 'a1', layer: 'P', title: 't', status: 'sparse', realize: MAN }] }, defaults: { menuTitle: '選　單' } })
        let lines = A.menuLines({ coverage: A.coverage([{ origin: { operator: 'Q　y' } }]) })
        assert.deepStrictEqual(lines.filter((l) => /^(?:#|- 未)/.test(l)), ['# 選 單(1 臂;可選 1;狀態:sparse 1)', '## P. 位 置 層', '- 未對應任何臂之算子(origin.operator):Q y 1'])
    })
    it('AR16b 目錄無層名表 ⇒ 層標題只有代號;未對應之算子逾一個 ⇒ 以「、」相隔(對照)', () => {
        let A = makeArms({ catalog: { arms: [{ id: 'a1', layer: 'P', title: 't', status: 'sparse', realize: MAN }] } })
        let lines = A.menuLines({ withHeader: false, coverage: A.coverage([{ origin: { operator: 'Q' } }, { origin: { operator: 'R' } }]) })
        assert.deepStrictEqual(lines.filter((l) => /^(?:#|- 未)/.test(l)), ['## P. ', '- 未對應任何臂之算子(origin.operator):Q 1、R 1'])
    })
    it('AR18 層代號含換行 ⇒ 層標題仍為一列, 不多出標題', () => {
        let layer = 'A\n## 假'
        for (let [layers, want] of [[{ layers: { [layer]: '層' } }, '## A ## 假. 層'], [{}, '## A ## 假. ']]) {
            let lines = makeArms({ catalog: { ...layers, arms: [{ id: 'a1', layer, title: 't', status: 'sparse', realize: MAN }] } }).menuLines({ withHeader: false })
            assert.deepStrictEqual(lines.join('\n').split('\n').filter((l) => l.startsWith('#')), [want])
        }
    })
    it('AR17 選單以一個元素一列回傳:各元素無換行, 接合後即 menu 之全文(對照)', () => {
        let A = makeArms({ catalog: { layers: { P: '層' }, arms: ['a1', 'a2'].map((id) => ({ id, layer: 'P', title: 't', status: 'sparse', realize: MAN })) } })
        let lines = A.menuLines()
        assert.deepStrictEqual([lines.filter((l) => l.includes('\n')), lines.length, lines.join('\n')], [[], 11, A.menu()])
    })
    it('AR12 選單之值不含換行與 | 者:逐字為固定之列(行為保持)', () => {
        let A = makeArms({ catalog: { layers: { P: '位置層' }, arms: [
            { id: 'a1', layer: 'P', title: ' 甲  乙 ', status: 'done', realize: [{ kind: 'operator', op: 'P.x' }, { kind: 'spec', path: 'x' }, { kind: 'origin', op: 'root' }, { kind: 'carrier', name: 'far' }, { kind: 'generative', module: 'm' }, { kind: 'fragment', mech: 'F1' }], grid: { x: [-1, 1] }, used: { x: [1] }, verdict: '結案', reopen: '回歸' },
            { id: 'a2', layer: 'P', title: '丁', status: 'blocked', blockedBy: '裁示', realize: MAN },
            { id: 'a3', layer: 'P', title: '戊', status: 'sparse', realize: MAN },
        ] } })
        let cov = A.coverage([{ origin: { operator: 'P.x' }, score: { ladder: 4 }, spec: { x: 1 } }, { origin: { operator: 'Q.z' } }])
        assert.deepStrictEqual(A.menuLines({ coverage: cov }), [
            '# 可用臂選單(3 臂;可選 2;狀態:done 1、blocked 1、sparse 1)', '',
            '選臂:`--use-arms <id,…>`(狀態 done 之臂須附 `--reopen <理由>`;blocked / 不可選者拒);多臂組合依所列次序施用各臂之算子。未用格點 = 目錄之 grid − used。覆蓋 = 節點 / 階 ≥ 1 / 階 ≥ 4(依 origin.arms ∪ origin.operator);特徵 = 規格含該臂特徵之節點。', '',
            '## P. 位置層', '',
            '| id | 狀態 | 可選 | 臂 | 落成 | 未用格點 | 覆蓋 | 特徵 | 判定 / 重啟 |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- |',
            '| a1 | done | 是 | 甲  乙 | P.x / x / 來源 root / 載體 far / m.mjs / F1 | x:-1 | 1/1/1 | 1 | 結案;重啟:回歸 |',
            '| a2 | blocked | 否 | 丁 | (—) | — | 0/0/0 | 0 | 封鎖:裁示 |',
            '| a3 | sparse | 是 | 戊 | (—) | — | 0/0/0 | 0 |  |', '',
            '- 未對應任何臂之算子(origin.operator):Q.z 1', '',
        ])
    })
    it('AR13 選單外給之 coverage 缺某臂 ⇒ 覆蓋與特徵兩欄印 -(臂名為 constructor、toString 者同);有自有鍵者照印', () => {
        let A = makeArms({ catalog: { layers: { P: '層' }, arms: ['constructor', 'toString', 'a1'].map((id) => ({ id, layer: 'P', title: 't', status: 'sparse', realize: MAN })) } })
        let cells = (cov) => A.menuLines({ coverage: cov }).filter((l) => /^\| (?:constructor|toString|a1) /.test(l)).map((l) => l.split('|').slice(7, 9).map((x) => x.trim()))
        const NONE = ['-', '-']
        assert.deepStrictEqual(cells({ byArm: {}, unmapped: {} }), [NONE, NONE, NONE])
        assert.deepStrictEqual(cells({}), [NONE, NONE, NONE], '無 byArm')
        assert.deepStrictEqual(cells({ byArm: { toString: { n: 3, ge1: 2, ge4: 1, feature: 4 } } }), [NONE, ['3/2/1', '4'], NONE])
        assert.deepStrictEqual(cells(A.coverage([])), [['0/0/0', '0'], ['0/0/0', '0'], ['0/0/0', '0']])
    })
})
