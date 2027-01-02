# 規則帳本(w-recursi)

> **藍圖**:以規則為單位,記程式碼須長成什麼樣;每條附盤點指令(或站點全集)與對應測試。當前已做到哪些看 `../state/state.md`。
> **路徑基準**:原始碼在 `src/`(聚合入口 `src/WRecursi.mjs`、引擎 API `src/index.mjs`、協定件 `src/protocol.mjs`),測試在 `test/`(輔助件在 `test/tools/`,隨 npm 包發布供下游取用)。下文路徑除已標 `src/`、`test/`、`toolg/` 者外皆相對 `src/`。
> **用語**:「領域」＝以依賴注入接上本套件之一方(提供規格語法、算子、評估器、判讀、載體、遮蔽與鉤子);「使用端」＝使用本套件之專案;「宿主」＝領域所屬之專案;「狀態根」＝`createRsi({ root })` 之 `root` 目錄(佈局見 README §5)。
> **盤點指令**:以 `git grep -n <式> -- <路徑>` 為準(repo 尚未提交時加 `--untracked`);式中 `…` 為示意。

本套件為通用遞迴自我改進(RSI)迴圈,**領域無關**:領域一律以依賴注入接上,套件不得出現任何領域之規格語法、業務詞彙或路徑(REC-18 之去識別守門)。

## 分冊索引

2026-12-26 起依類型分冊(只搬移,條號、節號、標題與內容不變).他處所引之「rulebook.md 之某條」依下表找到所在之檔.新增時編號續用、寫入所屬分冊,並更新本表.

| 檔 | 內容 | 條號或節 |
|---|---|---|
| `rulebook.md`(本檔) | 總說明、本套件之鐵則、站點全集與判準之補充 | 〈本套件之鐵則〉、〈站點全集與判準之補充〉 |
| `rulebook_store.md` | 跨程序鎖、原子寫、身分雜湊、輪號、認領、worker 槽位、寫域守門、輪內續跑與加派 | REC-01～REC-06、REC-13、REC-24 |
| `rulebook_loop.md` | 領域介面與 cfg、策略視圖、做夢與單調接受、前緣結案、欠額生成、runner、臂目錄、產生端守門、提案與審定、使用端函數之拋出物轉文字 | REC-07～REC-12、REC-15、REC-17、REC-21、REC-29 |
| `rulebook_opts.md` | 命令列解析、數值與時限輸入、設定鍵之無效值處置(含變更紀錄)、自有鍵判定 | REC-14、REC-23、REC-25、REC-26 |
| `rulebook_package.md` | 公開入口、發布面與去識別、深層路徑、起子行程、路徑是否在某夾內、Markdown 之共用函數、相對路徑於呼叫當時定案 | REC-16、REC-18～REC-20、REC-22、REC-27、REC-28 |

## 本套件之鐵則

1. **領域無關**:`src/` 不認得任何領域;規格對引擎是不透明之 JSON,領域鉤子之已知鍵單一來源為 `core/domainContract.mjs` 之 `DOMAIN_KEYS`。新增鉤子:先登錄 `DOMAIN_KEYS`,再於使用處讀 `domain.<鍵>`,並補 README §4 之表(REC-07)。
2. **深層路徑穩定**:`src/**` 全部檔案與 `test/tools/toy.mjs`、`test/tools/toyArms.mjs` 之路徑為使用端以路徑深層匯入之契約(套件不設 `exports`),**不得改名、搬動**;要改須先於結案留言列新舊對照表並經使用端同意(REC-19)。
3. **對外匯出集合為快照**:`src/index.mjs` 與 `src/protocol.mjs` 之具名匯出集合、`src/WRecursi.mjs` 之聚合物件,改動須同步改 `test/unit-protocol.test.mjs` 之快照、README §4 與 JSDoc(REC-16)。
4. **狀態根佈局、`process.cwd()` 預設、節點 id 公式為凍結契約**:改動即使既有樹失效(REC-03、REC-04)。
5. **多 agent 併行之保證皆有測試**:新增共用檔之寫入點,須先回答「誰是單一寫者、鎖在哪、讀者會不會讀到半檔」(REC-01、REC-02)。
6. **程式行為不因文件、結構、編譯之整理而變**:整理輪以「去除註解後之語法樹逐節點比對」證之(見 `process.md`)。

## 規則

本節各條已分冊,所在之檔見〈分冊索引〉.

## 站點全集與判準之補充

- **不守寫域守門之寫入(刻意)**:槽位與鎖之 owner 檔與 `.max`(跨 session 之協調狀態)、runner 與 worker 之 job 暫存(`paths.tmp`)、刪除他人之鎖與槽(REC-13)。
- **刻意不套鎖之直寫**:`init()` 寫 `policies/v0.mjs` 與 `current.mjs`(缺檔時;不覆寫既有 `v0.mjs`)、心跳檔 `.alive.json`(單一寫者、寫入失敗不拋)、報告 `report.md`(輪夾為取號者獨有)、runner 之認領歸屬空檔(`claims_<run>/<序>/out_w<i>.jsonl`;認領之 mkdir 已獨占,寫不進只使該件判不出歸屬,REC-12)。
