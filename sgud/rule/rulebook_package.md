# 規則帳本:公開面、發布與子行程

本檔為 `rulebook.md` 之分冊(2026-12-26 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

以下各條原在 〈規則〉 之下.

### REC-16 公開面:兩入口、聚合入口、匯出名快照

- **規則**:對外入口只有 `src/index.mjs`(引擎 API)與 `src/protocol.mjs`(協定件:jsonl〔含附寫一列之 `appendLine`,2026-12-24;`dropTornTail` 只供持鎖者,不匯出〕、鎖、槽位、持有者列、規格雜湊與節點 id 公式、輪夾之名、鉤子失敗之結果形、寫域守門;另暫附 cli 統一解析器);`protocol.mjs` 只有轉匯出列、無副作用、不載引擎 index;聚合入口 `src/WRecursi.mjs` = index 之全部具名匯出 + `protocol` 一組(同實例),不放邏輯;`main` 指 `dist/w-recursi.umd.js`(來源為聚合入口)。
- **測試**:`unit-protocol`(PR01 ~ PR05;dist 存在時另核其鍵集合與型別)。

### REC-18 發布面、依賴與去識別(本套件為公開庫)

- **規則**:`package.json` 不設 `exports` / `files` / `type`,`main` 指 dist UMD,scripts 只有 `test` 與 `deploy`;不提供 `.npmignore`(npm 包＝git 版控內容,`sgud/`、`test/`〔含 `test/tools/`〕、`docs/` 隨包,`CLAUDE*.md` 由 `.gitignore` 排除);依賴只宣告 `wsemi`(`lodash-es` 由其依賴帶入,`src/` 一律 `lodash-es/<函數>.js` 單函數路徑,不整包匯入;`src/` 之 wsemi 只引用六個單檔實作(2026-12-07 由三個增為六個,REC-23):觀察回調 `wsemi/src/getTrace.mjs`〔2026-11-14〕、`cfg.frontier.maxTransient` 之正整數判定 `wsemi/src/iseint.mjs`〔2026-11-16,規格〈輸入參數之檢測機制〉不自寫等價判定;其相依 `isenum` / `_numRange` / `_numOpt` / `_const` 皆無裸 import〕,與路徑內判定 `wsemi/src/isPathInside.mjs`〔2026-11-30,REC-22;`core/writeRoot.mjs` 與 `cli.mjs` 引用;其相依不匯入 node 內建模組〕,與 2026-12-07 新增之 `wsemi/src/isPidAlive.mjs`〔`core/proc.mjs` 之行程存活判定;其相依僅 `iseint` 與 `_execKillKit`,後者無 import〕、`wsemi/src/isenum.mjs`〔有效數字判定,`iseint` 之相依,本已在圖內〕、`wsemi/src/isPlainObj.mjs`〔`core/cli.mjs` 之 `--args-file` 內容判定〕,六者打包進 dist;2026-12-19 增為十個(REC-25):`wsemi/src/isestr.mjs`〔非空字串之判定;已為圖內相依〕、`wsemi/src/fsDeleteFolderSafe.mjs`〔runner 之刪夾,收斂自寫之重試迴圈〕,及 2026-12-20 之 `wsemi/src/isFileName.mjs`〔`core/optNum.strictChildPath` 之單一檔名片段判定〕;2026-12-20 再增 `wsemi/src/getOptReader.mjs`〔`core/optNum.readerOf`:時機鍵與其節之嚴格讀取,取代自寫之 `strictNumOr` / `strictObjOr`〕、`wsemi/src/isstr.mjs`、`wsemi/src/isfun.mjs`〔`typeof` 之字串 / 函式判定〕;2026-12-24 增 `wsemi/src/fsIsSameFile.mjs`〔`core/cli.mjs` 之進入點判定〕、`wsemi/src/fsReadJson.mjs`〔同檔之 `--args-file` 讀取,略過檔首之 BOM〕、`wsemi/src/fsIsFile.mjs`〔`cli.mjs` 之 `--config` 之檔之有無〕;2026-12-25 增六個(共二十四個):`wsemi/src/strOneline.mjs`、`mdTable.mjs`、`mdQuote.mjs`、`mdGetSections.mjs`〔REC-27〕、`fsAppendLine.mjs`、`chkFsResult.mjs`〔`core/jsonl.mjs` 之 `appendLine`,REC-02〕,所需之 wsemi 為 1.9.127 以上、執行環境為 Node.js 24 以上(README〈Installation〉載明,`package.json` 不設 `engines`);2027-01-01 增三個(共三十一個):`wsemi/src/fsGetAbsPath.mjs`〔REC-28〕、`getErrorMessage.mjs`〔REC-29〕、`genErr.mjs`〔`loop/resume.mjs` 帶 `code` 之錯誤〕,所需之 wsemi 為 1.9.136 以上;引用集合以 `unit-package` ② 為準——`toolg/gDistRollup.mjs` 之 external 自 2026-12-19 由 `src/` 之 import 推導、不手列,註解不再記 import 圖檔數;2026-12-12 增為八個(REC-24):`wsemi/src/genID.mjs`〔續跑之 job tag 與加派請求檔名之亂碼;不自寫 `Math.random`〕、`wsemi/src/execProcessList.mjs`〔認領與心跳之 pid 重用判定;其相依僅 `child_process`、`fs` 與 `lodash-es/get.js`,不增 `src/` 之 node 內建模組〕;歷史紀錄:2026-12-07 於 wsemi 1.9.104 之 import 圖共 338 檔〔本套件 30、`node_modules` 308〕,node 內建模組 7 個,皆出自本套件);node 內建模組在 `src/` 一律無前綴,且與 `toolg/gDistRollup.mjs` 之 external / globals 一致;`src/` 每個匯出皆有 JSDoc(說明、`@param`、`@returns`、`@example`),範例實跑;**發布內容(程式、測試、`sgud/`、README、註解)不得出現宿主專案之路徑、檔名、內部輪號、工單編號與業務領域字樣**,需求出處只寫「使用端」與 Gitea 編號。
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

### REC-22 「路徑是否在某夾內」之判定(2026-11-30,排程第 737 項)

- **規則**:不得以字串前綴(相對路徑之 `startsWith('..')`、或「根 + `path.sep`」)自寫路徑內判定;用 wsemi `isPathInside`(嚴格版:基準夾本身為外;兩路徑之根不同者一律外;版本須 ≥ 1.9.88),**一律帶 `{ path }`**(未給時以 `process.getBuiltinModule` 取 `path`,較舊之 Node 取不到而一律回 `false`:准寫清單變全拒、拒收清單變全放)。
- **兩處之形(2026-11-30)**:①寫域守門 `core/writeRoot.mjs`(嚴格版):字面 `under = (p, root) => isPathInside(root, p, { path })` 與實體 `underReal = isPathInside(root, p, { path, fs, real: true })`(拋錯 ⇒ false;2026-12-20 取代自寫之 `realOf`)兩道皆判。其拒收含:根本身(含檔案系統根)、含 NUL、根下某段為磁碟代號形且其下尚有段(實體判定另拒末段為磁碟代號形者)、伺服器名為磁碟代號形之 UNC、根解析後恰為裝置命名空間前綴(雙反斜線 + `.` + 反斜線)時之其下目標、實體位置讀不到者。②`cli.mjs` 之 `--out` 守門(拒收清單;夾本身亦算在內):字面判定 `rel = path.relative(d, p)`,`rel === '' || (!path.isAbsolute(rel) && isPathInside(d, path.join(d, rel), { path }))`——接回 `d` 再判,使 `path.relative` 視同本機路徑之寫法(伺服器名為磁碟代號形之 UNC)仍拒收;逕寫 `isPathInside(d, p)` 會放行之。含 NUL 之路徑字面判定先代換為佔位字元(指向夾內者仍以守門之訊息拒);字面判定未命中者再以 `isPathInside(gov, probe, { path, fs, real: true, includeSelf: true })` 判實體位置(`probe` = 含 NUL 段以前之部分),拋錯(讀不到)⇒ 以固定訊息拒收。
- **寫入使用者所給路徑之模式一律同守(2026-11-30)**:`cli.mjs` 凡把檔寫到命令列所給路徑之模式(現為 `arms`、`proposals` 之 `--out`),皆不得指向狀態根之 `governance` 夾(含該夾本身):拒收 exit 2、固定訊息;守門只寫一處(以解析後之 `outFp` 判),且**先於任何寫入**(含 `rsi.init()` 之狀態根初始化)——`die` 之訊息承諾「未執行任何動作」。新增寫入使用者所給路徑之旗標或模式時,同輪納入此守門與表列案。其餘旗標(`--node`、`--ids`、`--id`)為識別碼,不是寫入路徑。
- **盤點指令**:`git grep -nE "startsWith\(|path\.relative\(|isAbsolute\(|isPathInside" -- src`;站點全集(2026-11-30):`cli.mjs` 之 `--out` 守門(已套)、`core/writeRoot.mjs` 之 `under` / `underReal`(已套)、`sim/dream.mjs` 之 `path.relative`(只組錯誤訊息,非判定);其餘 `startsWith` 為旗標、檔名或字串之前綴,非路徑內判定。寫入使用者所給路徑之站點:`git grep -nE "writeFileAtomic\(|writeFileSync\(|V\.out" -- src/cli.mjs`(寫入處須只用經守門之 `outFp`)。
- **測試**:`unit-governance` GV21(`proposals --out` 表列案:夾本身、子項〔含以 `..` 起首之名〕、`..`、`../x`、同前綴兄弟、絕對路徑在外、Windows 大小寫與另一磁碟、相對路徑、含 NUL、經連結、未設寫域守門時之提案帳正本與擴充檔)、GV22(`arms --out` 同一表列案,加未給臂目錄、全新狀態根被拒不初始化 / 放行照常);`unit-writeRoot` WR07(根內判定之表列案)、WR08(邊界輸入)、WR09(取不到 `process.getBuiltinModule` 時兩守門判定相同)、WR03、WR04;`--out` 之 UNC 磁碟代號形列在 GV21、GV22(只以字面判定即拒,不觸及該 UNC);實體位置讀不到之拒收:`unit-writeRoot` WR10 / WR11、GV21 / GV22 之懸空 junction / 符號連結列;依賴集合 `unit-package` ②。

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

### REC-28 相對路徑於呼叫當時定案(2027-01-01;規格〈輸入參數之檢測機制〉V25)

- **規則**:收檔案或資料夾路徑之對外入口,其後有等待、計時器、事件、子行程、使用端之函數,或分成「取得、釋放」兩次呼叫者,於入口先驗(REC-25)再以 wsemi `fsGetAbsPath` 轉為絕對路徑,後續讀、寫、刪一律用轉換值。回傳值、訊息與寫入檔案之路徑文字仍用所給之字串,既有工作夾與紀錄檔因此不變。既有之單行 `path.resolve` 照留,兩種寫法皆合本條。
- **why**:呼叫端於其間切換工作目錄時,相對路徑指到另一處:`commit()` 刪掉另一工作目錄之同名工作夾,槽位、鎖與進行中標記留在原處而不釋放,補起之 worker 載入另一處之評估器。
- **已套之站點**:

| 站點 | 定案之路徑 | 時點 |
|---|---|---|
| `eval/runner.mjs` 之 `runJobs`(spawn) | `fdJobs`、`fdLog`、`fdSlots`、`fdCwd` | 驗畢選項之後、任何寫檔與取槽之前;讀回、補槽計時器、補起、撤標記、`commit` 皆用之。回傳之 `fd` 與 `commit()` 之 `log` 以所給之字串接成 |
| `eval/worker.mjs` | `--jobs`、`--queue`、`--claims`、`--out` | 載入評估器模組之前 |
| `core/slots.mjs` 之 `takeSlot`、`releaseSlots` | 以 `WeakMap`(`absOfHandle`)記 handle 取得當時之槽位夾 | 取得時;`handle.fd` 仍為所給之字串,複製之 handle 不在表內 ⇒ 依其 `fd` |
| `core/lock.mjs` 之 `withLock` | `fdHeld` | 呼叫臨界區之函數之前 |
| `loop/generation.mjs` 之 `startHeartbeat` | `fpAbs` | 起計時器之前;回傳之 `fp` 為所給之字串 |
| `index.mjs` 之 `createRsi` | `runnerOpt()` 之 `cwd`、`logDir` | 以組裝當時之工作目錄(`cwd0`)為基準 |
| `core/paths.mjs` 之 `makePaths` | `root`、`opt.tmp` | 原即 `path.resolve`;`rsi.paths` 各路徑由此皆為絕對 |
| `cli.mjs` | `--config`、`--out` | 載入設定模組之前(`path.resolve`) |
| `sim/dream.mjs` 之 `loadPolicyFile`、`policySourcesOf` | 策略檔與其相對匯入 | 首次等待之前(`path.resolve`) |

- **刻意不套**:①同步做完即返回者:`reclaimJobDirs`、`core/jsonl.mjs` 各函數、`slotsInUse` 等其餘槽位函數、`core/slotsCli.mjs`、`readOwner`。`runJobs` 起跑時之取槽亦為同步,且其逾時訊息列所給之夾 ⇒ 照傳原字串。②收 `rsi` 或 `paths` 者(`makeStore`、`generationCheck`、`reportOf`、`policyDevCheck` 等):路徑出自 `makePaths`,已為絕對。③`RSI_WRITE_ROOT` 之相對根:每次寫入時依當時之工作目錄解析(環境變數,可於行程中改設;`unit-writeRoot` WR03)。④`runJobs` 之 `evaluatorModule`:由 worker 依其工作目錄(已定案之 `fdCwd`)解析。⑤只有空白之路徑:`fsGetAbsPath` 原樣回傳,同改前。
- **盤點指令**:`git grep -n --untracked -e "fsGetAbsPath(" -e "path.resolve(" -- src`(2027-01-01 實跑 34 列:`fsGetAbsPath` 13、`path.resolve` 21〔含 JSDoc 與註解內之範例〕);新增收路徑之入口時,以 `git grep -nE --untracked "process\.cwd\(\)" -- src`(3 列)核對沒有延後讀取工作目錄者。
- **測試**:`unit-pathAtCall`(PC01 ~ PC12,以子行程切換工作目錄;PC03 為絕對路徑之對照);依賴集合 `unit-package` ②。
