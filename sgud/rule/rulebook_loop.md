# 規則帳本:迴圈、策略與治理

本檔為 `rulebook.md` 之分冊(2026-12-26 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

以下各條原在 〈規則〉 之下.

### REC-07 領域介面與 cfg 之契約:單一來源、開機檢查、未知鍵不靜默

- **規則**:`DOMAIN_KEYS`(領域)與 `CFG_KEYS`(cfg 頂層)為已知鍵之單一來源;`createRsi` 開機即 `checkDomain` / `checkCfg`:缺必填或型別不符 ⇒ 拋錯;未知鍵 ⇒ 警告(同鍵每程序一次),`cfg.strictDomain = true` 時拋錯;`cfg.arms` 之形不合 ⇒ 拋錯。程式讀取之 `domain.<鍵>`、cfg 頂層鍵須全數登錄。
- **一般物件**(2026-12-29):`domain` 本身與 `DOMAIN_KEYS` 中型別為 `object` 之鍵(`gates`、`hooks`、`evaluator`、`familyRank` 等)須為一般物件(wsemi `isPlainObj`:原型為 `Object.prototype` 或 `null`,含模組命名空間);類別實例、陣列、函式 ⇒ `checkDomain` 列為錯誤、`createRsi` 拋錯,兩者同一判定。why:引擎以展開或自有鍵取用,類別實例之方法在原型上而讀不到,閘門即無聲不執行。
- **盤點指令**:`git grep -noE "domain\\.[A-Za-z]+" -- src`(讀取之鍵須皆在 `DOMAIN_KEYS`);`git grep -noE "cfg\\.[A-Za-z]+" -- src`(頂層鍵須皆在 `CFG_KEYS`)。
- **測試**:`unit-domainContract`(原始碼讀取之鍵全數登錄、README 表齊全)、`unit-cfgContract`、`unit-inputGuard`(I2)。

### REC-08 策略視圖遮蔽;策略碼靜態檢查涵蓋相對匯入閉包

- **規則**:策略(與策略開發代理)只看策略視圖(領域 `mask` / `maskNode` 遮蔽後);策略碼不得開子程序、不得寫樹、不得讀暫存夾,領域可追加禁用式;靜態檢查範圍 = 策略檔 + 其相對匯入閉包(`current.mjs` 之轉匯出目標一併受檢),目標不存在或閉包過大 ⇒ 拒載。
- **策略所得為副本**(2026-12-29):交給策略之視圖、前緣、預算、載體(及 `explore` 之已占用集合、所選之臂 `ctx.useArms`〔2026-12-31〕、本輪已認領之臂)皆為副本,策略就地改寫不影響樹、領域物件、引擎計分與其他策略。複製處在 `loop/explore.mjs` 與 `sim/replay.mjs` 交給策略之當下,`tree/view.mjs` 不複製(引擎自用者免付此成本)。做夢時同一次評分每個節點只複製一次、各重放輪共用(逐次複製使回放耗時增數倍);不改用凍結(就地改寫規格之領域算子會拋錯而被登錄表當成無子規格)。`ctx.blockedChildren` 為引擎收集用,維持同一陣列。
- **策略之回傳**(2026-12-29):須為物件(非陣列、函式、Promise),`expand`、`novelty`、`global` 給了而非 `null` 者須為陣列,其元素皆為一般物件(空位、陣列、函式、類別實例皆不合;`0`、`false`、`''` 不視為未給;2026-12-31);判定集中於 `sim/replay.mjs` 之 `planErrorOf`。`explore` 遇不合者拋 `explore: <說明>`;做夢見 REC-09〈評分失敗〉。
- **策略檔之載入**(2026-12-29):網址參數 = 本檔與其相對匯入閉包之內容雜湊 ⇒ 內容不變者沿用同一模組(頂層只執行一次,重複載入不累積),閉包內任一檔改變者得新模組;相對匯入之目標由 Node 之 `module.registerHooks` 於解析時補上各自之參數,只動本檔所登記之策略模組。**所執行之原始碼即靜態檢查所讀者**(檢查與匯入之間檔案被改寫,不致執行未受檢之內容)。匯入失敗者下次換參數重試(Node 對失敗之模組亦快取)。不以時戳或亂碼為參數(每次載入皆留下一份無法回收之模組)。
- **測試**:`unit-view`、`unit-policyLoad`、`unit-auto`(候選靜態檢查)、`unit-dreamGuard`(P3、P4、L1 ~ L4)。

### REC-09 做夢與單調接受:升版為單一寫者步驟,不退化

- **規則**:`dream` 在樹上重放策略打分(不跑評估器)並追加寫 `policies/scores.jsonl`(維護中 `cfg.maintenance()` 回理由 ⇒ 只印不寫、`--accept` 不升版);**`--accept` 不在 `auto` 內**;升版須 `policies` 鎖內確認 `current.mjs` 未被他 session 改寫(變則重讀重比,至多 3 次);接受規則 = 留出優於當前達 margin 且全樣本不劣於 floor,另須滿足探索保底與結構保底;飽和(空間用盡或候選與當前相差 < 1%)⇒ 不升版,轉生成;當前策略恆在池中。
- **評分失敗**(2026-12-29):策略於任一重放拋錯或回傳非計畫物件(REC-08)⇒ 該列帶 `error`(`scoreErrorOf`)、不得升版、不計入飽和,`dream` 與 `auto` 不失敗;當前策略評分失敗亦同,合格之候選仍可升版。
- **飽和**(2026-12-29 釐清):①「全部策略於全部時間切分皆提不出樹外之臂」不需有候選,由當前策略即可判(沒有任何時間切分者無從判定 ⇒ 非飽和);②「與當前相差不逾 1%」須至少一個候選且當前策略評分成功。`saturated` 只供回傳與 `--accept` 之決定,`auto` 與報告不據以動作。
- **測試**:`unit-replay`、`unit-replayAlias`、`unit-replayCarrier`、`unit-auto`、`unit-dreamGate`、`unit-structural`、`unit-dreamGuard`(P1、P2、S1 ~ S3)。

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
- **worker 之結束與補起**(2026-12-29):
  - 開日誌檔、起子程序之任何失敗(同步拋錯或 `error` 事件)視為該 worker 以失敗結束。結束只處理一次(`error` 與 `exit` 先到者為準):關日誌 → 補起或釋放槽位 → 了結。取得之槽位先登記再起 worker,任何一步失敗皆不外洩。傳給 worker 之選項先序列化,失敗(拋錯,或函數、`Symbol` 等得 `undefined`)⇒ 取槽與寫入之前即拒。計時器內之取槽失敗 ⇒ 本次不補,不得成為未處理之例外。
  - 非正常結束(離開碼非 0、被訊號結束、認領了而未寫結果即結束)而佇列仍有未認領之 job ⇒ 沿用其槽位補起一個,**條件為它至少認領過一件**;啟動即失敗者不補。有無結果只看它啟動之後所寫之列(啟動前記下其 out 檔之位元組數):同 `tag` 前次呼叫留下之同鍵失敗列(`retryFailed`)不算(2026-12-31)。每次補起至少已消耗一件 ⇒ 次數有界。同時進行者不超過所求。
  - 認領夾內留一空檔 `out_w<i>.jsonl` 記歸屬;該件無結果者之訊息指明評估它之 worker 之離開碼。
- **測試**:`unit-runnerSpawnFail`(F1 ~ F8)、`unit-worker`、`unit-runnerQueue`、`unit-runnerCleanup`、`unit-runnerRetry`;worker 起程時隱藏視窗見 REC-20(`unit-runnerSpawnHide`)。

### REC-15 臂目錄:資料注入、組裝期拋錯、無目錄時逐字不變

- **規則**:臂 = 探索之「可選方向」;目錄為資料(JSON 可),由 `createRsi({ arms: { catalog, defaults, use, known } })` 注入;條目鍵 `ARM_KEYS` 之外 ⇒ 拋錯;目錄不合 / `cfg.arms` 之形不合 / `use` 被拒 ⇒ **組裝期拋錯**;`pick` 拒封鎖、不可選、`requireReopenFor` 之狀態未附重啟理由、衝突、依賴缺;選臂被拒 ⇒ `explore` 於取輪號前拋 `RSI_ARMS_REJECTED`(不開輪、不寫檔);無目錄時行為與計畫 / 節點之 `origin` 與無此功能前逐字同。`catalog.layers` 給了須為一般物件(否則各臂之 `layer` 不再核對而無訊息;2026-12-29)。
- **依賴**(2026-12-29):`requires` 反覆套用到不再變動(去掉一臂後,依賴它者亦不成立);循環依賴者(含依賴自己、依賴環者)全部不選並附原因,不以「彼此皆在所選之中」放行。
- **載體名**(2026-12-29):判載體項屬哪一臂,以計畫項之 `origin.carrier` 為準(內建策略 v0 0.2.1 起填);無該欄者以 `reason` 之起首「載體 」後與目錄之各載體名逐一比對,名之後須為空白、左括號或結尾,互為前綴者取最長。不自文字以正規式切出名稱(名可含空白與括號)。
- **訊息不回顯給入值**(2026-12-24;通則見 REC-14):目錄、擴充與選臂之錯誤以位置(`arms[<i>]`、`layers[<i>]`、`requires[<n>]`、「第 N 個」)與允許集合指出,不列給入之 id、狀態、層、落成名、算子名;已存在於目錄之臂(id 已驗)可列其 id。選臂被拒之文字集中於 `rejectedTextOf`(`explore` 與組裝期共用)。
- **測試**:`unit-arms`(玩具目錄 `test/tools/toyArms.mjs`;AR08 ~ AR12)、`unit-armsCarrier`、`unit-inputGuard`(I7)、`unit-governance`(GV23)。

### REC-17 提案與展開之產生端守門(領域鉤子)

- **規則**:`childBlock`(展開前過濾,**以規格為單位**:視圖內任一父之路徑擋下某子規格,經他父亦不出)、`transferBlock` 與 `proposalBlock`(轉折點提案之產生端守門,於 `normSpec` / 占用 / `validateSpec` 之後呼叫;擋下者入 `blocked`、不入去重集)、`excludeArm`(生成端之臂排除,於 `validateSpec` 與 `gates.pre` 之後);鉤子未給 ⇒ 行為逐字不變;鉤子拋錯 ⇒ 視同不擋(`proposalBlock` 同 `transferBlock` 為拋出)。
- **轉折點提案之前提**(2026-12-29):`transferBlock` 與 `proposalBlock` 皆只在提案正規化、未占用且未提、合 `validateSpec` 之後才問,所見為正規化後之規格。有效邊之**來源父與子**皆須合父條件(`turningParentOk`、`excludeParent`、非別名):被排除之父之分數不可比,由它起算之增益亦不可用。
- **規格之差異以各段為準**(2026-12-29):`specDiff` 之每項帶 `segs`(路徑各段),`applyDiff`、交叉之重疊判定、外推皆用之;`path` 供閱讀與分組,寫法不變。不以 `path` 字串解析或比較前綴(鍵名可含 `.`、為空字串)。
- **測試**:`unit-childBlock`、`unit-proposalBlock`、`unit-excludeArm`、`unit-turning`、`unit-turningDiff`。

### REC-21 治理:提案帳、主控審定、臂目錄以擴充演進、起跑之把關(2026-11-14,使用端 Gitea #138)

- **規則**:代理之分工為三層 —— 節點層(評估器)、做夢層(`hooks.afterRound`)、主控層(`rsi.governance`)。任一層以 `propose` 提案(`PROPOSAL_KINDS`:`new` / `layer` / `revise` / `retire` / `note`;形不合者不入帳、同鍵之待審者不另立),主控以 `decide` 審定(通過或不採皆須附理由;已審定者不得再審)。通過之詞彙變更寫入狀態根之 `governance/extensions.json`;**生效之目錄 = `cfg.arms.catalog`(基底)+ 該擴充**(`applyArmExtensions`,純函式、不改入參;組裝時套用,`rsi.reloadArms()` 於同程序重載)。寫入前先試建目錄(結構檢查),不合 ⇒ 提案帳與擴充檔皆不變。以下為「資料、中斷與他實例不得使狀態根無法使用、靜默遺失或以過期之目錄開輪」:①提案帳 / 擴充檔存在而損壞(提案帳逐列核對 `seq` ≥ 最大編號、`id` 唯一合式、`kind` / `status` 在值域、已審定附 `decision`)⇒ 拋錯(不當成空帳或無擴充;status 與報告則列一行不中斷);②**審定之提交點 = 擴充檔之原子寫**,其後寫提案帳(失敗 ⇒ `RSI_GOVERNANCE_PARTIAL`)、重載、重產 md(後兩者失敗只回錯誤字串);前次中斷而擴充檔已有本提案之項 ⇒ 重審之通過只補記(不重寫、不搬動該項),改判不採 ⇒ `RSI_GOVERNANCE_COMMITTED`;③擴充所加之臂、修訂了 `realize` 之臂之落成名未登錄 ⇒ 組裝不拋錯、該臂不可選並列入 `rsi.arms.warnings`(`lenientIdsOf` → `makeArms` / `validateCatalog` 之 `lenient`),基底之臂(含只改其他欄之修訂)仍嚴格;④修訂之 patch 有不可改(`id` / `n` / `origin`)或未知之欄 ⇒ 拒;⑤試建目錄另核對 `cfg.arms.use`(預設選臂被停用或變不可選 ⇒ 審定被拒;組裝與 `reloadArms` 共用同一核對);⑥`explore` 起跑時與取輪號前各 `rsi.syncArms()` 一次:擴充檔自上次組裝 / 重載後有變 ⇒ 重載並重驗選臂(他實例之審定立即生效;損壞即拋不開輪);⑦把關開啟時,再比對、終檢與取輪號於 `governance` 鎖內(與 `propose` / `decide` 線性化),終檢先於建輪夾;⑧新臂之 `name` 配號於鎖內;⑨擴充項之 `origin` 記完整審定(含 `why`),中斷後之補記以之為原決定,另給不同內容 ⇒ `RSI_GOVERNANCE_COMMITTED`;⑩提案帳之已審定列須有 `decision.at` / `by` / `why`,編號達安全整數上限即拒;擴充之深層結構不合於 `extensions()` 即拋(status / 報告 / 生效目錄一致)。(2026-11-14,使用端 Gitea #144)⑪**審定通過者,下一次組裝不得因該審定而拋錯,含「由生效目錄之可選臂推導算子」之領域**:`lenientIdsOf` = add 之臂 ∪ retire 之臂 ∪ patch 含 `realize` / `selectable` / `status`(含 `null`)之 revise 之臂;lenient 且本就不可選之臂之未登錄落成名不報錯、不警告,可選者警告並不可選;**寬鬆之名**(lenient 之臂於基底、擴充項與套用後之目錄內之落成名;`lenientNamesOf` + validateCatalog 自取)亦同此處置,不論引用之臂是否被觸及(共用落成名之他臂;外審 terra 中途所提、主責實測確認,GV17);試建與組裝為同一檢查(`makeArms(基底 + 擴充, lenientIdsOf)` + `cfg.arms.use`)、以本程序之登錄表——依目錄之其他欄決定登錄之領域不在保證內;⑫修訂之 patch:值為 `null` = 刪除該鍵,必填欄(`title` / `status` / `realize`,有層表時 `layer`)給 `null` ⇒ 拒,刪後之目錄仍須合格;`undefined` 之鍵視同未給;寫入擴充檔之項須為純資料(JSON 往返不變);⑬`new` / `revise` 之 `realize` 字串欄內之 `{id}` 代換為該臂之 id(`name` 配號者為鎖內配出之 id);⑭(外審 Argon)`cfg.arms.use` 之臂若被本次審定觸及(lenient)或其落成名為本次之寬鬆之名 ⇒ 拒(試建之登錄表不能代表下一次組裝;收嚴);`decide` 之新臂與 `applyArmExtensions` 之 add / revise 之 `undefined` 之鍵視同未給;中斷後之補記沿用已生效之 id(不重新配號,其後之審定不影響補記);`nextArmId` 不配出目錄內既有之 id。死鎖回收之競態已於 REC-01 修正(第 456 項)。停用之臂留在目錄(`blocked`、`blockedBy` 以「停用(治理)」起首、不可選);臂之 `origin` 記出處。`cfg.governance.requireReview = true` 時,逾 `maxPendingRounds` 輪未審之提案(類別 ∈ `gateKinds`)使 `explore` 於取輪號前拋 `RSI_GOVERNANCE_PENDING`(不開輪、不寫檔;乾跑與 `opt.ackPending` 不擋)。`cfg.governance` 之未知鍵 / 型別不符 ⇒ **組裝期拋錯**(`undefined` / `null` 取預設)。**未用治理者(無提案帳、無擴充檔、`requireReview` 未設)之目錄(基底之同一物件)、計畫、報告、`status` 與狀態根佈局逐字同改前**(`governance/` 夾於首次寫入時才建)。寫入皆於 `governance` 鎖內。
- **把關之輪號**(2026-12-29):早檢與鎖內終檢皆以**實際要跑之輪**為準 —— `cfg.resume` 可接續者為該輪,否則為下一號;早檢時可接續而接手不成(他 session 先接手)⇒ 以下一號再問。終檢先於登記為持有者、心跳、舊輪之結案與建輪夾:被拒者不寫任何檔。**例外**:取號後以實得之輪號再判而被擋者(只在未經 `governance` 鎖之他實例於其間搶號時發生),剛建之輪夾刪除,而舊開著之輪已結案(結案須先於取號,否則新輪本身會被當成無主而結案)。
- **接手前之檢查與開新輪相同**(2026-12-31):接續未完成之輪(`cfg.resume`)前,於同一 `governance` 鎖內依序再比對擴充檔並重驗選臂、終檢、接手;選臂被拒 ⇒ `RSI_ARMS_REJECTED`,未登記為持有者、不寫任何檔。未啟用把關者同樣於接手前再比對(不另取鎖,同取號之前)。
- **why**:再廣之目錄也是限制;原引擎之目錄為組裝期注入之靜態資料,下層發現之新機制只能掛在範圍很寬之臂之下(目錄之「已試 / 未試」因此失真),也無處提出「某臂有問題」;而「下層提、主控審、審過才續跑」若只靠呼叫端自律,漏審時迴圈照跑。
- **盤點指令**:`git grep -n "rsi\.arms\b" -- src`(引擎各處一律經 `rsi.arms` 取用,不留組裝期之舊參照;`index.mjs` 內除組裝期之 `cfg.arms.use` 預驗一處外不得以區域變數 `arms` 取用);`git grep -nE "writeJson\(paths\.gov|writeFileAtomic\(paths\.gov" -- src`(治理之寫入站點皆在 `makeGovernance` 之 `withLock` 內)。
- **刻意之取捨(主責判斷)**:停用沿用 `blocked`(不另立 `retired` 狀態);`note` 類留在引擎(主控單一收件匣),預設不計入把關;把關預設關閉;生成請求之底稿不加治理之提示(領域可經 `domain.generationText` 加);README §4 標題列不加 `governance`(標題本非全鍵清單,改標題會變錨點)。
- **測試**:`unit-exploreRecover`(R4、R5 把關之輪號;R9 接手前之再比對)、`unit-governance`(GV01 ~ GV20;GV13 ~ GV17 為 #144 之 ⑪ ~ ⑬,GV16 為兩程序事件同步之同時審定,GV17 為共用落成名,GV18 ~ GV20 為 ⑭);匯出名快照 `unit-protocol`(含 `lenientIdsOf`、`lenientNamesOf`);未用者逐字不變另由既有之 `unit-arms`、`unit-explore`、`unit-auto`、`unit-genRequest`、`unit-genEmbed`(含快照)守,改動時另以改前改後對拍(同一玩具領域跑 auto / explore / 乾跑 / status,狀態根全部檔與輸出遮蔽時間後比對)佐證。

### REC-29 使用端函數之拋出物轉文字只經 `core/hookResult.mjs`(2027-01-01)

- **規則**:使用端之函數(評估器、`onResult`、領域鉤子、策略與策略檔、`maintenance`)可拋出任意值;於 `catch` 內取其文字一律用 `hookErrText`(訊息;wsemi `getErrorMessage`,取不到文字者為 `unknown error`)或 `errStackText`(`stack` 為非空字串者取之,否則同前者),不自寫「讀 `message` 否則 `String()`」。寫入紀錄檔之長度上限與取首行之處理不變,寫在呼叫站點。
- **why**:自寫之式對無原型之物件、已撤銷之 Proxy、`message` 存取器拋錯者會在 `catch` 內再拋一次:`runJobs` 同程序模式整批中斷、worker 結束而補起、`explore` 整輪中斷,而原本只應記為該項失敗。
- **站點全集**(2027-01-01,18 列):`eval/runner.mjs` 3(評估失敗列用 `errStackText`、`onResultError`、回收之 `kept`)、`eval/worker.mjs` 2(失敗列用 `errStackText`、日誌列)、`loop/explore.mjs` 3(釋放認領之備註、`validateSpec`、`excludeArm`)、`loop/generation.mjs` 1(`generationText`)、`loop/report.mjs` 3(治理二處、`reportExtra`)、`loop/resume.mjs` 1(加派之 `validateSpec`)、`loop/status.mjs` 1、`search/governance.mjs` 1(`errLine`)、`sim/dream.mjs` 2(策略檔載入、`maintenance`)、`sim/replay.mjs` 1(策略函數);判準皆「已套」。
- **刻意不套**:拋出物必為 Error 者照讀 `message`——引擎自拋(`CliError`、`RSI_*`、選項檢查)、node 與 wsemi 之錯誤(參數解析、起子行程、刪檔、日誌歸檔)。`auto` 之鉤子失敗經 `hookFailureOf`(內用 `hookErrText`)。`RSI_ROUND_UNREADABLE` 等不帶使用端訊息之固定字樣不改。
- **盤點指令**:`git grep -nE --untracked "^[^*]*(hookErrText|errStackText)\(" -- src ':!src/core/hookResult.mjs'`(18);自寫者 `git grep -nE --untracked "String\(\(?(e|err) && " -- src`(0;改前 17,含註解一列)。
- **測試**:`unit-thrownText`(TT01 逐值表,TT02 ~ TT05 各站點之接線)、`unit-hookResult`(HR01)、`unit-exploreRecover`(R10 釋放紀錄之內容)、`unit-resumeFix`(RF15b)。
