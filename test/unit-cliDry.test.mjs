import assert from 'assert/strict'
import fs from 'fs'
import path from 'path'
import { spawnSync } from 'child_process'
import { pathToFileURL } from 'url'
import { createRsi } from '../src/index.mjs'
import * as toy from './tools/toy.mjs'
import { makeTmp, FD_TEST, FD_PACK } from './tools/tmpdir.mjs'


//命令列與 explore 之乾跑、被拒時不留檔、--out 之守門、--set 之數值(規則帳本 REC-14〈先檢查後初始化〉〈--set 之數值〉)
//  C1 乾跑:狀態根不存在 ⇒ 以預設策略出計畫(與初始化後之乾跑同一批), 不建任何夾或檔(explore、auto、rsi.explore)
//  C2 乾跑:已有之狀態根 ⇒ 檔案清單與各檔內容皆不變;策略夾有自訂之 v0.mjs 而無 current.mjs 者用該檔
//  C3 選臂被拒、治理待審 ⇒ exit 2, 狀態根檔案清單與執行前相同(全新者不建)
//  C4 --mode arms、proposals:給 --out ⇒ 寫入類而經 beforeWrite;未給 ⇒ 唯讀不經
//  C5 --set:整數寫法轉數字後不變者才為數值(前導零、超出安全整數範圍者保留字串);小數、布林照舊
//  C6 --help:印用法、設定檔與 --set 之寫法, 不建狀態根
describe('cli:乾跑不留檔、被拒不留檔、--out 屬寫入類、--set 之數值', function () {
    this.timeout(120000)
    let t, fpCfg
    before(() => {
        t = makeTmp('cliDry')
        //帶臂目錄與治理把關之設定
        let U = (f) => JSON.stringify(pathToFileURL(path.join(FD_TEST, 'tools', f)).href)
        fpCfg = path.join(t.dir, 'govConfig.mjs')
        fs.writeFileSync(fpCfg, [
            `import base from ${U('toyConfig.mjs')}`,
            `import { CATALOG } from ${U('toyArms.mjs')}`,
            'export default { ...base, arms: { catalog: CATALOG }, governance: { requireReview: true } }',
        ].join('\n'))
    })
    after(() => { t.cleanup() })

    let cli = (root, args, { env = {}, cfg = path.join(FD_TEST, 'tools', 'toyConfig.mjs') } = {}) => {
        let r = spawnSync(process.execPath, [path.join(FD_PACK, 'src', 'cli.mjs'), '--config', cfg, ...args], { env: { ...process.env, RSI_ROOT: root, ...env }, encoding: 'utf8', cwd: FD_PACK, windowsHide: true, timeout: 60000 })
        return { code: r.status, out: `${r.stdout}${r.stderr}` }
    }
    //狀態根之全部夾與檔(檔附內容)
    let snap = (root) => {
        if (!fs.existsSync(root)) { return null }
        let out = []
        let walk = (d, rel) => { for (let e of fs.readdirSync(d, { withFileTypes: true })) { let r = `${rel}${e.name}`; if (e.isDirectory()) { out.push(`${r}/`); walk(path.join(d, e.name), `${r}/`) } else { out.push(`${r}=${fs.readFileSync(path.join(d, e.name)).toString('base64')}`) } } }
        walk(root, '')
        return out.sort()
    }
    let itemsOf = (out) => out.split(/\r?\n/).filter((l) => /^ {2}\S+ \[/.test(l))

    it('C1 乾跑:狀態根不存在 ⇒ 出計畫而不建任何夾或檔(explore、auto)', () => {
        let fresh = path.join(t.dir, 'c1'), ready = path.join(t.dir, 'c1b')
        assert.equal(cli(ready, ['--mode', 'init']).code, 0)
        let want = itemsOf(cli(ready, ['--mode', 'explore', '--dry']).out)
        assert.ok(want.length > 0)
        for (let mode of ['explore', 'auto']) {
            let r = cli(fresh, ['--mode', mode, '--dry'])
            assert.equal(r.code, 0, r.out)
            assert.equal(fs.existsSync(fresh), false, mode)
            assert.deepEqual(itemsOf(r.out), want, `${mode}:與初始化後之乾跑同一批`)
        }
    })

    it('C1 rsi.explore 之乾跑:未初始化 ⇒ 不建任何夾或檔;非乾跑而未初始化者照舊拋錯', async () => {
        let root = path.join(t.dir, 'c1c')
        let rsi = createRsi({ root, domain: toy.makeDomain(), budget: { arms: 3, novelty: 2, workers: 1 } })
        let d = await rsi.explore({ dry: true })
        assert.equal(d.dry, true); assert.ok(d.items.length > 0); assert.equal(d.round, 1)
        assert.equal(fs.existsSync(root), false)
        await assert.rejects(rsi.explore(), /current\.mjs/)
        await assert.rejects(rsi.loadPolicy(), /current\.mjs/, '未指明以起始策略代之者不代')
        assert.equal((await rsi.loadPolicy({ orStart: true })).meta.name, 'v0')
        assert.equal(fs.existsSync(path.join(root, 'policies', 'current.mjs')), false)
    })

    it('C2 乾跑:已有之狀態根 ⇒ 檔案清單與各檔內容皆不變;current.mjs 缺而有自訂之 v0.mjs ⇒ 用該檔', async () => {
        let root = path.join(t.dir, 'c2')
        assert.equal(cli(root, ['--mode', 'explore']).code, 0)
        let before = snap(root)
        for (let mode of ['explore', 'auto']) { assert.equal(cli(root, ['--mode', mode, '--dry']).code, 0); assert.deepEqual(snap(root), before, mode) }
        let own = path.join(t.dir, 'c2b')
        fs.mkdirSync(path.join(own, 'policies'), { recursive: true })
        fs.writeFileSync(path.join(own, 'policies', 'v0.mjs'), "export const meta = { name: 'own' }\nexport default () => ({ expand: [], novelty: [] })\n")
        before = snap(own)
        let d = await createRsi({ root: own, domain: toy.makeDomain() }).explore({ dry: true })
        assert.equal(d.plan.policy.name, 'own'); assert.equal(d.items.length, 0)
        assert.deepEqual(snap(own), before)
    })

    it('C3 選臂被拒 ⇒ exit 2, 全新之狀態根不建、既有者之檔案清單不變(explore、auto;含乾跑)', () => {
        let fresh = path.join(t.dir, 'c3'), old = path.join(t.dir, 'c3b')
        assert.equal(cli(old, ['--mode', 'init'], { cfg: fpCfg }).code, 0)
        let before = snap(old)
        for (let mode of ['explore', 'auto']) {
            for (let ids of ['blk', 'nope', 'tag', 'pair', 'eval']) {
                for (let dry of [[], ['--dry']]) {
                    for (let root of [fresh, old]) {
                        if (ids !== 'blk' && (root === old || dry.length)) { continue } //他種被拒原因只各跑一次
                        let r = cli(root, ['--mode', mode, '--use-arms', ids, ...dry], { cfg: fpCfg })
                        assert.equal(r.code, 2, `${mode} ${ids}: ${r.out}`)
                        assert.match(r.out, /被拒[\s\S]*未執行任何動作/)
                    }
                }
            }
            assert.equal(fs.existsSync(fresh), false, mode)
            assert.deepEqual(snap(old), before, mode)
        }
    })

    it('C3 治理待審 ⇒ exit 2 而檔案清單不變;--ack-pending 放行', () => {
        let root = path.join(t.dir, 'c3c')
        let rsi = createRsi({ root, domain: toy.makeDomain() })
        rsi.governance.propose({ round: 0, from: 'test', items: [{ kind: 'layer', title: '新層', mechanism: '以另一軸' }] })
        let before = snap(root)
        for (let mode of ['explore', 'auto']) {
            let r = cli(root, ['--mode', mode], { cfg: fpCfg })
            assert.equal(r.code, 2, r.out); assert.match(r.out, /治理待審/)
            assert.deepEqual(snap(root), before, `${mode}:未初始化`)
        }
        let ok = cli(root, ['--mode', 'explore', '--ack-pending'], { cfg: fpCfg })
        assert.equal(ok.code, 0, ok.out); assert.match(ok.out, /第 1 輪完成/)
    })

    it('C3 起跑檢查之後才出現待審之提案 ⇒ 同為 exit 2 而不開輪(explore、auto)', () => {
        //待審之提案先寫於另一狀態根;策略模組載入時把該治理夾放入本狀態根(= 起跑檢查之後、取輪號之前)
        let late = path.join(t.dir, 'c3late')
        createRsi({ root: late, domain: toy.makeDomain() }).governance.propose({ round: 0, from: 'test', items: [{ kind: 'layer', title: '新層', mechanism: '以另一軸' }] })
        for (let mode of ['explore', 'auto']) {
            let root = path.join(t.dir, `c3late_${mode}`)
            let fdPol = path.join(root, 'policies')
            fs.mkdirSync(fdPol, { recursive: true })
            fs.writeFileSync(path.join(fdPol, 'v0.mjs'), [
                "import fs from 'fs'",
                `fs.cpSync(${JSON.stringify(path.join(late, 'governance'))}, ${JSON.stringify(path.join(root, 'governance'))}, { recursive: true })`,
                `export { default, meta } from ${JSON.stringify(pathToFileURL(path.join(FD_PACK, 'src', 'search', 'policyV0.mjs')).href)}`,
            ].join('\n'))
            let r = cli(root, ['--mode', mode], { cfg: fpCfg })
            assert.equal(r.code, 2, r.out); assert.match(r.out, /治理待審/)
            assert.deepEqual(snap(root).filter((x) => /^rounds\/r/.test(x)), [], '不開輪')
        }
    })

    it('C4 --mode arms、proposals 給 --out ⇒ 經 beforeWrite(被拒 exit 3 而未寫);未給 ⇒ 不經', () => {
        let env = { RSI_TOY_GUARD: '1' }
        for (let mode of ['arms', 'proposals']) {
            let root = path.join(t.dir, `c4-${mode}`), out = path.join(t.dir, `${mode}.md`)
            let r = cli(root, ['--mode', mode, '--out', out], { cfg: fpCfg, env })
            assert.equal(r.code, 3, r.out); assert.match(r.out, new RegExp(`守門拒絕:.*--mode ${mode}`))
            assert.equal(fs.existsSync(out), false); assert.equal(fs.existsSync(root), false)
            assert.equal(cli(root, ['--mode', mode], { cfg: fpCfg, env }).code, 0, '未給 --out ⇒ 唯讀')
            assert.equal(cli(root, ['--mode', mode, '--out', out], { cfg: fpCfg }).code, 0)
            assert.ok(fs.statSync(out).size > 0)
        }
    })

    it('C6 --help ⇒ 印用法、設定檔與 --set 之寫法;離開碼 0, 不建狀態根', () => {
        let root = path.join(t.dir, 'c6')
        let r = cli(root, ['--help'])
        assert.equal(r.code, 0, r.out)
        assert.match(r.out, /^用法:node w-recursi\/src\/cli\.mjs --config <cfg\.mjs> --mode/)
        assert.match(r.out, /--config <str> 設定檔\(必填\)/)
        assert.match(r.out, /--set <[^>]+>.*k=v.*前導零/)
        assert.equal(fs.existsSync(root), false)
    })

    it('C5 --set 之數值:轉為數字後不變之整數、小數寫法 ⇒ 數值;其餘 ⇒ 字串', async () => {
        let root = path.join(t.dir, 'c5')
        let rsi = createRsi({ root, domain: toy.makeDomain(), budget: { arms: 2, novelty: 2, workers: 1 } }).init()
        await rsi.explore()
        let id = rsi.store.listIndex()[0].id
        let CASES = [['0', 0], ['12', 12], ['-3', -3], ['9007199254740991', 9007199254740991], ['0.5', 0.5], ['-1.50', -1.5], ['1e3', '1e3'],
            ['00123', '00123'], ['-007', '-007'], ['-0', '-0'], ['9007199254740993', '9007199254740993'], ['12345678901234567890', '12345678901234567890'], ['true', true], ['false', false], ['abc', 'abc'], ['0x10', '0x10'], ['+5', '+5']]
        for (let [text, want] of CASES) {
            let r = cli(root, ['--mode', 'evidence', '--node', id, '--set', `mech=${text}`, '--ref', 'r'])
            assert.equal(r.code, 0, r.out)
            assert.equal(rsi.store.getNode(id).evidence.mech, want, text)
        }
    })
})
