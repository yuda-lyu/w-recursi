import assert from 'assert/strict'
import cloneDeep from 'lodash-es/cloneDeep.js'
import isEqual from 'lodash-es/isEqual.js'
import { specDiff, applyDiff, extractTurning, makeRegistry, specHash } from '../src/index.mjs'


//規格差異與轉折提取(規則帳本 REC-17)
//  D1 性質:任兩規格 applyDiff(a, specDiff(a, b)) 恆等於 b, 且 a、b 不被改動(鍵名含 .、[0]、空字串、__proto__、數字)
//  D2 無 segs 之自組差異項照字串解析;path 之寫法不變
//  D3 交叉之路徑重疊以各段比較;D4 外推於鍵名含 . 之規格仍得同結構之子
//  T1 來源父亦須過 parentOk / excludeParent / 別名;T2 transferBlock 於正規化、占用、validateSpec 之後才問, 收正規化後之規格
//  T3 提案之理由文字與 origin.from
let S = (S0, ladder = 1) => ({ S: S0, ladder })
let N = (id, spec, S0, over = {}) => ({ id, parent: 'root', round: 1, status: 'executed', spec, specHash: specHash(spec), origin: { operator: null }, children: [], aliasOf: null, score: S(S0), ...over })

//固定種子之亂數(mulberry32)
let rngOf = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
const KEYS = ['a', 'b', 'a.b', 'a.b.c', '[0]', 'x[0]', '', '__proto__', 'constructor', 'toString', '0', '1', '名 稱']
let specOf = (rnd, depth = 0) => {
    //以 JSON 取得自有鍵 __proto__(與規格自檔案讀入之形同)
    let body = []
    let n = Math.floor(rnd() * 5) + (depth === 0 ? 1 : 0)
    let used = new Set()
    for (let i = 0; i < n; i++) {
        let k = KEYS[Math.floor(rnd() * KEYS.length)]
        if (used.has(k)) { continue }
        used.add(k)
        let r = rnd()
        let v = depth < 3 && r < 0.45 ? specOf(rnd, depth + 1) : r < 0.6 ? [Math.floor(rnd() * 3), { z: Math.floor(rnd() * 2) }] : r < 0.7 ? null : r < 0.8 ? '' : r < 0.9 ? false : Math.floor(rnd() * 4)
        body.push(`${JSON.stringify(k)}:${JSON.stringify(v)}`)
    }
    return JSON.parse(`{${body.join(',')}}`)
}

describe('search/turning 之規格差異與轉折提取', function () {
    it('D1 隨機規格 3000 組:applyDiff(a, specDiff(a, b)) 等於 b;a、b 皆不被改動;結果與 b 不共用巢狀物件', () => {
        let rnd = rngOf(20261229)
        let nDiff = 0, nOdd = 0
        for (let i = 0; i < 3000; i++) {
            let a = specOf(rnd), b = specOf(rnd)
            let ta = JSON.stringify(a), tb = JSON.stringify(b)
            let d = specDiff(a, b)
            let got = applyDiff(a, d)
            nDiff += d.length
            if (d.some((x) => x.segs.some((k) => ['', '__proto__', 'a.b', '[0]'].includes(k)))) { nOdd++ }
            assert.ok(isEqual(got, b) && isEqual(Object.keys(got).sort(), Object.keys(b).sort()), `第 ${i} 組:${ta} → ${tb} 得 ${JSON.stringify(got)}`)
            assert.deepEqual([JSON.stringify(a), JSON.stringify(b)], [ta, tb], `第 ${i} 組之輸入被改動`)
            assert.equal(Object.getPrototypeOf(got), Object.prototype, '不得改到原型')
        }
        assert.ok(nDiff > 3000 && nOdd > 500, `前提:含特殊鍵之組數 ${nOdd}、差異項 ${nDiff}`)
        assert.equal({}.z, undefined, '未污染 Object.prototype')
    })
    it('D1b 逐例:新增鍵名含 . 者不成為巢狀;空字串鍵、__proto__ 鍵、鍵由物件換成純量、刪除巢狀鍵', () => {
        let J = JSON.parse
        for (let [a, b] of [
            [{ a: {} }, { a: {}, 'a.b': 1 }], [{ 'a.b': 1 }, { a: { b: 1 } }], [{ a: 1 }, { a: 1, '': 2 }], [{}, J('{"__proto__":{"x":1}}')], [J('{"__proto__":{"x":1}}'), {}],
            [{ a: { b: 1 } }, { a: 5 }], [{ a: 5 }, { a: { b: { c: 1 } } }], [{ a: { b: 1, c: 2 } }, { a: { c: 2 } }], [{ a: 1 }, {}], [{ toString: 1 }, {}], [{ a: [1, 2] }, { a: [1] }],
        ]) {
            let got = applyDiff(a, specDiff(a, b))
            assert.equal(JSON.stringify(got), JSON.stringify(b))
        }
        assert.equal(applyDiff({ a: 1 }, specDiff({ a: 1 }, 7)), 7, '整個規格換成純量:segs 為空 ⇒ 取代整體')
    })
    it('D2 差異項之形:path 之寫法不變而另帶 segs;自組之 { path, to } 照字串解析(含刪除)', () => {
        assert.deepEqual(specDiff({ a: { b: 1, c: 2 } }, { a: { b: 1, c: 3 }, d: 1 }), [{ path: 'a.c', segs: ['a', 'c'], from: 2, to: 3 }, { path: 'd', segs: ['d'], from: undefined, to: 1 }])
        assert.deepEqual(specDiff({ 'a.b': 1 }, { 'a.b': 2 }), [{ path: 'a.b', segs: ['a.b'], from: 1, to: 2 }])
        assert.deepEqual(applyDiff({ a: { b: 1 } }, [{ path: 'a.b', to: 2 }, { path: 'c.d', to: 3 }]), { a: { b: 2 }, c: { d: 3 } })
        assert.deepEqual(applyDiff({ a: { b: 1, c: 2 } }, [{ path: 'a.b' }]), { a: { c: 2 } })
        assert.deepEqual(applyDiff({ a: 1 }, [{ segs: ['x', 'y'], to: undefined }]), { a: 1 }, '刪除不存在之路徑 ⇒ 不建上層')
        let to = { deep: [1] }
        let r = applyDiff({}, [{ segs: ['k'], to }])
        r.k.deep.push(2)
        assert.deepEqual(to, { deep: [1] }, '套用者為副本')
    })
    it('D3 交叉:以各段判重疊 —— 鍵名「a.b」與巢狀 a → c 不重疊而可合併;同一上層與其下層重疊者不合併', () => {
        let reg = makeRegistry({ operators: [], validateSpec: () => true })
        let crossOf = (p, a, b) => extractTurning([N('p', p, 50), N('a', a, 70, { parent: 'p' }), N('b', b, 75, { parent: 'p' })], { registry: reg, validateSpec: () => true }).proposals.filter((x) => x.origin.operator === 'T.crossover').map((x) => x.spec)
        assert.deepEqual(crossOf({ 'a.b': 1, a: 1 }, { 'a.b': 2, a: 1 }, { 'a.b': 1, a: 2 }), [{ 'a.b': 2, a: 2 }])
        assert.deepEqual(crossOf({ a: { b: 1 }, c: 1 }, { a: { b: 2 }, c: 1 }, { a: 9, c: 1 }), [], 'a 與 a.b 為上下層')
        assert.deepEqual(crossOf({ a: 1, c: 1 }, { a: 2, c: 1 }, { a: 3, c: 1 }), [], '同一路徑')
        assert.deepEqual(crossOf({ a: 1, ab: 1 }, { a: 2, ab: 1 }, { a: 1, ab: 2 }), [{ a: 2, ab: 2 }], '名稱互為前綴而非上下層')
    })
    it('D4 外推:鍵名含 . 之單一數值路徑 ⇒ 子與父同結構(不生出巢狀)', () => {
        let reg = makeRegistry({ operators: [{ name: 'inc', family: 'f', applies: () => true, children: (s) => [{ spec: { ...s, 'k.v': s['k.v'] + 1 }, params: { by: 1 } }] }], validateSpec: () => true })
        let t = extractTurning([N('p', { 'k.v': 1 }, 50), N('c', { 'k.v': 2 }, 70, { parent: 'p', origin: { operator: 'inc' } })], { registry: reg, validateSpec: () => true })
        let ex = t.proposals.find((x) => x.origin.operator === 'T.extrapolate')
        assert.deepEqual([ex.spec, ex.origin.path, ex.origin.step], [{ 'k.v': 3 }, 'k.v', 1])
    })

    //一條有效邊 p1 → c1(inc)與另一高分父 p2 ⇒ 搬移至 p2、自 c1 外推
    let inc = { name: 'inc', family: 'f', applies: () => true, children: (s) => [{ spec: { ...s, x: s.x + 1 }, params: { by: 1 } }] }
    let reg = makeRegistry({ operators: [inc], validateSpec: () => true })
    let tree = () => [N('p1', { x: 0 }, 50), N('c1', { x: 1 }, 90, { parent: 'p1', origin: { operator: 'inc' } }), N('p2', { x: 10 }, 80)]
    let opsOf = (t) => t.proposals.map((x) => x.origin.operator).sort()
    it('T1 來源父不合父條件(parentOk、excludeParent、別名)⇒ 由它起算之邊不算有效轉折, 不搬移亦不外推;合者照提', () => {
        let base = { registry: reg, validateSpec: () => true }
        assert.deepEqual(opsOf(extractTurning(tree(), base)), ['T.extrapolate', 'T.transfer'], '前提:皆合時兩種皆提')
        for (let [name, nodes, opt] of [
            ['parentOk', tree(), { parentOk: (n) => n.id !== 'p1' }],
            ['excludeParent', tree(), { excludeParent: (n) => n.id === 'p1' }],
            ['別名', tree().map((n) => (n.id === 'p1' ? { ...n, aliasOf: 'z' } : n)), {}],
        ]) {
            let t = extractTurning(nodes, { ...base, ...opt })
            assert.deepEqual([t.nProductive, opsOf(t)], [0, []], name)
        }
    })
    it('T2 transferBlock 之順序:正規化後已占用、validateSpec 不過者不問;問時所見為正規化後之規格;擋下之列以其雜湊記', () => {
        let asked = []
        let run = (opt) => { asked = []; return extractTurning(tree(), { registry: reg, transferBlock: (c) => { asked.push(cloneDeep(c.spec)); return opt.why ?? null }, validateSpec: opt.validateSpec ?? (() => true), normSpec: opt.normSpec, occupied: opt.occupied }) }
        let norm = (s) => ({ ...s, x: Math.min(s.x, 5) })
        let t = run({ normSpec: norm, why: '擋' })
        assert.deepEqual(asked, [{ x: 5 }], '收正規化後之規格')
        assert.deepEqual(t.blocked.map((b) => [b.specHash, b.why, b.from]), [[specHash({ x: 5 }), '擋', ['p1', 'c1', 'p2']]])
        assert.ok(!opsOf(t).includes('T.transfer'))
        t = run({ normSpec: norm, occupied: new Set([specHash({ x: 5 })]), why: '擋' })
        assert.deepEqual([asked, t.nBlocked], [[], 0], '正規化後已占用 ⇒ 不問')
        t = run({ validateSpec: (s) => { if (s.x > 10) { throw new Error('超出') } }, why: '擋' })
        assert.deepEqual([asked, t.nBlocked], [[], 0], 'validateSpec 不過 ⇒ 不問')
        t = run({})
        assert.deepEqual([asked, opsOf(t).includes('T.transfer')], [[{ x: 11 }], true], '回 null ⇒ 照提')
    })
    it('T3 提案之理由:節點 id 取前 6 碼, 附增益、父之分數、起訖值;origin.from 為完整之 id', () => {
        let ids = { p1: 'parent-long-1', c1: 'childs-long-1', p2: 'target-long-2' }
        let nodes = tree().map((n) => ({ ...n, id: ids[n.id], parent: ids[n.parent] || n.parent }))
        let of = Object.fromEntries(extractTurning(nodes, { registry: reg, validateSpec: () => true }).proposals.map((x) => [x.origin.operator, x]))
        assert.equal(of['T.transfer'].reason, '搬移:inc {"by":1} 於 parent 使 S +80% ⇒ 施於 target(S 80)')
        assert.deepEqual(of['T.transfer'].origin.from, [ids.p1, ids.c1, ids.p2])
        assert.equal(of['T.extrapolate'].reason, '外推:x 0 → 1(S +80%)⇒ 2')
        assert.deepEqual(of['T.extrapolate'].origin.from, [ids.p1, ids.c1])
    })
})
