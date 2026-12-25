# 規則帳本(w-recursi)

> **藍圖**:以規則為單位,記程式碼須長成什麼樣;每條附盤點指令(或站點全集)與對應測試。當前已做到哪些看 `../state/state.md`。
> **路徑基準**:原始碼在 `src/`(聚合入口 `src/WRecursi.mjs`、引擎 API `src/index.mjs`、協定件 `src/protocol.mjs`),測試在 `test/`(輔助件在 `test/tools/`,隨 npm 包發布供下游取用)。下文路徑除已標 `src/`、`test/`、`toolg/` 者外皆相對 `src/`。
> **用語**:「領域」＝以依賴注入接上本套件之一方(提供規格語法、算子、評估器、判讀、載體、遮蔽與鉤子);「使用端」＝使用本套件之專案;「宿主」＝領域所屬之專案;「狀態根」＝`createRsi({ root })` 之 `root` 目錄(佈局見 README §5)。
> **盤點指令**:以 `git grep -n <式> -- <路徑>` 為準(repo 尚未提交時加 `--untracked`);式中 `…` 為示意。

本套件為通用遞迴自我改進(RSI)迴圈,**領域無關**:領域一律以依賴注入接上,套件不得出現任何領域之規格語法、業務詞彙或路徑(REC-18 之去識別守門)。

## 本套件之鐵則

1. **領域無關**:`src/` 不認得任何領域;規格對引擎是不透明之 JSON,領域鉤子之已知鍵單一來源為 `core/domainContract.mjs` 之 `DOMAIN_KEYS`。新增鉤子:先登錄 `DOMAIN_KEYS`,再於使用處讀 `domain.<鍵>`,並補 README §4 之表(REC-07)。
2. **深層路徑穩定**:`src/**` 全部檔案與 `test/tools/toy.mjs`、`test/tools/toyArms.mjs` 之路徑為使用端以路徑深層匯入之契約(套件不設 `exports`),**不得改名、搬動**;要改須先於結案留言列新舊對照表並經使用端同意(REC-19)。
3. **對外匯出集合為快照**:`src/index.mjs` 與 `src/protocol.mjs` 之具名匯出集合、`src/WRecursi.mjs` 之聚合物件,改動須同步改 `test/unit-protocol.test.mjs` 之快照、README §4 與 JSDoc(REC-16)。
4. **狀態根佈局、`process.cwd()` 預設、節點 id 公式為凍結契約**:改動即使既有樹失效(REC-03、REC-04)。
5. **多 agent 併行之保證皆有測試**:新增共用檔之寫入點,須先回答「誰是單一寫者、鎖在哪、讀者會不會讀到半檔」(REC-01、REC-02)。
6. **程式行為不因文件、結構、編譯之整理而變**:整理輪以「去除註解後之語法樹逐節點比對」證之(見 `process.md`)。

## 規則

### REC-01 所有「讀 → 改 → 整檔重寫」皆在跨程序鎖內;釋放只刪自己的鎖

- **規則**:樹、前緣、lore、policies、governance 之共用檔,凡讀後整檔重寫者須在 `withLock`(`core/lock.mjs`,mkdir 原子)內;逾時拋錯不靜默;持有者已死 ⇒ 立即回收,持有逾 `staleMs` ⇒ 回收;釋放只刪 owner token 相符之鎖(鎖被回收並由他方取得後,原持有者不刪新鎖);建鎖夾回 EPERM / EACCES / EBUSY(Windows:同名夾刪除待決)⇒ 視同被占用而等候,逾時拋錯並附錯誤碼;**每一條取鎖路徑皆受 `timeoutMs` 約束**(回收持續失敗時同經逾時檢查,不無限重試)(2026-11-14)。
- **持有者檔為持有之憑證(2026-11-14,第 456 項)**:①`<鎖夾>/owner` 只以 `wx`(不存在才建)寫入,建夾後寫入遇 EEXIST ⇒ 本次不算取得;②**凡依他方之持有者檔而動作(回收、釋放)者,先把該檔改名為本方唯一之名(`owner.dead-<token>` / `owner.rel-<token>`)而取得之,再核對**——回收核對原文 = 判定時所讀,才於同一鎖夾以 `wx` 寫本方之持有者檔而接手(**不以路徑刪夾**);原文不同 ⇒ 移回;釋放核對 token 相符才刪夾,不符 ⇒ 移回;③持有者檔不在(他方取得中或已被回收)⇒ 釋放不刪(本方之列在存活取得者之取得檔內 ⇒ 等其移回,上限 2 秒;在已死取得者之取得檔內 ⇒ 由本方取得後刪);④無有效持有者檔之夾:有存活之取得者(未逾 `staleMs`)⇒ 非死鎖;取得者皆已死 ⇒ 死鎖(其取得檔內為存活持有者之列者移回、不接手;讀不到或損壞而未逾 `staleMs` ⇒ 不判死);皆無 ⇒ 依夾之 mtime 逾 `staleMs`(夾內之建檔 / 改名 / 刪檔皆更新之,2026-11-14 NTFS 實測);⑤**回收途徑以 `wx` 寫入本方持有者檔之後須確認持有**(`confirmHeld`;外審 Argon #1):持有者檔之名於他方動作之窗內會暫時空出(回收者核對中、釋放者已取得而將刪夾),落在此窗內之 `wx` 會成功 ⇒ 寫入後**先列舉取得檔、後讀持有者檔**(決定性之讀取在列舉之後;外審 hydrogen:先讀後列舉 ⇒ 兩者之間他方刪夾或移回而本方之列已不在,仍憑先前之讀取進臨界區):有他方之存活取得者(其內非本方之列)、讀不到之取得檔、或任一取得檔內為他方之存活持有者列 ⇒ 撤回(`retreat`:取得本方之持有者檔後刪之,並確認本方之列不在任何取得檔內才結束)不進臨界區;本方之列被他方暫時取得 ⇒ 等其移回;判「未持有」前再列舉、再讀一次,逾時亦撤回(不得留下以本方 pid 為持有者之遺留);列舉後已不在之取得檔略去、暫時讀不到者短重試(否則誤判撤回而留下無主之夾);建夾成功後直接 `wx` 之快速途徑不需確認(新夾內不會有他方之取得檔);⑥**釋放自規範路徑移除鎖夾須原子**:先整夾改名為 `<鎖夾>.gone-<token>` 再刪(遞迴刪除先刪夾內之檔、後刪夾,其間他方以 wx 寫入之持有者檔會被當成唯一之檔而自認持有,再被重試之遞迴刪除刪掉或留下空夾;改名持續失敗 2 秒才退回遞迴刪除);釋放時取得之持有者檔暫時讀不到 ⇒ 移回後重試;⑦**空夾**(無持有者檔、無取得檔)逾 2 秒寬限即可占下(持有者檔只以 `wx` 建立 ⇒ 寬限後才寫之建夾者只會 EEXIST;損壞之持有者檔仍依 `staleMs`)。why:原「判定 stale → 以路徑刪夾 → 重建」於判定與刪除之間他方已回收並取得新鎖時誤刪新鎖而兩臨界區重疊(持有者已死之鎖 + 兩個以上同時等候者;外審以兩真程序 + 屏障實測);槽位(REC-06)之「移夾後核對」於移走期間第三方可建夾,鎖改為「移檔」使鎖夾於核對期間始終存在。**刻意不改**:槽位之回收仍為移夾法(REC-06;不在本輪範圍)。
- **盤點指令**:`git grep -nE "withLock\(" -- src`(站點全集)、`git grep -nE "writeJsonl\(|writeJson\(|writeFileAtomic\(" -- src`(寫入站點;每處須在上列鎖內,或為單一寫者且無鎖外讀後寫);`git grep -nE "rmSync|rmDir\(|renameSync|writeFileSync" -- src/core/lock.mjs`(鎖內之刪夾須只在「已取得本方之持有者檔且 token 相符」之後;持有者檔之寫入須帶 `wx`)。
- **判準**:寫入站點皆「已套鎖」或「刻意不套」(僅追加之 jsonl 以 `appendJsonl` 單次追加;槽位與鎖之 owner 檔屬協調狀態)。
- **測試**:`unit-lock`(5 程序 × 40 次 = 200 無遺失;死鎖回收;釋放只刪自己的鎖;建鎖夾之暫時性錯誤;死鎖 + 兩等候者之競態〔兩真程序、事件同步:A 於判定之讀取後停住、B 回收並進臨界區、再放行 A ⇒ 修前重疊、修後 A 回到等候〕;釋放時持有者檔不在不刪;持有者檔被暫時取得時等其移回;建夾後 wx 遇 EEXIST 不進臨界區;取得檔之存活 / 已死;回收與釋放之取得持續失敗;外審 Argon 之交錯 —— 機制 A〔三等候者:C 核對中暫時取走 B 之持有者檔〕、B〔取得者已死之取得檔 + 兩等候者:B 釋放之窗〕、C〔無主空夾 + 兩等候者〕、#4〔釋放之取得與列舉之間被移回〕、#2A〔取得檔讀不到〕,以 `test/tools/lockStepChild.mjs` 之步進鉤子事件同步)、`unit-store`(6 程序併行 `putNode`)。外審 hydrogen 之交錯(#1-A 確認中途刪夾再取得、#1-B 確認中途移回覆蓋、#2-D 釋放讀不到)、空夾寬限。探測(測試外):4 worker、臨界區內以 0.2 機率結束、每次 120 個 worker ——舊鎖 3 次重疊 7 / 11 / 2;最終之新鎖 10 次 0 重疊、0 停滯(`crashStress.mjs`,證據見該輪報告;中途版本曾停滯,見經驗 §26)。

### REC-02 整檔重寫為原子寫;只追加之紀錄檔容忍半列

- **規則**:`writeFileAtomic`(同目錄暫存檔 + rename)為整檔寫入之唯一原語(`writeJson`、`writeJsonl`、節點檔皆經它);Windows 之 EPERM / EACCES / EBUSY(目標正被讀者開啟)以帶亂數之短間隔有界重試(`opt.retryMs`,預設 15 秒),**用盡即拋 `ERSI_ATOMIC_RENAME`、目標檔不變,不得退回直接覆寫目標**(2026-11-14,第 429 項:原退回直寫 = 截斷再寫,高負載下讀者讀到截斷檔;時限以單調時鐘計,等待不越過時限);任何拋錯路徑(寫暫存檔失敗、非暫時性錯誤、用盡)皆先盡力刪暫存檔,刪不掉者錯誤帶 `tmpLeft`(不靜默);重試以觀察回調 `opt.onTrace`(wsemi `getTrace`;`retry` / `renamed` / `giveUp`)告知;`readJsonl` 最後一列解析失敗視為追加中之半列而略過,中間列壞 ⇒ 拋錯(`skipBad` 僅供唯讀之只追加紀錄檔之消費端;訊息只含檔路徑與列號,不含該列內容);**只含空白之列視同空行而略過**(檔尾留有空白或 Tab 者,附寫後即成中間列),列號以其餘之列計。**檔首之 BOM 不屬內容**(2026-12-24):`readJsonl`、`readJson`、節點檔、`dropTornTail` 判定前去掉恰一個,不改寫原檔之 BOM(只有一列之檔若把 BOM 計入該列,完整之列亦判為殘列而整檔截去)。**內容毀損之訊息固定**(2026-12-24):`readJson` 拋「<檔> 非 JSON」、節點檔另分「<檔> 解壓失敗」(`parseJsonText`;不接 `JSON.parse` 之原訊息、不帶 `cause`,原訊息含檔案內容片段);檔不存在、被占用等系統錯誤照原樣拋出。**附寫前先看檔尾**(2026-12-24):附加一列一律經 `appendLine`(`appendJsonl`、worker 之 `out_w<i>.jsonl`、策略升版紀錄 `changelog.md`;2026-12-25 起為 wsemi `fsAppendLine` 之包裝)——檔非空而末位元組非換行 ⇒ 先補一個換行再寫新列,上層資料夾不存在則建立;**一次一列**:文字須為非空字串且不含 CR、LF,不合即拋 `appendLine: invalid text: …` 而不寫(變動文字先壓成單行,REC-27);開檔、讀檔尾、寫入失敗 ⇒ 經 `chkFsResult` 拋固定訊息 `appendLine: can not append line`,只帶系統錯誤碼 `code`,不帶路徑與 `cause`;**套件自寫之紀錄檔寫不進時指名是哪個檔**(2026-12-25):`src/` 內之附加一律經 `appendLineNamed`、`appendJsonlNamed` ⇒ `<上層資料夾名>/<檔名> 寫不進(<錯誤碼>)`(`whereOf`,與 `loop/resume.mjs` 之 `RSI_ROUND_UNREADABLE` 同一稱呼;無錯誤碼者括號內為 `appendLine` 之訊息),保留 `code`,不帶完整路徑與 `cause`;寫域守門與序列化之錯誤原樣拋出;其前已有步驟生效者於訊息註明(升版:`v<n>.mjs` 與 `current.mjs` 已生效、此筆紀錄未寫成)。why:`appendLine` 請呼叫端自行補路徑,而套件內部之附加,呼叫引擎或 CLI 之人不知當時寫的是哪個檔;未持鎖者只補換行、不截(所見之尾段可能是他程序正在寫之列)。**持有該檔之鎖者**(`appendLore`,樹鎖內)另先以 `dropTornTail` 移除不可解析之尾段(先過寫域守門;stderr 一行,不含內容)⇒ 嚴格讀者不因前次中斷而拋錯。why:原直接附寫 ⇒ 前次中斷之半列與新列黏成一列,兩者皆失而無訊息(續跑之 job 成為「worker 無結果」)。
- **盤點指令**:`git grep -nE "fs\.(writeFileSync|appendFileSync)\(" -- src`(直寫站點;須為暫存檔、owner 檔、報告 md、請求文;`appendFileSync` 只剩 `eval/runner.mjs` 1 處;`core/jsonl.mjs` 內對目標路徑之整檔直寫須為 0);`git grep --untracked -nE "append(Line|Jsonl)(Named)?\(|dropTornTail\(" -- src`(附寫之站點 4 處,皆用具名版:`eval/worker.mjs` 之結果列、`sim/dream.mjs` 之分數與升版紀錄、`tree/store.mjs` 之 `appendLore`;`core/jsonl.mjs` 以外之 `appendLine(`、`appendJsonl(` 須只剩註解。刻意不套具名版:對外之 `appendJsonl`,訊息同 `appendLine`,由呼叫端補路徑);`git grep -nE "JSON\.parse\(" -- src`(解析失敗而會拋出者皆經 `core/jsonl.mjs` 之 `parseJsonText` 或 `readJsonl`;`loop/resume.mjs` 0 處,`eval/worker.mjs` 只剩續跑時略過壞列之 1 處;其餘命中為吞掉錯誤而略過該列者)。**刻意不套** `appendLine`:`eval/runner.mjs` 之日誌歸檔(整段多行文字,非一列)。刻意不套(2026-12-12):`loop/resume.mjs` 之 `addToRoundOf` 寫後再查之 `roundClosed` 結果以 `{ flag: 'wx' }` 直寫(須「不覆寫他方之結果」,原子改名做不到;理由與半檔之處置見 REC-24)。
- **測試**:`unit-atomic`(他程序反覆改寫時鎖外讀者 0 解析錯、列數恆完整;AT10 目標被持有 ⇒ 拋錯而目標不變、從未直寫;AT11 於重試事件中釋放 ⇒ 改名成功;AT12 觀察回調五種、`retryMs`、非暫時性錯誤;`skipBad`;AT13 訊息;AT14 ~ AT16 附寫與殘列;AT17 空白列;AT18、AT19 檔首之 BOM;AT20 `readJson` 之訊息與系統錯誤;AT21 ~ AT28 `appendLine` 之契約;AT29 ~ AT30b 具名版)、`unit-auto`(升版紀錄前為缺換行之備註;分數與升版紀錄寫不進)、`unit-resumeFix`(RF09、RF09b:毀損不帶 `cause`、BOM)、`unit-store`(ST04、ST06 ~ ST08)、`unit-worker`(續跑之半列;參數、佇列、工作清單毀損時日誌不含內容;結果檔寫不進)、`unit-writeRoot`(WR12、WR13 先守門後截)。

### REC-03 身分雜湊為凍結契約

- **規則**:`specHash = sha(canonicalJson(spec))`(物件鍵遞迴排序、陣列保序);`nodeIdOf(spec, envHash) = sha(canonicalJson(spec) + '|' + envHash)`;同規格同環境 ⇒ 同 id ⇒ 樹中不可能重複。改正規化或公式即使全樹 id 改變。領域端若自算 id,須自備與引擎端之對拍測試。
- **盤點指令**:`git grep -nE "specHash\(|nodeIdOf\(|canonicalJson\(" -- src`(所有取 id 之站點須經 `core/canonical.mjs`)。
- **測試**:`unit-canonical`(鍵序無關、陣列有序、16 位十六進位、環境不同 id 不同、與領域既有公式相容之示例)。

### REC-04 輪夾之名與序之單一來源;輪號原子取號

- **規則**:輪夾名 = `r` + 輪號(至少 3 位,r000 與 4 位以上前導 0 非正規);`isRoundDir` / `roundNumOf` / `roundNameOf` / `listRoundDirs` 在 `core/paths.mjs`,序依輪號而非字典序(r1000 > r999);`allocateRound` 以 mkdir 非遞迴搶號,撞號即取下一號重試——**下一號 = `max(重新探查之 peekRound, 前次所試之號 + 1)`**:重新探查之基準已含撞號之結果(他方之輪夾已在 ⇒ 末輪 + 1 已越過該號),不可再加迴圈位移(原式於探查結果上再加迴圈計數 `k`,撞號後重複計入而跳號,2026-12-02 第 810 項);探查看不見之占用(大小寫不分之檔案系統上之 `R003`、他方建後旋即刪)以「前次 + 1」保證每圈前進、不原地重試;嘗試上限 10000 與拋「取不到輪號」不變。
- **盤點指令**:`git grep -nE "readdirSync\([^)]*rounds|\\.sort\(\)" -- src/loop`(輪夾列舉不得自行字典序排序);`git grep -nE "peekRound\(paths\) \+|\+ k\b" -- src/loop`(取號不得再於重新探查之結果上加迴圈位移;應為 0 處)。同形站點(「重新探查 + 位移」之取號)全集:僅 `src/loop/explore.mjs` `allocateRound` 1 處,已套;`core/slots.mjs`(`acquireSlots` / `takeSlot` 以固定槽號 `0..max-1` 逐一試取,不重新探查、無位移)、`eval/worker.mjs`(佇列依固定序號認領,EEXIST 即換下一筆)、`core/lock.mjs`(`withLock` 對同名鎖夾等候重試,無號可前進)皆不同形,刻意不套。
- **測試**:`unit-roundId`(r998 ~ r1001 之序、雙射、`peekRound` 跨 r1000;**RI06 ~ RI09 取號撞號**:撞號一次 / 連續撞號取撞號之下一號而不跳號、探查看不見之占用仍每圈前進、全部取不到之拋錯條件不變;他行程之搶號以真實檔案操作模擬)、`unit-concurrency`(輪號唯一接續)。

### REC-05 認領:鎖內原子檢查占用,衝突後重計畫

- **規則**:`claimNodes` 於同一鎖內「檢查是否已被占用 → 寫 planned 存根」;被他 session 先領者跳過,有跳過即以「已占用 ∪ 被跳過」重出計畫再認領(至多 3 次);`cfg.claims.replanFillOnly` 開時只補被先領之額(依各流組成,`replanFillOf`);`ctx.roundPlanned` 讓策略之每輪上限可承接。
- **測試**:`unit-explore`(真競態注入)、`unit-concurrency`(3 程序 × 2 波)、`unit-replanFill`、`unit-roundPlanned`、`unit-store`(認領 / 跳過 / 釋放 / 回收)。

### REC-06 全域 worker 槽位:總數不超上限,持有者存活即不回收,建槽原子

- **規則**:`acquireSlots` / `tryAcquireSlots` 之槽為 `dir/s{i}`(內含 owner:`pid ISO時間 token`);**持有者存活即不回收**(不論持有多久);建槽先於同夾建暫存夾寫 owner 再 rename 為 `s{i}`(槽出現即帶 owner);釋放與回收先 rename 為 `.rel-` / `.dead-` 再刪,回收核對 owner 未變(不同則移回);輔助夾之殘留依名內 pid 已死掃除(不依時間);查看 / 清理只動死槽,不以 `rm` 手刪。
- **盤點指令**:`git grep -nE "acquireSlots|tryAcquireSlots|releaseSlots|reclaimDeadSlots" -- src`(取槽站點須成對釋放或交 `runJobs` 的 finally)。
- **測試**:`unit-slots`(跨程序峰值 ≤ max;owner 半寫不回收)、`unit-slotsAtomic`(延遲寫 owner 之決定性重現、多程序併搶、回收核對、殘留)、`unit-runnerQueue`、`unit-concurrency`(spawn 模式峰值 ≤ 3)。

### REC-07 領域介面與 cfg 之契約:單一來源、開機檢查、未知鍵不靜默

- **規則**:`DOMAIN_KEYS`(領域)與 `CFG_KEYS`(cfg 頂層)為已知鍵之單一來源;`createRsi` 開機即 `checkDomain` / `checkCfg`:缺必填或型別不符 ⇒ 拋錯;未知鍵 ⇒ 警告(同鍵每程序一次),`cfg.strictDomain = true` 時拋錯;`cfg.arms` 之形不合 ⇒ 拋錯。程式讀取之 `domain.<鍵>`、cfg 頂層鍵須全數登錄。
- **盤點指令**:`git grep -noE "domain\\.[A-Za-z]+" -- src`(讀取之鍵須皆在 `DOMAIN_KEYS`);`git grep -noE "cfg\\.[A-Za-z]+" -- src`(頂層鍵須皆在 `CFG_KEYS`)。
- **測試**:`unit-domainContract`(原始碼讀取之鍵全數登錄、README 表齊全)、`unit-cfgContract`。

### REC-08 策略視圖遮蔽;策略碼靜態檢查涵蓋相對匯入閉包

- **規則**:策略(與策略開發代理)只看策略視圖(領域 `mask` / `maskNode` 遮蔽後);策略碼不得開子程序、不得寫樹、不得讀暫存夾,領域可追加禁用式;靜態檢查範圍 = 策略檔 + 其相對匯入閉包(`current.mjs` 之轉匯出目標一併受檢),目標不存在或閉包過大 ⇒ 拒載。
- **測試**:`unit-view`、`unit-policyLoad`、`unit-auto`(候選靜態檢查)。

### REC-09 做夢與單調接受:升版為單一寫者步驟,不退化

- **規則**:`dream` 在樹上重放策略打分(不跑評估器)並追加寫 `policies/scores.jsonl`(維護中 `cfg.maintenance()` 回理由 ⇒ 只印不寫、`--accept` 不升版);**`--accept` 不在 `auto` 內**;升版須 `policies` 鎖內確認 `current.mjs` 未被他 session 改寫(變則重讀重比,至多 3 次);接受規則 = 留出優於當前達 margin 且全樣本不劣於 floor,另須滿足探索保底與結構保底;飽和(空間用盡或候選與當前相差 < 1%)⇒ 不升版,轉生成;當前策略恆在池中。
- **測試**:`unit-replay`、`unit-replayAlias`、`unit-replayCarrier`、`unit-auto`、`unit-dreamGate`、`unit-structural`。

### REC-10 前緣結案:評估錯誤可重試,拒絕存根不覆寫已占用節點

- **規則**:`resolveFrontier`:executed ⇒ executed;閘門拒絕 ⇒ rejectedByGate;評估錯誤 ⇒ 維持 proposed 並記 `retries`,達 `frontier.maxRetries`(預設 2)⇒ status `blocked`;閘門拒絕存根以 `putNode(node, { skipIfStatus: OCCUPIED })` 鎖內判,不得覆寫已執行 / 認領中 / 已拒之節點。
  **暫時性失敗**(2026-11-16,使用端 Gitea #157;評估器拋出之值帶 `transient: true`,**嚴格 `=== true`**;意指非候選本身之問題,如外部資源一時不可用;「何謂暫時性」由領域以標記表明,引擎不認得任何成因字樣):
  ①`runJobs` 兩種模式(同程序之 `runner.mjs`、子程序之 `worker.mjs`)之失敗列皆另帶 `transient: true`,其餘失敗不帶此鍵(範圍 = 同一次評估內拋出者,含 `evaluate` 與其後之 `meta`〔同一個 try〕;讀取拋出值之 `transient` 即拋錯 ⇒ 視為未帶,失敗列照舊記下,不使整批評估拋出或 worker 崩潰;兩處之 `isTransient` 須同寫法);②`explore` 之 error 節點 `notes.transient: true`(節點仍為 error,不占用);③`frontierOutcomesOf` 之該筆(限 error 狀態)另帶 `transient: true`;④`resolveFrontier` 對此類**只動 proposed 之列**:不計 `retries`、不動 `note`,另記 `transients`(次數)、`transientNote`(`r<輪> #<次數>:<摘要>`,**只留最近一次**,不隨次數增長)、`lastErrorAt`;回傳另帶 `transient`(**維持 proposed 之筆數**,與一般錯誤之 `retried` 同口徑;達 `maxTransient` 而封鎖者計入 `blocked`、不計入 `transient`),**無此類時不帶此鍵**(既有回傳逐字不變);⑤`cfg.frontier.maxTransient` → `resolveFrontier` 之 `opt.maxTransient`:以 wsemi `iseint(v, { use: 'count', min: 1 })` 判為正整數(數字或其數字字串;採**轉換後之值**,規格〈輸入參數之檢測機制〉K4)才設上限,`transients` 達上限 ⇒ `blocked`(計入回傳之 `blocked`);**給了而非預期 ⇒ 視為未給 = 不設上限**(K3),不自寫 `Number.isInteger` 類之判定;⑥`summary.nTransient`(`nError` 之語意不變,仍含此類)與報告「前緣結案」之「暫時性失敗(不計重試)N」皆**有才帶**;⑦未拋 `transient` 之領域,`resolveFrontier` 之回傳、`summary.json`、報告、前緣檔逐字不變。
- **盤點指令**:`git grep -n "transient" -- src`;站點全集(2026-11-16,皆「已套」,無「刻意不套」):`eval/runner.mjs`(同程序之失敗列)、`eval/worker.mjs`(子程序之失敗列)、`loop/explore.mjs`(error 節點 `notes`、`frontierOutcomesOf`、`finish` 之 `maxTransient` 傳入與 `nTransient`)、`loop/report.mjs`(前緣結案行)、`tree/store.mjs`(`resolveFrontier`);**刻意不套**:`runner.mjs` 之「worker 無結果」合成失敗列(無可讀之拋出值,不得因 worker 消失即推定暫時性)、`createContext` 失敗(評估器模組初始化,不在「評估拋出之值」之內;同程序模式使整次 `runJobs` 拋出,子程序模式 worker 退出 ⇒ 無結果)。新增另一種評估結果之產出路徑(第三種評估模式、重試包裝)時,須同輪補標記之傳遞。
- **測試**:`unit-frontierOutcome`、`unit-store`、`unit-frontierTransient`(FT01 ~ FT10、FT07b;變異見 `exp/experience.md` §27)。

### REC-11 欠額觸發生成:全域一份標記、持有者判活、早退仍計連續欠額

- **規則**:新區域額度填不滿 ⇒ 寫 `rounds/rNNN/GENERATION_REQUEST.md` 與全域標記 `policies/.gen_request.json`(全域只留一份,`policies` 鎖內);標記記 pid / 行程啟動時刻 / 輪夾;輪夾無 summary / DONE 且(持有者已死 ∨ 心跳停逾 `heartbeatStaleMs` ∨ 心跳行程與標記不符)⇒ 失效,欠額之輪接手;清除只刪「本輪所寫或計畫當下所見」之標記;他 session 已有有效標記(早退)時連續欠額仍以 `debtStreakOf` 計並更新標記之 debt / streak,達 `escalateRounds` ⇒ 報告升級;`debtAfterClaims`(opt-in)以認領後實得計欠額。
- **測試**:`unit-genRequest`、`unit-genStreak`、`unit-genEmbed`、`unit-debtClaims`、`unit-turning`(欠額 → 請求 → 清除)、`unit-resumeFix` RF18(輪內續跑時之推論:欠額之輪之持有者被殺後,接續前與接續中之暫停時 `markerStale` 皆判失效〔持有者 pid 已死〕,接續完成後標記之 pid 不變而判有效——標記不因續跑改寫,REC-24)。

### REC-12 runner:job 鍵比對、動態佇列、工作夾提交界線

- **規則**:job 鍵 = id + 規格 + 有效協定(續跑與讀回皆以鍵比對,舊列不污染);spawn 模式待辦依 `costOf` 由大到小入單一佇列,worker 以 mkdir 原子認領下一個,運行中每 `expandMs` 試取空槽加開(總數 ≤ 所求);worker 中途崩潰只失去進行中之 job;`keepDir: false` 時由 `commit()`(結果持久化後)才刪工作夾,刪前日誌歸檔,未提交者逾 `reclaimDays` 回收;`retryFailed` 開時續跑重算失敗列。
- **測試**:`unit-worker`、`unit-runnerQueue`、`unit-runnerCleanup`、`unit-runnerRetry`;worker 起程時隱藏視窗見 REC-20(`unit-runnerSpawnHide`)。

### REC-13 寫域守門(預寫沙箱之防誤寫)

- **規則**:環境變數 `RSI_WRITE_ROOT`(一或多根,以 `path.delimiter` 分隔)有值 ⇒ jsonl 原語與引擎之輪夾 / 報告 / 請求 / 升版 / init 之寫入於根外拋 `ERSI_WRITE_ROOT`(`..` 穿越、同前綴兄弟夾、junction 指出根外皆擋);未設 ⇒ 不檢;槽位 / 鎖之 owner 與 job 暫存不守。領域端直呼 `fs` 之寫者不經本守門,宜先呼叫 `assertWriteRoot`。根內判定(嚴格版:根本身不算)依 REC-22。實體位置之判定用 wsemi `isPathInside` 之 `real` 模式(2026-12-20;跟進連結、dev / ino 身分比對):**實體位置讀不到(懸空之符號連結或 junction、權限等 ⇒ wsemi 拋錯)⇒ 不可寫**,指回根內之懸空連結亦然;某根讀不到只使該根不符,多根時他根照常判定。寫入會經懸空連結建立於他處,故不得放行(不以「最近之既存上層」代替)。
- **測試**:`unit-writeRoot`(懸空 junction / 符號連結:WR10、WR11)。

### REC-14 命令列統一解析器

- **規則**:凡經 `parseCli` 之 CLI:型別 / 範圍驗證、逐模式可用旗標、位置參數預設拒絕、`--help` 印用法 exit 0、錯誤 stderr 一行 + exit 2 且**未做任何事**;`--args-file <json>` 為通用參數(與命令列同鍵 ⇒ 拒、未知鍵 ⇒ 拒、值走同一驗證);`given` 回明給之鍵(命令列與 `--args-file` 皆算,預設值不算);呼叫端須在載入重模組、寫任何東西之前呼叫。
- **同一選項只可給一次**(2026-12-25):長名與短名混用、`--k=v`、開關、清單(多個值以逗號分隔)、另帶 `--args-file` 而命令列自身重複者皆同 ⇒ `--<名> 只可給一次`(不列值)。`--help` 重複仍印用法;未知參數之訊息優先;`--args-file` 本身重複、檔內之鍵與命令列同鍵者沿用各自之訊息。why:解析器只取最後一次,先前所給者無聲失效(`--set a=1 --set b=2` 只寫入 `b`)。
- **訊息不回顯給入值**(2026-12-24;全套件適用):錯誤訊息只寫規則、允許集合、由程式定義之名(選項名、鍵名)、位置與個數;給入之值與 JSON 解析之原訊息皆不列(可能為密語、路徑或資料)。**設定物件之未知鍵名可列**(跨套件規格 V20;如 `createRsi` 之 cfg、領域物件、`releaseFrontier` 之 `patch`);**命令列之未知引數、`--args-file` 之鍵、模式名與檔案內容不列**。結構化欄位(如 `rejected[].id`)不在此限。
- **多值輸入之訊息附位置或個數**(2026-12-24):未知參數「第 N 個引數為未知參數(可用:…)」(選項與其值各算一個、由 1 起,依使用者所給之順序,`--args-file` 與其路徑亦計入);`--set` 之格式錯、重複鍵與 `__proto__`「--set 之第 N 組…」(k=v 之序);`--args-file`「有 N 個未知之鍵(可用:…)」。
- **命令列所指之檔或節點不存在 = 參數錯**(2026-12-24):`cli.mjs` 之 `--config` 之檔(`import()` 之前先查)、`--mode evidence` 之 `--node` ⇒ stderr 一行、離開碼 2,不列給入值與路徑;設定檔存在而其內容拋錯者照拋。
  - **刻意保留**(為本套件自己之紀錄、或已核對為既有者):`tree/store.mjs` 之 `patch` 允許鍵清單、前緣之認領狀態(`status`、`claimBy`);`search/governance.mjs` 中已核對存在之提案編號;`eval/worker.mjs` 之工作者日誌內之模組路徑;`eval/runner.mjs` 之「worker 無結果(… log …)」;含節點 id 或檔案路徑之狀態訊息(如 `readJsonl` 之「<檔> 第 N 列非 JSON」、寫域守門);`parseArgs` 之「值錯」訊息(只含已定義之選項名)。
- **進入點判定**:一律經 `isMainModule`(比對是否同一實際檔案,wsemi `fsIsSameFile`;經目錄連結或符號連結執行亦為 true;判不出〔含非字串且非 URL 物件者〕⇒ false 不拋),不比對路徑文字。
- **命令列進入檔自成一檔**(2026-12-25):`cli.mjs`、`core/slotsCli.mjs`、`eval/worker.mjs` 只供以 node 執行,不得被其他原始碼匯入;函式庫模組內不放以 `isMainModule` 判斷是否執行之命令列區塊。why:打包成單檔後 `import.meta.url` 即產物本身 ⇒ 執行產物時誤起該命令列(原 `core/slots.mjs` 尾段)。`isMainModule` 供使用端之 CLI 用。
- **盤點指令**:`git grep -nE "收到" -- src`(應只剩 `core/cli.mjs` 位置參數之個數、`tree/store.mjs` 之 `releaseFrontier` 之「patch 只收 …(收到 <鍵名>)」〔設定物件之鍵名,可列〕與註解);`git grep -nE "import\.meta\.url|argv\[1\]" -- src`(進入點判定只在 `core/cli.mjs`;`index`、`runner` 之命中為取套件內檔案之位置,`core/slotsCli.mjs` 之命中為註解);`git grep --untracked -nE "isMainModule\(" -- src`(只剩 `core/cli.mjs` 之 JSDoc 範例)。
- **測試**:`unit-cli`、`unit-cliArgsFile`(AF05 ~ AF11)、`unit-cliGiven`(CG04 ~ CG06 重複之選項)、`unit-package`(聚合入口之靜態匯入圖內無命令列)、`unit-slots`、`unit-slotsAtomic`(槽位命令列)。

### REC-15 臂目錄:資料注入、組裝期拋錯、無目錄時逐字不變

- **規則**:臂 = 探索之「可選方向」;目錄為資料(JSON 可),由 `createRsi({ arms: { catalog, defaults, use, known } })` 注入;條目鍵 `ARM_KEYS` 之外 ⇒ 拋錯;目錄不合 / `cfg.arms` 之形不合 / `use` 被拒 ⇒ **組裝期拋錯**;`pick` 拒封鎖、不可選、`requireReopenFor` 之狀態未附重啟理由、衝突、依賴缺;選臂被拒 ⇒ `explore` 於取輪號前拋 `RSI_ARMS_REJECTED`(不開輪、不寫檔);無目錄時行為與計畫 / 節點之 `origin` 與無此功能前逐字同。
- **訊息不回顯給入值**(2026-12-24;通則見 REC-14):目錄、擴充與選臂之錯誤以位置(`arms[<i>]`、`layers[<i>]`、`requires[<n>]`、「第 N 個」)與允許集合指出,不列給入之 id、狀態、層、落成名、算子名;已存在於目錄之臂(id 已驗)可列其 id。選臂被拒之文字集中於 `rejectedTextOf`(`explore` 與組裝期共用)。
- **測試**:`unit-arms`(玩具目錄 `test/tools/toyArms.mjs`;AR08 ~ AR12)、`unit-governance`(GV23)。

### REC-16 公開面:兩入口、聚合入口、匯出名快照

- **規則**:對外入口只有 `src/index.mjs`(引擎 API)與 `src/protocol.mjs`(協定件:jsonl〔含附寫一列之 `appendLine`,2026-12-24;`dropTornTail` 只供持鎖者,不匯出〕、鎖、槽位、持有者列、規格雜湊與節點 id 公式、輪夾之名、鉤子失敗之結果形、寫域守門;另暫附 cli 統一解析器);`protocol.mjs` 只有轉匯出列、無副作用、不載引擎 index;聚合入口 `src/WRecursi.mjs` = index 之全部具名匯出 + `protocol` 一組(同實例),不放邏輯;`main` 指 `dist/w-recursi.umd.js`(來源為聚合入口)。
- **測試**:`unit-protocol`(PR01 ~ PR05;dist 存在時另核其鍵集合與型別)。

### REC-17 提案與展開之產生端守門(領域鉤子)

- **規則**:`childBlock`(展開前過濾,**以規格為單位**:視圖內任一父之路徑擋下某子規格,經他父亦不出)、`transferBlock` 與 `proposalBlock`(轉折點提案之產生端守門,於 `normSpec` / 占用 / `validateSpec` 之後呼叫;擋下者入 `blocked`、不入去重集)、`excludeArm`(生成端之臂排除,於 `validateSpec` 與 `gates.pre` 之後);鉤子未給 ⇒ 行為逐字不變;鉤子拋錯 ⇒ 視同不擋(`proposalBlock` 同 `transferBlock` 為拋出)。
- **測試**:`unit-childBlock`、`unit-proposalBlock`、`unit-excludeArm`、`unit-turning`。

### REC-18 發布面、依賴與去識別(本套件為公開庫)

- **規則**:`package.json` 不設 `exports` / `files` / `type`,`main` 指 dist UMD,scripts 只有 `test` 與 `deploy`;不提供 `.npmignore`(npm 包＝git 版控內容,`sgud/`、`test/`〔含 `test/tools/`〕、`docs/` 隨包,`CLAUDE*.md` 由 `.gitignore` 排除);依賴只宣告 `wsemi`(`lodash-es` 由其依賴帶入,`src/` 一律 `lodash-es/<函數>.js` 單函數路徑,不整包匯入;`src/` 之 wsemi 只引用六個單檔實作(2026-12-07 由三個增為六個,REC-23):觀察回調 `wsemi/src/getTrace.mjs`〔2026-11-14〕、`cfg.frontier.maxTransient` 之正整數判定 `wsemi/src/iseint.mjs`〔2026-11-16,規格〈輸入參數之檢測機制〉不自寫等價判定;其相依 `isenum` / `_numRange` / `_numOpt` / `_const` 皆無裸 import〕,與路徑內判定 `wsemi/src/isPathInside.mjs`〔2026-11-30,REC-22;`core/writeRoot.mjs` 與 `cli.mjs` 引用;其相依不匯入 node 內建模組〕,與 2026-12-07 新增之 `wsemi/src/isPidAlive.mjs`〔`core/proc.mjs` 之行程存活判定;其相依僅 `iseint` 與 `_execKillKit`,後者無 import〕、`wsemi/src/isenum.mjs`〔有效數字判定,`iseint` 之相依,本已在圖內〕、`wsemi/src/isPlainObj.mjs`〔`core/cli.mjs` 之 `--args-file` 內容判定〕,六者打包進 dist;2026-12-19 增為十個(REC-25):`wsemi/src/isestr.mjs`〔非空字串之判定;已為圖內相依〕、`wsemi/src/fsDeleteFolderSafe.mjs`〔runner 之刪夾,收斂自寫之重試迴圈〕,及 2026-12-20 之 `wsemi/src/isFileName.mjs`〔`core/optNum.strictChildPath` 之單一檔名片段判定〕;2026-12-20 再增 `wsemi/src/getOptReader.mjs`〔`core/optNum.readerOf`:時機鍵與其節之嚴格讀取,取代自寫之 `strictNumOr` / `strictObjOr`〕、`wsemi/src/isstr.mjs`、`wsemi/src/isfun.mjs`〔`typeof` 之字串 / 函式判定〕;2026-12-24 增 `wsemi/src/fsIsSameFile.mjs`〔`core/cli.mjs` 之進入點判定〕、`wsemi/src/fsReadJson.mjs`〔同檔之 `--args-file` 讀取,略過檔首之 BOM〕、`wsemi/src/fsIsFile.mjs`〔`cli.mjs` 之 `--config` 之檔之有無〕;2026-12-25 增六個(共二十四個):`wsemi/src/strOneline.mjs`、`mdTable.mjs`、`mdQuote.mjs`、`mdGetSections.mjs`〔REC-27〕、`fsAppendLine.mjs`、`chkFsResult.mjs`〔`core/jsonl.mjs` 之 `appendLine`,REC-02〕,所需之 wsemi 為 1.9.127 以上、執行環境為 Node.js 24 以上(README〈Installation〉載明,`package.json` 不設 `engines`);引用集合以 `unit-package` ② 為準——`toolg/gDistRollup.mjs` 之 external 自 2026-12-19 由 `src/` 之 import 推導、不手列,註解不再記 import 圖檔數;2026-12-12 增為八個(REC-24):`wsemi/src/genID.mjs`〔續跑之 job tag 與加派請求檔名之亂碼;不自寫 `Math.random`〕、`wsemi/src/execProcessList.mjs`〔認領與心跳之 pid 重用判定;其相依僅 `child_process`、`fs` 與 `lodash-es/get.js`,不增 `src/` 之 node 內建模組〕;歷史紀錄:2026-12-07 於 wsemi 1.9.104 之 import 圖共 338 檔〔本套件 30、`node_modules` 308〕,node 內建模組 7 個,皆出自本套件);node 內建模組在 `src/` 一律無前綴,且與 `toolg/gDistRollup.mjs` 之 external / globals 一致;`src/` 每個匯出皆有 JSDoc(說明、`@param`、`@returns`、`@example`),範例實跑;**發布內容(程式、測試、`sgud/`、README、註解)不得出現宿主專案之路徑、檔名、內部輪號、工單編號與業務領域字樣**,需求出處只寫「使用端」與 Gitea 編號。
- **盤點指令**:不手寫式,以守門測試為準——判準與具名例外見 `test/unit-package.test.mjs` 之 `HOST_PATTERNS` / `HOST_EXCEPTIONS`;`git grep -nE "from 'lodash-es'" -- src` 應無輸出。
- **測試**:`unit-package`(①發布面 ②依賴與按需引入 ③打包清單 ④g.mjs 與 README ⑤JSDoc 覆蓋與範例實跑 ⑥去識別)。

### REC-19 深層路徑穩定

- **規則**:`src/` 下全部 36 檔(`index.mjs`、`protocol.mjs`、`WRecursi.mjs`、`cli.mjs`、`core/{canonical,cli,domainContract,hookResult,jsonl,lock,optNum〔2026-12-19,REC-25〕,paths,proc,slots,slotsCli〔2026-12-25,REC-14〕,writeRoot}.mjs`、`tree/{alias,node,store,view}.mjs`、`search/{arms,governance,operators,policyV0,turning}.mjs`(`governance` 2026-11-14 新增)、`loop/{auto,explore,generation,policyDev,report,resume,status}.mjs`(`resume` 2026-12-12 新增,REC-24)、`sim/{dream,replay}.mjs`、`eval/{runner,worker}.mjs`)與 `test/tools/{toy,toyArms}.mjs` 之路徑不得改名、搬動(使用端以路徑深層匯入;另有大量封存腳本經轉發檔引用)。
- **盤點指令**:`git ls-files src test/tools`(或尚未提交時 `ls -R src test/tools`)與本條清單逐一比對。
- **測試**:`unit-package`(深層路徑案;另核 `src/` 之每一檔皆在清單內)。

### REC-20 起子行程一律 `windowsHide: true`

- **規則**:`src/`、`test/`、`toolg/` 內每一處起子行程之呼叫(`spawn`、`spawnSync`、`exec`、`execSync`、`execFile`、`execFileSync`、`fork`,含 `cp.` / `child_process.` 前綴寫法)之選項物件皆含 `windowsHide: true`,不論呼叫端是否有主控台、子行程是否再起孫行程。why:Windows 上由無主控台之行程(detached、排程、常駐服務)起子行程時,未設者每個各開一個終端機視窗(使用端 Gitea #127:`runJobs` 子程序模式每個 worker 各跳一個;本套件之跟跑測試由背景行程執行,同理)。非 Windows 平台此選項無作用,不設平台分支。新增起子行程之呼叫時同輪補上,不留待後。
- **盤點指令**:`git grep -nP --untracked "(?<![.\w$])(spawn|spawnSync|exec|execSync|execFile|execFileSync|fork)\s*\(|\b(cp|child_process|childProcess)\.(spawn|spawnSync|exec|execSync|execFile|execFileSync|fork)\s*\(" -- src test toolg`(站點全集;前有 `.` 者如 `RegExp.exec` 不算;`test/unit-runnerSpawnHide.test.mjs` 自檢字串內之範例不算),逐筆核對選項含 `windowsHide: true`;對照 `git grep -n --untracked windowsHide -- src test toolg`。
- **站點全集(2026-11-14,Gitea #144 後)**:`src/eval/runner.mjs`(worker 起程,1 處);`test/` 內 20 處(`unit-arms`、`unit-atomic`×2、`unit-cli`×3、`unit-concurrency`、`unit-dreamGate`、`unit-governance`×2〔GV11、GV15〕、`unit-lock`、`unit-package`×2〔`execSync`、`execFileSync`〕、`unit-slots`、`unit-slotsAtomic`×2、`unit-store`、`unit-writeRoot`、`tools/jsdocExamples`、`tools/childEvents`〔事件同步之起子程序輔助,`unit-lock` 與 `unit-governance` 共用〕);`toolg/` 0 處。判準:21 處皆「已套」,無「刻意不套」。
- **刻意不改**:`dist/`、`docs/` 為產製物(含 runner 之編譯後副本),隨發布流程重產,不手改。
- **測試**:`unit-runnerSpawnHide`(①行為:以 `syncBuiltinESMExports` 換掉 `child_process.spawn` 記下 `runJobs` 子程序模式實際傳入之選項,每個 worker 皆 `windowsHide === true`;②盤點器自檢;③`src/` 盤點 ④`test/`、`toolg/` 盤點)。

### REC-21 治理:提案帳、主控審定、臂目錄以擴充演進、起跑之把關(2026-11-14,使用端 Gitea #138)

- **規則**:代理之分工為三層 —— 節點層(評估器)、做夢層(`hooks.afterRound`)、主控層(`rsi.governance`)。任一層以 `propose` 提案(`PROPOSAL_KINDS`:`new` / `layer` / `revise` / `retire` / `note`;形不合者不入帳、同鍵之待審者不另立),主控以 `decide` 審定(通過或不採皆須附理由;已審定者不得再審)。通過之詞彙變更寫入狀態根之 `governance/extensions.json`;**生效之目錄 = `cfg.arms.catalog`(基底)+ 該擴充**(`applyArmExtensions`,純函式、不改入參;組裝時套用,`rsi.reloadArms()` 於同程序重載)。寫入前先試建目錄(結構檢查),不合 ⇒ 提案帳與擴充檔皆不變。以下為「資料、中斷與他實例不得使狀態根無法使用、靜默遺失或以過期之目錄開輪」:①提案帳 / 擴充檔存在而損壞(提案帳逐列核對 `seq` ≥ 最大編號、`id` 唯一合式、`kind` / `status` 在值域、已審定附 `decision`)⇒ 拋錯(不當成空帳或無擴充;status 與報告則列一行不中斷);②**審定之提交點 = 擴充檔之原子寫**,其後寫提案帳(失敗 ⇒ `RSI_GOVERNANCE_PARTIAL`)、重載、重產 md(後兩者失敗只回錯誤字串);前次中斷而擴充檔已有本提案之項 ⇒ 重審之通過只補記(不重寫、不搬動該項),改判不採 ⇒ `RSI_GOVERNANCE_COMMITTED`;③擴充所加之臂、修訂了 `realize` 之臂之落成名未登錄 ⇒ 組裝不拋錯、該臂不可選並列入 `rsi.arms.warnings`(`lenientIdsOf` → `makeArms` / `validateCatalog` 之 `lenient`),基底之臂(含只改其他欄之修訂)仍嚴格;④修訂之 patch 有不可改(`id` / `n` / `origin`)或未知之欄 ⇒ 拒;⑤試建目錄另核對 `cfg.arms.use`(預設選臂被停用或變不可選 ⇒ 審定被拒;組裝與 `reloadArms` 共用同一核對);⑥`explore` 起跑時與取輪號前各 `rsi.syncArms()` 一次:擴充檔自上次組裝 / 重載後有變 ⇒ 重載並重驗選臂(他實例之審定立即生效;損壞即拋不開輪);⑦把關開啟時,再比對、終檢與取輪號於 `governance` 鎖內(與 `propose` / `decide` 線性化),終檢先於建輪夾;⑧新臂之 `name` 配號於鎖內;⑨擴充項之 `origin` 記完整審定(含 `why`),中斷後之補記以之為原決定,另給不同內容 ⇒ `RSI_GOVERNANCE_COMMITTED`;⑩提案帳之已審定列須有 `decision.at` / `by` / `why`,編號達安全整數上限即拒;擴充之深層結構不合於 `extensions()` 即拋(status / 報告 / 生效目錄一致)。(2026-11-14,使用端 Gitea #144)⑪**審定通過者,下一次組裝不得因該審定而拋錯,含「由生效目錄之可選臂推導算子」之領域**:`lenientIdsOf` = add 之臂 ∪ retire 之臂 ∪ patch 含 `realize` / `selectable` / `status`(含 `null`)之 revise 之臂;lenient 且本就不可選之臂之未登錄落成名不報錯、不警告,可選者警告並不可選;**寬鬆之名**(lenient 之臂於基底、擴充項與套用後之目錄內之落成名;`lenientNamesOf` + validateCatalog 自取)亦同此處置,不論引用之臂是否被觸及(共用落成名之他臂;外審 terra 中途所提、主責實測確認,GV17);試建與組裝為同一檢查(`makeArms(基底 + 擴充, lenientIdsOf)` + `cfg.arms.use`)、以本程序之登錄表——依目錄之其他欄決定登錄之領域不在保證內;⑫修訂之 patch:值為 `null` = 刪除該鍵,必填欄(`title` / `status` / `realize`,有層表時 `layer`)給 `null` ⇒ 拒,刪後之目錄仍須合格;`undefined` 之鍵視同未給;寫入擴充檔之項須為純資料(JSON 往返不變);⑬`new` / `revise` 之 `realize` 字串欄內之 `{id}` 代換為該臂之 id(`name` 配號者為鎖內配出之 id);⑭(外審 Argon)`cfg.arms.use` 之臂若被本次審定觸及(lenient)或其落成名為本次之寬鬆之名 ⇒ 拒(試建之登錄表不能代表下一次組裝;收嚴);`decide` 之新臂與 `applyArmExtensions` 之 add / revise 之 `undefined` 之鍵視同未給;中斷後之補記沿用已生效之 id(不重新配號,其後之審定不影響補記);`nextArmId` 不配出目錄內既有之 id。死鎖回收之競態已於 REC-01 修正(第 456 項)。停用之臂留在目錄(`blocked`、`blockedBy` 以「停用(治理)」起首、不可選);臂之 `origin` 記出處。`cfg.governance.requireReview = true` 時,逾 `maxPendingRounds` 輪未審之提案(類別 ∈ `gateKinds`)使 `explore` 於取輪號前拋 `RSI_GOVERNANCE_PENDING`(不開輪、不寫檔;乾跑與 `opt.ackPending` 不擋)。`cfg.governance` 之未知鍵 / 型別不符 ⇒ **組裝期拋錯**(`undefined` / `null` 取預設)。**未用治理者(無提案帳、無擴充檔、`requireReview` 未設)之目錄(基底之同一物件)、計畫、報告、`status` 與狀態根佈局逐字同改前**(`governance/` 夾於首次寫入時才建)。寫入皆於 `governance` 鎖內。
- **why**:再廣之目錄也是限制;原引擎之目錄為組裝期注入之靜態資料,下層發現之新機制只能掛在範圍很寬之臂之下(目錄之「已試 / 未試」因此失真),也無處提出「某臂有問題」;而「下層提、主控審、審過才續跑」若只靠呼叫端自律,漏審時迴圈照跑。
- **盤點指令**:`git grep -n "rsi\.arms\b" -- src`(引擎各處一律經 `rsi.arms` 取用,不留組裝期之舊參照;`index.mjs` 內除組裝期之 `cfg.arms.use` 預驗一處外不得以區域變數 `arms` 取用);`git grep -nE "writeJson\(paths\.gov|writeFileAtomic\(paths\.gov" -- src`(治理之寫入站點皆在 `makeGovernance` 之 `withLock` 內)。
- **刻意之取捨(主責判斷)**:停用沿用 `blocked`(不另立 `retired` 狀態);`note` 類留在引擎(主控單一收件匣),預設不計入把關;把關預設關閉;生成請求之底稿不加治理之提示(領域可經 `domain.generationText` 加);README §4 標題列不加 `governance`(標題本非全鍵清單,改標題會變錨點)。
- **測試**:`unit-governance`(GV01 ~ GV20;GV13 ~ GV17 為 #144 之 ⑪ ~ ⑬,GV16 為兩程序事件同步之同時審定,GV17 為共用落成名,GV18 ~ GV20 為 ⑭);匯出名快照 `unit-protocol`(含 `lenientIdsOf`、`lenientNamesOf`);未用者逐字不變另由既有之 `unit-arms`、`unit-explore`、`unit-auto`、`unit-genRequest`、`unit-genEmbed`(含快照)守,改動時另以改前改後對拍(同一玩具領域跑 auto / explore / 乾跑 / status,狀態根全部檔與輸出遮蔽時間後比對)佐證。

### REC-22 「路徑是否在某夾內」之判定(2026-11-30,排程第 737 項)

- **規則**:不得以字串前綴(相對路徑之 `startsWith('..')`、或「根 + `path.sep`」)自寫路徑內判定;用 wsemi `isPathInside`(嚴格版:基準夾本身為外;兩路徑之根不同者一律外;版本須 ≥ 1.9.88),**一律帶 `{ path }`**(未給時以 `process.getBuiltinModule` 取 `path`,較舊之 Node 取不到而一律回 `false`:准寫清單變全拒、拒收清單變全放)。
- **兩處之形(2026-11-30)**:①寫域守門 `core/writeRoot.mjs`(嚴格版):字面 `under = (p, root) => isPathInside(root, p, { path })` 與實體 `underReal = isPathInside(root, p, { path, fs, real: true })`(拋錯 ⇒ false;2026-12-20 取代自寫之 `realOf`)兩道皆判。其拒收含:根本身(含檔案系統根)、含 NUL、根下某段為磁碟代號形且其下尚有段(實體判定另拒末段為磁碟代號形者)、伺服器名為磁碟代號形之 UNC、根解析後恰為裝置命名空間前綴(雙反斜線 + `.` + 反斜線)時之其下目標、實體位置讀不到者。②`cli.mjs` 之 `--out` 守門(拒收清單;夾本身亦算在內):字面判定 `rel = path.relative(d, p)`,`rel === '' || (!path.isAbsolute(rel) && isPathInside(d, path.join(d, rel), { path }))`——接回 `d` 再判,使 `path.relative` 視同本機路徑之寫法(伺服器名為磁碟代號形之 UNC)仍拒收;逕寫 `isPathInside(d, p)` 會放行之。含 NUL 之路徑字面判定先代換為佔位字元(指向夾內者仍以守門之訊息拒);字面判定未命中者再以 `isPathInside(gov, probe, { path, fs, real: true, includeSelf: true })` 判實體位置(`probe` = 含 NUL 段以前之部分),拋錯(讀不到)⇒ 以固定訊息拒收。
- **寫入使用者所給路徑之模式一律同守(2026-11-30)**:`cli.mjs` 凡把檔寫到命令列所給路徑之模式(現為 `arms`、`proposals` 之 `--out`),皆不得指向狀態根之 `governance` 夾(含該夾本身):拒收 exit 2、固定訊息;守門只寫一處(以解析後之 `outFp` 判),且**先於任何寫入**(含 `rsi.init()` 之狀態根初始化)——`die` 之訊息承諾「未執行任何動作」。新增寫入使用者所給路徑之旗標或模式時,同輪納入此守門與表列案。其餘旗標(`--node`、`--ids`、`--id`)為識別碼,不是寫入路徑。
- **盤點指令**:`git grep -nE "startsWith\(|path\.relative\(|isAbsolute\(|isPathInside" -- src`;站點全集(2026-11-30):`cli.mjs` 之 `--out` 守門(已套)、`core/writeRoot.mjs` 之 `under` / `underReal`(已套)、`sim/dream.mjs` 之 `path.relative`(只組錯誤訊息,非判定);其餘 `startsWith` 為旗標、檔名或字串之前綴,非路徑內判定。寫入使用者所給路徑之站點:`git grep -nE "writeFileAtomic\(|writeFileSync\(|V\.out" -- src/cli.mjs`(寫入處須只用經守門之 `outFp`)。
- **測試**:`unit-governance` GV21(`proposals --out` 表列案:夾本身、子項〔含以 `..` 起首之名〕、`..`、`../x`、同前綴兄弟、絕對路徑在外、Windows 大小寫與另一磁碟、相對路徑、含 NUL、經連結、未設寫域守門時之提案帳正本與擴充檔)、GV22(`arms --out` 同一表列案,加未給臂目錄、全新狀態根被拒不初始化 / 放行照常);`unit-writeRoot` WR07(根內判定之表列案)、WR08(邊界輸入)、WR09(取不到 `process.getBuiltinModule` 時兩守門判定相同)、WR03、WR04;`--out` 之 UNC 磁碟代號形列在 GV21、GV22(只以字面判定即拒,不觸及該 UNC);實體位置讀不到之拒收:`unit-writeRoot` WR10 / WR11、GV21 / GV22 之懸空 junction / 符號連結列;依賴集合 `unit-package` ②。

### REC-23 數值與時限輸入一律先判為有效數字,行程存活判定用 wsemi `isPidAlive`(2026-12-07,排程第 951 項⑤)

- **規則**:凡把使用者、設定或命令列給的值當數字用(時限、間隔、天數、毫秒、整數旗標、行程號)者,不得以 `Number(x)`、`parseInt`、`Number.isFinite(Number(x))` 或 `x > 0` 之寫法直接收(它們把 `''`、`false`、`null`、`[]`、`'0x10'`、`true`、`Infinity` 轉成 0、1 或放行);改用 wsemi `isenum`(有效數字:有限數,或十進位數字字串;拒 `''`、布林、`Infinity`、`'0x10'`、包裝物件、BigInt、下溢),整數另用 `iseint`(安全整數),並**用轉換後之數字**(規格〈輸入參數之檢測機制〉K3、K4、K6、K7、N2)。無效時之處置各依鍵之既有契約,不另創:選配鍵 ⇒ 視為未給(預設值);硬性時限(`deadlineAt`)⇒ 拋錯(訊息不回顯所給之值,K9);命令列旗標 ⇒ 拋 `CliError`(沿用各型別既有之「(收到 <值>)」附註:值為操作者當場鍵入、非機密,各型別一致;是否改為不回顯〔K9〕為待裁示,見狀態之已知缺口)。行程是否存活一律 `wsemi/src/isPidAlive.mjs`(`core/proc.mjs` 之 `pidAlive` 為其薄包裝,公開匯出名不變):無效 pid 回 `false` 且不探測,ESRCH 為已死,其餘錯誤(含 EPERM)為存活。
- **站點全集與處置(2026-12-07,自 `src/` 盤點)**:

| 站點 | 原寫法(缺陷) | 現況 |
|---|---|---|
| `core/cli.mjs` 之 `int` | 以正規式後 `Number()`,超出安全整數者被收下為捨入後之數 | `iseint`:超出 ±9007199254740991 ⇒ 拒(exit 2) |
| `core/cli.mjs` 之 `num` | `Number.isFinite(Number(raw))`,`0x10`、`0b11`、`0o7`、下溢被收 | `isenum` |
| `core/cli.mjs` 之 `--args-file` | 內容非物件(陣列、`null`)時以鍵走訪靜默通過 | `isPlainObj` 否 ⇒ 拋 `CliError` |
| `loop/auto.mjs` 之 `deadlineAt` | `Number()`:`''`、`false` ⇒ 0、`true` ⇒ 1,判為已逾時而略過做夢 | 給了而非有效數字 ⇒ 探索前拋錯(硬性時限,維持原有之拋錯通道);`undefined` / `null` 視為未給(同改前);有效數字而超出 `Date` 之表示範圍(`-1e20`)⇒ 略過紀錄之 `deadlineAt` 為 `null`,不於探索後拋 `RangeError`(外審所指之既有缺陷) |
| `loop/auto.mjs` 之 `cfg.dream.minIntervalMs` | `Infinity`、`true` 被收 | 無效 ⇒ 0(僅正值才經同批互斥與間隔判定;0 與負數等價於每輪做夢) |
| `loop/generation.mjs` 之心跳 `ms` | `Math.max(1000, Number(ms))`:`Infinity`、逾 2147483647 者交給 `setInterval` 使其每毫秒觸發 | `{ use: 'timer', gt: 0 }`,無效 ⇒ 預設 60000,下限 1000 不變 |
| `eval/runner.mjs` 之 `reclaimDays` | `true` ⇒ 1 天、`null`、`''`、`'abc'` ⇒ 不回收 | `isenum`,無效 ⇒ 預設 7 天;`0`、負數 ⇒ 不回收(文件化) |
| `core/jsonl.mjs` 之 `retryMs` | 數字字串被忽略 | `isenum({ use: 'nonnegative' })` |
| `core/proc.mjs` 之 `pidAlive` | 自寫 `process.kill(pid, 0)`:負數、十六進位字串等照樣探測;僅 EPERM 視為存活 | `isPidAlive` |

  刻意不動:`writeFileAtomic` 之有界重試(事件名、錯誤碼 `ERSI_ATOMIC_RENAME` 與時限語意與 wsemi 之原子寫不同)、`readJsonl` / `readJson` 與 `--args-file` 之 `JSON.parse`(保留失敗型式與解析位置)、`--set k=v` 之值正則(刻意只收一般十進位)、`writeRoot` 之 `typeof` 判定、`canonical` 之正規化 JSON 與雜湊(凍結契約)、`domainContract` 之型別名、`sleepSync`(僅本套件內重複)、`new Date().toISOString()`(檔案格式契約)、領域分數之 `isNumber`(是否可為 NaN 屬領域);鎖與槽位之目錄鎖不屬本規則(另案)。
- **盤點指令**:`git grep -nE "Number\(|parseInt\(|parseFloat\(|isFinite\(" -- src`(逐筆核對:輸入來源為使用者或設定者須先經 `isenum` / `iseint`;內部計算結果、時間差、索引、已驗之值不在此限);`git grep -nE "process\.kill\(" -- src`(只應出現在 `core/proc.mjs`〔經 wsemi〕、`core/lock.mjs`、`core/slots.mjs` 之發信號處,不得再有自寫之存活判定)。
- **測試**:`unit-numInput`(NI01 ~ NI10:命令列 `int` / `num`、`--args-file` 內容、`pidAlive` 之語意〔直接呼叫;各呼叫站點之行為由 `unit-lock`、`unit-slots` 等既有測試覆蓋〕、`deadlineAt`〔含超出 `Date` 範圍之 NI05y 與略過紀錄字樣之 NI05z〕、心跳之 `setInterval` 延遲、`reclaimDays`〔含預設 7 日之邊界夾〕、`minIntervalMs`〔含他方持有互斥租約時僅正值被擋〕、`retryMs`〔NI09c 以假單調時鐘量嘗試次數〕,每項皆含合法值之行為不變對照;共 40 案);依賴集合 `unit-package` ②(wsemi 單檔六個)。

### REC-24 輪內續跑與加派:寫入點之單一寫者、鎖與半檔(2026-12-12,使用端 Gitea #329 之修正輪)

- **規則**:輪內續跑與加派(`cfg.resume === true` 才啟用;未設 ⇒ `explore` 不經 `src/loop/resume.mjs` 之任何寫入,計畫、summary、job 工作夾名〔`${輪名}_${pid}`〕與改前逐字同)之邏輯集中於 `src/loop/resume.mjs`(`explore.mjs` 只經 `makeRoundResume` 之工作階段呼叫);乾跑與 `opt.resume === false` 不接續、不結案、不寫任何續跑之檔。新增之寫入點各須回答「誰是單一寫者、鎖在哪、讀者會不會讀到半檔」(鐵則 5),全集如下:

| 寫入點 | 寫者(單一寫者之依據) | 鎖 | 原語 / 半檔 |
|---|---|---|---|
| `rounds/rNNN/plan.json` 之 `resumable`(`{ v, tag, debt, genSeen, nTurning, genFp, nArms }`;`nArms` 2026-12-19:開輪時第一次計畫之 `{ expand, novelty, global }` 臂數,續跑輪不呼叫策略而由此供報告) | 開輪之 `explore`(輪夾為取號者獨有,REC-04);續跑只讀、不重寫 | 無(取號即獨占) | `writeJson`(原子) |
| `rounds/rNNN/nodes/<id>.json`(完成紀錄) | 該節點之認領者(`commitRecord`;`putNode` 之後才寫 ⇒ 有此檔 = 已完成且已入樹;完成標記最後寫) | 無(認領之 CAS 在樹鎖內,REC-05) | `writeJson`(原子) |
| `rounds/rNNN/resumed.json`(接續與結案之紀錄,陣列只增) | 接手者(`noteResumed`)或結案者(`abandonRoundsOf`);兩者之先後由樹鎖內之判定互斥:接手者於樹鎖內之 guard 起心跳並登記進行中,結案者於樹鎖內見心跳存活即略過;結案者先 ⇒ 接手者見 summary 即退 | **刻意不套 REC-01 之 `withLock`**:任一時刻只有一個寫者(上欄),讀 → 改 → 整檔重寫不會交錯;另加一把鎖會使結案者(已持樹鎖)多一層鎖序 | `writeJson`(原子);讀者 `readResumed` 嚴格讀(讀不到或非陣列 ⇒ 拋 `RSI_ROUND_UNREADABLE`,不以 `[]` 覆寫而失去歷史;接手與結案皆於任何寫入之前先驗,F17) |
| `rounds/rNNN/add/<名>.json`(加派之請求) | `addToRoundOf` 之呼叫者;檔名 = `Date.now()` 之 36 進位定寬 9 碼 + `_` + wsemi `genID(8)`,互不相撞 ⇒ 每檔一個寫者 | 無 | `writeJson`(原子;暫存檔以 `.` 起首、`.tmp` 結尾,`isAddReq` 略過) |
| `rounds/rNNN/add/<名>.result.json`(處理結果;`accepted` / `rejected` + `code` ∈ `ADD_CODES`) | 持有者之受理(`consume`,summary 之前)、持有者之輪末(`afterSummary` → `roundClosed`)、結案者(`roundAbandoned`,樹鎖內)、`addToRoundOf` 之寫後再查(見下列) | 無;`accepted` 只由持有者於 summary 之前寫;summary 之後之寫者只寫 `rejected` | `writeJson`(原子);**刻意不套**:`addToRoundOf` 之寫後再查(summary 已在 ⇒ 本請求可能錯過持有者之列舉)以 `fs.writeFileSync(…, { flag: 'wx' })` 寫 `roundClosed`——`wx` 保證不覆寫他方已寫之結果,原子改名做不到不覆寫;此檔只於 summary 之後出現,讀者(`acceptedAddsOf`)只讀開著之輪,窄窗內讀到半檔 ⇒ 拋 `RSI_ROUND_UNREADABLE`(不靜默當成空) |
| `rounds/rNNN/summary.json`(結案,帶 `abandoned`) | 結案者(`abandonRoundsOf`,樹鎖內重判心跳與認領皆已死) | 樹鎖 | `writeJson`(原子);鍵與一般 summary 同,另帶 `abandoned`;(2026-12-19)記結果之實際筆數與計數不同(其間到達之請求)時同一鎖內再寫一次以更正 `nAddRejected`;`nAddRejected` = **本次結案所記結果之筆數**——summary 已寫出後才到達、由 `addToRoundOf` 自記 `roundClosed` 並拋給呼叫者者不計入 |
| (2026-12-19)已結束輪之未處理加派補記 `roundClosed`(`closeLeftoverAdds`,`abandonRoundsOf` 掃到 summary 已在之輪) | 持樹鎖之新輪開啟者 | 樹鎖 | `closeAddsOf` 之 `writeJson`(原子);讀不到 ⇒ 警告一次而不擋開新輪 |

- **存活判定**(心跳與認領共用 `livenessOf`;`resumableRoundOf`、接手、結案同一函數 ⇒ F3):pid 存活而其現行程序之啟動時刻晚於紀錄之時刻(心跳之 `beatAt`、認領之 `at`)逾 60 秒 ⇒ pid 被重用(含重開機)⇒ 不存活;啟動時刻以 wsemi `execProcessList`(`useSync: true`) 查(只在 pid 存活時查,每次判定最多一次);查詢失敗 ⇒ 視為存活(保守:不接手可能存活之輪);本程序之 pid 以「該輪是否在本程序進行中」判。未用 `os.uptime()`:`src/` 之 node 內建模組清單與 `toolg/gDistRollup.mjs` 之 external 綁定(REC-18),改 toolg 不在範圍。
- **結果碼與錯誤碼**:`ADD_CODES`(固定詞彙,`src/loop/resume.mjs` 匯出;固定說明 `ADD_CODE_TEXT`〔凍結物件,`ADD_CODES` 即其鍵〕;2026-12-19 起 `index.mjs` 亦具名匯出二者)= `badRequest`、`invalidSpec`、`preGate`、`armsRestricted`、`armsUnavailable`、`childBlock`、`occupied`、`inPlan`、`excludeArm`、`admitError`、`roundClosed`、`roundAbandoned`;拋錯碼 `RSI_RESUME_OFF`、`RSI_BAD_ARG`、`RSI_ROUND_CLOSED`、`RSI_ADD_REJECTED`(帶 `reason` ∈ `ADD_CODES`)、`RSI_ROUND_UNREADABLE`、`RSI_ROUND_MISMATCH`;訊息為固定字樣,不回顯輸入之值(規格 K9)。加派之閘門(預檢與受理共用 `addCheckOf`):`validateSpec` → `gates.pre` → 本輪之臂限制(自 `plan.json.useArms` 重建;所選臂已不在目錄 ⇒ `armsUnavailable`)→ `childBlock`(REC-17,拋錯不擋;父為 root 不問)→ 已在本輪(`plan.json.items` ∪ 已受理之加派;先於占用)→ 樹上未占用;受理另經 `excludeArm`。
- **盤點指令**:`git grep -nE --untracked "writeJson\(|fs\.writeFileSync\(" -- src/loop/resume.mjs`(站點全集 2026-12-12:`writeJson` 7 處〔`closeAddsOf`、`appendResumed`、`addToRoundOf` 之請求、結案之 summary 與其 `nAddRejected` 更正〔2026-12-19〕、`commitRecord`、`consume`〕+ `fs.writeFileSync` 1 處〔`addToRoundOf` 之 `wx`,刻意不套〕;`plan.json.resumable` 在 `explore.mjs` 之計畫寫入內);`git grep -nE --untracked "Math\.random|from 'os'" -- src/loop/resume.mjs`(應為 0);`git grep -nE "resumeOn|ss\.\w+\(" -- src/loop/explore.mjs`(續跑之呼叫須皆經工作階段,且 `resumeOn` 為 false 時不寫)。新增寫入點時同輪補本表與 `unit-resumeFix` RF19 之計數。
- **已知缺口(刻意不修,記於此)**:①結案之輪中,本程序或被重用之 pid 所持之 planned 認領,留待日後 `reclaimStale` 見 pid 已死才釋放;②`resumeClaims` 於 pid 存活時於樹鎖內查程序清單(Windows 約 1.5 秒);③結案時任一非末輪之開著之輪之 `plan.json` 損毀 ⇒ 拋(嚴格,不略過)。
- **末輪狀態之唯讀判定**(2026-12-19):`rsi.lastRound()`(`lastRoundOf`)與 `resumableRoundOf` 共用同一判定序 `lastStateOf` ⇒ 二者一致;`resumableRoundOf` 之語意不變。
- **測試**:`unit-resume`(RS01 ~ RS11,功能本體)、`unit-resumeFix`(RF38 ~ RF45 與 RF39b:2026-12-19 之續跑報告臂數與各欄取數、已結束輪之未處理加派(讀不到加派夾時警告)、`lastRound`、`ADD_CODE_TEXT`、`heartbeatStaleMs` 之無效值、`genSeen`;RF01 ~ RF19 與 RF02b:F1 ~ F7、Q1 ~ Q3、F9 ~ F11、F13 ~ F15、F17、結果碼全集、存活判定之邊界、spawn 之 tag 與 M085 未啟用逐字、REC-11 之推論、RF19 本條之站點計數;RF20 ~ RF27:外審所指之存活改法之補案——已受理而未跑之加派於續跑時併入、輪末到達之加派記 roundClosed、同毫秒加派之檔名、pid 重用之 60 秒寬限、非末輪心跳存活即不結案、結案前 resumed.json 讀不到即拋、接手時登記後拋錯之撤除、resumed.json 與 summary.resumed 同口徑;RF28 ~ RF37:變異存活之補案——暫停之回傳帶 reclaimed、接手時鎖內重判心跳、本程序 pid 之寬限含界、協定已改而重跑時不奪存活他程序之認領、resumed.json 之 skipped 只取 { id, why }、admitError 之 why 帶錯誤碼、peekResume 之 skipped 之 why、結案之 summary 之欠額與 ladderGe1、plan.json.resumable 之 nTurning / genFp、續跑之 items 帶 policy);修前紅以修正前之複本實跑(見該輪報告)。

### REC-25 設定鍵之無效值處置:選配數值鍵退回預設,決定刪除或回收時機之鍵與刪除、寫入目標從嚴(2026-12-19)

- **規則**:凡自 `cfg`、函式選項或單次覆寫讀入之**數值**設定,以 wsemi `getOptReader` 之讀取器讀該鍵:整數 `rd.int(鍵, 預設, iseint 之選項, 說明)`,非整數 `rd.num(鍵, 預設, isenum 之選項, 說明)`;函式內已有讀取器(`readerOf` 所回者)即沿用同一個。**檢測之值即使用之值**;無效(未給、`null`、`''`、`NaN`、`Infinity`、布林、`'0x10'`、超出值域)⇒ 該鍵之預設(可由呼叫端以選項覆寫者維持可覆寫)。不是設定鍵之純量(函式參數、預算鍵逐項)就地以 `iseint` 判定並取 `Number()`(`budgetOf`、`maxOfDir` 之 `dflt`、`compose` 之 `max`)。不自寫「判定 + 取預設」之包裝函式(wsemi 已有;2026-12-22 刪 `intOr` / `numOr`)。不得以 `||`(換掉有效之 0)、展開預設物件(明示 `undefined` 蓋掉預設)或 `get(o, k, 預設)`(只處理未給)代替。**下一條之時機鍵除外。**
  - 讀取器之語義(wsemi `getOptReader`):只讀**自有屬性**;設定物件非一般物件 ⇒ 各鍵皆視為未給;某鍵之存取器拋錯 ⇒ 一般鍵取預設(嚴格鍵拒);`-0` 讀為 `0`;`debug: true` 時無效值每鍵每行程印一次警告。
  - 使用端給之物件(槽位函式、`resolveFrontier`、`extractTurning`、`accept` 之 `opt`)直接用 `getOptReader('w-recursi', opt)`(非一般物件不拋,與時機鍵之入口不同);整個 `opt` 為 `null` 同未給(跨套件規格 V4),解構取值者寫 `opt ?? {}`。
- **決定刪除或回收時機之鍵從嚴**(規格〈輸入參數之檢測機制〉§11〈決定刪除時機之 opt 比照〉):其值決定何時刪除或回收資料(保留天數、逾時回收之毫秒數、心跳失效判定、標記逾期)者,一律經 `core/optNum.mjs` 之 `readerOf(物件, 名)` 回傳之讀取器的 `strictNum(鍵, 預設, 條件, 說明)`(wsemi `getOptReader` 之嚴格讀取;只讀自有屬性、存取器拋錯亦以本訊息拒):`null` / 未給 ⇒ 預設;**給了而無效 ⇒ 拋 `invalid <名>: must be a <valid / positive / non-negative> number`**(不回顯,先於任何寫入與刪除);`createRsi` 組裝期另以 `DELETE_TIMING_CFG` 列 `cfg` 之鍵為 fatal(`createRsi: invalid cfg.<節>.<鍵>: …`,先於建立狀態根)。判定「屬」之準則:值給錯時改用預設會使資料以較使用端所想為短之保留期被刪 / 被接手;只影響輪詢間隔、重試間隔、等待上限、顯示者不屬(仍依上一條)。
- **刪除與寫入目標從嚴**:決定刪什麼、寫到哪裡之參數(`reclaimJobDirs` 之 `opt` / `logDir` / `exclude`、spawn 模式之 `runJobs` `tag`)**給了而不合即拋錯,於任何寫入與刪除之前**。`opt` 為 `null` / 未給 = 全部預設。訊息採 `invalid <名>: must be <種類>`,不回顯所給之值(規格〈輸入參數之檢測機制〉V19、V20)。
- **決定寫入 / 刪除位置之路徑鍵從嚴**(同規格 §11〈寫入或刪除目標之路徑 opt〉;2026-12-19):一律經 `strictPathOr(v, def, name)`(`core/optNum.mjs`):`null` / 未給 ⇒ 預設;**給了而非「非空且不含 NUL 之字串」(`isPathStr` = wsemi `isestr` 且無 `\0`)⇒ 拋 `invalid <名>: must be a non-empty string`**,先於任何寫入與刪除;`createRsi` 組裝期另以 `index.mjs` 之 `PATH_CFG`(`root`、`tmpDir`、`runner.logDir`)列為 fatal。陣列形(`exclude`)與須含路徑之節(`slots.dir`)直接用 `isPathStr`。不得以 `||`(`''`、`0`、`false` 靜默改用預設)代替。**只供讀取之路徑**(`evaluatorModule`)與**子行程之工作目錄**(`runJobs.cwd` / `evaluator.cwd`,非引擎寫入或刪除之位置)不在此列。
- **由呼叫端給、用來組成「將被建立或刪除之路徑」之名稱或片段,須為單一檔名片段**(2026-12-20):一律經 `strictChildPath(dir, seg, file, name)`(`core/optNum.mjs`):`seg` 須通過 wsemi `isFileName(seg, { platform: 'linux' })`(基本規則,各平台同一判定:非空、不含 `/`、`\`、NUL 與孤立代理碼元、非 `..`;絕對路徑必含分隔字元故同拒;`a..b` 等字面名仍可),惟 `.` 仍可(前後加字後即為字面名);且 `path.join(dir, file)` 在 `dir` 之內(wsemi `isPathInside`,不含 `dir` 本身;雙保險);不合 ⇒ 拋 `invalid <名>: must be a valid file name without path separators or ".."`,先於任何建立與刪除,不回顯所給之值。不自寫分隔字元判定(wsemi 已有)。
  - 站點全集與處置(2026-12-20;自 `src/` 之 `path.join` / `path.resolve` / 範本字串組路徑站點盤點):

| 函式 / 參數 | 落點 | 盤點時之檢查 | 可逸出 | 處置 |
|---|---|---|---|---|
| `withLock` 之 `opt.name`(含 `store.lock(fn, name)`、`protocol.withLock`) | `<dir>/.lock_<name>`(建、回收、釋放皆刪) | 非空無 NUL 字串 | 是(可刪他處之夾) | `strictChildPath`(`unit-cfgInvalid` CI35) |
| `putNode` 之 `node.id`、`claimNodes` 之 `items[i].id`、`updateNode` / `rsi.setEvidence` 之 `id`;節點檔寫入之唯一出口 `writeNodeFile` | `tree/nodes/<id>.json.gz` | 只檢缺值 | 是(寫到狀態根之外) | `strictChildPath`,先於建夾(CI36) |
| `getNode` / `hasNode` / `fpNode` 之 `id` | 同上,只讀或只組字串 | 無 | 讀取,不建不刪 | 不改 |
| 節點之 `parent` / `parentId` | 只組讀取路徑 | 無 | 讀取 | 不改 |
| `runJobs` 之 `opt.tag`(spawn) | `<tmp>/jobs/<tag>` | `isestr` 且 `isPathInside(fdJobs, …)` | 否(容許夾內之巢狀;`..` 與夾本身拒) | 不改 |
| `runJobs` 之 `tag` 於鎖名與紀錄檔名 | 鎖 `tag_<safeName>`、`<logDir>/<safeName>.log` | `safeName`(`[^\w.-]` 換 `_`) | 否 | 不改 |
| `reclaimJobDirs` 之 `fdJobs` 下各夾 | 名取自 `readdir` | — | 否 | 不改 |
| `paths.fdRound(r)` | `rounds/<roundNameOf(r)>`(純組字串;本套件建夾處傳取號之整數) | — | 否 | 不改 |
| 生成標記之 `round`、續跑之節點 id 與加派檔名、做夢之候選檔名與版號、`slots` 之 `s<i>` 與暫存名 | 引擎自算或取自 `readdir` | — | 否 | 不改 |
| 位置參數式之目錄與完整檔路徑(`acquireSlots(dir)`、`writeJson(fp)`、CLI `--out` 等) | 呼叫端給完整路徑,非「夾 + 名稱」 | 見各該條 | 不屬本條 | 不改 |

  - 盤點指令:`git grep -nE --untracked "strictChildPath\(|path\.(join|resolve)\(" -- src`。新增「夾 + 呼叫端給之名稱」之建立或刪除站點時,先經 `strictChildPath`,並同輪補本表與 `unit-cfgInvalid`。
- **刪除對象之選擇**(`clearGenRequest` 之 `opt`;2026-12-19):只有 `opt` 整個未給(`undefined` / `null`)才是「清除任何標記」;給了物件即「只清所選者」——含 `round` / `seen` 以外之鍵 ⇒ 拋 `invalid opt: must only have keys round, seen`(2026-12-25 起以 wsemi `getOptReader(…, { name, known, rejectUnknown })` 判,取鎖之前;各套件共通之 `debug`、`funLog` 可給);兩者皆未給(`{}`、`{ round: undefined }`、`{ seen: null }`、`{ debug: true }`)⇒ 不刪、不拋(`{ seen: 標記 }` 而當下未見任何標記者為正當用法,`why` 寫明)。此為規格 V7(未知鍵通常忽略)之例外:鍵名打錯會使刪除範圍放到最大。
- **含時機鍵或刪除對象選擇鍵之 opt / cfg 節本身從嚴**(規格 §4 V4 之 K3 例外之鍵;2026-12-19):一律先經 `readerOf(v, name)`(`core/optNum.mjs`;wsemi `getOptReader(…, { name }).assertOpt()`):`null` / 未給 = 全部未給;**給了而非一般物件**(wsemi `getOptReader` 之 `invalid` / `unreadable`:原型非 `Object.prototype` / `null`,含數字、字串、布林、陣列、函數、類別實例、`Map`、已撤銷之 Proxy)**⇒ 拋 `invalid <名>: must be a readable object`**,先於讀任何鍵、取鎖、寫入與刪除。名:函式選項 `opt`、`cfg` 節 `cfg.<節>`、`makeStore` 之 `claims`。不得以 `get(opt, 鍵)`、`opt || {}`、`{ ...opt }` 直接讀(字串、數字讀不到鍵而退回「未給」,函數與類別實例之屬性反而生效)。
  - 站點全集(2026-12-19):`makePaths` 之 `opt`(`tmp`)、`runJobs` 之 `opt.slots`、`markerStale` 之 `opt`、`generationCheck` 之 `cfg.generation`(`loop/generation.mjs`);`hbLiveOf` 之 `cfg.generation`(`loop/resume.mjs`;`lastRound` / `resumableRound`);`policyDevCheck` 之 `opt` 與 `cfg.policyDev`(`loop/policyDev.mjs`);`reclaimStale` 之 `opt`、`makeStore` 之 `claims`(`tree/store.mjs`);`withLock` 之 `opt`(`core/lock.mjs`);`runJobs`、`reclaimJobDirs` 之 `opt`(`eval/runner.mjs`);`createRsi` / `checkCfg` 之 `cfg.claims` / `generation` / `policyDev` / `runner`(`index.mjs` 之 `STRICT_SECTIONS`〔2026-12-24 由 `DELETE_TIMING_SECTIONS` 改名並增 `budget`〕,fatal)與 `runnerOpt()` 之 `cfg.runner`。`clearGenRequest` 之 `opt` 於 2026-12-25 移出本清單:另須拒未知鍵,直接以 `getOptReader` 讀(見上一條;非一般物件之拒絕與訊息相同)。
  - **刻意不套**:`createRsi(cfg)`、`makeStore(o)` 本身(必填之建構輸入);`explore` / `auto` / `status` 之 `opt`(無時機鍵與刪除對象選擇鍵);`dream` / `accept` 之選項(非物件時不啟用任何刪除);`slotsInUse` / `slotsStatus` / `reclaimDeadSlots`(`staleMs` 只供顯示,只移除持有者已死之槽;兩取槽函數之 `opt` 自 2026-12-24 亦從嚴,見下表「共用上限」);`addToRoundOf` 之 `opt.round`(寫入目標之選擇,非刪除);`startHeartbeat`、`writeFileAtomic`、`readJsonl`、`resolveFrontier` / 認領類、`assertWriteRoot`;`cfg.slots` / `frontier` / `dream` / `turning` / `resume` / `heartbeatMs` 節(無時機鍵)。位置參數式之目錄(`slots.mjs` 之 `acquireSlots(dir, …)` 等、`reclaimJobDirs` 之 `fdJobs`、`generationCheck` / `policyDevCheck` / `startHeartbeat` 之 `fdRound`、`writeJson` 等之 `fp`)不經 opt 鍵,無效時由 `fs` / `path` 拋錯或不寫不刪,未另加檢。
  - 盤點指令:`git grep -nE --untracked "^[^*/]*readerOf\(" -- src`(2026-12-25 實跑 18 列:`lock` 1、`paths` 1、`runner` 4、`index` 2、`generation` 2、`policyDev` 3、`resume` 1、`store` 2、`arms` 1、`replay` 1;末二列為本套件組成之物件讀一般數值鍵,不屬本條之入口)。新增含時機鍵或刪除對象選擇鍵之入口時,先經 `readerOf`(若為 `cfg` 節並加入 `STRICT_SECTIONS`),並同輪補本條與 `unit-cfgInvalid`。
  - 路徑鍵之盤點指令:`git grep -nE --untracked "^[^*/]*strictPathOr\(" -- src`(2026-12-19 實跑 9 列:`lock` 2、`paths` 2、`runner` 3、`index` 2;`isPathStr` 直接判者另 2 處於 `runner`:`exclude` 與 `slots.dir`)。新增寫入 / 刪除位置之路徑鍵時先經 `strictPathOr`(若為 `cfg` 鍵並加入 `PATH_CFG`),並同輪補本條與 `unit-cfgInvalid`。
- **why**:`get(cfg, k, 預設)` 與展開預設只處理「未給」;`'abc'` / `null` / `-1` 流入比較後恆偽或恆真:`reclaimJobDirs` 之 `days` 為 `'abc'`、`NaN`、`''`、`null`、`-1` 時刪掉剛寫入之工作夾;`heartbeatStaleMs` 為 `null` 時一切心跳判為停滯而由第二個行程重跑同一輪;`withLock` 之 `staleMs` 為 `0` 時奪走存活持有者之鎖;`tag` 為 `''` / `'..'` 時 `commit()` 刪掉整個 jobs / tmp 夾。
- **站點全集與處置(2026-12-19;自 `src/` 之設定讀取點盤點)**:

| 鍵 | 站點 | 無效 ⇒ |
|---|---|---|
| `cfg.budget.*`(`arms` `novelty` `global` `rounds` 非負整數;`workers` 正整數;`maxGlobalWorkers` 見「共用上限」)與 `explore(opt)` 之單次覆寫 | `index.mjs`、`loop/explore.mjs`(`budgetOf`) | 覆寫 ⇒ 預設預算;`cfg.budget` ⇒ 引擎預設 |
| `runJobs` 之 `workers`、`expandMs`(大於 0 之計時值)、`slots.timeoutMs`(大於 0) | `eval/runner.mjs` | 4、5000、3600000 |
| **共用上限**(寫入 `<槽位夾>/.max` 而影響其他行程;2026-12-24)`acquireSlots` / `tryAcquireSlots` 之 `max`(正整數)與 `want`(非負整數;放行則無聲忙等到逾時) | `core/slots.mjs`(`readCounts`;先於建夾與任何寫入) | 拋 `invalid opt.<鍵>: must be a …`(`null` / 未給 = 8、1;十進位數字字串照其值);`opt` 非一般物件亦拋 |
| **共用上限** `runJobs` 之 `slots.max`(正整數;兩模式、空 job 清單亦檢) | `eval/runner.mjs`(函式開頭, 先於寫入) | reject(`null` / 未給 = 8) |
| **共用上限** `cfg.budget.maxGlobalWorkers`(正整數;經 `runnerOpt()` 成為 `slots.max`)與 `cfg.budget` 節本身 | `index.mjs`(`SHARED_LIMIT_CFG`、`STRICT_SECTIONS`、`checkCfg`) | fatal ⇒ `createRsi` 拋(`null` / 未給 = 8) |
| `.max` 檔之內容(他行程所寫) | `core/slots.mjs`(`maxOfDir`) | 去頭尾空白後非正整數 ⇒ 視同無記錄(不拋:非呼叫端給入) |
| `runJobs` 之 `tag`(spawn) | `eval/runner.mjs` | 未給(`undefined`)⇒ 預設;給了而非 jobs 夾之下層 ⇒ 拋 |
| `reclaimJobDirs` 之 `opt` / `logDir` / `exclude` | `eval/runner.mjs` | 拋錯不刪 |
| **路徑鍵** `runJobs` 之 `tmpDir` / `logDir` / `slots`(一般物件且 `dir` 有給;兩模式、空 job 清單亦檢) | `eval/runner.mjs`(函式開頭, 先於寫入) | reject(`null` / 未給 = `<cwd>/tmp`、不歸檔、不限槽位) |
| **路徑鍵** `cfg.root` / `cfg.tmpDir` / `cfg.runner.logDir` | `index.mjs`(`PATH_CFG`、`checkCfg`;`runnerOpt()` 再檢 `logDir`) | fatal ⇒ `createRsi` 拋(`root` 之假值仍報「缺 root」;`null` / 未給 = `<root>/tmp`、不歸檔) |
| **路徑鍵** `makePaths` 之 `root` / `opt.tmp` | `core/paths.mjs` | 拋(`null` / 未給之 `tmp` = `<root>/tmp`;`opt` 非一般物件亦拋) |
| **路徑鍵** `withLock` 之 `opt.dir` / `opt.name` | `core/lock.mjs`(建鎖夾之前) | 拋(缺 `dir` 仍報「缺 dir」;`name` 之 `null` / 未給 = `'tree'`) |
| **刪除對象之選擇** `clearGenRequest` 之 `opt`(`round` / `seen`) | `loop/generation.mjs` | 非一般物件或未知鍵 ⇒ 拋;兩者皆未給 ⇒ 不刪;`opt` 整個未給 ⇒ 清除任何標記 |
| **時機鍵** `reclaimJobDirs` 之 `days`(非負) | `eval/runner.mjs` | 拋錯不刪(`null` / 未給 = 7) |
| **時機鍵** `runJobs` 之 `reclaimDays`(任何有效數字;0 與負數 = 不回收) | `eval/runner.mjs`(函式開頭, 先於寫入) | reject(`null` / 未給 = 7) |
| **時機鍵** `withLock` 之 `staleMs`(大於 0) | `core/lock.mjs`(建鎖夾之前) | 拋錯(`null` / 未給 = 300000) |
| **時機鍵** `cfg.claims.staleMs`(非負;`makeStore` 之 `claims.staleMs`)、`reclaimStale(opt.staleMs)`(非負) | `tree/store.mjs`(`reclaimStale` 於取樹鎖之前) | 拋錯(`null` / 未給 = 2 小時;實例值) |
| **時機鍵** `cfg.generation.ttlMs`(非負;逾期標記被覆寫)、`cfg.generation.heartbeatStaleMs`(大於 0)、`markerStale` 之 `opt.heartbeatStaleMs` | `loop/generation.mjs`、`loop/resume.mjs`(`hbLiveOf`) | 拋錯(`null` / 未給 = 24 小時、`HEARTBEAT_STALE_MS`) |
| **時機鍵** 策略開發之 `ttlMs`(非負;逾期請求被覆寫):`cfg.policyDev.ttlMs` 與 `policyDevCheck` 之 `opt.ttlMs` | `loop/policyDev.mjs` | 拋錯不寫(`null` / 未給 = 24 小時) |
| **時機鍵之組裝期檢查** `cfg.claims.staleMs`、`cfg.generation.ttlMs` / `heartbeatStaleMs`、`cfg.policyDev.ttlMs`、`cfg.runner.reclaimDays` | `index.mjs`(`DELETE_TIMING_CFG`、`checkCfg`) | fatal ⇒ `createRsi` 拋 |
| `acquireSlots` 之 `minWant`、`timeoutMs`、`waitLogMs`;`maxOfDir` 之 `dflt`;`slotsInUse` / `slotsStatus` / `reclaimDeadSlots` 之 `max`、`slotsStatus` 之 `staleMs`(只供顯示) | `core/slots.mjs` | 1、3600000、60000;8;8、6 小時 |
| `withLock` 之 `timeoutMs`(非負)、`waitLogMs`(大於 0) | `core/lock.mjs` | 120000、10000 |
| `cfg.frontier.maxRetries`(非負整數) | `tree/store.mjs` | 2 |
| `cfg.generation.escalateRounds` | `loop/generation.mjs` | 3 |
| `cfg.policyDev.minRounds` | `loop/policyDev.mjs` | 3 |
| `cfg.turning` 之 `minGain`(非負;負值 = 值域外)、`topParents`、`maxProposals`(非負整數) | `search/turning.mjs` | 0.05、6、10 |
| `cfg.arms.defaults` 之 `requireReopenFor`、`maxCompose`、`menuTitle`;`compose(…, max)` | `search/arms.mjs` | `ARMS_DEFAULTS` |
| `cfg.dream` / `dream(opt)` / `simulate` / `evaluatePolicy` 之 `rounds` `arms` `novelty` `global` `minGlobal`(非負整數)、`lambda` `mu` `targetLadder`(非負)、`defaultReplays`(非負或 `'visibleMedian'`)| `sim/replay.mjs`(`cleanSimOpt`)、`sim/dream.mjs` | 無效鍵移除 ⇒ 沿用下一層,最終 `DEFAULT_SIM` |
| `accept` 之 `margin`、`floor`(非負) | `sim/replay.mjs` | 0.05、0.9 |
| 持有者檔之 pid(`ownerOfLine`、`markerPidOf`)| `core/proc.mjs`、`loop/generation.mjs` | `iseint`;不合 ⇒ 視同無 pid |
| 既有(REC-23)`dream.minIntervalMs`、`generation.heartbeatMs`、`runJobs.pullMs`、`writeFileAtomic.retryMs`、`frontier.maxTransient`、命令列 `int` / `num`(`--stale-ms` 為非負整數, 給了而無效 ⇒ exit 2) | 各該站 | 見 REC-23 |

- **刻意不套**(與理由):`status` 之 `top`、`policySourcesOf` 之 `maxFiles`(呼叫端傳入之顯示 / 上限值,無刪除或重跑後果);布林開關(`=== true` / `!== false` 嚴格比對,非布林即取預設行為);`claimFrontier` / `releaseFrontier` 之狀態字串與 `putNode` 之 `skipIfStatus`(詞彙比對);領域鉤子之回傳;`explore(opt)` 單次覆寫之 `maxGlobalWorkers`(執行只讀實例預算,不會寫入 `.max`);`cfg.slots.staleMs` 一類——**不屬時機鍵**(`cfg.slots.staleMs` / `runJobs` 之 `slots.staleMs` 無消費者,其傳遞已於 2026-12-22 移除:`acquireSlots` 無此參數,不以逾時判死;`slotsStatus` 之顯示用其自身之 `staleMs`);`keepDir`(只有字面 `false` 才刪,無效值停在保留側);`timeoutMs`(等待上限,逾時拋錯而不刪)、`waitLogMs`、`pullMs`、`expandMs`、`retryMs`、`heartbeatMs`(寫入間隔)、`dream.minIntervalMs`(略過做夢)、`frontier.maxRetries` / `maxTransient`(改狀態為 blocked,不刪)、`escalateRounds`、`policyDev.minRounds`、`accept` 之 `margin` / `floor`、預算 / 轉折 / 臂目錄 / 模擬之鍵——**不屬時機鍵**;`cfg.governance`(型別不符組裝期拋錯,REC-21);`cfg.arms.use` / `cfg.evidenceKeys`(組裝期已檢);亂碼仍用 `Math.random().toString(36)` 而未換 wsemi `genID`(標記 / 暫存名之長度與字元集為既有檔名契約,`RE_RUNNER_FILE` 等以之比對)。
- **行程 pid 之字串形**:`ownerOfLine` / `markerPidOf` 改 `iseint` 後,十六進位字串(`'0x10'`)等不再當 pid(改前 `Number()` 收下)。
- **盤點指令**:`git grep -nE "get\(\s*(rsi\.)?cfg\b|cfg\??\.[a-zA-Z]|get\(\s*claims\b|rsi\.budget\b" -- src`(cfg 之讀取點);`git grep -nE "\bopt\??\.[a-zA-Z]|\bO\.[a-zA-Z]|get\(\s*opt\b" -- src`(函式選項之讀取點);`git grep -nE "\.(int|num)\(" -- src`(一般數值鍵之讀取站點,2026-12-24 實跑 21 列,其中 1 列為 `optNum.mjs` 檔頭註解;程式 20 列 / 24 次呼叫:`lock` 2、`slots` 7、`runner` 3、`generation` 1、`policyDev` 1、`arms` 1、`turning` 1〔3 次〕、`replay` 3〔5 次〕、`store` 1);`git grep -nE "budgetOf\(|cleanSimOpt\(" -- src`(預算鍵與模擬選項之清洗站點);`git grep -nE "^[^*/]*strictNum\(" -- src`(時機鍵之站點,2026-12-20 實跑 10 列 / 11 次呼叫:`lock` 1、`runner` 2、`index` 1、`generation` 2 列 3 次、`policyDev` 1、`resume` 1、`store` 2);`git grep -nE "^[^*/]*strictInt\(" -- src`(共用上限之站點,2026-12-24 實跑 4 列:`slots` 2、`runner` 1、`index` 1)。新增數值設定時:先取值再用,先判是否屬時機鍵(屬 ⇒ `readerOf(…).strictNum`;若為 `cfg` 鍵並加入 `DELETE_TIMING_CFG`)或共用上限(值會寫入他行程讀取之紀錄 ⇒ `strictInt`;若為 `cfg` 鍵並加入 `SHARED_LIMIT_CFG`),並同輪補本表與 `unit-cfgInvalid`。
- **測試**:`unit-cfgInvalid`(CI01 ~ CI28:各類鍵之無效值 ⇒ 預設或拋錯,皆含合法值之行為不變對照;時機鍵無效時工作目錄內預置之應刪資料仍在;CI17 組裝期拒絕;CI18 時機鍵預設值之邊界;CI19 ~ CI28 各入口之 opt / cfg 節非一般物件 ⇒ 拒絕且資料仍在,含 `clearGenRequest(rsi, 'r076')` 一案;CI29、CI29b `clearGenRequest` 之鍵名白名單與「未指定即不刪」;CI30 ~ CI34 路徑鍵給了而無效 ⇒ 拒且無任何寫入〔`runJobs`、`reclaimJobDirs`、`createRsi` / `checkCfg`、`makePaths`、`withLock`〕)、`unit-resumeFix`(RF38:`heartbeatStaleMs`)、`unit-runnerQueue`(`onTrace` 事件同步)、`unit-numInput`(REC-23;NI08b / NI08c:`reclaimDays`);CI35(鎖名跳出夾者拒且無任何建刪,合法名之鎖夾位置不變)、CI36(節點 id 之寫入站點)、CI37(時機鍵之存取器拋錯 ⇒ 固定訊息,不動資料)、CI39(讀取器只讀自有屬性:槽位函式、轉折點、`accept`、`resolveFrontier` 之類別實例 / 繼承鍵 / 陣列 / 函式 / 拋錯之存取器,與 `null` opt 之訊息不變)、CI40(`debug: true` 之警告逐字;以子行程 `test/tools/dbgWarnChild.mjs` 取得,因警告每鍵每行程只印一次)、CI42 ~ CI44(共用上限:`slots.max` 與 `cfg.budget` 之拒絕、先於任何寫入、其他預算鍵不變);`unit-slots`(SL00 不等待之取得、SL01 ~ SL04 兩取槽函數、SL05 `.max`)、`unit-governance`(GV24 `maxPendingRounds`)。

#### 變更紀錄

- 2026-12-19(第 1373 項):決定刪除或回收時機之鍵(上表「時機鍵」各列)由「無效 ⇒ 預設」改為「給了而無效 ⇒ 拒」(1.0.61 為「無效取預設」);新增 `core/optNum.mjs` 之 `strictNumOr`、`index.mjs` 之 `DELETE_TIMING_CFG`;上表原列 `reclaimJobDirs` 之 `days` ⇒ 7、`withLock` 之 `staleMs` ⇒ 300000、`claims.staleMs` / `reclaimStale` ⇒ 預設、`generation` / `policyDev` 之 `ttlMs` 與 `heartbeatStaleMs` ⇒ 預設者隨之更正。
- 2026-12-19(第 1389 項):含時機鍵或刪除對象選擇鍵之 opt / cfg 節,「給了非一般物件 ⇒ 視為未給」改為「⇒ 拒」(`clearGenRequest` 原字串代 `{ round }` 會無條件刪標記);新增 `core/optNum.mjs` 之 `strictObjOr`、`index.mjs` 之 `DELETE_TIMING_SECTIONS`;`reclaimJobDirs` 原自寫之同一判定收斂至 `strictObjOr`(行為與訊息不變)。
- 2026-12-19(第 1389 項續):①`clearGenRequest` 之 `opt` 給了物件而未選任何對象(`{}`、`{ round: undefined }`、`{ seen: null }`)由「無條件刪」改為不刪,未知鍵(如 `{ Round }`)改為拋錯,只有 `opt` 整個未給才清除任何標記;②寫入 / 刪除位置之路徑鍵給了而無效由「退回預設 / 事後 TypeError / 回顯值」改為先於任何寫入即拒;新增 `core/optNum.mjs` 之 `isPathStr` / `strictPathOr`、`index.mjs` 之 `PATH_CFG`;原「刻意不套」之 `makePaths` 納入。
- 2026-12-20:組路徑之名稱 / 片段(`withLock` 之 `opt.name`、節點 id 之寫入站點)由「任意非空字串」改為「單一檔名片段」(原 `name` 含 `..` 片段時鎖夾落在 `dir` 之外,過期回收刪掉該夾;節點 id 可寫到狀態根之外);新增 `core/optNum.mjs` 之 `strictChildPath`(判定用 wsemi `isFileName` / `isPathInside`;`unit-package` ② 之 wsemi 引用集合同步);`putNode` 缺 id 改為先拋再建夾。
- 2026-12-20(第 1397 項):時機鍵與其節之嚴格讀取由自寫之 `strictNumOr` / `strictObjOr` 改用 wsemi `getOptReader(…, { name })`(`core/optNum.readerOf`;訊息逐字不變;只讀自有屬性、存取器拋錯改以固定訊息拒、`-0` 視為 `0`);寫域守門與 `--out` 之實體位置判定由自寫之 `realOf` 改用 wsemi `isPathInside` 之 `real` 模式,實體位置讀不到者由放行改拒(REC-13、REC-22)。
- 2026-12-22(rd1457):一般數值鍵由 `core/optNum.mjs` 之 `intOr` / `numOr`(自寫,刪除)改為 wsemi `getOptReader` 之 `rd.int` / `rd.num`;逐值行為不變,差異為只讀自有屬性、`-0` 讀為 `0`、`debug: true` 之警告(見 `README.md` 〈Breaking changes〉);`slots.staleMs` 之無作用傳遞移除。
- 2026-12-24(rc1441):寫入共用紀錄之上限(上表「共用上限」各列)由「無效 ⇒ 預設」(`slots.max`、`maxGlobalWorkers`)或自寫之 `checkCounts`(`want` / `max`,訊息回顯值)改為以 `strictInt`「給了而無效 ⇒ 拒」;新增 `index.mjs` 之 `SHARED_LIMIT_CFG`,`DELETE_TIMING_SECTIONS` 改名 `STRICT_SECTIONS` 並增 `budget` 節;`.max` 只採正整數(原 `3.5`、`0x10` 等亦採);`cfg.governance.maxPendingRounds` 收十進位數字字串。
- 2026-12-25:`clearGenRequest` 自寫之未知鍵判定改用 wsemi `getOptReader` 之 `known` / `rejectUnknown`(訊息改變;`debug`、`funLog` 由拒改為可給);`readerOf` 自寫之非一般物件判定改用其 `assertOpt()`(行為與訊息不變)。

### REC-26 以自有鍵判定是否已知;以外來名稱為鍵之累計用 `Map`(2026-12-24)

- **規則**:以給入或資料中之名稱(選項鍵、模式名、層名、臂 id、證據鍵)查表判定「是否已知 / 已存在」時,一律 `Object.hasOwn(表, 名)`(或陣列之 `includes`、`Set` / `Map` 之 `has`),不以 `表[名]` 之真假或 `名 in 表` 判定;以外來名稱為鍵之累計(算子 → 臂、算子 → 節點數)用 `Map`,不用物件字面。
- **why**:物件字面帶原型鏈上之名(`constructor`、`toString` 等)⇒ 未知之名被當成已知(未知模式放行、證據鍵誤報重複、層誤判存在),累計則由函式起算而得字串;`set['__proto__'] = v` 不產生自有鍵 ⇒ 其後之檢查看不到、資料未寫入而仍回成功,故 `--set` 之鍵 `__proto__` 先拒。
- **站點全集**(2026-12-24):`core/cli.mjs`(`--args-file` 之鍵、模式名、位置參數之提示)、`cli.mjs`(`--set` 之重複鍵與 `__proto__`)、`search/arms.mjs`(層、臂 id、選單之層標題;`opToArms`、`coverage` 之 `byOp` 與未對應算子為 `Map`)、`search/governance.mjs`(擴充之層)、`core/domainContract.mjs`(領域之未知鍵)、`search/operators.mjs`(`rankOf` 之算子名與 family)、`search/arms.mjs` 之選單(外給之 `coverage.byArm`)、`core/optNum.mjs`、`loop/policyDev.mjs`、`sim/replay.mjs`(既有)。
- **以 lodash `get(表, 名)` 查表同屬本條**:`get` 之預設值只在結果為 `undefined` 時生效,原型鏈上之名仍取得函式。
- **刻意不套**:`search/operators.mjs` 之 `controlsFor`(`byName[child.op]`;原型鏈上之值無 `controls` ⇒ 仍回空陣列);`search/arms.mjs` 之 `REALIZE_FIELD[r.kind]`(`kind` 已以 `REALIZE_KINDS` 之 `includes` 驗過)、`unusedOf` 之 `_get(a, ['used', k])`(取得函式時無可走訪之元素,結果同未給)、`featureOf` 之 `_get(s, r.path)`(目錄所寫之路徑,非名稱);`search/governance.mjs` 之 `KIND_LABEL` / `STATUS_LABEL`(值已於讀帳時驗過)、`get(prevById, [x, 'realize'])`(取不到落成項 ⇒ 空);`tree/store.mjs` 之 `byId[…]`(鍵為索引檔之節點 id,經 `nodeIdOf` 為十六進位字串或已驗之檔名片段,值為物件而非真假旗標);`search/governance.mjs` 之 `decide` 試算衝突之 `byId[u]`(`u` 為組裝期已驗之 `cfg.arms.use`,必在目錄內)、`nextLayerId` 之單一大寫字母(值域固定,不與原型鏈之名相撞)。
- **盤點指令**:`git grep -nE "Object\.hasOwn\(" -- src`(2026-12-24 實跑 19 列);查表而未以自有鍵判定者以下列三式找(命中者須屬上列刻意不套,或同列已有 `Object.hasOwn`):`git grep -nE "\b[A-Z][A-Z_]+\[[a-z][A-Za-z_.]*\]" -- src`(常數表)、`git grep -nE "\b_?get\([A-Za-z_.]+, *(\[|[a-z][A-Za-z_.]*[,)])" -- src`(以變數或路徑陣列取值;`index.mjs` 兩處之鍵為程式定義)、`git grep -nE "\bby[A-Z][A-Za-z]*\[[A-Za-z_.]+\]" -- src`(`byId` / `byName` / `byArm`);`git grep -nE "\bin (set|opts|layers|modes|byId)\b" -- src`(應無程式碼命中)。
- **測試**:`unit-cliArgsFile`(AF07)、`unit-cli`(`--set constructor=1` / `__proto__=1`)、`unit-arms`(AR08 ~ AR10、AR13)、`unit-governance`(GV23)、`unit-operators`(`rankOf`)、`unit-domainContract`(`checkDomain`、`strictDomain`)。

### REC-27 Markdown 之單行列、表格、引用與切章用 wsemi 之共用函數(2026-12-24;2026-12-25 由自寫之 mdLine、mdCell 改用 wsemi)

- **規則**:給人或 AI 讀之 Markdown(輪次報告 `loop/report.mjs`、生成請求文 `loop/generation.mjs`、臂選單 `search/arms.mjs` 之 `menu`、提案清單 `search/governance.mjs` 之 `renderProposals`、鉤子失敗之報告列 `core/hookResult.mjs`、策略升版紀錄 `sim/dream.mjs`)中,來自領域、策略、設定、標記檔、呼叫端或錯誤訊息之文字,依所在位置選用下表之函數,不自寫等價者:

| 位置 | 用 | 注意 |
|---|---|---|
| 一列一行(標題、清單列、升版紀錄)內之值 | `strOneline(String(值))`;`report`、`generation`、`governance` 各置一行不匯出之 `ol` | **套在值上,不套整列**;它對非字串回空字串 ⇒ 先轉文字。換行、連續空白、Tab、全形空格、NBSP 皆成一格半形空格,頭尾空白去掉 |
| 報告清單列之規格(`specOf`)與檔案路徑(`olKeep`;生成請求檔、策略開發請求) | 不含 CR、LF 者原樣,含者才經 `ol` | 規格內之連續空白屬內容;路徑壓了空白即指到不存在之檔 |
| 表格(報告「各臂」、臂選單) | `mdTable(欄名, 列)` | 值之 `\|` 與連續空白照留(`\|` 由它跳脫,`<` 起頭之標籤寫為 `&lt;`),不自行換字。它對 `null`、陣列、物件給空白格 ⇒ 領域與節點來之值先經 `cellOf`(`String(v ?? '-')`);`origin.operator` 不經之(`null` 同未給,為空格)。`menuLines` 須一個元素一列 ⇒ 以 `split('\n')` 展開 |
| 引用區塊(報告內嵌之現行請求文) | `mdQuote` | 認 CRLF、CR、LF、U+2028、U+2029;空文 ⇒ 不輸出 |
| 取某一章(`requestMustOf`) | `mdGetSections`,以二級標題之前綴比對 | 不以 `indexOf` 找標題:程式碼區塊、引用、清單項與句中之同字樣會誤中 |

- **why**:值內之換行使其後各行成為假標題或假清單項(AI 讀請求文即照做),或把表格列截成兩段;把 `|` 換成 `/` 使兩個不同之規格無法分辨;只認 `\n` 之引用使含 CR 或 U+2028 之後半落在引用之外。套整列則連程式以 `JSON.stringify` 組出之規格與路徑一起壓。
- **已知代價**:規格與說明已合成一段文字而無法分開者(請求與轉折點提案之 reason、策略備註、閘門之 why、提案之 title、mechanism 等),其中規格之連續空白同樣被壓。
- **刻意不套**:本就為多行 Markdown 者(`extra.hook.lines`、`domain.reportExtra` 之回傳);`JSON.stringify` 之接受判定與搬移參數(單行 JSON);只含數字與節點 id 之列;`governance` 之單反引號 `decision.ref`(值只可能是臂 id 或層 id,已先經 `ID_RE`);`loop/policyDev.mjs` 之觸發列(引擎自寫)與單反引號路徑(AI 讀原文,不經轉譯);`eval/runner.mjs` 之日誌歸檔與子行程輸出(整段多行文字)。
- **盤點指令**:`git grep --untracked -nE "md(Line|Cell)\b" -- src test`(0);`git grep --untracked -nE "^[^*/]*\b(ol|olKeep|specOf|strOneline)\(" -- src/loop src/search src/sim src/core/hookResult.mjs`(2026-12-25 實跑 39 列:`report` 26、`generation` 4、`governance` 4、`arms` 3、`hookResult` 1、`dream` 1);自寫之表格列 `` git grep --untracked -nE "\`\| |---\|" -- src ``(0);含變數而全未套用之標題與清單列 `` git grep --untracked -nE "(\`|')(- |## |# )" -- src/loop src/search src/sim src/core/hookResult.mjs | grep -E "\\$\{" | grep -vE "\b(ol|olKeep|specOf|strOneline)\(" ``(2026-12-25 實跑 11 列,皆屬刻意不套或只含數字;改前之程式得 43 列:其中 30 列已套當時自寫之 `mdLine`、`mdCell`,其餘 13 列含當時漏套之鉤子失敗列、接手與請求與負向轉折三列、升版紀錄)。末式看不到「同列已有一值套用而另一值漏套」者,新增或改寫此類列時逐值核對。
- **測試**:`unit-explore`(報告兩情境之列數、欄數與逐字之固定列;引用區塊、標記輪號、規格與路徑之原樣、表格之跳脫與還原、自訂欄之陣列與 `null`)、`unit-genEmbed`(GE07 請求文各值、GE08 `requestMustOf`)、`unit-arms`(AR11、AR12、AR14 ~ AR18)、`unit-governance`(GV25、GV26)、`unit-hookResult`(HR03)、`unit-auto`(升版紀錄)。

## 站點全集與判準之補充

- **不守寫域守門之寫入(刻意)**:槽位與鎖之 owner 檔與 `.max`(跨 session 之協調狀態)、runner 與 worker 之 job 暫存(`paths.tmp`)、刪除他人之鎖與槽(REC-13)。
- **刻意不套鎖之直寫**:`init()` 寫 `policies/v0.mjs` 與 `current.mjs`(缺檔時;不覆寫既有 `v0.mjs`)、心跳檔 `.alive.json`(單一寫者、寫入失敗不拋)、報告 `report.md`(輪夾為取號者獨有)。
