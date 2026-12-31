import assert from 'assert/strict'
import path from 'path'
import { createRsi, makeArms, makeRegistry } from '../src/index.mjs'
import policyV0 from '../src/search/policyV0.mjs'
import * as toy from './tools/toy.mjs'
import { makeTmp } from './tools/tmpdir.mjs'


//臂之依賴與載體名之判定(規則帳本 REC-15〈依賴〉〈載體名〉)
//  Q1 依賴反覆套用到不再變動:鏈尾之依賴缺 ⇒ 整條鏈全拒, 各附原因;與所給之次序無關
//  Q2 循環依賴(兩臂互需、三臂成環、自己需自己、依賴環上之臂者)⇒ 全部不選並附原因;環外者不受影響
//  Q3 依賴與封鎖、衝突並存:被拒者不算已同選
//  N1 計畫項帶 origin.carrier ⇒ 以該欄位為準(名含空白、括號者亦對;與理由之文字無關)
//  N2 無該欄位者:以目錄內之載體名比對理由之起首, 名之後須為空白、左括號(半形或全形)或結尾;互為前綴取最長
//  N3 預設策略之載體項帶 origin.carrier;選臂後之 explore 對名含空白或互為前綴之載體只放行所選者
describe('search/arms:依賴之反覆套用、循環依賴、載體名之判定', function () {
    this.timeout(60000)
    let t
    before(() => { t = makeTmp('armsCarrier') })
    after(() => { t.cleanup() })

    let op = (id, over = {}) => ({ id, layer: 'P', title: id, desc: id, status: 'partial', realize: [{ kind: 'operator', op: 'P.x' }], ...over })
    let armsOf = (arms) => makeArms({ catalog: { version: 1, name: 't', layers: { P: 'p', R: 'r' }, arms }, registry: makeRegistry({ operators: toy.operators, validateSpec: toy.validateSpec }) })
    let pick = (A, ids) => { let r = A.pick(ids); return { ok: r.ok.map((a) => a.id), bad: Object.fromEntries(r.rejected.map((x) => [x.id, x.why])) } }
    let perms = (xs) => (xs.length < 2 ? [xs] : xs.flatMap((x, i) => perms([...xs.slice(0, i), ...xs.slice(i + 1)]).map((r) => [x, ...r])))

    it('Q1 依賴鏈:末端之依賴缺 ⇒ 整條鏈全拒, 各附原因;次序無關', () => {
        let A = armsOf([op('a', { requires: ['b'] }), op('b', { requires: ['c'] }), op('c', { requires: ['d'] }), op('d'), op('z')])
        for (let ids of perms(['a', 'b', 'c', 'z'])) {
            let r = pick(A, ids)
            assert.deepEqual(r.ok, ['z'], ids.join())
            assert.deepEqual(Object.keys(r.bad).sort(), ['a', 'b', 'c'])
            assert.equal(r.bad.c, '依賴之臂 d 未同選')
            assert.equal(r.bad.b, '依賴之臂 c 未同選')
            assert.equal(r.bad.a, '依賴之臂 b 未同選')
        }
        for (let ids of perms(['a', 'b', 'c', 'd'])) { let r = pick(A, ids); assert.deepEqual([...r.ok].sort(), ['a', 'b', 'c', 'd']); assert.deepEqual(r.bad, {}) }
    })

    it('Q2 循環依賴 ⇒ 環上與依賴環者全部不選並附原因;環外者照選', () => {
        let A = armsOf([op('a', { requires: ['b'] }), op('b', { requires: ['a'] }), op('p', { requires: ['q'] }), op('q', { requires: ['r'] }), op('r', { requires: ['p'] }), op('s', { requires: ['s'] }), op('u', { requires: ['a'] }), op('z')])
        for (let ids of perms(['a', 'b', 'u', 'z'])) {
            let r = pick(A, ids)
            assert.deepEqual(r.ok, ['z'], ids.join())
            assert.equal(r.bad.a, '循環依賴:b'); assert.equal(r.bad.b, '循環依賴:a'); assert.equal(r.bad.u, '循環依賴:a')
        }
        assert.deepEqual(pick(A, ['p', 'q', 'r']), { ok: [], bad: { p: '循環依賴:q', q: '循環依賴:r', r: '循環依賴:p' } })
        assert.deepEqual(pick(A, ['s']), { ok: [], bad: { s: '循環依賴:s' } })
        assert.deepEqual(pick(A, ['z']), { ok: ['z'], bad: {} })
    })

    it('Q3 依賴之臂因封鎖或衝突被拒 ⇒ 依賴者亦拒', () => {
        let A = armsOf([op('a', { requires: ['b'] }), op('b', { status: 'blocked', blockedBy: '裁示' }), op('c', { conflicts: ['d'] }), op('d'), op('e', { requires: ['d'] })])
        let r = pick(A, ['a', 'b'])
        assert.deepEqual(r.ok, []); assert.equal(r.bad.b, '封鎖:裁示'); assert.equal(r.bad.a, '依賴之臂 b 未同選')
        let s = pick(A, ['c', 'd', 'e'])
        assert.deepEqual(s.ok, ['c']); assert.equal(s.bad.e, '依賴之臂 d 未同選')
    })

    //載體名:含空白、括號、互為前綴
    const NAMES = ['far', 'far out', 'far (b)', 'farm', 'a b c']
    let carrierArms = NAMES.map((n, i) => ({ id: `c${i}`, layer: 'R', title: n, desc: n, status: 'proposed', realize: [{ kind: 'carrier', name: n }] }))
    let idOf = (n) => `c${NAMES.indexOf(n)}`

    it('N1 origin.carrier 為準:名含空白或括號、互為前綴者皆只歸所屬之臂;與理由之文字無關', () => {
        let A = armsOf(carrierArms)
        for (let sel of NAMES) {
            let R = A.restrict([idOf(sel)])
            for (let n of NAMES) {
                for (let reason of [`載體 ${n} 未入樹`, '', '其他文字', `載體 ${sel} 未入樹`]) {
                    let it = { kindOf: 'novelty', reason, origin: { topic: 'carrier', operator: 'root', carrier: n } }
                    assert.equal(R.allowItem(it), n === sel, `${sel} / ${n} / ${reason}`)
                    assert.deepEqual(R.armsOfItem(it), n === sel ? [idOf(sel)] : [])
                }
            }
            assert.equal(R.allowItem({ kindOf: 'novelty', reason: `載體 ${sel} 未入樹`, origin: { topic: 'carrier', carrier: 'other' } }), false, '欄位所載者不在目錄 ⇒ 不放行')
        }
    })

    it('N2 無該欄位 ⇒ 以理由之起首比對目錄之載體名;名之後須為空白、左括號(半形或全形)或結尾, 取最長', () => {
        let A = armsOf(carrierArms)
        let all = A.restrict(NAMES.map(idOf))
        let of = (reason, origin = { topic: 'carrier', operator: 'root' }) => all.armsOfItem({ kindOf: 'novelty', reason, origin })
        let wide = `${String.fromCharCode(0xFF08)}附註${String.fromCharCode(0xFF09)}` //全形括號
        for (let n of NAMES) { for (let tail of [' 未入樹', '(附註) 未入樹', '(附註)未入樹', `${wide} 未入樹`, `${wide}未入樹`, '']) { assert.deepEqual(of(`載體 ${n}${tail}`), [idOf(n)], `${n}|${tail}`) } }
        for (let bad of ['載體 fa 未入樹', '載體 farx 未入樹', '載體 far-b 未入樹', '載體 unknown 未入樹', '另一 載體 far 未入樹', '載體', '載體 ', '']) { assert.deepEqual(of(bad), [], bad) }
        assert.deepEqual(of('載體 far 未入樹', { topic: 'frontier' }), [], '非載體項不以理由判定')
        //只選其一 ⇒ 互為前綴之他名不放行
        let far = A.restrict([idOf('far')])
        let allow = (n) => far.allowItem({ kindOf: 'novelty', reason: `載體 ${n} 未入樹`, origin: { topic: 'carrier', operator: 'root' } })
        assert.deepEqual(NAMES.filter(allow), ['far'])
    })

    it('N3 預設策略之載體項帶 origin.carrier;選臂後之 explore 只放行所選載體, 策略所見亦限於所選臂', async () => {
        let H = (s) => JSON.stringify(s)
        let carriers = Object.fromEntries(NAMES.map((n, i) => [n, { kind: 'point', x: i, y: 10 + i }]))
        let plan = policyV0({ round: 1, nodes: [], frontier: [] }, { arms: 9, novelty: 9 }, { childrenOf: () => [], controlsFor: () => [], rankOf: () => 1, carriers, specHash: H, executed: new Set() })
        assert.deepEqual(plan.novelty.map((x) => [x.origin.carrier, x.reason]), NAMES.map((n) => [n, `載體 ${n} 未入樹`]))
        for (let sel of NAMES) {
            let rsi = createRsi({ root: path.join(t.dir, idOf(sel)), domain: toy.makeDomain({ carriers }), budget: { arms: 6, novelty: 6, workers: 1 }, arms: { catalog: { version: 1, name: 't', layers: { R: 'r' }, arms: carrierArms } } }).init()
            //預設之策略已經 ctx 只見所選載體;另以自列全部載體之策略驗後濾
            let load = rsi.loadPolicy
            for (let withName of [true, false]) {
                rsi.loadPolicy = async (o) => { let p = await load(o); return { ...p, fn: (v, b, c) => ({ expand: [], novelty: NAMES.map((n) => ({ spec: carriers[n], specHash: c.specHash(carriers[n]), reason: `載體 ${n} 未入樹`, origin: { topic: 'carrier', operator: 'root', ...(withName ? { carrier: n } : {}) } })), notes: [], stop: [] }) } }
                let d = await rsi.explore({ dry: true, useArms: [idOf(sel)] })
                assert.deepEqual(d.items.map((x) => x.spec), [carriers[sel]], `${sel} ${withName}`)
                assert.deepEqual(d.items[0].arms, [idOf(sel)])
            }
            //策略拿到之 ctx 已限於所選臂(後濾之前)
            let got = null
            rsi.loadPolicy = async (o) => { let p = await load(o); return { ...p, fn: (v, b, c) => { got = [c.useArms, Object.keys(c.carriers)]; return p.fn(v, b, c) } } }
            let ex = await rsi.explore({ useArms: [idOf(sel)] })
            assert.deepEqual(got, [[idOf(sel)], [sel]])
            assert.deepEqual(ex.nodes.map((n) => n.spec), [carriers[sel]])
            assert.deepEqual(ex.nodes[0].origin.arms, [idOf(sel)])
        }
    })
})
