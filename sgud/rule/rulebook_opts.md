# 規則帳本:命令列與設定鍵

本檔為 `rulebook.md` 之分冊(2026-12-26 起,只搬移),總說明與索引見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依索引找到所在之檔.

以下各條原在 〈規則〉 之下.

### REC-14 命令列統一解析器

- **規則**:凡經 `parseCli` 之 CLI:型別 / 範圍驗證、逐模式可用旗標、位置參數預設拒絕、`--help` 印用法 exit 0、錯誤 stderr 一行 + exit 2 且**未做任何事**;`--args-file <json>` 為通用參數(與命令列同鍵 ⇒ 拒、未知鍵 ⇒ 拒、值走同一驗證);`given` 回明給之鍵(命令列與 `--args-file` 皆算,預設值不算);呼叫端須在載入重模組、寫任何東西之前呼叫。
- **同一選項只可給一次**(2026-12-25):長名與短名混用、`--k=v`、開關、清單(多個值以逗號分隔)、另帶 `--args-file` 而命令列自身重複者皆同 ⇒ `--<名> 只可給一次`(不列值)。`--help` 重複仍印用法;未知參數之訊息優先;`--args-file` 本身重複、檔內之鍵與命令列同鍵者沿用各自之訊息。why:解析器只取最後一次,先前所給者無聲失效(`--set a=1 --set b=2` 只寫入 `b`)。
- **訊息不回顯給入值**(2026-12-24;全套件適用):錯誤訊息只寫規則、允許集合、由程式定義之名(選項名、鍵名)、位置與個數;給入之值與 JSON 解析之原訊息皆不列(可能為密語、路徑或資料)。**設定物件之未知鍵名可列**(跨套件規格 V20;如 `createRsi` 之 cfg、領域物件、`releaseFrontier` 之 `patch`);**命令列之未知引數、`--args-file` 之鍵、模式名與檔案內容不列**。結構化欄位(如 `rejected[].id`)不在此限。
- **多值輸入之訊息附位置或個數**(2026-12-24):未知參數「第 N 個引數為未知參數(可用:…)」(選項與其值各算一個、由 1 起,依使用者所給之順序,`--args-file` 與其路徑亦計入);`--set` 之格式錯、重複鍵與 `__proto__`「--set 之第 N 組…」(k=v 之序);`--args-file`「有 N 個未知之鍵(可用:…)」。
- **命令列所指之檔或節點不存在 = 參數錯**(2026-12-24):`cli.mjs` 之 `--config` 之檔(`import()` 之前先查)、`--mode evidence` 之 `--node` ⇒ stderr 一行、離開碼 2,不列給入值與路徑;設定檔存在而其內容拋錯者照拋。
  - **刻意保留**(為本套件自己之紀錄、或已核對為既有者):`tree/store.mjs` 之 `patch` 允許鍵清單、前緣之認領狀態(`status`、`claimBy`);`search/governance.mjs` 中已核對存在之提案編號;`eval/worker.mjs` 之工作者日誌內之模組路徑;`eval/runner.mjs` 之「worker 無結果(… log …)」;含節點 id 或檔案路徑之狀態訊息(如 `readJsonl` 之「<檔> 第 N 列非 JSON」、寫域守門);`parseArgs` 之「值錯」訊息(只含已定義之選項名)。
- **先檢查後初始化**(2026-12-29):`cli.mjs` 之 `explore`、`auto` 於選臂、治理、布林選項之檢查(`loop/explore.mjs` 之 `checkExploreStart`,與 `explore` 同一段程式)通過後才 `rsi.init()`;乾跑(`--dry`、`opt.dry`)全程不建任何夾或檔,含 `init()`,`current.mjs` 不存在時以將成為起始之策略計算。給 `--out` 之模式(`arms`、`proposals`)屬寫入類而經 `cfg.beforeWrite`;新增會寫檔之模式或旗標時同步 `WRITES`。
- **`--set` 之數值**(2026-12-29):整數寫法只在轉為數字後值不變時才轉(無前導零、在安全整數範圍),小數寫法照轉,其餘保留字串。
- **進入點判定**:一律經 `isMainModule`(比對是否同一實際檔案,wsemi `fsIsSameFile`;經目錄連結或符號連結執行亦為 true;判不出〔含非字串且非 URL 物件者〕⇒ false 不拋),不比對路徑文字。
- **命令列進入檔自成一檔**(2026-12-25):`cli.mjs`、`core/slotsCli.mjs`、`eval/worker.mjs` 只供以 node 執行,不得被其他原始碼匯入;函式庫模組內不放以 `isMainModule` 判斷是否執行之命令列區塊。why:打包成單檔後 `import.meta.url` 即產物本身 ⇒ 執行產物時誤起該命令列(原 `core/slots.mjs` 尾段)。`isMainModule` 供使用端之 CLI 用。
- **盤點指令**:`git grep -nE "收到" -- src`(應只剩 `core/cli.mjs` 位置參數之個數、`tree/store.mjs` 之 `releaseFrontier` 之「patch 只收 …(收到 <鍵名>)」〔設定物件之鍵名,可列〕與註解);`git grep -nE "import\.meta\.url|argv\[1\]" -- src`(進入點判定只在 `core/cli.mjs`;`index`、`runner` 之命中為取套件內檔案之位置,`core/slotsCli.mjs` 之命中為註解);`git grep --untracked -nE "isMainModule\(" -- src`(只剩 `core/cli.mjs` 之 JSDoc 範例)。
- **測試**:`unit-cli`、`unit-cliDry`、`unit-cliArgsFile`(AF05 ~ AF11)、`unit-cliGiven`(CG04 ~ CG06 重複之選項)、`unit-package`(聚合入口之靜態匯入圖內無命令列)、`unit-slots`、`unit-slotsAtomic`(槽位命令列)。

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

  刻意不動:`writeFileAtomic` 之有界重試(事件名、錯誤碼 `ERSI_ATOMIC_RENAME` 與時限語意與 wsemi 之原子寫不同)、`readJsonl` / `readJson` 與 `--args-file` 之 `JSON.parse`(保留失敗型式與解析位置)、`--set k=v` 之值正則(刻意只收一般十進位;整數另須轉換後值不變,REC-14)、`writeRoot` 之 `typeof` 判定、`canonical` 之正規化 JSON 與雜湊(凍結契約)、`domainContract` 之型別名、`sleepSync`(僅本套件內重複)、`new Date().toISOString()`(檔案格式契約)、領域分數之 `isNumber`(是否可為 NaN 屬領域);鎖與槽位之目錄鎖不屬本規則(另案)。
- **盤點指令**:`git grep -nE "Number\(|parseInt\(|parseFloat\(|isFinite\(" -- src`(逐筆核對:輸入來源為使用者或設定者須先經 `isenum` / `iseint`;內部計算結果、時間差、索引、已驗之值不在此限);`git grep -nE "process\.kill\(" -- src`(只應出現在 `core/proc.mjs`〔經 wsemi〕、`core/lock.mjs`、`core/slots.mjs` 之發信號處,不得再有自寫之存活判定)。
- **測試**:`unit-numInput`(NI01 ~ NI10:命令列 `int` / `num`、`--args-file` 內容、`pidAlive` 之語意〔直接呼叫;各呼叫站點之行為由 `unit-lock`、`unit-slots` 等既有測試覆蓋〕、`deadlineAt`〔含超出 `Date` 範圍之 NI05y 與略過紀錄字樣之 NI05z〕、心跳之 `setInterval` 延遲、`reclaimDays`〔含預設 7 日之邊界夾〕、`minIntervalMs`〔含他方持有互斥租約時僅正值被擋〕、`retryMs`〔NI09c 以假單調時鐘量嘗試次數〕,每項皆含合法值之行為不變對照;共 40 案);依賴集合 `unit-package` ②(wsemi 單檔六個)。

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
| `putNode` 之 `node.id`、`claimNodes` 之 `items[i].id`、`updateNode` / `rsi.setEvidence` 之 `id`、`setStatus` 之 `ids`(2026-12-29);節點檔寫入之唯一出口 `writeNodeFile` | `tree/nodes/<id>.json.gz` | 只檢缺值 | 是(寫到狀態根之外) | 非空字串(REC-03〈節點 id〉)且 `strictChildPath`,先於建夾(CI36、`unit-inputGuard` I1) |
| `getNode` / `hasNode` / `fpNode` 之 `id` | 同上,只讀或只組字串 | 無 | 讀取,不建不刪 | 不改 |
| 節點之 `parent` / `parentId` | 只組讀取路徑 | 無 | 讀取 | 不改 |
| `runJobs` 之 `opt.tag`(spawn) | `<tmp>/jobs/<tag>` | `isestr` 且 `isPathInside(fdJobs, …)` | 否(容許夾內之巢狀;`..` 與夾本身拒) | 不改 |
| `runJobs` 之 `tag` 於鎖名與紀錄檔名 | 鎖 `tag_<safeName>`、`<logDir>/<safeName>.log` | `safeName`(`[^\w.-]` 換 `_`) | 否 | 不改 |
| `reclaimJobDirs` 之 `fdJobs` 下各夾 | 名取自 `readdir` | — | 否 | 不改 |
| `paths.fdRound(r)` | `rounds/<roundNameOf(r)>`(純組字串;本套件建夾處傳取號之整數) | — | 否 | 不改 |
| 生成標記之 `round`、續跑之節點 id 與加派檔名、做夢之候選檔名與版號、`slots` 之 `s<i>` 與暫存名 | 引擎自算或取自 `readdir` | — | 否 | 不改 |
| 位置參數式之目錄與完整檔路徑(`acquireSlots(dir)`、`writeJson(fp)`、CLI `--out` 等) | 呼叫端給完整路徑,非「夾 + 名稱」 | 見各該條 | 不屬本條 | 不改 |

  - 盤點指令:`git grep -nE --untracked "strictChildPath\(|path\.(join|resolve)\(" -- src`。新增「夾 + 呼叫端給之名稱」之建立或刪除站點時,先經 `strictChildPath`,並同輪補本表與 `unit-cfgInvalid`。
- **刪除對象之選擇**(`clearGenRequest` 之 `opt`;2026-12-19):只有 `opt` 整個未給(`undefined` / `null`)才是「清除任何標記」;給了物件即「只清所選者」——含 `round` / `seen` 以外之鍵 ⇒ 拋 `invalid opt: must only have keys round, seen`(鍵名為 32 字元以內之識別字形者,其後接 ` (unknown key: <鍵>)`,指第一個未宣告之鍵;2026-12-25 起以 wsemi `getOptReader(…, { name, known, rejectUnknown })` 判,取鎖之前;各套件共通之 `debug`、`funLog` 可給);兩者皆未給(`{}`、`{ round: undefined }`、`{ seen: null }`、`{ debug: true }`)⇒ 不刪、不拋(`{ seen: 標記 }` 而當下未見任何標記者為正當用法,`why` 寫明)。此為規格 V7(未知鍵通常忽略)之例外:鍵名打錯會使刪除範圍放到最大。
- **含時機鍵或刪除對象選擇鍵之 opt / cfg 節本身從嚴**(規格 §4 V4 之 K3 例外之鍵;2026-12-19):一律先經 `readerOf(v, name)`(`core/optNum.mjs`;wsemi `getOptReader(…, { name }).assertOpt()`):`null` / 未給 = 全部未給;**給了而非一般物件**(wsemi `getOptReader` 之 `invalid` / `unreadable`:原型非 `Object.prototype` / `null`,含數字、字串、布林、陣列、函數、類別實例、`Map`、已撤銷之 Proxy)**⇒ 拋 `invalid <名>: must be a readable object`**,先於讀任何鍵、取鎖、寫入與刪除。名:函式選項 `opt`、`cfg` 節 `cfg.<節>`、`makeStore` 之 `claims`。不得以 `get(opt, 鍵)`、`opt || {}`、`{ ...opt }` 直接讀(字串、數字讀不到鍵而退回「未給」,函數與類別實例之屬性反而生效)。
  - 站點全集(2026-12-19):`makePaths` 之 `opt`(`tmp`)、`runJobs` 之 `opt.slots`、`markerStale` 之 `opt`、`generationCheck` 之 `cfg.generation`(`loop/generation.mjs`);`hbLiveOf` 之 `cfg.generation`(`loop/resume.mjs`;`lastRound` / `resumableRound`);`policyDevCheck` 之 `opt` 與 `cfg.policyDev`(`loop/policyDev.mjs`);`reclaimStale` 之 `opt`、`makeStore` 之 `claims`(`tree/store.mjs`);`withLock` 之 `opt`(`core/lock.mjs`);`runJobs`、`reclaimJobDirs` 之 `opt`(`eval/runner.mjs`);`createRsi` / `checkCfg` 之 `cfg.claims` / `generation` / `policyDev` / `runner`(`index.mjs` 之 `STRICT_SECTIONS`〔2026-12-24 由 `DELETE_TIMING_SECTIONS` 改名並增 `budget`〕,fatal)與 `runnerOpt()` 之 `cfg.runner`。`clearGenRequest` 之 `opt` 於 2026-12-25 移出本清單:另須拒未知鍵,直接以 `getOptReader` 讀(見上一條;非一般物件之拒絕與訊息相同)。
  - **刻意不套**:`createRsi(cfg)`、`makeStore(o)` 本身(必填之建構輸入);`explore` / `auto` / `status` 之 `opt`(無時機鍵與刪除對象選擇鍵;布林選項另見〈布林選項〉);`dream` / `accept` 之選項(非物件時不啟用任何刪除;同前);`slotsInUse` / `slotsStatus` / `reclaimDeadSlots`(`staleMs` 只供顯示,只移除持有者已死之槽;兩取槽函數之 `opt` 自 2026-12-24 亦從嚴,見下表「共用上限」);`addToRoundOf` 之 `opt.round`(寫入目標之選擇,非刪除);`startHeartbeat`、`writeFileAtomic`、`readJsonl`、`resolveFrontier` / 認領類、`assertWriteRoot`;`cfg.slots` / `frontier` / `dream` / `turning` / `resume` / `heartbeatMs` 節(無時機鍵)。位置參數式之目錄(`slots.mjs` 之 `acquireSlots(dir, …)` 等、`reclaimJobDirs` 之 `fdJobs`、`generationCheck` / `policyDevCheck` / `startHeartbeat` 之 `fdRound`、`writeJson` 等之 `fp`)不經 opt 鍵,無效時由 `fs` / `path` 拋錯或不寫不刪,未另加檢。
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

- **布林選項**(2026-12-29):決定是否寫入、升版、越過把關或接續之布林選項(`explore` 之 `dry`、`ackPending`、`resume`;`auto` 之上列與 `accept`、`noDream`;`dream` 之 `accept`、`currentOnly`;`turning` 之 `push`〔2026-12-31〕)一律先經 `checkBools(opt, 鍵名)`(`core/optNum.mjs`):`null` / 未給 ⇒ 預設,給了而非布林 ⇒ 拋 `invalid opt.<鍵>: must be a boolean`,先於任何寫入。只認自有鍵(同其他選項之讀取;2026-12-31):繼承而來者視為未給,故其值亦須以自有鍵讀取(`flagOf`,或經展開 / `budgetOf` 之併合),不直接讀 `opt.<鍵>`——只在檢查時略過繼承值而照舊讀取,繼承之 `'false'` 會被當成開啟。why:以真假值判讀把 `'false'` 當成開啟,以 `=== true` 判讀把 `'true'` 當成未給,皆無訊息。盤點:`git grep -nE --untracked "checkBools\(" -- src`(2026-12-31 實跑 6 列:JSDoc 範例 2、`explore`、`auto`、`dream`、`turning` 各 1)。新增同類選項時同輪加入。
- **0 為有效值**(2026-12-29):數值之預設用 `??` 或 `rd.int` / `rd.num`,不用 `||`(預算 `arms: 0`、`novelty: 0` 與 `status` 之 `top: 0`;`search/policyV0.mjs`、`loop/status.mjs`)。評估原料與分數之有無以 `isNil` 判,不以真假值判(`tree/node.mjs`、`index.mjs` 之 `rescoreAll`、`loop/explore.mjs` 之指紋與收尾)。盤點:`git grep -nE "\|\| *(-?[0-9]|\{\}|\[\]|''|null|false)" -- src`,命中者須屬「0、空字串與未給同義」(計數累加、文字串接、物件契約)。
- **設定與選項之併合**(2026-12-29):以單次之 `opt` 覆寫 `cfg` 之節者,先去掉 `opt` 中未給之鍵再併,不直接展開 `{ ...cfg, ...opt }`:`loop/policyDev.mjs` 去掉 `undefined` 與 `null`;`index.mjs` 之 `turning` 只去掉 `undefined`(`null` 為有給:以 `null` 停用領域之鉤子,數值選項則取預設值)。`budgetOf`、`cleanSimOpt` 已含此處置。
- **毀損之請求標記**(2026-12-29):`policies/.dev_request.json` 非 JSON ⇒ 視為不存在而重寫,並於標準錯誤印一行(不含檔案內容);讀不到(系統錯誤)⇒ 照拋。同 REC-11 之生成請求標記。`changelog.md` 之改版時刻以 wsemi `timeTZ2ms` 判(須帶時區),回原字串而一律以毫秒比較。
- **刻意不套**(與理由):`policySourcesOf` 之 `maxFiles`(呼叫端傳入之上限值,無刪除或重跑後果);上列以外之布林開關(`status` 之 `print`、`runJobs` 之 `retryFailed`、`cfg` 之各開關;皆不決定樹、前緣、策略檔之寫入或刪除;`=== true` / `!== false` 嚴格比對,非布林即取預設行為);`claimFrontier` / `releaseFrontier` 之狀態字串與 `putNode` 之 `skipIfStatus`(詞彙比對);領域鉤子之回傳;`explore(opt)` 單次覆寫之 `maxGlobalWorkers`(執行只讀實例預算,不會寫入 `.max`);`cfg.slots.staleMs` 一類——**不屬時機鍵**(`cfg.slots.staleMs` / `runJobs` 之 `slots.staleMs` 無消費者,其傳遞已於 2026-12-22 移除:`acquireSlots` 無此參數,不以逾時判死;`slotsStatus` 之顯示用其自身之 `staleMs`);`keepDir`(只有字面 `false` 才刪,無效值停在保留側);`timeoutMs`(等待上限,逾時拋錯而不刪)、`waitLogMs`、`pullMs`、`expandMs`、`retryMs`、`heartbeatMs`(寫入間隔)、`dream.minIntervalMs`(略過做夢)、`frontier.maxRetries` / `maxTransient`(改狀態為 blocked,不刪)、`escalateRounds`、`policyDev.minRounds`、`accept` 之 `margin` / `floor`、預算 / 轉折 / 臂目錄 / 模擬之鍵——**不屬時機鍵**;`cfg.governance`(型別不符組裝期拋錯,REC-21);`cfg.arms.use` / `cfg.evidenceKeys`(組裝期已檢);亂碼仍用 `Math.random().toString(36)` 而未換 wsemi `genID`(標記 / 暫存名之長度與字元集為既有檔名契約,`RE_RUNNER_FILE` 等以之比對)。
- **行程 pid 之字串形**:`ownerOfLine` / `markerPidOf` 改 `iseint` 後,十六進位字串(`'0x10'`)等不再當 pid(改前 `Number()` 收下)。
- **盤點指令**:`git grep -nE "get\(\s*(rsi\.)?cfg\b|cfg\??\.[a-zA-Z]|get\(\s*claims\b|rsi\.budget\b" -- src`(cfg 之讀取點);`git grep -nE "\bopt\??\.[a-zA-Z]|\bO\.[a-zA-Z]|get\(\s*opt\b" -- src`(函式選項之讀取點);`git grep -nE "\.(int|num)\(" -- src`(一般數值鍵之讀取站點,2026-12-31 實跑 22 列,其中 1 列為 `optNum.mjs` 檔頭註解;程式 21 列 / 25 次呼叫:`status` 1、`lock` 2、`slots` 7、`runner` 3、`generation` 1、`policyDev` 1、`arms` 1、`turning` 1〔3 次〕、`replay` 3〔5 次〕、`store` 1);`git grep -nE "budgetOf\(|cleanSimOpt\(" -- src`(預算鍵與模擬選項之清洗站點);`git grep -nE "^[^*/]*strictNum\(" -- src`(時機鍵之站點,2026-12-20 實跑 10 列 / 11 次呼叫:`lock` 1、`runner` 2、`index` 1、`generation` 2 列 3 次、`policyDev` 1、`resume` 1、`store` 2);`git grep -nE "^[^*/]*strictInt\(" -- src`(共用上限之站點,2026-12-24 實跑 4 列:`slots` 2、`runner` 1、`index` 1)。新增數值設定時:先取值再用,先判是否屬時機鍵(屬 ⇒ `readerOf(…).strictNum`;若為 `cfg` 鍵並加入 `DELETE_TIMING_CFG`)或共用上限(值會寫入他行程讀取之紀錄 ⇒ `strictInt`;若為 `cfg` 鍵並加入 `SHARED_LIMIT_CFG`),並同輪補本表與 `unit-cfgInvalid`。
- **測試**:`unit-cfgInvalid`(CI01 ~ CI28:各類鍵之無效值 ⇒ 預設或拋錯,皆含合法值之行為不變對照;時機鍵無效時工作目錄內預置之應刪資料仍在;CI17 組裝期拒絕;CI18 時機鍵預設值之邊界;CI19 ~ CI28 各入口之 opt / cfg 節非一般物件 ⇒ 拒絕且資料仍在,含 `clearGenRequest(rsi, 'r076')` 一案;CI29、CI29b `clearGenRequest` 之鍵名白名單與「未指定即不刪」;CI30 ~ CI34 路徑鍵給了而無效 ⇒ 拒且無任何寫入〔`runJobs`、`reclaimJobDirs`、`createRsi` / `checkCfg`、`makePaths`、`withLock`〕)、`unit-resumeFix`(RF38:`heartbeatStaleMs`)、`unit-runnerQueue`(`onTrace` 事件同步)、`unit-numInput`(REC-23;NI08b / NI08c:`reclaimDays`);CI35(鎖名跳出夾者拒且無任何建刪,合法名之鎖夾位置不變)、CI36(節點 id 之寫入站點)、CI37(時機鍵之存取器拋錯 ⇒ 固定訊息,不動資料)、CI39(讀取器只讀自有屬性:槽位函式、轉折點、`accept`、`resolveFrontier` 之類別實例 / 繼承鍵 / 陣列 / 函式 / 拋錯之存取器,與 `null` opt 之訊息不變)、CI40(`debug: true` 之警告逐字;以子行程 `test/tools/dbgWarnChild.mjs` 取得,因警告每鍵每行程只印一次)、CI42 ~ CI44(共用上限:`slots.max` 與 `cfg.budget` 之拒絕、先於任何寫入、其他預算鍵不變);`unit-slots`(SL00 不等待之取得、SL01 ~ SL04 兩取槽函數、SL05 `.max`)、`unit-governance`(GV24 `maxPendingRounds`)。

#### 變更紀錄

- 2026-12-19(第 1373 項):決定刪除或回收時機之鍵(上表「時機鍵」各列)由「無效 ⇒ 預設」改為「給了而無效 ⇒ 拒」(1.0.61 為「無效取預設」);新增 `core/optNum.mjs` 之 `strictNumOr`、`index.mjs` 之 `DELETE_TIMING_CFG`;上表原列 `reclaimJobDirs` 之 `days` ⇒ 7、`withLock` 之 `staleMs` ⇒ 300000、`claims.staleMs` / `reclaimStale` ⇒ 預設、`generation` / `policyDev` 之 `ttlMs` 與 `heartbeatStaleMs` ⇒ 預設者隨之更正。
- 2026-12-19(第 1389 項):含時機鍵或刪除對象選擇鍵之 opt / cfg 節,「給了非一般物件 ⇒ 視為未給」改為「⇒ 拒」(`clearGenRequest` 原字串代 `{ round }` 會無條件刪標記);新增 `core/optNum.mjs` 之 `strictObjOr`、`index.mjs` 之 `DELETE_TIMING_SECTIONS`;`reclaimJobDirs` 原自寫之同一判定收斂至 `strictObjOr`(行為與訊息不變)。
- 2026-12-19(第 1389 項續):①`clearGenRequest` 之 `opt` 給了物件而未選任何對象(`{}`、`{ round: undefined }`、`{ seen: null }`)由「無條件刪」改為不刪,未知鍵(如 `{ Round }`)改為拋錯,只有 `opt` 整個未給才清除任何標記;②寫入 / 刪除位置之路徑鍵給了而無效由「退回預設 / 事後 TypeError / 回顯值」改為先於任何寫入即拒;新增 `core/optNum.mjs` 之 `isPathStr` / `strictPathOr`、`index.mjs` 之 `PATH_CFG`;原「刻意不套」之 `makePaths` 納入。
- 2026-12-20:組路徑之名稱 / 片段(`withLock` 之 `opt.name`、節點 id 之寫入站點)由「任意非空字串」改為「單一檔名片段」(原 `name` 含 `..` 片段時鎖夾落在 `dir` 之外,過期回收刪掉該夾;節點 id 可寫到狀態根之外);新增 `core/optNum.mjs` 之 `strictChildPath`(判定用 wsemi `isFileName` / `isPathInside`;`unit-package` ② 之 wsemi 引用集合同步);`putNode` 缺 id 改為先拋再建夾。
- 2026-12-20(第 1397 項):時機鍵與其節之嚴格讀取由自寫之 `strictNumOr` / `strictObjOr` 改用 wsemi `getOptReader(…, { name })`(`core/optNum.readerOf`;訊息逐字不變;只讀自有屬性、存取器拋錯改以固定訊息拒、`-0` 視為 `0`);寫域守門與 `--out` 之實體位置判定由自寫之 `realOf` 改用 wsemi `isPathInside` 之 `real` 模式,實體位置讀不到者由放行改拒(REC-13、REC-22)。
- 2026-12-22(rd1457):一般數值鍵由 `core/optNum.mjs` 之 `intOr` / `numOr`(自寫,刪除)改為 wsemi `getOptReader` 之 `rd.int` / `rd.num`;逐值行為不變,差異為只讀自有屬性、`-0` 讀為 `0`、`debug: true` 之警告(見 `README.md` 〈Breaking changes〉);`slots.staleMs` 之無作用傳遞移除。
- 2026-12-24(rc1441):寫入共用紀錄之上限(上表「共用上限」各列)由「無效 ⇒ 預設」(`slots.max`、`maxGlobalWorkers`)或自寫之 `checkCounts`(`want` / `max`,訊息回顯值)改為以 `strictInt`「給了而無效 ⇒ 拒」;新增 `index.mjs` 之 `SHARED_LIMIT_CFG`,`DELETE_TIMING_SECTIONS` 改名 `STRICT_SECTIONS` 並增 `budget` 節;`.max` 只採正整數(原 `3.5`、`0x10` 等亦採);`cfg.governance.maxPendingRounds` 收十進位數字字串。
- 2026-12-29(rc1766):布林選項由「真假值或嚴格比對」改為給了而非布林即拒(新增 `core/optNum.mjs` 之 `checkBools`);節點 id 由「任意值轉字串」改為須非空字串(`setStatus` 納入);原「刻意不套」之 `status` 之 `top` 改為 0 有效;新增〈0 為有效值〉〈設定與選項之併合〉〈毀損之請求標記〉。
- 2026-12-31(fd1939):`turning` 之 `push` 由「刻意不套」移入〈布林選項〉;布林選項由「含繼承而來之值」改為只認自有鍵(新增 `core/optNum.mjs` 之 `flagOf`);`status` 之 `top` 由「刻意不套」改以 `rd.int` 讀(無效 ⇒ 8);`putNode` 對假值 id 之訊息與其他寫入站點相同(`invalid node.id: must be a non-empty string`)。
- 2026-12-25:`clearGenRequest` 自寫之未知鍵判定改用 wsemi `getOptReader` 之 `known` / `rejectUnknown`(訊息改變;`debug`、`funLog` 由拒改為可給);`readerOf` 自寫之非一般物件判定改用其 `assertOpt()`(行為與訊息不變)。

### REC-26 以自有鍵判定是否已知;以外來名稱為鍵之累計用 `Map`(2026-12-24)

- **規則**:以給入或資料中之名稱(選項鍵、模式名、層名、臂 id、證據鍵)查表判定「是否已知 / 已存在」時,一律 `Object.hasOwn(表, 名)`(或陣列之 `includes`、`Set` / `Map` 之 `has`),不以 `表[名]` 之真假或 `名 in 表` 判定;以外來名稱為鍵之累計(算子 → 臂、算子 → 節點數)用 `Map`,不用物件字面;須以外來之名寫入一般物件者用 wsemi `setOwnKey`(名為 `__proto__` 者亦成為自有鍵,不改到原型;2026-12-29)。
- **why**:物件字面帶原型鏈上之名(`constructor`、`toString` 等)⇒ 未知之名被當成已知(未知模式放行、證據鍵誤報重複、層誤判存在),累計則由函式起算而得字串;`set['__proto__'] = v` 不產生自有鍵 ⇒ 其後之檢查看不到、資料未寫入而仍回成功,故 `--set` 之鍵 `__proto__` 先拒。
- **站點全集**(2026-12-24):`core/cli.mjs`(`--args-file` 之鍵、模式名、位置參數之提示)、`cli.mjs`(`--set` 之重複鍵與 `__proto__`)、`search/arms.mjs`(層、臂 id、選單之層標題;`opToArms`、`coverage` 之 `byOp` 與未對應算子為 `Map`)、`search/governance.mjs`(擴充之層)、`core/domainContract.mjs`(領域之未知鍵)、`search/operators.mjs`(`rankOf` 之算子名與 family)、`search/arms.mjs` 之選單(外給之 `coverage.byArm`)、`core/optNum.mjs`、`loop/policyDev.mjs`、`sim/replay.mjs`(既有);`search/turning.mjs`(差異之走訪與施用只看自有鍵;2026-12-29)。`setOwnKey` 之站點(2026-12-29):`search/arms.mjs` 之 `unusedOf`、`index.mjs` 之 `setEvidence`、`tree/store.mjs` 之 `claimNodes`、`search/turning.mjs` 之 `applySegs`(2 處)。
- **以 lodash `get(表, 名)` 查表同屬本條**:`get` 之預設值只在結果為 `undefined` 時生效,原型鏈上之名仍取得函式。
- **刻意不套**:`search/operators.mjs` 之 `controlsFor`(`byName[child.op]`;原型鏈上之值無 `controls` ⇒ 仍回空陣列);`search/arms.mjs` 之 `REALIZE_FIELD[r.kind]`(`kind` 已以 `REALIZE_KINDS` 之 `includes` 驗過)、`unusedOf` 之 `_get(a, ['used', k])`(取得函式時無可走訪之元素,結果同未給)、`featureOf` 之 `_get(s, r.path)`(目錄所寫之路徑,非名稱);`search/governance.mjs` 之 `KIND_LABEL` / `STATUS_LABEL`(值已於讀帳時驗過)、`get(prevById, [x, 'realize'])`(取不到落成項 ⇒ 空);`tree/store.mjs` 之 `byId[…]` 之讀取(鍵為索引檔之節點 id,值為物件而非真假旗標;寫入用 `setOwnKey`);`search/governance.mjs` 之 `decide` 試算衝突之 `byId[u]`(`u` 為組裝期已驗之 `cfg.arms.use`,必在目錄內)、`nextLayerId` 之單一大寫字母(值域固定,不與原型鏈之名相撞)。
- **盤點指令**:`git grep -nE "Object\.hasOwn\(" -- src`(2026-12-29 實跑 21 列);`git grep -nE "setOwnKey\(" -- src`(5 列);以外來鍵寫入一般物件者以 `git grep -nE "\[[A-Za-z_.]+(\([^)]*\))?\] = " -- src` 找,命中者之鍵須為程式定義、已驗或固定值域;查表而未以自有鍵判定者以下列三式找(命中者須屬上列刻意不套,或同列已有 `Object.hasOwn`):`git grep -nE "\b[A-Z][A-Z_]+\[[a-z][A-Za-z_.]*\]" -- src`(常數表)、`git grep -nE "\b_?get\([A-Za-z_.]+, *(\[|[a-z][A-Za-z_.]*[,)])" -- src`(以變數或路徑陣列取值;`index.mjs` 兩處之鍵為程式定義)、`git grep -nE "\bby[A-Z][A-Za-z]*\[[A-Za-z_.]+\]" -- src`(`byId` / `byName` / `byArm`);`git grep -nE "\bin (set|opts|layers|modes|byId)\b" -- src`(應無程式碼命中)。
- **測試**:`unit-cliArgsFile`(AF07)、`unit-cli`(`--set constructor=1` / `__proto__=1`)、`unit-arms`(AR08 ~ AR10、AR13)、`unit-governance`(GV23)、`unit-operators`(`rankOf`)、`unit-inputGuard`(I8)、`unit-domainContract`(`checkDomain`、`strictDomain`)。
