# 現況(w-recursi)— 2027-01-02

> 只記現況,不寫過程(過程在 `../exp/`)。接續工作先讀本檔;完成一項功能或結束一輪工作即更新。
> **路徑基準**:原始碼在 `src/`,下文檔案路徑除已標 `src/`、`test/`、`toolg/` 者外皆相對 `src/`。

## 身分與位置

- 套件名 `w-recursi`:通用遞迴自我改進(RSI)迴圈,領域無關(領域以依賴注入接上)。`package.json` 之 `version` 設 1.0.0(首發版號由發布流程升為 1.0.1);`main` 指 `dist/w-recursi.umd.js`(來源 `src/WRecursi.mjs`,預設匯出 index 之全部 API + `protocol` 一組)。
- 依賴:`wsemi` ^1.9.136(其要求 Node.js 24 以上;`src/` 只引用三十一個單檔,集合以 `unit-package` ② 為準;2027-01-01 增 `wsemi/src/fsGetAbsPath.mjs`〔REC-28〕、`getErrorMessage.mjs`〔REC-29〕、`genErr.mjs`〔`loop/resume.mjs`〕;2026-12-29 增 `wsemi/src/cloneData.mjs`〔策略所得之副本;REC-08〕、`isbol.mjs`〔布林選項;REC-25〕、`setOwnKey.mjs`〔外來鍵之寫入;REC-26〕、`timeTZ2ms.mjs`〔改版時刻;REC-25〕;2026-12-25 增 `wsemi/src/strOneline.mjs`、`mdTable.mjs`、`mdQuote.mjs`、`mdGetSections.mjs`〔報告、選單、請求文、提案清單之 Markdown;REC-27〕、`fsAppendLine.mjs`、`chkFsResult.mjs`〔`core/jsonl.mjs` 之 `appendLine`;REC-02〕;2026-12-24 增 `wsemi/src/fsIsSameFile.mjs`〔進入點判定〕、`wsemi/src/fsReadJson.mjs`〔`--args-file` 之讀取〕,皆在 `core/cli.mjs`,與 `wsemi/src/fsIsFile.mjs`〔`cli.mjs` 之 `--config` 之檔之有無〕;2026-12-21 增 `wsemi/src/delay.mjs`〔`core/lock.mjs`、`core/jsonl.mjs` 之同步等待,`useSync: true`〕,`execProcessListSync` 改為 `execProcessList` 之同步模式;2026-12-20 增 `wsemi/src/isFileName.mjs`〔`core/optNum.mjs` 之單一檔名片段判定〕、`wsemi/src/getOptReader.mjs`〔`core/optNum.mjs` 之 `readerOf`〕、`wsemi/src/isstr.mjs`、`wsemi/src/isfun.mjs`〔字串 / 函式判定〕;2026-12-19 增 `wsemi/src/isestr.mjs`、`wsemi/src/fsDeleteFolderSafe.mjs`〔REC-25,`eval/runner.mjs`、`search/arms.mjs`〕;2026-12-12 增 `wsemi/src/genID.mjs`〔續跑之 job tag 與加派請求檔名之亂碼〕、`wsemi/src/execProcessListSync.mjs`〔認領與心跳之 pid 重用判定〕,皆在 `loop/resume.mjs`,REC-24;其餘六個:`wsemi/src/getTrace.mjs`〔2026-11-14,`core/jsonl.mjs` 之觀察回調〕、`wsemi/src/iseint.mjs`〔2026-11-16,`tree/store.mjs` 之 `maxTransient` 正整數判定,2026-12-07 另用於 `core/cli.mjs` 之 `int` 旗標〕、`wsemi/src/isPathInside.mjs`〔2026-11-30,`core/writeRoot.mjs` 之寫域守門與 `cli.mjs` 之 `--out` 守門;REC-22〕,及 2026-12-07 新增(REC-23)之 `wsemi/src/isPidAlive.mjs`〔`core/proc.mjs` 之行程存活判定〕、`wsemi/src/isenum.mjs`〔`core/jsonl.mjs`、`core/cli.mjs`、`loop/auto.mjs`、`loop/generation.mjs`、`eval/runner.mjs` 之有效數字判定〕、`wsemi/src/isPlainObj.mjs`〔`core/cli.mjs` 之 `--args-file` 內容判定〕;`src/` 所用之 `lodash-es` 由其依賴帶入,故不另宣告);devDependencies:`w-package-tools`(`toolg/`;mocha 隨之安裝)。
- 被誰用:使用端專案以路徑深層匯入 `w-recursi/src/index.mjs`、`w-recursi/src/protocol.mjs`、`w-recursi/src/search/arms.mjs` 等(套件不設 `exports`;需求出處使用端 Gitea #95),另有大量封存腳本經轉發檔引用 `src/**` 全部檔案;`test/` 隨 npm 包發布(使用端以此夾之 mocha 測試守門),`test/tools/toy.mjs`、`toyArms.mjs` 亦被深層匯入。
- 發布狀態:`package.json` 之版本 1.0.75;2027-01-01 之改動晚於 1.0.75。下文與〈功能〉表中標「未提交、未發布」之較早各條皆為當時之紀錄,今已在版控內;發布與推送由套件維護者處理。
- 2026-11-10(使用端 Gitea #127):`eval/runner.mjs` 之 worker `spawn` 補 `windowsHide: true`,`test/` 內起子行程之呼叫同補(REC-20);`runJobs` 介面與其他行為未變。
- 2026-11-14:①治理(使用端 Gitea #138;新檔 `src/search/governance.mjs`,REC-21):提案帳、主控審定、臂目錄以擴充演進、起跑之把關、收件匣與 CLI `proposals` / `decide` / `--ack-pending`;審定之提交點為擴充檔(中斷後補記)、他實例起跑即重載(`rsi.syncArms`)、把關之終檢與取號同鎖、試建時核對 `cfg.arms.use`;未用治理者逐字不變(改前改後對拍 0 差異)。②原子寫不再退回直接覆寫(第 429 項;REC-02):改名重試用盡即拋 `ERSI_ATOMIC_RENAME`,`atomicStats.fallbacks` 改為 `giveUps`,`writeFileAtomic` 增 `opt.retryMs` / `opt.onTrace`、拋錯前盡力刪暫存檔(刪不掉 ⇒ `tmpLeft`);`withLock` 之建鎖夾 EPERM / EACCES / EBUSY 視同被占用、死鎖夾刪不掉時亦依逾時拋錯(REC-01)。
- 2026-11-14(使用端 Gitea #144,治理之五項不足 + 排程第 456 項):①停用之臂、修訂了 `selectable` / `status` 之臂納入 `lenientIdsOf`,本就不可選之 lenient 臂之未登錄落成名不報錯不警告,寬鬆另以「名」為單位(`lenientNamesOf`:共用落成名之他臂同此)⇒ 「由生效目錄之可選臂推導算子」之領域停用某臂後之下一次組裝不再拋錯;②修訂之 patch 以 `null` 刪除非必填鍵(必填欄拒)、`undefined` 視同未給、寫入擴充檔之項須為純資料;③`realize` 之 `{id}` 由引擎代換為鎖內配出之 id(API 與 CLI);④`lenientIdsOf` 自 `index.mjs` 匯出(另新增匯出 `lenientNamesOf`);⑤匯入介面未實作(主控初判,見缺口);第 456 項:`withLock` 之持有者檔為持有之憑證(改名取得後核對,回收於同一鎖夾接手、不刪夾;回收途徑寫入後確認無他方進行中之取得、否則撤回;釋放持有者檔不在即不刪)。外審(Argon 兩輪)所提之 `cfg.arms.use` 收嚴、`undefined`、補記沿用 id、`nextArmId` 不重複亦已修。`extensions.json` 之格式不變(新增:revise 之 patch 可含 `null` 值),既有狀態根可續用;鎖夾之 `owner` 格式不變,另有暫時之 `owner.dead-*` / `owner.rel-*`(皆在鎖夾內)。
- 2026-11-16(使用端 Gitea #157,**未提交、未發布**):評估器拋出之值帶 `transient: true`(嚴格 `=== true`)= 暫時性失敗(非候選本身之問題,如外部資源一時不可用)⇒ 前緣結案不計 `retries`、另記 `transients` / `transientNote`(只留最近一次)/ `lastErrorAt`;選配 `cfg.frontier.maxTransient`(wsemi `iseint` 判為正整數才設上限,其餘 = 不設)達上限 ⇒ `blocked`。`runJobs` 兩種模式之失敗列、error 節點 `notes`、`frontierOutcomesOf` 之該筆、`resolveFrontier` 之回傳(有才帶 `transient`)、`summary.nTransient`(有才帶)與報告「前緣結案」附字樣皆有;未拋此標記之領域逐字不變(REC-10)。`src/` 新增引用 `wsemi/src/iseint.mjs` ⇒ `unit-package` ② 之 wsemi 引用集合與 `toolg/gDistRollup.mjs` 之盤點註解同步更新(REC-18)。需使用端領域於評估器拋錯處加 `transient: true` 才生效(使用端之接線另案)。
- `dist/`、`docs/` 為產製物(`dist/` 在版控內);2026-11-14 #144 輪本機以 `toolg/gDistRollup.mjs` 重建 `dist/`(含上列改動,PR04 綠;發布時由發布流程再重產);`docs/` 未重產。
- 2026-12-19(晚於 1.0.59):設定鍵之無效值處置(REC-25;新檔 `src/core/optNum.mjs`,`reclaimJobDirs` 之 `days` 刪夾缺陷、`tag` 路徑從嚴)、續跑之後續(續跑輪報告臂數、結案輪之未處理加派、`rsi.lastRound()`、`ADD_CODE_TEXT`)、`runJobs` 之 `opt.onTrace`、`toolg/gDistRollup.mjs` 之 external 由 `src/` 推導、`unit-atomic` 壓力案改事件同步;本機以 `toolg/gDistRollup.mjs` 重建 `dist/`(發布時由發布流程再重產),`docs/` 未重產。
- 2026-12-19(晚於 1.0.61,第 1373 項):決定刪除或回收時機之鍵(`reclaimJobDirs` 之 `days`、`runJobs` 之 `reclaimDays`、`withLock` / `claims` / `reclaimStale` 之 `staleMs`、`generation.ttlMs` / `heartbeatStaleMs`、`markerStale` 之 `heartbeatStaleMs`、策略開發之 `ttlMs`)由「無效取預設」改為給了而無效即拒(`null` / 未給仍預設;`createRsi` 組裝期即拒;REC-25;`core/optNum.mjs` 之 `strictNumOr`;README〈Breaking changes〉);`dist/` 未重建(發布時由發布流程重產)。下游盤查:唯一下游之 `createRsi` 呼叫不傳上列任一鍵。
- 2026-12-19(晚於 1.0.62,第 1389 項;1.0.63 起):含時機鍵或刪除對象選擇鍵之 opt / cfg 節本身「給了非一般物件」由「視為未給」改為拒(`core/optNum.mjs` 之 `strictObjOr`;站點全集見 REC-25;README〈Breaking changes〉);`dist/` 未重建。下游盤查:唯一下游不呼叫受影響之入口、`createRsi` 不傳 `claims` / `generation` / `policyDev` / `runner` 節。
- 2026-12-19(第 1389 項續;1.0.63 起):寫入 / 刪除位置之路徑鍵給了而無效即拒(`strictPathOr`;`runJobs`、`reclaimJobDirs`、`createRsi` / `checkCfg`、`makePaths`、`withLock`);`clearGenRequest` 只有 `opt` 整個未給才清除任何標記,給物件只清 `round` / `seen` 所選者、未知鍵拒(REC-25);`dist/` 未重建。下游盤查:唯一下游不呼叫 `clearGenRequest`、`runJobs`、`reclaimJobDirs`、`withLock`,其 `createRsi` 只傳字串之 `root`、不傳 `tmpDir` / `runner`,`makePaths` 只給 `root`。
- 2026-12-20(晚於 1.0.63):由呼叫端給、組成將被建立或刪除路徑之名稱 / 片段須為單一檔名片段(`withLock` 之 `opt.name`、節點 id 之寫入站點;原 `name` 含 `..` 時鎖夾落在 `dir` 之外,過期回收刪掉他處之夾);`putNode` 缺 id 改為先拋再建夾(REC-25;`core/optNum.mjs` 之 `strictChildPath`;README〈Breaking changes〉);`dist/` 未重建。下游盤查:唯一下游不呼叫 `withLock`、`store` 之寫入方法。
- 2026-12-20(晚於 1.0.65,第 1397 項):①時機鍵與其節之嚴格讀取改用 wsemi `getOptReader(…, { name })`(`core/optNum.mjs` 之 `readerOf`,自寫之 `strictNumOr` / `strictObjOr` 移除;訊息逐字不變;上列 2026-12-19 兩條所稱之 `strictNumOr` / `strictObjOr` 即今之 `readerOf(…).strictNum` / `readerOf`);②寫域守門與 CLI `--out` 守門之實體位置判定改用 wsemi `isPathInside` 之 `real` 模式,**實體位置讀不到(懸空之連結、權限等)由放行改拒**(REC-13、REC-22;README〈Breaking changes〉);③`typeof` 之字串 / 函式判定改 wsemi `isstr` / `isfun`。`dist/` 未重建(發布時由發布流程重產)。
- **pm2096 2027-01-01**(晚於 1.0.75;README〈Breaking changes〉):
  - 相對路徑於呼叫當時定案(REC-28):`runJobs`、worker、`releaseSlots`、`withLock`、心跳、`createRsi` 之 `runnerOpt()`、命令列之 `--config` / `--out`。回傳值、訊息與紀錄檔之路徑文字不變,既有工作夾之判定不受影響(`jobKey` 不含路徑)。
  - 使用端函數之拋出物轉文字只經 `hookErrText` / `errStackText`(REC-29);`protocol` 之匯出名不變。
  - `loop/resume.mjs` 之錯誤以 wsemi `genErr` 組成,讀檔經 `fsReadJson`(`ENOTDIR` 亦視為檔不存在;REC-24);前緣列之備註逾 160 字者以 `...` 標示且不切開代理對。
  - 未知鍵之訊息隨 wsemi 1.9.136 附 `(unknown key: …)`(REC-25)。
  - 維持原寫法:`core/jsonl.mjs` 之 `readJson`(換用 `fsReadJson` 則 `Buffer`、`URL` 路徑由照讀變為回預設值)、各檔之 `lodash-es/isPlainObject`(換用 wsemi `isPlainObj` 則模組命名空間等物件之規格雜湊改變;REC-03)。
  - 驗證:新增與改寫之案逐案對改前之 `src` 為紅、對現行為綠(`unit-pathAtCall` PC03 為對照,兩者皆綠;`unit-cfgInvalid` CI29 之紅來自 wsemi 之訊息,與 `src` 無關);改動行之機械變異(抽樣)於 pm2096b(2027-01-02)處置完畢:各組之存活與逾時逐項補案後重跑被殺,或判為等價(附可重跑之重演腳本);`src` 未因此改動。全套結果見〈最近驗證〉。
- 2026-12-31(fd1939;晚於 1.0.74;README〈Breaking changes〉;`dist/` 未重建):
  - 接手開著之輪之前,與開新輪同樣先重讀臂目錄並重新選臂,有治理者於治理鎖內(REC-21、24);釋放認領逐項各自處理(REC-24)。
  - 補起之判定只認該 worker 啟動後所寫之列;無法寫成 JSON 之 `ctxOpt`、`protocol` 於建夾與取槽之前拒絕(REC-12)。
  - 布林選項只認自有鍵,`turning` 之 `push` 納入;`status` 之 `top` 無效值採 8;節點 id 之假值為同一訊息(REC-25)。
  - 計畫之三個陣列欄位以「給了而非 `null`」判定,元素須為一般物件;`ctx.useArms` 為副本(REC-08);載體名之後可為全形左括號(REC-15)。
  - 文件改為與程式相符:`costOf(node)`、`flags.vetoed`、認領之回收條件、輪內做夢只評當前策略、`cfg.beforeWrite` 只由命令列呼叫。
- 2026-12-29(rc1766;晚於 1.0.73;README〈Breaking changes〉;`dist/` 未重建):
  - 失敗之處置:worker 起不來或中途崩潰(REC-12)、認領後任一處拋錯(REC-24〈中途拋錯〉)、策略評分失敗(REC-09)、毀損之策略開發請求標記(REC-25),皆不懸置、不留遺留認領、不中斷後續輪。
  - 輸入之檢查:布林選項、節點 id、領域物件及其物件鍵、目錄層表(REC-25、03、07、15);`--set` 之整數(REC-14)。
  - 先檢查後寫入:乾跑與被拒之起跑不建檔、`--mode arms --out` 屬寫入類(REC-14)、建夾守寫域(REC-13)、把關以實際要跑之輪號(REC-21)。
  - 策略:所得為副本、檔案以內容雜湊載入而沿用模組(REC-08);只有當前策略時亦可判飽和(REC-09);v0 為 0.2.1(0 為有效預算、載體項帶 `origin.carrier`)。
  - 轉折點與臂:差異以路徑各段為準、來源父亦須合父條件、`transferBlock` 之詢問時點(REC-17)、依賴鏈與循環依賴、載體名(REC-15)。
- 2026-12-25(rc1592;晚於 1.0.70;README〈Breaking changes〉;`dist/` 未重建):
  - Markdown 之單行列、表格、引用、切章改用 wsemi 共用函數,自寫之 `mdLine`、`mdCell` 移除;生成請求文、鉤子失敗列、升版紀錄一併納入(REC-27)。
  - `appendLine` 改為 wsemi `fsAppendLine` 之包裝:一次一列、自動建上層資料夾、系統錯誤只帶 `code`,輸入無效者只帶 `reason`(REC-02)。
  - 套件自寫之紀錄檔(`policies/scores.jsonl`、`policies/changelog.md`、`tree/lore.jsonl`、worker 之 `out_w<i>.jsonl`)經 `appendLineNamed`、`appendJsonlNamed` 附寫,寫不進時訊息指名該檔並保留 `code`;升版紀錄者另註明新版策略已生效(REC-02)。
  - 槽位命令列移至新檔 `core/slotsCli.mjs`,`core/slots.mjs` 只留函數(REC-14、19)。
  - `parseCli` 之同一選項只可給一次(REC-14);`clearGenRequest` 之未知鍵改由 `getOptReader` 判(REC-25)。
  - `readStrict` 與 worker 之參數、佇列、工作清單毀損時不帶內容(REC-02)。
- 2026-12-24(rc1441;晚於 1.0.69;README〈Breaking changes〉;`dist/` 未重建):
  - 寫入共用紀錄之上限(取槽之 `want` / `max`、`runJobs` 之 `slots.max`、`cfg.budget.maxGlobalWorkers`)給了而無效即拒,`.max` 檔只採正整數(REC-25〈共用上限〉);`cfg.governance.maxPendingRounds` 收十進位數字字串。
  - 錯誤訊息不回顯給入值(REC-14、REC-15);是否已知以自有鍵判定、外來名稱之累計用 `Map`(REC-26)。
  - 追加 jsonl 前檔尾缺換行者先補換行,`appendLore` 先移除殘列(REC-02);進入點判定比對實際檔案(REC-14);報告、臂選單與提案清單之單行列不被換行截斷(REC-27)。
  - 只含空白之列視同空行、檔首之 BOM 不屬內容而不改寫原檔、`readJson` 與節點檔之內容毀損為固定訊息(REC-02);`--config` 之檔與 `--node` 之節點不存在 ⇒ 離開碼 2,多值輸入之訊息附位置或個數(REC-14)。
  - `protocol.mjs` 匯出 `appendLine`(REC-16)。
- 2026-12-22(rd1457;晚於 1.0.68):一般數值鍵改用 wsemi `getOptReader` 之 `rd.int` / `rd.num` 讀取,`core/optNum.mjs` 之 `intOr` / `numOr` 移除;逐值行為不變,差異為只讀自有屬性、`-0` 讀為 `0`、`debug: true` 印警告;無作用之 `slots.staleMs` 傳遞移除(REC-25;README〈Breaking changes〉)。`dist/` 未重建。

## 佈局

- 原始碼全在 `src/`(36 檔):根層 `index.mjs`(`createRsi` 組裝與 `CFG_KEYS`)、`protocol.mjs`(協定件 barrel)、`WRecursi.mjs`(聚合入口)、`cli.mjs`(通用 CLI),子目錄 `core/`(canonical、cli、domainContract、hookResult、jsonl、lock、optNum〔2026-12-19,REC-25〕、paths、proc、slots、slotsCli〔2026-12-25,槽位之命令列,REC-14〕、writeRoot)、`tree/`(store、view、node、alias)、`search/`(operators、policyV0、turning、arms、governance)、`loop/`(explore、auto、status、report、generation、policyDev、resume〔2026-12-12,輪內續跑與加派,REC-24〕)、`sim/`(dream、replay)、`eval/`(runner、worker)。
- `test/`:`unit-*.test.mjs`(63 檔;2027-01-01 加 `unit-pathAtCall`、`unit-thrownText`;2026-12-29 加 `unit-runnerSpawnFail`、`unit-exploreRecover`、`unit-dreamGuard`、`unit-turningDiff`、`unit-armsCarrier`、`unit-inputGuard`、`unit-cliDry`;2026-11-14 加 `unit-governance`、2026-11-16 加 `unit-frontierTransient`、2026-12-07 加 `unit-numInput`、2026-12-12 加 `unit-resume`、`unit-resumeFix`、2026-12-19 加 `unit-cfgInvalid`)、`tools/`(2027-01-01 加 `pathAtCallChild.mjs`〔切換工作目錄之子程序〕;2026-12-22 加 `dbgWarnChild.mjs`〔`debug: true` 警告之子程序〕;2026-12-19 加 `lockHoldChild.mjs`〔持鎖之子程序〕;2026-12-12 加 `resumeChild.mjs`〔續跑之子程序:跑到第 N 個節點後停住待殺〕;玩具領域 `toy.mjs`、`toyArms.mjs`、`toyConfig.mjs`、子程序輔助件、`tmpdir.mjs`、`jsdocExamples.mjs`;2026-11-14 #144 加 `childEvents.mjs`〔起子程序並以其輸出為事件同步點〕、`lockRaceChild.mjs`、`governChild.mjs`、`derivedDomain.mjs`〔由生效目錄之可選臂推導算子之玩具領域〕)、`fixtures/`(兩份舊版輸出快照)。
- `toolg/`:標準六支(`addVersion`、`modifyReadme`、`cleanFolder`、`gDocsExams`、`gDistRollup`、`genDocsDist`);`g.mjs`:離線範例(玩具領域跑 4 輪探索 + 狀態 + 做夢,不連網);`dist/`、`docs/` 為產製物(未追蹤)。
- 編譯:`node toolg/gDistRollup.mjs` 產出 `dist/w-recursi.umd.js`(`runin: 'nodejs'`;external = `src/` 引用之 node 內建模組,由原始檔之 import 推導〔2026-12-19;現為 `child_process crypto fs module path url util zlib`〕,`src/` 新增引用即自動納入;`lodash-es/*` 單函數路徑打包進 dist);警告一條(umd 以 browser 環境編譯時提示 node 內建模組,皆已 external);dist 以 `require` 載入之鍵集合(含 `protocol`)與型別同 `src/WRecursi.mjs`;`protocol` 45 鍵(2026-12-24 增 `appendLine`)。
- JSDoc:`src/` 匯出函數 144 個,說明、`@param`、`@returns`、`@example` 皆全;匯出常數 33/33(2027-01-01 以 `test/tools/jsdocExamples.mjs` 之 `docBlocksOf` 重盤);`@example` 皆經 `unit-package` ⑤ 實跑核對。

## 最近驗證

| 日期 | 項 | 結果 |
|---|---|---|
| 2027-01-02 | 相對路徑於呼叫當時定案、拋出物轉文字單一作法、續跑讀檔與訊息(pm2096;晚於 1.0.75)與其改動行機械變異之補案(pm2096b)後全套(`npm test`,經測試鎖) | 836 通過／0 失敗／0 待決;機械變異(抽樣):存活與逾時逐項補案後重跑被殺,或判為等價(附可重跑之重演腳本),未改 `src` |
| 2026-12-31 | 接手前重讀臂目錄、逐項釋放認領、補起判定、布林選項只認自有鍵、計畫檢查(fd1939;晚於 1.0.74)後全套(`npm test`,經測試鎖) | 811 通過／0 失敗(61 檔);新增與改寫之案對改前之 `src` 18 紅;逐項改回 17 項皆轉紅;機械變異 316 項:首輪殺 225,補案後再殺 83,其餘 8 項判為等價 |
| 2026-12-29 | worker 起不來與中途崩潰、輪次中途失敗之釋放認領、策略所得為副本與內容不變只載入一次、乾跑與被拒不留檔、節點 id 與布林選項給錯即拒(晚於 1.0.73)後全套(`npm test`,經測試鎖) | 791 通過／0 失敗／0 待決;新增 90 案對改前之 `src` 75 紅(其餘 15 案為對照);逐項改回 46 項皆轉紅;新舊對拍(六輪探索、轉折、做夢、自動、續跑、子行程評估)內容不同 0 檔;變異檢查抽樣 200 項,161 項於首輪被抓到、20 項重跑後被抓到、19 項為等價(附逐步推演) |
| 2026-12-25 | 套件自寫之紀錄檔寫不進時指名該檔、補測四處(晚於下列全套)後,受影響之測試檔逐檔(未跑全套) | 16 個測試檔 297 通過／0 失敗／0 待決;`unit-resumeFix` RF06 首次為紅,同檔重跑 48/48(當時機器忙碌,查程序清單單次 9 ~ 28 秒,上限 30 秒,逾時則依設計視為存活);新增 12 案:釘住「指名該檔」者對改前之 `src` 紅,補測四處(REC-27 層代號、`parseCli` 位置參數、`requestMustOf` 兩種標題)對改前之 `src` 即綠、以改回驗證;逐項改回 17 項皆轉紅 |
| 2026-12-25 | Markdown 單行、表格、引用、切章與附加一列改用 wsemi 1.9.127 之共用函數、槽位命令列獨立成檔、解析錯誤不帶內容、同一選項只可給一次(晚於 1.0.70)後全套(`npm test`,經測試鎖) | 689 通過／0 失敗／0 待決;新增與改寫之案對改前之 `src` 紅、對照案綠;變異檢查(改動行,依原始檔分組)首輪之存活者以 GE07 之幅度、GV26、SL06、AR16b 補案 |
| 2026-12-24 | 空白列與檔首之 BOM、內容毀損之固定訊息、自有鍵與單行列之補漏、命令列訊息附位置、`protocol` 匯出 `appendLine`(晚於 1.0.69)後,受影響之 35 個測試檔逐檔(未跑全套) | 426 通過／1 失敗／0 待決;失敗為 `unit-protocol` PR04(`dist/` 未重建;以現行 `src` 於暫存夾建置之 dist 跑則 5/5 綠);新增與改寫之案對修前之 `src` 23 紅;逐項改回 30 項皆轉紅 |
| 2026-12-24 | 寫入共用紀錄之上限從嚴、訊息不回顯給入值、檔尾缺換行之附寫、進入點判定、報告表格之換行(rc1441;晚於 1.0.69)後全套(`npm test`,經測試鎖) | 543 通過／0 失敗／0 待決;新案對修前之 `src` 紅、對照案綠;變異檢查(改動行全範圍 1421)首輪殺 1339、存活 69、逾時 13(35 項以補案、完整檔或重跑後全殺,47 項等價附可重跑之證據) |
| 2026-12-22 | 一般數值鍵改用 `rd.int` / `rd.num`、移除 `intOr` / `numOr` 與無作用之 `slots.staleMs` 傳遞(晚於 1.0.68,未提交、未發布)後全套(`npm test`,經測試鎖) | 494 通過／0 失敗／0 待決;`unit-cfgInvalid` 48 案另連跑 10 次皆綠;同檔對修改前之 `src` 44 通過、4 紅(CI12 匯出清單、CI39 只讀自有屬性、CI40 警告、CI41 `slots` 鍵,皆本輪有意之差異);逐值對拍(42 站點 × 45 輸入)非預期差異 0;變異檢查(改動行全範圍 344)首跑殺 293、存活 49、逾時 2(45 項補案後重跑全殺,6 項列等價附可重跑之證據) |
| 2026-12-20 | 時機鍵改用 wsemi `getOptReader`(`ropt.name`)、寫域守門與 `--out` 拒絕讀不到實際位置之目標(懸空連結等)、裸 `typeof` 收斂為 `isstr`/`isfun`(晚於 1.0.65)後全套(`npm test`,經測試鎖)連跑兩次 | 489 通過／0 失敗／0 待決(每次);新案 WR10、WR11、GV21／GV22 之 `unreadable` 列、CI37 對修前之 `src` 5 紅、修後全綠;變異檢查(改動行全範圍 337)首跑殺 260、存活 77(50 列補案後重跑全殺,27 列等價附可重跑之證據) |
| 2026-12-20 | 組寫入 / 刪除路徑之名稱須為單一檔名片段(鎖名、節點 id;REC-25;晚於 1.0.63)後全套(`npm test`,經測試鎖)連跑兩次 | 483 通過／0 失敗／0 待決(每次);`unit-cfgInvalid` CI35、CI36 對修前之 `src` 2 紅、修後全綠;變異檢查(改動行全範圍 65)首跑殺 60、存活 5(4 列補案後重跑全殺,1 列等價附可重跑之證據) |
| 2026-12-19 | 設定鍵之無效值處置與續跑後續(REC-25、18、19、24;晚於 1.0.59,未提交、未發布)後全套(`npm test`,經測試鎖)連跑三次 | 459 通過／0 失敗／0 待決(每次);`unit-cfgInvalid` 22 案對修改前之 `src` 22 紅、修改後全綠;變異檢查(改動行抽樣 150／882)之存活與逾時逐列處置完畢(補案後重跑被殺,或列等價理由);外審一輪(5 條:屬實 3、部分屬實 2) |

## 功能現況(對應規則帳本)

| 功能 | 狀態 | 規則／測試 |
|---|---|---|
| 發現樹(節點 / 前緣 / lore)、鎖、原子寫、認領、前緣結案、拒絕存根 | 落地 | REC-01、02、05、10;`unit-store`、`unit-lock`、`unit-atomic`、`unit-frontierOutcome` |
| 前緣結案之暫時性失敗(評估器拋 `transient: true` ⇒ 不計 retries、記 `transients`;選配 `frontier.maxTransient`;兩種評估模式一致) | 落地(2026-11-16;未發布) | REC-10、18;`unit-frontierTransient` FT01 ~ FT10 |
| 身分(規格雜湊、節點 id)、輪夾之名與序、原子取號(撞號後取「重新探查」與「前次 + 1」之大者,不跳號;2026-12-02 第 810 項) | 落地(2026-12-02 修正;未發布) | REC-03、04;`unit-canonical`、`unit-roundId` RI01 ~ RI09、`unit-concurrency` |
| 全域 worker 槽位(原子建槽、租約、死槽回收;查詢與回收之命令列在 `core/slotsCli.mjs`〔2026-12-25〕) | 落地 | REC-06、14;`unit-slots`、`unit-slotsAtomic`、`unit-runnerQueue` |
| 算子登錄、通用預設策略、策略視圖與靜態檢查、轉折點提取與產生端守門、展開鉤子、臂排除 | 落地 | REC-08、17;`unit-operators`、`unit-policy`、`unit-view`、`unit-turning`、`unit-proposalBlock`、`unit-childBlock`、`unit-excludeArm`、`unit-policyLoad`、`unit-turningDiff`、`unit-dreamGuard` |
| 評估器介面(spawn / inProcess)、動態佇列、補槽、worker 之啟動失敗與補起、工作夾提交與回收、續跑重試 | 落地 | REC-12;`unit-runnerSpawnFail`、`unit-worker`、`unit-runnerQueue`、`unit-runnerCleanup`、`unit-runnerRetry` |
| 做夢(重放、時間切分、回溯、飽和)、單調接受、保底(探索 / 結構)、維護旗標、同批互斥、輪之截止點、評分失敗之處置 | 落地 | REC-09;`unit-dreamGuard`、`unit-replay`、`unit-replayAlias`、`unit-replayCarrier`、`unit-auto`、`unit-dreamGate`、`unit-autoDeadline`、`unit-structural`、`unit-stress` |
| 欠額觸發生成(標記、心跳、失效接手、早退計連續欠額與內嵌現行文、認領後計欠額)、策略開發請求 | 落地 | REC-11;`unit-genRequest`、`unit-genStreak`、`unit-genEmbed`、`unit-debtClaims`、`unit-roundPlanned`、`unit-replanFill` |
| 領域介面與 cfg 契約、行為別名短路提示 | 落地 | REC-07;`unit-domainContract`、`unit-cfgContract`、`unit-aliasPreJob`、`unit-inputGuard` |
| 臂目錄(注入、選臂、限臂、組合、覆蓋、選單、CLI) | 落地 | REC-15;`unit-arms`、`unit-armsCarrier` |
| 治理:代理之三層之主控層(提案帳、審定、臂目錄以擴充演進、擴充之臂未登錄則不可選、起跑之把關、收件匣、CLI `proposals` / `decide` / `--ack-pending`) | 落地(2026-11-14;1.0.9 已發布) | REC-21;`unit-governance` GV01 ~ GV12 |
| 治理之補強(Gitea #144):停用 / 改可選與否之臂之 lenient 與寬鬆之名(共用落成名)、patch 之 `null` 刪除與純資料、`realize` 之 `{id}`、`lenientIdsOf` / `lenientNamesOf` 匯出 | 落地(2026-11-14;未發布) | REC-21 ⑪ ~ ⑬;`unit-governance` GV13 ~ GV17、`unit-protocol` |
| 原子寫不退回直寫(有界重試、用盡拋錯、觀察回調)、鎖之建夾暫時性錯誤視同被占用 | 落地(2026-11-14;1.0.9 已發布) | REC-01、02;`unit-atomic` AT10 ~ AT12、`unit-lock` |
| 鎖之持有者檔為持有之憑證(回收與釋放先改名取得再核對;第 456 項) | 落地(2026-11-14;未發布) | REC-01;`unit-lock` |
| 寫域守門、命令列統一解析器、鉤子失敗之結果形 | 落地 | REC-13、14;`unit-writeRoot`、`unit-cli`、`unit-cliArgsFile`、`unit-cliGiven`、`unit-hookResult`、`unit-cliDry`、`unit-inputGuard`(I10) |
| 認領後中途拋錯之釋放與接續、布林選項之拒收、乾跑與被拒之起跑不留檔、把關之輪號 | 落地(2026-12-29;晚於 1.0.73) | REC-14、21、24、25;`unit-exploreRecover`、`unit-inputGuard`、`unit-cliDry` |
| 公開面(兩入口、聚合入口、匯出快照)、發布面、依賴與按需引入、打包清單、JSDoc 覆蓋與範例實跑、去識別、深層路徑穩定 | 落地 | REC-16、18、19;`unit-protocol`、`unit-package` |
| 起子行程一律 `windowsHide: true`(runner 之 worker 起程;`src/`、`test/`、`toolg/` 全站點盤點守門) | 落地 | REC-20;`unit-runnerSpawnHide` |
| 路徑內判定:寫域守門與 CLI `--out` 守門皆用 wsemi `isPathInside`(帶 `{ path }`);governance 夾下以 `..` 起首之名亦拒;`arms --out` 與 `proposals --out` 同守,被拒不初始化狀態根;寫域守門另拒檔案系統根本身、含 NUL 等邊界輸入;兩守門之實體位置以 wsemi `real` 模式判定,讀不到(懸空之連結、權限等)一律拒(README〈Breaking changes〉) | 落地(2026-11-30;實體位置部分 2026-12-20,晚於 1.0.65;`dist/` 待發布流程重產) | REC-13、22;`unit-governance` GV21、GV22,`unit-writeRoot` WR07 ~ WR11 |
| 輪內續跑與加派(`cfg.resume === true` 才啟用,預設關;未設 ⇒ 計畫、summary、job 工作夾名與改前逐字同):中斷之輪以 `plan.json.resumable` 與完成紀錄 `nodes/<id>.json` 接續(節點清單 = `plan.json.items` ∪ 已受理之加派)、`rsi.resumableRound()`、`rsi.addToRound(req, opt)`(只收末輪;閘門含本輪之臂限制與 `childBlock`;結果碼 `ADD_CODES` 以深層路徑 `src/loop/resume.mjs` 取用,`index.mjs` 之具名匯出不變)、`explore` 之 `opt.expectRound` / `opt.resume` / `opt.shouldPause`、心跳與認領皆已死之舊開著之輪於開新輪前結案(`summary.abandoned`、加派記 `roundAbandoned`、`resumed.json` 留紀錄)、pid 重用之存活判定(程序啟動時刻);runner 同程序模式之 `pullMs` 以 `isenum` 判、空閒等候可被喚醒;乾跑與 `resume: false` 不接續 | 落地(2026-12-12;邏輯在 `loop/resume.mjs`;未提交、未發布;`dist/` 待發布流程重產) | REC-24、REC-18(wsemi 單檔增為八個)、REC-19(34 檔)、REC-23(`pullMs`);`unit-resume` RS01 ~ RS11、`unit-resumeFix` RF01 ~ RF37 與 RF02b |
| 設定鍵之無效值處置:選配數值鍵退回預設、刪除與寫入目標(`reclaimJobDirs`、spawn 之 `tag`)從嚴拋錯;`runJobs` 之 `opt.onTrace`;刪夾收斂為 wsemi `fsDeleteFolderSafe`;一般數值鍵以 wsemi `getOptReader` 之 `rd.int` / `rd.num` 讀(只讀自有屬性)(README〈Breaking changes〉) | 落地(2026-12-19;晚於 1.0.59;讀取器部分 2026-12-22,晚於 1.0.68) | REC-25、18、19;`unit-cfgInvalid` CI01 ~ CI16、CI39、CI40、`unit-runnerQueue`(onTrace) |
| 寫入共用紀錄之上限給了而無效即拒(`strictInt`;先於建夾與任何寫入;`createRsi` 組裝期拒) | 落地(2026-12-24;晚於 1.0.69) | REC-25;`unit-slots` SL00 ~ SL05、`unit-cfgInvalid` CI42 ~ CI44、`unit-governance` GV24 |
| 錯誤訊息不回顯給入值、以自有鍵判定是否已知 | 落地(2026-12-24;晚於 1.0.69) | REC-14、15、26;`unit-cliArgsFile` AF05 ~ AF11、`unit-cli`、`unit-arms` AR08 ~ AR10、AR13、`unit-governance` GV23、`unit-store` ST05、`unit-operators`、`unit-domainContract` |
| 相對路徑於呼叫當時定案 | 落地(2027-01-01;晚於 1.0.75) | REC-28;`unit-pathAtCall` |
| 使用端函數拋出任意值時取其文字而不再拋 | 落地(2027-01-01;晚於 1.0.75) | REC-29;`unit-thrownText`、`unit-hookResult` HR01、`unit-exploreRecover` R10、`unit-resumeFix` RF15b |
| 檔尾缺換行之附寫、空白列與檔首之 BOM、內容毀損之固定訊息(含 `readStrict` 與 worker 之輸入)、進入點判定(經目錄連結)、附加一列之契約與寫不進時指名該檔、報告、請求文、選單與提案清單之 Markdown 寫法、同一選項只可給一次 | 落地(2026-12-24;後三項與 `readStrict`、worker 為 2026-12-25,晚於 1.0.70) | REC-02、14、27;`unit-atomic` AT13 ~ AT30b、`unit-store` ST04、ST06 ~ ST08、`unit-auto`、`unit-worker`、`unit-writeRoot` WR12、WR13、`unit-cli`、`unit-cliGiven` CG04 ~ CG06、`unit-explore`、`unit-genEmbed` GE07、GE08、`unit-arms` AR11 ~ AR18、`unit-governance` GV25、GV26、`unit-hookResult` HR03、`unit-resumeFix` RF09、RF09b |
| 決定刪除或回收時機之鍵給了而無效即拒(`readerOf(…).strictNum`;存取器拋錯亦以固定訊息拒;`createRsi` 組裝期拒;刪資料前先拒) | 落地(2026-12-19;晚於 1.0.61;2026-12-20 改用 wsemi `getOptReader`) | REC-25;`unit-cfgInvalid` CI01、CI08 ~ CI10、CI14、CI14b、CI17、CI18、CI37,`unit-numInput` NI08b / NI08c,`unit-resumeFix` RF38;預設值邊界另見 `unit-lock`、`unit-store`、`unit-runnerCleanup` 之 2026-12-19 案 |
| 含時機鍵或刪除對象選擇鍵之 opt / cfg 節給了而非一般物件即拒(`readerOf`;`createRsi` 組裝期拒 `claims` / `generation` / `policyDev` / `runner` 節) | 落地(2026-12-19;晚於 1.0.62) | REC-25;`unit-cfgInvalid` CI02、CI19 ~ CI28 |
| 寫入 / 刪除位置之路徑鍵給了而無效即拒(`strictPathOr`;先於任何寫入與刪除);`clearGenRequest` 只有 `opt` 整個未給才清除任何標記,給物件只清 `round` / `seen` 所選者,未知鍵拒 | 落地(2026-12-19;晚於 1.0.62) | REC-25;`unit-cfgInvalid` CI19、CI29 ~ CI34 |
| 組路徑之名稱 / 片段須為單一檔名片段(鎖名、節點 id 之寫入站點;拒跳出夾外者,不建不刪) | 落地(2026-12-20;晚於 1.0.63) | REC-25;`unit-cfgInvalid` CI35、CI36 |
| 續跑之後續:續跑輪報告臂數取開輪時之紀錄、已結束輪之未處理加派補記 `roundClosed`、結案 `nAddRejected` 以實際筆數、`rsi.lastRound()`、`ADD_CODE_TEXT` / `ADD_CODES` 自 `index.mjs` 匯出 | 落地(2026-12-19;晚於 1.0.59,未提交) | REC-24;`unit-resumeFix` RF38 ~ RF45 與 RF39b、`unit-protocol` |
| 數值與時限輸入先判為有效數字(wsemi `isenum` / `iseint` / `isPlainObj`):CLI `int` / `num` 與 `--args-file` 內容、`auto` 之 `deadlineAt`(給了而無效 ⇒ 探索前拋錯)與 `cfg.dream.minIntervalMs`、心跳之 `ms`(交給 `setInterval` 之延遲恆在 [1000, 2147483647])、`runJobs` 之 `reclaimDays`、`writeFileAtomic` 之 `retryMs`;行程存活判定改 wsemi `isPidAlive`(`pidAlive` 匯出名不變)(README〈Breaking changes〉) | 落地(2026-12-07;未提交、未發布;`dist/` 待發布流程重產) | REC-23、REC-18(wsemi 單檔增為六個);`unit-numInput` NI01 ~ NI10(40 案),`unit-package` ② |

## 已知缺口與待辦

**001. 輪內續跑之已知缺口(2026-12-12,REC-24;刻意不修)**:①結案之輪中,本程序或被重用之 pid 所持之 planned 認領,留待日後 `reclaimStale` 見 pid 已死才釋放;②`resumeClaims` 於認領之 pid 存活時於樹鎖內查程序清單(wsemi `execProcessListSync`,Windows 約 1.5 秒);③結案時任一非末輪之開著之輪之 `plan.json` 損毀 ⇒ 拋(嚴格,不略過);④spawn 模式不支援節點之間之暫停與執行中之加派(給 `shouldPause` 警告一次;執行中之請求於輪末記 `roundClosed`);⑤持有者存活而暫停中之輪(F12)不可接續、亦不結案,須待持有者結束;⑦pid 重用判定未用 `os.uptime()` 而以程序啟動時刻判(原因之一「改 external 須改 toolg」自 2026-12-19 已消),是否改回以開機時刻判待裁示。外審(2026-12-12)另指出、刻意不修者:①之 `reclaimStale` 只以 pid 存活判,未套 pid 重用之判定(改之即動未啟用者之行為);⑪`RSI_ADD_REJECTED` 之 `why` 原樣轉交領域鉤子之訊息(是否含規格之值由領域決定;JSDoc 已載)。

**00. 暫時性失敗(Gitea #157,2026-11-16)之已知限制**:①同 tag 之 `runJobs` 以 `retryFailed: true` 續跑時,同一 job 鍵若 out 檔留有舊失敗列,讀回以檔序後者為準,新舊失敗列之 `error` 與 `transient` 皆可能取到舊列(`eval/runner.mjs` 讀回之既有機制,`error` 字串同受影響;`explore` 每輪用新 tag 且不開 `retryFailed`,不經此路;外審所提,不修:需於 out 列加本次標識,會改列之形)。②`createContext` 失敗(同程序模式使整次 `runJobs` 拋出、子程序模式 worker 退出 ⇒「worker 無結果」)不屬暫時性標記之範圍;外部資源於評估器模組初始化時即不可用者,仍依一般錯誤計 `retries`(使用端若需要,宜於領域端起跑前檢查,或另案擴充)。③`DOMAIN_KEYS.evaluator.doc` 之說明字串增一句,故 `evaluator` 型別不符之 `createRsi` 錯誤訊息文字隨之多一句(其餘輸出不變)。

**0. 鎖之已知限制(REC-01;第 456 項修正後,2026-11-14)**:競態已修(持有者檔改名取得後核對、回收途徑寫入後確認、釋放原子移除)。**空夾之產生途徑未完全查明**:「臨界區內異常結束」之探測下偶有釋放 / 回收交錯後之空夾(無持有者檔、無取得檔),以「空夾逾 2 秒寬限即可占下」收斂為 ≤ 2 秒之停頓(最終 10 次探測 0 停滯);再查宜加觀察回調(見需裁示之 `onTrace`)。餘下皆為活性(不致兩臨界區重疊):①釋放時本方之持有者檔被存活之回收者取得逾 2 秒未歸還 ⇒ 不刪,其後移回者成為以本程序 pid 為持有者之遺留,至本程序結束或逾 `staleMs`(預設 5 分)才被回收;②釋放之刪夾持續失敗(Windows 占用)⇒ 殘留至取得者逾 `staleMs`;③與舊版(1.0.9 以前)之 `withLock` 同時作用於同一鎖夾時,舊版之「判定後以路徑刪夾」仍可誤刪(混用版本期間之限制)。槽位(REC-06)之回收仍為移夾法,移走期間第三方可建槽(既有註解已載,未在本輪範圍)。

**0b. 治理之匯入介面(Gitea #144 第 5 項,主控初判本輪不實作)**:無 API 匯入既有提案帳與擴充;README §5 已於「凍結契約」節列出 `governance/` 之路徑(#138 起),但檔內格式(`proposals.json` / `extensions.json` 之欄位)與寫入順序未明定為契約。有使用端需求時再議。

**A. dist(UMD)之限制(已知限制,行為不改;README〈Example〉已寫明以 `src` 匯入)**:`init()` 寫入預設策略時以 `import.meta.url` 相對位置讀 `src/search/policyV0.mjs`、spawn 模式以相對位置取 `src/eval/worker.mjs`;此二檔不在 `src/WRecursi.mjs` 之 import 圖內,**不隨 dist 打包**。實測 `require('w-recursi')` 取得之 `createRsi(...).init()` 拋 `ENOENT`(找不到 `dist/search/policyV0.mjs`);spawn 模式同理。ESM 深層路徑(`w-recursi/src/index.mjs` 等,使用端現行用法)不受影響。處置:接受,dist 僅供不需 `init()` / spawn 之輕量取用;日後要支援者,須改為以套件根解析資產(行為改動)。

**B. 程式內執行期字串含宿主字樣(依「錯誤訊息文字不改」未動,待裁定)**:`core/domainContract.mjs` 之 `DOMAIN_KEYS` 內三條說明文字(`excludeArm`、`proposalBlock`、`turningParentOk`;錯誤訊息引用之)、`index.mjs` 之 `checkCfg` 提示訊息(`cfg.dream.targetLadder` 一句)、`cli.mjs` 之用法字串(領域 CLI 範例一處)。另 `loop/generation.mjs`、`loop/policyDev.mjs` 之請求文標題內有宿主角色代號(R2 生成代理、R4 策略開發代理),`test/fixtures/turnGenOldSnapshot.json` 之快照文字含之。清單與判準見 `test/unit-package.test.mjs` 之 `HOST_EXCEPTIONS`。

**C. 程式識別字 / 資料形狀偏宿主領域(行為未動)**:CLI 之 evidence 三個別名旗標(`--mech`、`--usability`、`--btcOK`;通用形為 `--set k=v` 與 `cfg.evidenceKeys`)、`loop/explore.mjs` 之 `isAliasShort`(舊式相容判式,2026-10-01 起引擎不使用,讀領域原料之固定欄位)、`search/arms.mjs` 之 `featureOf`(規格特徵口徑假設規格有 `mechs`、`branches`、`books`、`params.pools` 之形)、玩具領域 `test/tools/toy.mjs` 之證據鍵、階梯 4 / 5 之命名與評估原料欄位(`backtest.eqYr`、`halves`、`null`、`windows`、`nullZ`、`deployable`;沿用量化評估風格,另 `test/unit-view.test.mjs` 引之)、前緣條目 `kind: 'endpoint'` 與請求文字中之「終點層 / 終點請求」用語(`loop/generation.mjs`、`loop/report.mjs`、`search/policyV0.mjs`)。建議後續輪泛化(屬行為改動,需使用端同意)。

**D. 原 README「待辦」**(去識別後):
1. 做夢之成本模型(`costOf`)與 `defaultReplays` 目前為常數,樹大時改依評估器回報之實際牆鐘。
2. 策略開發代理之自動觸發只寫請求;是否由套件直接派工另議(涉及模型與額度)。
3. (2026-12-29 已處理)同一程序內策略檔之轉匯出目標改版後載得新內容(REC-08〈策略檔之載入〉)。
4. 引擎契約之待辦(抽成獨立套件前之前置清單,其中使用端轉發檔、依賴宣告、封存腳本相容三項已由使用端完成):
   - ④ 狀態根佈局、`process.cwd()` 預設、節點 id 公式為凍結契約(改 id 公式 ⇒ 全樹 id 變;領域端宜自備對拍測試);
   - ⑤ 策略開發請求標記(`policies/.dev_request.json`)之認領(領域端直寫)與 `DONE.json`(領域端寫、`loop/generation.mjs` 以「`summary.json` 或 `DONE.json`」讀)宜改為引擎 API / 契約明文;
   - ⑥ `loop/generation.mjs` 之 `spec.kind === 'operator'` 與 `origin.topic` 保留字(`generated`、`global`、`backfill`、`carrier`、`policy`)為引擎詞彙,宜登錄於契約或鉤子化;
   - ⑦ 未用匯出之盤點(`index.mjs` 之 59 名中推定約半數無外部使用者,不刪,標 internal)。

**E. 整理輪之變動(供使用端與複審)**:`test/unit-protocol.test.mjs` 之 PR03 / PR04 因 `package.json` 改為 `main` 指 dist、不設 `type` 而更新斷言(匯出名快照 `INDEX_EXPORTS` / `PROTOCOL_EXPORTS` 未動);其餘 `src/` 變動僅註解去識別、JSDoc 與 `lodash-es` 單函數路徑。
