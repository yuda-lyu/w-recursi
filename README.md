# w-recursi
A general-purpose, domain-agnostic recursive self-improvement (RSI) loop: a discovery tree, operators, exploration policies, an evaluator interface, dream simulation with monotonic acceptance, and multi-agent concurrency (claims, atomic round numbers, global worker slots); the domain is plugged in through dependency injection.

![language](https://img.shields.io/badge/language-JavaScript-orange.svg)
[![npm version](http://img.shields.io/npm/v/w-recursi.svg?style=flat)](https://npmjs.org/package/w-recursi)
[![license](https://img.shields.io/npm/l/w-recursi.svg?style=flat)](https://npmjs.org/package/w-recursi)
[![npm download](https://img.shields.io/npm/dt/w-recursi.svg)](https://npmjs.org/package/w-recursi)
[![npm download](https://img.shields.io/npm/dm/w-recursi.svg)](https://npmjs.org/package/w-recursi)
[![jsdelivr download](https://img.shields.io/jsdelivr/npm/hm/w-recursi.svg)](https://www.jsdelivr.com/package/npm/w-recursi)

## 定位
領域無關之遞迴自我改進(RSI)搜尋迴圈引擎

## 何時用 / 不適用
- 適用:長時間之「提案、評估、入樹」搜尋,含去重、紀錄與重放
- 適用:多個 session 或 agent 共用同一狀態根併行搜尋
- 適用:評估昂貴時,於既有搜尋樹上重放比較探索策略(`dream`)
- 不適用:純數值函數求極值,請用 `w-optimization`
- 不適用:呼叫 AI CLI 或 LLM(本套件不做),請用 `w-dispatch-ai`
- 不適用:瀏覽器環境(僅 Node.js)

## API 一覽
<!-- wpt:api:start files=index.mjs,protocol.mjs -->

| 名稱 | 參數 | 說明 |
| --- | --- | --- |
| checkCfg | [cfg] | cfg 檢查(純函式;createRsi 據以警告或拋錯):未知頂層鍵、有 cfg.dream 而未設 targetLadder 之提示、evidenceKeys 型別、cfg.arms 與 cfg.governance 之形(fatal)、決定刪除或回收時機之鍵(claims.staleMs、generation.ttlMs、generation.heartbeatStaleMs、policyDev.ttlMs、runner.reclaimDays)或寫入共用紀錄之上限(budget.maxGlobalWorkers)給了而無效、或其所屬之節(claims、generation、policyDev、runner、budget)給了而非一般物件、決定寫入位置之路徑鍵(root、tmpDir、runner.logDir)給了而非非空字串(含 NUL 亦然;fatal) |
| createRsi | cfg | 通用 RSI(遞迴自我改進)迴圈之組裝,三層六角色:資料層(樹:節點、前緣、lore)、搜尋層(算子 + 策略)、評估層(領域評估器 + 判讀 score)、模擬層(做夢:策略在樹上重放 + 單調接受)、控制層(explore、auto、status)、併行層(鎖、認領、原子輪號、全域槽位);領域一律以依賴注入接上。 |
| checkDomain | [domain] | 檢查領域介面:必填、型別、未知鍵(null 與 undefined 視為未給)。領域本身與型別為 object 之各鍵(gates、hooks、evaluator 等)皆須為一般物件(原型為 Object.prototype 或 null);類別實例、陣列、字串等列入 errors |
| aliasShortOfDomain | domain | 領域鉤子 domain.aliasShortOf 之包裝:未給鉤子 ⇒ 恆 null(不計);鉤子拋錯 ⇒ 視同 null(只影響計數與報告,不影響流程) |
| tryAcquireSlots | dir, [opt] | 不等待之試取:掃至多兩輪(死槽於第一輪被回收後第二輪可取),取到幾個算幾個(可能 0 個);want、max 給了而無效、或 opt 非一般物件即拋錯 |
| slotsStatus | dir, [opt] | 逐槽狀態(不存在之槽不列);stale 只供顯示(持有逾 staleMs),存活者不因此判死 |
| reclaimDeadSlots | dir, [opt] | 回收已死(持有者行程不在)之槽:移走 → 核對 owner 未變 → 刪;另掃除名內 pid 已死之輔助夾;只動死槽,不以 rm 手刪(手刪會誤刪活槽) |
| makeArms | [o] | 臂目錄工廠(臂 = 探索之「可選方向」之一級概念;目錄為資料,由 createRsi({ arms }) 注入):目錄不合即拋(組裝期)。實例提供 validate / get / list / pick(選臂:封鎖、不可選、done 未附重啟理由、衝突、依賴缺 ⇒ 拒)/ restrict(本輪只用所選臂之算子與載體)/ compose(多臂依序施用產子規格)/ coverage(每臂之節點數、階 ≥ 1、階 ≥ 4)/ menu(選單 markdown) |
| validateCatalog | catalog, [opt] | 目錄之檢查(純函式):形、未知鍵、id 唯一與格式、title、status、selectable、blocked 須附 blockedBy、layer 在層表、realize 至少一項且各項之 kind 與必填欄、grid / used 形、origin 為物件、requires / conflicts 指向存在之臂;opt 給了合法名清單才核對 realize 之名(lenient 所列之臂,以及落成之名為寬鬆之名〔lenient 之臂於本目錄所落成之名 ∪ lenientNames〕之臂,未登錄者:可選者降為警告並列於 unregistered,本就不可選者不警告)。 |
| checkArmsCfg | ac | cfg.arms 之形檢查(純函式;createRsi 據以拋錯):須為物件、無未知鍵、use 為臂 id 陣列、defaults 與 known 為物件 |
| catalogArmsOf | catalog | 取目錄之臂陣列(目錄可為臂陣列或 { arms, layers? });其他形回 [] |
| selectableOf | a | 臂預設之可選性:明設 selectable 者從之,否則非 blocked 即可選 |
| unusedOf | a | 未用之格點(grid − used;值以 isEqual 比)⇒ 待探索空間 |
| featureOf | a, spec | 規格是否含某臂之特徵(覆蓋之第二口徑;純函式):fragment ⇒ spec.mechs 含之;spec 路徑 ⇒ 有值且非 false / null;generative ⇒ kind 為 operator 且 module 同;branches、books、params.pools 內之子規格遞迴 |
| makeGovernance | rsi | 治理工廠(createRsi 以之組 rsi.governance):提案帳、審定、擴充、起跑之把關、收件匣。寫入皆於 governance 鎖內;通過之臂目錄變更先以「基底 + 新擴充」試建目錄(結構檢查與 cfg.arms.use 之核對),不合 ⇒ 拋錯且不寫任何檔;提案帳存在而損壞 ⇒ propose / decide / list 拋錯(不以新帳覆寫)。 |
| checkGovernanceCfg | gc | cfg.governance 之形檢查(純函式;createRsi 據以拋錯):須為物件、無未知鍵、requireReview 為布林、maxPendingRounds 為非負整數(收十進位數字字串,組裝時轉為數字)、gateKinds 為類別陣列;各鍵為 undefined 或 null 時取預設 |
| checkProposals | items | 提案之檢查(純函式):須為陣列;每筆之 kind 在值域、mechanism 非空(機制之中性描述;revise = 修訂後之定義;retire = 停用之理由;note = 事項之內容)、new / layer / note 須附 title、revise / retire 須附 arm(既有臂之 id)、其餘字串欄須為字串、sources 須為字串陣列 |
| applyArmExtensions | catalog, ext | 把擴充套到目錄上(純函式;不改入參):擴充 = { layers:[{ id, title }], arms:[{ op:"add", arm:{…} } \| { op:"revise", id, patch:{…} } \| { op:"retire", id, why }] },依序套用;各筆之 origin(出處)寫入該臂之 origin 欄(修訂記於 origin.revised、停用記於 origin.retired)。新臂之 n 接全目錄之最大序號、status 未給為 proposed;修訂之 patch 中值為 null 之鍵 = 刪除該鍵(必填欄 title / status / realize 與有層表時之 layer 不得刪;刪後之目錄仍須合格,如 blocked 之臂之 blockedBy 由結構檢查擋);停用者改為 blocked、不可選並留在目錄。擴充為空 ⇒ 原樣回傳目錄;結構不合(層或臂重複、層不存在、基底無層表而新增層、要改之臂不存在、修訂之欄不可改或未知、刪除必填欄、op 不明)⇒ 拋錯 |
| readArmExtensions | paths | 讀狀態根之擴充檔(&lt;root>/governance/extensions.json):不存在 ⇒ null;存在而非 JSON 或形不合(須為 { layers?:[], arms?:[] })⇒ 拋錯(靜默略過會使已審定之臂無聲消失) |
| lenientIdsOf | ext | 擴充之臂中,落成名(realize)之登錄與否可能隨擴充而變者之 id(供 makeArms / validateCatalog 之 lenient):add 之臂、retire 之臂、patch 含 realize / selectable / status(含以 null 刪除)之 revise 之臂 —— 由「可選臂」推導算子之領域,停用或改變可選與否後之下一次組裝即不再登錄其算子(2026-11-14,Gitea #144);只改其他欄之修訂不列入,基底之落成名仍嚴格 |
| lenientNamesOf | ext, catalog | 擴充所觸及之臂(lenientIdsOf)之落成名(realize 之 op / mech / module / name 等字串欄),取自基底目錄之該臂與擴充項(add 之 arm.realize、revise 之 patch.realize)——供 makeArms / validateCatalog 之 lenientNames:由目錄推導登錄者,這些名之登錄與否隨審定而變(停用或改落成名後不再登錄),共用其名之他臂(含基底未被觸及者)亦不因之使組裝拋錯(2026-11-14,Gitea #144);套用後之目錄內 lenient 之臂之名由 validateCatalog 自行加入 |
| effectiveCatalogOf | paths, catalog | 讀狀態根之擴充並套到基底目錄上(供使用端於組裝領域之前取得「生效之目錄」—— 如由目錄推導算子與載體者);有擴充時另做不對登錄表之結構檢查(validateCatalog),不合即拋;無擴充檔 ⇒ 原樣回傳基底 |
| nextArmId | catalog, layer, name | 新臂之 id:層代號 + 全目錄之下一個序號(至少 2 位)+ 底線 + 英數名;與目錄內既有之 id 相同者序號再遞增(2026-11-14 外審 Argon #7:與明給之 arm.id 混用時曾配出既有之 id) |
| nextLayerId | catalog | 新層之代號:尚未使用之下一個大寫字母 |
| renderProposals | ledger | 提案帳之渲染(markdown;純函式):待審在前(依編號)、已審定在後(依編號新者在前);每筆一列,欄內之換行與連續空白壓成一格空白 |
| isRoundDir | s | 是否為某輪(≥ 1)之正規輪夾名;同一輪只有一個名(r52、r0052、r000、R052 皆否) |
| roundNumOf | s | 輪夾名轉輪號;非正規輪夾名回 null |
| roundNameOf | n | 輪號轉輪夾名(至少 3 位,左補 0;與 isRoundDir 互逆) |
| listRoundDirs | fd | 列出夾下之輪夾名,依輪號升冪(字典序於 r1000 起會錯:r1000 &lt; r998);夾不存在回 [] |
| slotAuxOf | dir | 列出輔助夾(建槽暫存 s{i}.tmp-、釋放 .rel-、回收 .dead-;名內 pid = 建立者),供顯示與殘留掃除;不計入占用 |
| hookFailureOf | e | 領域鉤子(domain.hooks.afterRound)拋錯時之結果形:{ failed: true, errors(原訊息), lines(報告列;訊息壓成單行) };auto 之 hook 欄、輪次報告之該節與領域之尾段續跑共用 |
| assertWriteRoot | fp, [opt] | 寫域守門:不可寫 ⇒ 拋錯(須在寫入之前呼叫;不建檔、不留暫存);錯誤帶 code ERSI_WRITE_ROOT、target、roots |
| writeRootsOf | [env] | 取允許之寫入根(絕對路徑);未設或只有空白 ⇒ null |
| specHash | spec | 規格雜湊:sha(canonicalJson(spec));同規格(不論鍵序)得同一雜湊,為樹中去重之依據 |
| nodeIdOf | spec, [envHash] | 節點 id:規格 + 環境雜湊(由領域決定,如引擎碼雜湊、資料版本);同規格同環境 ⇒ 同 id,同規格不同環境 ⇒ 不同節點 |
| canonicalJson | spec | 規格正規化後之 JSON 字串:物件鍵遞迴排序、陣列保序;同一規格不論鍵序皆得同一字串(specHash 與節點 id 之凍結契約) |
| sha | s, [n] | 字串之 sha1 十六進位摘要(取前 n 碼) |
| nowIso |  | 現在時刻之 ISO 字串(UTC,毫秒;持有者列與標記檔皆以此格式寫入) |
| withLock | fn, opt | 跨程序寫入鎖(mkdir 原子;同機多 session 與多程序皆可用):逾時拋錯、持有者已死或久持即回收、釋放只刪自己之鎖;同步阻塞,只包「讀 → 改 → 整檔重寫」之短臨界區。 |
| acquireSlots | dir, [opt] | 取槽(跨 session 之計數信號量,目錄 rename 之原子性):取 want 個,至少 minWant 個才回,否則等到 timeoutMs 並拋錯;持有者存活即不回收,持有者已死者取槽時自動回收;want、max 給了而無效、或 opt 非一般物件即拋錯 |
| releaseSlots | handles | 釋放槽位:只刪自己的槽(owner token 相符;無 token 之舊 handle 以 pid 比對),先移走再刪;槽位夾以相對路徑取得者,釋放的是取得當時之槽(其間切換工作目錄不影響) |
| slotsInUse | dir, [opt] | 占用中之槽數(持有者存活者;夾不存在 ⇒ 0) |
| pidAlive | pid | 行程是否存活(wsemi isPidAlive:探測成功 ⇒ 存活;ESRCH ⇒ 已死;EPERM〔存在但無權限〕與其他任何錯誤 ⇒ 存活;pid 須為 1 ~ 2147483647 之整數〔或其十進位數字字串〕,無效者回 false 且不探測) |
| makeStore | o | 發現樹之儲存(多 session 併行安全:所有「讀 → 改 → 整檔重寫」皆在跨程序鎖內):nodes/{id}.json.gz 完整節點、index.jsonl 每節點一行摘要、frontier.jsonl 提出但未執行之候選、lore.jsonl 方向性經驗(只追加) |
| makeNode | o, domain | 節點之組裝:由評估結果(raw)組 executed 節點;分數由領域之 score(raw, node) 判讀(可重算,不重跑評估);raw 為 undefined 或 null 才算沒有原料(0、空字串、false 照常判讀) |
| rescore | node, domain | 重算分數(評估器判讀層改版時用;不重跑評估);無 raw(undefined 或 null)或領域無 score 時節點不變 |
| aliasMapOf | nodes, [opt] | 行為別名:executed 且非錨點之節點中,指紋(領域之 fingerprint(raw, node))與「較早節點」相同者 → Map(aliasId → canonicalId);先後依輪次、createdAt、id(確定性);指紋不可得(null)⇒ 不判(保守) |
| makeRegistry | [o] | 算子登錄(參數型;免 LLM):parent spec → 候選子 spec;驗證(validateSpec)、去重(specHash)、對照臂(controls)、排序(familyRank、op.rank) |
| makeView | store, [domain] | 策略視圖工廠:取全樹視圖(別名以全樹判定,即使只取 ids 子集) |
| policyViewOfNode | node, aliasOf, [domain] | 策略視圖(遮蔽):探索策略與策略開發代理只看得到這個;領域以 mask(score, node) 決定哪些數值不給看,maskNode(view, node) 再做節點層之遮蔽或附加 |
| omitMask | paths | 遮蔽輔助:依路徑清單 omit(深路徑),回傳可直接當 domain.mask 之函數 |
| checkPolicySource | src, [forbidden] | 策略碼靜態檢查:原文命中任一禁用式即列入回傳(預設禁用式 + 領域追加) |
| simulate | policyFn, nodes, env, [opt] | 夢境模擬器:在樹上重放一支探索策略,不呼叫模型、不跑評估。策略每輪提出要展開之子 spec;若已是樹中「已執行」節點,揭露其已存分數並記真實成本;樹裡沒有者記 unknown(扣預設成本、不揭露)。J = 品質項(揭露節點之最高 S,有行為格時為各格〔階梯 ≥ targetLadder 之節點〕最高 S 之和)− λ·cost/1000 + μ·利用率。時間切分(startRound)只以該輪以前之節點為起始可見;策略只看策略視圖(遮蔽),所得之視圖與載體皆為副本 |
| evaluatePolicy | policyFn, nodes, env, [opt] | 策略之整體評分:全樣本 + 時間切分(各歷史輪為起點)+ 回溯測(階梯 ≥ targetLadder 且非別名者為目標);別名表一次求得(或取 opt.aliasMap),全樣本與各切分共用;留出分數 = 各切分 J 之均值(無切分時為全樣本 J) |
| accept | cur, cand, [opt] | 單調接受規則:候選須於留出(時間切分)優於當前達 margin,且全樣本不劣於當前之 floor(預設 90%);另須滿足探索保底(globalShort = 0)與結構保底(structuralShort = 0) |
| aliasMapOfNodes | nodes, env | 別名表:executed 且有 score 之節點交 env.aliasOf 求得(與 simulate 之 all、evaluatePolicy 之回溯目標同一集合);無 env.aliasOf ⇒ 空 Map |
| runJobs | jobs, [opt], [opt.tag], [opt.tmpDir], [opt.logDir], [opt.slots] | 平行評估:mode "spawn"(每 worker 一個 node 子程序,總數受全域槽位限制;待辦 job 依 costOf 由大到小寫成單一佇列,worker 以 mkdir 原子認領下一個;起跑槽位不足者運行中補槽加開;worker 中途非正常結束而仍有未認領之 job ⇒ 補起一個,該 job 記失敗;worker 啟動失敗〔如 cwd 不存在〕⇒ 視為以失敗結束,不拋出;同 tag 續跑只重算未完成者)或 "inProcess"(同程序 promise pool,測試與輕量評估器用)。keepDir 為 false 時由回傳之 commit() 於結果持久化後才刪工作夾 |
| reclaimJobDirs | fdJobs, [opt], [opt.days], [opt.logDir], [opt.exclude] | 回收舊 tag 夾(可單獨呼叫,如維護窗清理舊佈局):fdJobs 下「含 runner 產物、最新 mtime 距今 ≥ days 日、無存活進行中標記」之子夾 ⇒ (logDir 有給則先歸檔日誌)刪除;不動非目錄、名稱以 . 或 _ 開頭者、不含 runner 產物者、exclude 所列之夾;單夾失敗不拋 |
| jobKey | job, [defaultProtocol] | job 鍵(續跑與讀回之比對依據):id + 規格 + 有效協定(job 自帶者優先,否則本次預設協定) |
| allocateRound | paths | 輪次目錄之原子取號(mkdir 非遞迴,撞號即取下一號重試;下一號 = max(重新探查之現存末輪 + 1, 前次所試之號 + 1) ⇒ 每圈前進而不跳號):多 session 同時起跑不會共用同一輪;受寫域守門約束 |
| roundDirs | paths | 列出狀態根下之輪夾名(依輪號升冪) |
| peekRound | paths | 下一輪之輪號(末輪 + 1;無輪夾 ⇒ 1;不建夾) |
| loadSummaries | paths | 讀各輪之 summary.json(依輪序;無 summary 之輪略過) |
| loadPolicyFile | fp, [forbidden] | 載入策略檔:靜態檢查(套件預設 + 領域 forbidden;範圍 = 本檔 + 其相對匯入閉包)通過才 import。同一程序內,本檔與其相對匯入閉包之內容皆不變者沿用同一模組(回同一函數,頂層初始化只執行一次);任一檔之內容改變者得新模組;匯入失敗者下次重試 |
| policySourcesOf | fp, [opt] | 策略檔及其相對匯入閉包:自 fp 起沿相對匯入逐檔收集(廣度優先,去重防環),供靜態檢查涵蓋轉匯出目標(如 current.mjs → ./v2.mjs) |
| policyDevCheck | rsi, fdRound, sums, [opt] | 策略開發觸發:連續兩輪無階梯 ≥ 1 之新節點,或距上次策略改版 ≥ minRounds 輪 ⇒ 寫 POLICY_DEV_REQUEST.md(領域可以 domain.policyDevText 改寫);全域單一請求(policies/.dev_request.json 存在且未逾時 ⇒ 不重複);此處只判定並寫請求,不派工 |
| lastChangeAtOf | text | changelog 之末次改版時刻(純函式):自末列往前,取第一個「列首(`- ` 之後)為帶時區之完整 ISO 時刻(Z 或 ±HH:mm)」之列之時刻(原字串);列首無 ISO 之列(手寫之日期列、備註)略過;全無 ⇒ null |
| makePaths | root, [opt] | 狀態根目錄之落點(單一來源):root/tree、root/rounds、root/policies、root/tmp;並附 ensure()(建缺少之夾;設有 RSI_WRITE_ROOT 而須新建之任一夾不在允許之根下 ⇒ 拋 ERSI_WRITE_ROOT 而不建任何夾)與 fdRound(輪號) |
| extractTurning | nodes, [opt] | 轉折點提取:由樹自己推導新臂,不靠人定軸。把「已走過之路徑上,分數發生轉折之處」轉成三類新規格:① 搬移(某算子施於父使 S 提升 ≥ minGain ⇒ 對其他高分父施同一算子同一參數)、② 外推(父 → 子為單一數值路徑之改變且子更好 ⇒ 同方向再走一步)、③ 交叉(兩高分節點相對最近共同祖先之差異落在不同路徑 ⇒ 合併)。產物為前緣 arm 條目;負向轉折另回 avoid |
| specDiff | a, b | 規格之葉層差異(路徑以 a.b.0.c 表示;陣列視為整體);segs 為路徑各段之鍵名(鍵名含 . 或為空字串者,以 path 分不出巢狀與否,以 segs 為準) |
| applyDiff | spec, diffs | 把差異施於規格(深拷貝後,不改傳入之規格;to 為 undefined 者刪除該路徑)。差異項有 segs(路徑各段)者以各段施用,無者以 path 字串解析(a.b.0.c) |
| noveltyDebtOf | plan, budget, [frontierHashes], [items] | 新區域額度之欠額:「得」= 新區域項 + 展開項中取自前緣提案者(全域取樣臂不計);冷啟動(樹中尚無可展開父)是播種,不算欠額 |
| generationCheck | rsi, fdRound, [o] | 欠額觸發生成:新區域額度填不滿 ⇒ 寫 rounds/rNNN/GENERATION_REQUEST.md 與全域標記(policies/.gen_request.json;全域只留一份,policies 鎖內);他 session 已有有效標記 ⇒ 早退(不寫新請求,但連續欠額照計並更新標記之 debt / streak);失效標記 ⇒ 接手。無欠額 ⇒ null |
| clearGenRequest | rsi, [opt] | 清除全域生成請求標記(policies 鎖內):opt 整個未給 ⇒ 清除任何標記(供人工與外部工具);給了物件即只刪所選者 —— opt.round 給出 ⇒ 只刪該輪所寫者,opt.seen(本輪計畫當下所見之標記)⇒ 另刪與之同一份者,兩者皆未給(如 {}、{ round: undefined })⇒ 不刪;作廢輪次用 { round: "rNNN" } |
| readGenRequest | paths | 讀全域生成請求標記(policies/.gen_request.json);檔不存在或非 JSON ⇒ null(非 JSON 視同無標記,另印一行 stderr) |
| markerStale | m, paths, [opt] | 標記是否失效(純函式 + 讀輪夾):輪夾無 summary.json 亦無 DONE.json(輪次未完成)∧(持有者 pid 已死 ∨ 心跳停止逾 heartbeatStaleMs ∨ 心跳之行程與標記不符)⇒ 失效;完成之輪之標記仍有效;pid 不可得 ⇒ 不判失效(保守) |
| frontierOutcomesOf | nodes, rejected | 前緣條目之結案判讀(純函式):本輪之結果 → store.resolveFrontier 之 outcomes;執行 ⇒ executed、閘門拒絕 ⇒ rejectedByGate(附理由)、評估錯誤 ⇒ error(附錯誤摘要;暫時性失敗即 error 節點之 notes.transient 嚴格為 true 者,該筆另帶 transient: true);前閘拒絕而同 id 節點已被占用(存根未寫)⇒ 不動前緣 |
| parentIdsOf | it | 計畫項之全部父節點 id(parentId ≠ root、parents、轉折點提取之 origin.from;去重去 root):多父全附,指紋相等為逐位精確之判定,多附只增加命中機會 |
| aliasPreOf | it, fpOf | 計畫項 → aliasPre 協定欄(cfg.aliasPre 為真時附於 job 協定,供領域評估器於本臂評估後判「行為別名」而略過冗餘計算):每個父附其指紋;指紋 null 者略過;全無 ⇒ null |
| isAliasShort | n | (相容;2026-10-01 起引擎不再使用)以領域原料之固定欄位判定行為別名短路;現由領域鉤子 domain.aliasShortOf 取代,本匯出只供舊腳本 |
| writeFileAtomic | fp, data, [opt] | 原子寫檔:先寫同目錄暫存檔再 rename 覆蓋,鎖外之讀者只見舊檔或新檔之完整內容;Windows 目標檔被占用(EPERM / EACCES / EBUSY)時以有界重試等候(時限以單調時鐘計,於每次失敗後判定;等待不越過時限),用盡即拋錯(目標檔維持原內容,不退回非原子之直接覆寫);拋錯前盡力刪除暫存檔,刪不掉者錯誤之 tmpLeft 列其路徑;受寫域守門(RSI_WRITE_ROOT)約束。 |
| readJsonl | fp, [opt] | 讀 jsonl:最後一列解析失敗 ⇒ 視為他程序追加中之半列而略過;中間列失敗 ⇒ 拋錯(skipBad 為真則略過並於 stderr 印一行警示;只給唯讀之消費端);檔不存在回 []。 |
| writeJsonl | fp, rows | 整檔寫 jsonl(經 writeFileAtomic;rows 為空 ⇒ 空檔) |
| appendJsonl | fp, row | 追加一列到 jsonl(受寫域守門約束;經 appendLine:檔尾缺換行時先補換行,上層資料夾不存在則建立,不經暫存檔) |
| appendLine | fp, text | 追加一列文字:檔尾缺換行(前次追加中斷之半列等)時先補一個換行,免新列與之黏成一列而兩者皆失;上層資料夾不存在則建立(經 wsemi fsAppendLine)。 |
| readJson | fp, [d] | 讀 JSON 檔(檔首之 BOM 略過);檔不存在回預設值 |
| writeJson | fp, obj | 原子寫 JSON 檔(縮排 1 空格;經 writeFileAtomic) |
| readOwner | fd | 讀持有者檔 &lt;fd>/owner(格式 `pid ISO時間 [token]`);空檔、半寫、時間非完整 ISO ⇒ null(視同尚未寫) |
| newToken |  | 產生持有者 token(`pid.時戳.亂碼`;釋放時核對,免誤刪他方之鎖或槽) |
| ownerLine | token | 持有者檔之內容列:`pid ISO時間 token` |
| ownedBy | o, token | 持有者是否為呼叫端自己:有 token 則比 token;舊格式(無 token)則比 pid |
| waitNote | s | 等待訊息(stderr 同步寫一行;事件迴圈被 Atomics.wait 凍結時仍即時可見;寫入失敗不拋) |
| maxOfDir | dir, [dflt] | 槽位夾之上限:max(取槽時記於 &lt;dir>/.max 之上限或預設值, 現存最大槽號 + 1)——CLI 未帶 --max 時據以顯示與回收;.max 之內容去頭尾空白後須為正整數才採用,其餘(空檔、小數、0x10、超出安全整數等)視同無記錄 |
| sleepMs | ms | 同步睡眠(wsemi delay 之同步模式;會阻塞事件迴圈,僅用於短暫之鎖與槽輪詢) |
| usageOf | spec | 依 spec 組用法文字(用法首行、選項表、模式與其可用選項、通用之 --args-file 說明) |
| parseCli | argv, spec, [opt] | 各 CLI 之統一參數解析(util.parseArgs strict 之上加型別與範圍、逐模式可用旗標、位置參數預設拒絕、--help、--args-file): |
| isMainModule | metaUrl | 是否為本程序之進入點(各 CLI 之 isMain 判定,單一實作;URL 轉路徑只經 fileURLToPath);比對兩者是否為同一實際檔案,故經目錄連結或符號連結執行亦為 true;判不出者(非 file: 之 URL、非字串且非 URL 物件者、無 process.argv[1])回 false,不拋錯 |
| CliError | msg, [code] | 命令列參數錯誤(parseCli 之錯誤型別;預設 code 2 = 未執行任何動作) |
| hookErrText | e | 拋出物轉訊息:Error 取 message,其餘轉為文字(一般物件為 JSON);任何值皆不拋錯,取不到文字者(null、undefined、NaN、空訊息)為 unknown error |
| writeAllowed | fp, [opt] | 目標是否可寫(純判定):未設根 ⇒ true;否則目標之絕對路徑與其實體位置(wsemi isPathInside 之 real:跟進 junction 與符號連結)皆須在某根之下;根本身不可作為寫入目標;實體位置讀不到(懸空連結、權限等)⇒ false |

<!-- wpt:api:end -->

## Installation

### Using npm(ES6 module):
```alias
npm i w-recursi
```
執行環境:Node.js 24 以上(`wsemi` 之要求).依賴:`wsemi`(其依賴帶入原始碼所用之 `lodash-es`,故 `package.json` 不另宣告 `lodash-es`).原始碼為 ESM、不設 `exports`,以深層路徑取用:`w-recursi/src/WRecursi.mjs`(聚合入口)、`w-recursi/src/index.mjs`(引擎 API)、`w-recursi/src/protocol.mjs`(協定件);`main` 指向 `dist/w-recursi.umd.js`(`require('w-recursi')`,限制見 §8).

#### Example:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-recursi/blob/master/g.mjs)]
```alias
import fs from 'fs'
import WRecursi from './src/WRecursi.mjs'


let { createRsi } = WRecursi


let test = async () => {
    let ms = []

    //workDir, 狀態根目錄(唯一必填): tree/(節點、前緣、lore)、rounds/(每輪報告)、policies/(策略與做夢分數)等皆由此展開
    //  須位於可解析 lodash-es 之專案內(init() 寫入之預設策略 v0.mjs 以套件名匯入 lodash-es)
    let workDir = './_test_recursi'
    fs.rmSync(workDir, { recursive: true, force: true })

    //domain, 領域(依賴注入): 本套件不認得任何領域, 規格、算子、評估、判讀全由此注入; 以下為玩具問題, 規格為整數 x, 評估值 v = 9 - (x - 3)^2(最佳點 x = 3)
    let domain = {
        name: 'toy',

        //validateSpec, 規格檢查(拋錯即無效)
        validateSpec: (spec) => {
            if (!Number.isInteger(spec.x)) {
                throw new Error('x 須為整數')
            }
        },
        summarize: (spec) => `x=${spec.x}`,

        //operators, 算子(parent spec → 子 spec): 往兩個方向各走一步
        operators: [{
            name: 'step',
            family: 'move',
            applies: () => true,
            children: (s) => [
                { spec: { x: s.x + 1 }, params: { d: 1 }, reason: '+1' },
                { spec: { x: s.x - 1 }, params: { d: -1 }, reason: '-1' },
            ],
        }],

        //carriers, 冷啟動之根候選(樹中尚無節點時, 策略自此取新區域之臂)
        carriers: { origin: { x: 0 } },

        //evaluator, 評估器(spec → raw): inProcess 於同程序評估; spawn 則另派子程序(須給模組路徑, 子程序總數受全域槽位限制)
        evaluator: { mode: 'inProcess', evaluate: async (spec) => ({ v: 9 - (spec.x - 3) ** 2 }) },

        //score, 判讀(raw → { S, ladder, flags }): 可重算而不重跑評估; ladder 大於等於 1 代表通過領域之第一道真偽
        score: (raw) => ({ S: raw.v, ladder: raw.v > 0 ? 1 : 0, flags: {} }),
    }

    //createRsi, 組裝實例並 init(): 建狀態根與預設策略 v0.mjs
    let rsi = createRsi({ root: workDir, domain, budget: { arms: 3, novelty: 1, workers: 1 } }).init()

    //explore, 每輪探索: 策略出計畫 → 認領(多 session 併行時, 他方已領者跳過)→ 評估 → 入樹 → 寫報告
    for (let i = 0; i < 4; i++) {
        let ex = await rsi.explore({ by: 'demo' })
        ms.push({ [`r${ex.round}`]: `${ex.items.map((it) => domain.summarize(it.spec)).join(', ')}｜最佳 S ${ex.summary.bestS.S}` })
    }

    //status, 樹之摘要(唯讀)
    let st = await rsi.status({ print: false })
    ms.push({ tree: `${st.nNodes} 節點, 最佳 ${st.top[0].summary}(S ${st.top[0].S})` })

    //dream, 做夢: 讓當前策略在既有之樹上重放並打分(不呼叫評估器); 候選策略放 policies/candidates/*.mjs, dream({ accept: true }) 依單調接受規則才升版
    let d = await rsi.dream()
    ms.push({ dream: `${d.rows[0].name}｜樹 ${d.nodes} 節點｜飽和 ${d.saturated}` })

    //clear
    fs.rmSync(workDir, { recursive: true, force: true })

    console.log('ms', ms)
    return ms
}
await test()
    .catch((err) => {
        console.log(err)
    })
// => ms [
//   { r1: 'x=0｜最佳 S 0' },
//   { r2: 'x=1, x=-1｜最佳 S 5' },
//   { r3: 'x=2, x=-2｜最佳 S 8' },
//   { r4: 'x=3｜最佳 S 9' },
//   { tree: '6 節點, 最佳 x=3(S 9)' },
//   { dream: 'current(v0)｜樹 6 節點｜飽和 false' }
// ]
```

---

## 用法
匯入請用 `w-recursi/src/WRecursi.mjs`(`dist` 版之 `init()` 讀不到內建策略檔)。完整範例(含 `dream`)見上節 Example。

```alias
import fs from 'fs'
import WRecursi from 'w-recursi/src/WRecursi.mjs'

let { createRsi } = WRecursi

let root = './_rsi_example'
fs.rmSync(root, { recursive: true, force: true })

//領域: 找出使 v = 9-(x-3)^2 最大之整數x
let domain = {
    name: 'toy',
    validateSpec: (spec) => {
        if (!Number.isInteger(spec.x)) {
            throw new Error('x 須為整數')
        }
    },
    summarize: (spec) => `x=${spec.x}`,
    operators: [{
        name: 'step',
        family: 'move',
        applies: () => true,
        children: (s) => [
            { spec: { x: s.x + 1 }, params: { d: 1 }, reason: '+1' },
            { spec: { x: s.x - 1 }, params: { d: -1 }, reason: '-1' },
        ],
    }],
    carriers: { origin: { x: 0 } },
    evaluator: { mode: 'inProcess', evaluate: async (spec) => ({ v: 9 - (spec.x - 3) ** 2 }) },
    score: (raw) => ({ S: raw.v, ladder: raw.v > 0 ? 1 : 0, flags: {} }),
}

let rsi = createRsi({ root, domain, budget: { arms: 3, novelty: 1, workers: 1 } }).init()
for (let i = 0; i < 4; i++) {
    await rsi.explore({ by: 'demo' })
}
let st = await rsi.status({ print: false })
console.log(st.nNodes, st.top[0].summary, st.top[0].S)
// => 6 x=3 9

fs.rmSync(root, { recursive: true, force: true })
```

## 概述

通用遞迴自我改進(RSI)迴圈之**領域無關**套件:發現樹、算子、探索策略、評估器介面、夢境模擬與單調接受、多 agent 併行.領域(規格語法、評估器、判讀、算子、載體、遮蔽、鉤子)全部以**依賴注入**接上;套件本身可用簡化之玩具問題(`test/tools/toy.mjs`)做完整、大量、可重複之測試,再套回真實領域.

> 驗證方式:①玩具領域之單元測試(`npm test`;`test/` 下之 `unit-*.test.mjs`,見 §6);②接回真實領域時,乾跑計畫與領域 CLI 之 `explore --dry` **逐臂一致(id 與順序皆同)**,`status` 讀同一份 index 亦正常(見 §7).
>
> 讀者:要把自己的領域接上本套件之開發者.需提供之物見 §4(依賴注入契約:`createRsi({ root, domain, … })`),狀態根目錄之檔案佈局見 §5,多 agent 併行之保證見 §3,最小可執行範例見上方 Example(`g.mjs`).待辦與已知限制見 §8.

## 1. 概念(六個角色,三層)

| 層 | 角色 | 套件內 | 領域注入 |
|---|---|---|---|
| 資料 | **樹**(節點 / 前緣 / lore) | `tree/store.mjs`:節點 `nodes/{id}.json.gz` + `index.jsonl` 摘要;前緣 `frontier.jsonl`;lore `lore.jsonl` 只追加 | `summarize(spec)`、`carrierOf(spec)`、`indexExtra(node)` |
| 資料 | **身分** | `core/canonical.mjs`:`specHash = sha(canonicalJson(spec))`;`nodeIdOf(spec, envHash)`;同規格同環境 ⇒ 同 id ⇒ 樹中不可能重複 | `envHash(spec)`(如引擎碼雜湊 / 資料版本 / 環境指紋…) |
| 搜尋 | **算子**(parent spec → 子 spec) | `search/operators.mjs`:登錄、驗證、去重、`controlsFor`(對照臂)、`rankOf` | `operators[]`(`applies` / `children` / `controls`)、`familyRank`、`validateSpec` |
| 搜尋 | **策略**(每輪提哪些臂) | `search/policyV0.mjs`(通用預設:譜系停止 / 父優先序 / 每父上限 / 對照臂整族計入預算 / 新區域額度);策略檔存於狀態根 `policies/`,只由做夢接受升版 | `carriers`(冷啟動 / 新區域之根候選)、`excludeParent(view)`、`forbidden[]`(策略碼靜態檢查) |
| 評估 | **評估器**(spec → raw)與**判讀**(raw → score) | `eval/runner.mjs`(spawn 子程序 / 同程序)、`eval/worker.mjs`(通用 worker) | `evaluator`(`module` 匯出 `createContext` / `evaluate`,或 `evaluate` 函式)、`score(raw, node)`、`gates.pre / post`、`fingerprint(raw)`(行為別名) |
| 模擬 | **做夢**(策略在樹上重放)+ **單調接受** | `sim/replay.mjs`(揭露 / 未知 / 成本 / 時間切分 / 回溯測)、`sim/dream.mjs`(候選打分、`--accept` 單一寫者) | `mask(score, node)`(策略視圖之遮蔽)、`costOf(node)` |
| 控制 | **輪次**與**自動** | `loop/explore.mjs`、`loop/auto.mjs`、`loop/status.mjs`、`loop/policyDev.mjs`、`loop/report.mjs` | `hooks.afterRound`(如自動衍生處理)、`reportColumns` / `reportExtra`、`policyDevText` |
| 併行 | 鎖 / 認領 / 原子輪號 / 全域槽位 | `core/lock.mjs`、`core/slots.mjs`、`tree/store.mjs` 之 `claimNodes` / `reclaimStale`、`loop/explore.mjs` 之 `allocateRound` | `budget.maxGlobalWorkers`、`claims.staleMs` |

## 2. 每輪流程(`auto`)

1. `reclaimStale`:認領者之行程已結束之 planned 節點 → `stale`(可重提);行程仍存活者不論認領多久皆不回收,`claims.staleMs` 只用於沒有行程編號(`claim.pid`)之舊紀錄.
2. 策略出計畫(只看**策略視圖**:遮蔽後之分數;別名節點不作父;已占用集合 = executed ∪ rejectedByGate ∪ planned ∪ running).
3. 驗證規格、前置閘 → `rejectedByGate` 節點(留紀錄);**同 id 節點已被占用(已執行 / 認領中 / 已拒)⇒ 不寫拒絕存根**(`putNode` 之 `skipIfStatus`, 鎖內判;2026-09-29,原會以 `raw: null` 之存根蓋掉已執行節點).
4. **認領**(鎖內原子):他 session 已領走者跳過;有跳過即以「已占用 ∪ 被跳過」重新出計畫再認領(最多 3 次)⇒ 併行 session 自然分到不同臂,不空轉.
5. 平行評估(spawn 模式受**全域槽位**限制:所有 session 之 worker 合計 ≤ `maxGlobalWorkers`;job 依 `evaluator.costOf` 由大到小入**單一佇列**,worker 原子認領下一個 ⇒ 先做完者自動接手;起跑時槽位不足者運行中補槽加開;worker 中途崩潰而仍有未認領之 job 時補起一個,見 §3)→ 判讀 → 後置閘 → 入樹(覆寫存根,清除認領)→ **提交 runner 工作夾**(`commit()`,見 §5)→ **前緣結案**(`store.resolveFrontier`;2026-09-29):executed ⇒ `executed`;閘門拒絕 ⇒ `rejectedByGate`(附理由);**評估錯誤 ⇒ 維持 `proposed` 並記 `retries`(下一輪可重提),達 `frontier.maxRetries`(預設 2)⇒ status `blocked`**(原不分成敗一律標 executed ⇒ 只經前緣進入之臂錯誤後永不重試);**暫時性失敗**(使用端 Gitea #157;評估器拋出之值帶 `transient: true`〔嚴格比對,讀取該屬性拋錯視為未帶;範圍為同一次評估內拋出者,含 `evaluate` 與其後之 `meta`;`createContext` 失敗與 worker 無結果之合成失敗列不在內〕:不是候選本身之問題,如外部資源一時不可用)⇒ 節點仍為 error(`notes.transient`),前緣維持 `proposed`、**不計 `retries`**、`note` 不動,另記 `transients`(次數)、`transientNote`(只留最近一次)與 `lastErrorAt`;`resolveFrontier` 之回傳另帶 `transient`(**維持 `proposed` 之筆數**,與一般錯誤之 `retried` 同口徑;達 `maxTransient` 而封鎖者計入 `blocked`;無此類時不帶此鍵),`summary.nTransient` 計本輪 error 節點中之暫時性筆數(含非前緣者)、報告之「前緣結案」於 `transient` 非 0 時附「暫時性失敗(不計重試)N」;`frontier.maxTransient` 為正整數(**1 ~ 4294967295**,數字或其數字字串;以 wsemi `iseint` 之 `count` 範圍判定)才設上限(達上限 ⇒ `blocked`;預設不設,其餘值〔0、負數、小數、超出範圍、非數字等〕皆視為未給 = 不設).
6. 做夢(**寫** `policies/scores.jsonl`;只評當前策略,寫一列;候選策略由 `auto({ accept: true })` 或另行呼叫 `rsi.dream()` 評分,每策略一列;樹大時一次 1 ~ 18 分(2026-09 某次實測);`dream.everyRound=false` 或 `dream.minIntervalMs`(距 scores.jsonl 末列不足即略過, 報告寫「略過:同批已做」;2026-10-01 起另以租約 `policies/.mtx_dream` 互斥, 他 session 正在做夢 ⇒「略過:同批進行中」)可交獨立排程;`cfg.maintenance()` 回理由時只印不寫, 見 §4).
7. 領域鉤子 `afterRound`(如自動衍生處理).
   - **輪之截止點**(2026-10-09):`auto({ deadlineAt, mayStart })` —— `deadlineAt`(毫秒;未給 ⇒ 行為逐位同改前;給了須為有效數字〔數字或十進位數字字串,以轉換後之數字為截止點〕,否則於探索之前拋錯)⇒ 做夢開工前判 `mayStart('dream')`(領域注入「現在 + 做夢之預留 ≤ 截止點」;未注入 ⇒ 截止點已過才不做), 不可 ⇒ 略過「輪截止點」(`dreamSkip.why = DEADLINE_WHY`;只在本會做夢時判);鉤子收 `afterRound({ …, deadlineAt })` 自判其子步驟.截止點與預留之單一來源在領域.
8. 策略開發觸發判定(連續兩輪無階梯≥1、或距上次改版 ≥ `policyDev.minRounds` 輪;末次改版時刻 = `changelog.md` 自末列往前第一個「列首為完整 ISO」之列,列首無 ISO 之手寫列略過)→ 寫 `POLICY_DEV_REQUEST.md`;**全域只留一份**(`policies/.dev_request.json` 標記,接受新策略時清除).
9. 報告 `rounds/r{nnn}/report.md` + `summary.json` + `plan.json`;結果之 `stagesSec = { explore, dream, hook, policyDev }`(各段牆鐘秒)亦列於報告末.

**接受新策略(`dream --accept`)刻意不在 auto 內**:那是單一寫者步驟(`policies` 鎖內確認 `current.mjs` 未被他 session 改寫才升版),由策略開發 agent 另行執行;其餘 session 下一輪起跑即載入新策略.策略檔之靜態檢查涵蓋**相對匯入閉包**(`current.mjs` 之轉匯出目標如 `./v2.mjs` 一併受檢;2026-09-29).

## 2b. 自延伸:轉折點提取與欠額觸發生成(2026-09-23)

參數型算子字母表是**有限空間**;開放性來自兩件事,皆已內建:

- **轉折點提取**(`search/turning.mjs`;每輪起跑時執行,`cli --mode turning` 唯讀預覽):由樹自己推導新臂,不靠人定軸——①搬移:某算子(含參數)在某父上使 S 提升 ≥ `turning.minGain` ⇒ 對其他高分父施同一算子同一參數;②外推:父 → 子為單一數值路徑之改變且子更好 ⇒ 同方向再走一步(格點外;由 `validateSpec` 擋不合法值);③交叉:兩高分節點相對最近共同祖先之差異落在不同路徑 ⇒ 合併.產物為前緣 arm(`origin.topic:"turning"`),由策略之新區域額度取用;負向轉折列於報告「避免」.回填 / 錨點之邊不算轉折.**三種提案共用之產生端守門**(2026-10-04):領域鉤子 `domain.proposalBlock(spec, ctx)` 於 `normSpec` / 占用 / `validateSpec` 之後對搬移 / 外推 / 交叉一律呼叫(`ctx = { op, origin, byId, parent?, parents, kidOp? }`;外推之 `parent` = 邊之子、交叉之 `parents` = 祖先與兩親代),擋下者入回傳之 `blocked`(`by: 'proposalBlock'`)、不入本次之去重集(他路徑之同規格仍再判);未給鉤子 ⇒ 逐字舊行為(例:外推 9999 → 40 ⇒ −9919 之越域臂即此擋).
- **欠額觸發生成**(`loop/generation.mjs`):新區域額度填不滿(含轉折提案後仍不足)⇒ 寫 `rounds/rNNN/GENERATION_REQUEST.md`(全域一份, `policies/.gen_request.json`),要求生成代理於本輪生成新算子 / 載體 / 條件變數(領域以 `domain.generationText` 給指引);`origin.topic:"generated"` 或經新區域之 `kind:"operator"` 節點執行後清除;連續 `generation.escalateRounds`(3)輪欠額 ⇒ 報告升級為「路線飽和」.冷啟動不算欠額.**他 session 已有有效標記時**(早退,不寫新請求;2026-10-04 起):連續欠額仍以同式(`debtStreakOf(sums)`)計,鎖內寫回標記之 `debt` / `streak`(`at` / `round` / `pid` 不改 ⇒ 清除之判定不受影響),回傳 `{ existing, streak, escalate }`,報告於 `escalate` 時加「連續欠額 N 輪 ⇒ 路線須重構」一行(原早退不讀 sums ⇒ 升級被遮蔽).**早退之現行文**(2026-10-04 起):持有輪之請求文寫於當時(其「本輪必須做的事」可早於升級或領域之改寫),早退另以本輪之 streak 組底稿(`requestBaseOf`)經 `domain.generationText` 即時產生現行文,於升級或領域改寫了該段(如領域之飽和模式)時回傳 `embed`,報告以引用區塊內嵌該段、升級行改指之;不寫任何輪夾、不改標記之 `at` / `round`;皆否 ⇒ 報告與改前逐字同.
  - **標記之持有者與清除**(2026-09-29):標記記 `pid`、`pidStartedAt`、`roundDir`;explore 自取號至寫出 `summary.json` 止每 60 秒重寫本輪夾之 `.alive.json`(心跳)⇒ **輪夾無 `summary.json` / `DONE.json` 且(持有者 pid 已死 ∨ 心跳停逾 `generation.heartbeatStaleMs`(預設 2 小時)∨ 心跳行程與標記不符)⇒ 標記失效,欠額之輪接手**(寫本輪之標記;原為只以 TTL 24 小時判 ⇒ 死亡輪之標記吸收他輪欠額;心跳防 Windows 回收 pid 之假存活).清除於 `policies` 鎖內、**只刪本輪所寫或本輪計畫當下所見之標記**(計畫後才出現之他輪標記保留);作廢輪次用 `rsi.clearGenRequest({ round: 'rNNN' })`(只刪該輪之標記).
  - **計數之時點**(2026-10-02;opt-in `generation.debtAfterClaims`):預設於策略之**第一次計畫**後計「得」(舊行為)⇒ 第一次計畫之新區域臂被他 session 先認領、重計畫補不回(供給告罄)時仍記欠 0, 生成請求不寫、連續欠額歸零(某次實測:需 2、實得 0 而記欠 0).opt 開 ⇒「得」改以認領 / 重計畫後**本 session 實際認領之臂**計(與計畫同一定義:`noveltyDebtOf(plan, budget, frontierHashes, items)` 之 items —— novelty 項 + 取自前緣之展開, 全域臂不計;被閘門拒絕者亦不計), 生成判定(寫請求 / streak)移至認領之後;`summary.noveltyDebt` 為生成判定所用之值, `summary.noveltyDebtPlan`(僅 opt 開時有此欄)為第一次計畫之值, 報告「新區域額度」並列兩者;乾跑無認領 ⇒ 恆為計畫值;本輪所見之標記(清除用)仍取第一次計畫當下者.
- **載體自動登錄**:`domain.carriers` 可為函式(每次出計畫時求值),領域可自既有工件推導新區域之根候選,不靠人手登(如自既有工件推導);策略之新區域額度自此取用(`unit-explore` 有案).**推導出的等價宣稱須經驗證**:領域宜把推導出之載體回放與既有節點逐位比對,ok 者才取得等價身分(某次實測 41 個中 39 個逐位相同,2 個因設定解析遺失一欄而不同 ⇒ 驗證即為擋此類事而設;修解析後 43 / 43 逐位相同;驗證後才准用於後續之排除 / 清單同步).
- **做夢飽和判定**(`sim/dream.mjs`):全部策略於全部時間切分皆提不出樹外之臂(unknown = 0;沒有候選時由當前策略即可判,晚於 1.0.73),或全部候選(至少一個)之留出分數與當前相差不逾 1% ⇒ `saturated`;評分失敗之策略不計;`--accept` 時拒絕升版(理由「飽和 ⇒ 不升版,轉生成」),由欠額觸發生成承接,不以人工升版補(`unit-auto` 有案).

## 2c. 治理:代理之三層與臂目錄之演進(2026-11-14;使用端 Gitea #138)

§1 之三層(資料 / 搜尋 / 評估)是引擎之構造;**代理之分工是另一個軸,也分三層**:

| 代理層 | 做什麼 | 於引擎之落點 |
|---|---|---|
| 節點層 | 依所選臂產出規格並評估 | 評估器(`domain.evaluator`;可為代理) |
| 做夢層 | 審計本輪、彙整、給下一輪之方向 | `hooks.afterRound`(領域注入;可為代理) |
| **主控層** | 審定搜尋詞彙之變更、處置下層上呈之事項、啟動下一輪 | `rsi.governance`(`search/governance.mjs`) |

再廣之臂目錄也是限制;迴圈須能自己調整它,而調整須經審定.原引擎只有兩種「下層 → 外部代理」之單向請求(欠額觸發生成、策略開發;§2b、§2 第 8 點),臂目錄則為組裝期注入之靜態資料.治理補上其餘:

- **提案**(任一層皆可):`rsi.governance.propose({ round, from, items })`.類別 `PROPOSAL_KINDS`:`new`(新臂)、`layer`(新的一層,即新的臂之種類)、`revise`(修訂既有臂)、`retire`(停用既有臂)、`note`(詞彙以外之上呈事項;只記錄與審定,引擎不代為施行).每筆 `{ kind, arm?, layer?, title?, mechanism, boundary?, evidence?, sources? }`(`mechanism` = 機制之中性描述;`checkProposals` 檢形,不合者列於回傳之 `invalid`、不入帳).與帳上待審者同鍵(類別 + 臂 + 層 + 名稱,空白與大小寫不計;`revise` 另含修訂內容)者不另立,只在原列補記「再提」;`items` 給了而非陣列 ⇒ 拋錯.提案帳 `governance/proposals.json`,渲染 `governance/PROPOSALS.md`(每次寫入重產;重產失敗不使呼叫失敗,回 `renderError`);提案帳存在而損壞(非 JSON,或逐列之 `seq` / `id` / `kind` / `status` / `decision`〔已審定須有 `at` / `by` / `why`,待審須無〕不合)⇒ 拋錯(不當成空帳而覆寫);編號達安全整數上限 ⇒ 入帳前拒.
- **審定**(主控):`rsi.governance.decide(id, { accept, why, by?, arm?, layer? })`,通過或不採皆須附理由;已審定者不得再審.通過之 `new` 須給目錄條目 `arm`(至少 `realize`;`id` 未給時以選項 `name` 由引擎於鎖內依最新目錄配號 = `nextArmId`),`layer` 可給 `{ id, title }`(未給 ⇒ 下一個未用之字母與提案之名),`revise` 以 `arm` 給要改之欄(`id` / `n` / `origin` 與未知欄 ⇒ 拒;**值為 `null` 之鍵 = 刪除該鍵**,如 `{ grid: null }` 移除建議格點;必填欄 `title` / `status` / `realize` 與有層表時之 `layer` 給 `null` ⇒ 拒,刪後之目錄仍須合格〔如 `blocked` 之臂不可刪 `blockedBy`〕;值為 `undefined` 之鍵視同未給;既有之 `grid: {}` 等空值仍合法;2026-11-14,Gitea #144),`retire` 與 `note` 不必另給.**`realize` 之字串欄(`op` / `mech` / `path` / `name` / `module` / `how`)內之佔位字串 `{id}` 代換為該臂之 id**(`new` 以 `name` 配號者為鎖內配出之 id,給 `arm.id` 者與 `revise` 亦同;如 `{ kind: 'operator', op: 'add:{id}' }`;CLI 為 `--realize operator:add:{id}`)——落成名含臂 id 之領域可交由引擎配號,不必於鎖外先配(2026-11-14,Gitea #144).寫入擴充檔之項須為純資料(JSON 往返不變;函數、`Date`、非有限數等 ⇒ 拒);新臂之 `arm` 內值為 `undefined` 之鍵亦視同未給(層與名稱取提案者).`cfg.arms.use` 之臂若被本次審定觸及(停用、改落成名 / 可選與否)或其落成名與被觸及之臂共用 ⇒ 拒(試建用的是本程序組裝時之登錄表,由目錄推導登錄之領域下一次組裝即可能不可選而於 `cfg.arms.use` 之核對拋錯;先自 `cfg.arms.use` 移除再審定).`name` 配號不配出目錄內既有之 id.寫入前先以「基底 + 新擴充」試建目錄 —— 與組裝為同一檢查(結構、本程序之登錄表與 `known`〔lenient 之臂見下〕、`cfg.arms.use`:預設選臂被停用或變不可選 ⇒ 拒,免下一次組裝即拋),不合 ⇒ 拋錯且提案帳、擴充檔皆不變.**提交點 = 擴充檔之原子寫**;其後寫提案帳(失敗 ⇒ 拋 `RSI_GOVERNANCE_PARTIAL`:已生效,重跑同一審定即補記)、重載本程序之目錄(失敗 ⇒ 回 `reloadError`)、重產 `PROPOSALS.md`(失敗 ⇒ 回 `renderError`).擴充項之 `origin` 記完整之審定(提案、輪、提出者、審定者、時間、理由).前次審定中斷而擴充檔已有本提案之項者,重審之通過只補記提案帳(`recovered`;擴充檔不重寫、不搬動,其後依賴之審定不受影響;由引擎配出之臂 / 層之 id 比對時沿用已生效者,其後另有審定亦可以原參數補記;`decision` 取 `origin` 所記之原決定,本次呼叫記於 `decision.recovered`),改判不採、或另給與已生效內容不同之 `arm` / `layer` / `name` ⇒ 拋 `RSI_GOVERNANCE_COMMITTED`(已生效者以另提 `retire` / `revise` 撤回).
- **生效之目錄 = 基底 + 擴充**:通過之變更寫入 `governance/extensions.json`;`createRsi` 組裝時把它套在注入之 `cfg.arms.catalog` 上(`applyArmExtensions`,純函式),`rsi.reloadArms()` 於同一程序內重載(`decide` 通過後自動呼叫).基底是使用端給的起點,擴充是這個狀態根自己長出來的;臂之 `origin` 欄記出處(哪筆提案、哪一輪、誰提、誰審;修訂記於 `origin.revised`、停用記於 `origin.retired`).停用之臂留在目錄(改為 `blocked`、不可選),樹上之節點仍引用得到.擴充檔損壞(非 JSON、結構不合、指向不存在之臂)⇒ 組裝拋錯(不靜默當成無擴充).**擴充所加之臂、停用之臂、修訂了 `realize` / `selectable` / `status`(含以 `null` 刪除)之臂(`lenientIdsOf`),其落成名(算子、片段、生成模組、載體)尚未登錄 ⇒ 組裝不拋錯**:可選者不可選(`rsi.arms.warnings` 列之;`pick` 拒並說明),本就不可選者(停用、`blocked`、`selectable: false`)不需登錄、不警告——由「生效目錄之可選臂」推導算子之領域,停用某臂後之下一次組裝即不再登錄其算子,而審定時之試建用的是本程序之登錄表(仍含之);停用之臂原不在此列 ⇒ 審定通過、下一次組裝即拋(2026-11-14,Gitea #144).同理,**上列之臂之落成名(取自基底之該臂、擴充項與套用後之目錄;`lenientNamesOf`)為寬鬆之名**:共用其名之他臂(含基底未被觸及者)未登錄時亦不拋,依同一規則處置(如停用 X 而基底之 Z 亦落成為 X 之算子)。擴充之資料不會使迴圈無法啟動;基底之臂(含只改上列以外之欄之修訂)仍嚴格(與改前同).領域之登錄若依目錄之其他欄(如 `layer`)而定,不在此保證之內.**同一狀態根之他實例**(組裝較早)於 `explore` 起跑時、接續未完成之輪之前(`cfg.resume`)與取輪號前各比對擴充檔一次,有變即重載並重驗選臂(`rsi.syncArms()`;擴充檔損壞 ⇒ 拋、不開輪),不以過期之目錄選臂.擴充檔為合法 JSON 而套用後之目錄結構不合者,`governance.extensions()` / `effectiveCatalog()` / `status` / 輪報告一致視為損壞.由目錄推導算子與載體之領域,以 `effectiveCatalogOf(paths, 基底)`(套用後另做結構檢查,不合即拋)於組裝領域之前取得同一份生效之目錄.
- **起跑之把關**:`cfg.governance.requireReview = true` 時,待審之提案(類別 ∈ `gateKinds`,預設為四種詞彙類)逾 `maxPendingRounds`(預設 0;非負整數,十進位數字字串亦收)輪未審 ⇒ `explore` 於取輪號前拋 `RSI_GOVERNANCE_PENDING`(不開輪、不寫任何檔;輪號不明之提案一律視為逾期;是否逾期以實際要跑之輪號算:`cfg.resume` 接續未完成之輪者為該輪,否則為下一號,晚於 1.0.73);接手既有之輪或取輪號時另於 `governance` 鎖內(與 `propose` / `decide` 同鎖)再比對擴充檔並終檢,終檢先於建輪夾——早檢之後才提交之提案或審定亦納入;此情形下被擋者不登記為該輪之持有者、不建輪夾,但開新輪者起跑時之遺留認領回收(維運寫入)可能已做;例外:未經此鎖之他實例恰於其間取走輪號時,以實得之輪號再判一次,此時被擋者刪除剛建之輪夾,而舊的未完成之輪已先結案(結案須先於取號);乾跑不經此,呼叫端明示 `opt.ackPending`(CLI `--ack-pending`)可越過.「下層提、主控審、審過才續跑」由引擎守,不靠呼叫端記得.預設 `false` ⇒ 行為逐字同改前.
- **收件匣**:`rsi.governance.inbox()` = 待審之提案 + 生成請求與策略開發請求之標記(主控之單一入口);`status` 於提案帳或擴充檔存在時多一列,輪報告於有待審時多一行(檔損壞 ⇒ 各列一行說明,不中斷).CLI:`--mode proposals`(唯讀,不初始化狀態根;`--out` 不得指向 `governance` 夾——字面路徑與經 junction / 符號連結解析之實際路徑皆比對,實際位置讀不到(懸空連結、無權限等)亦拒,給了即經 `beforeWrite`;`--mode arms --out` 套同一道守門,被拒時不初始化狀態根,2026-11-30)、`--mode decide --id <提案> --accept | --reject --why <理由> […]`(不初始化狀態根;修訂只改明給之欄,一欄皆未給 ⇒ `desc` 取提案之機制描述;`--name` 由引擎於鎖內配號).

未用治理(無提案帳、無擴充檔、`requireReview` 未設)者,目錄(即基底之同一物件)、計畫、報告、`status` 與狀態根佈局皆與改前相同(`unit-governance` GV09).

## 3. 多 agent 併行之保證(皆有測試)

**升級須知(1.0.10 起)**:跨程序鎖之協定已改(第 456 項).1.0.9 以前之 `withLock` 與新版同時作用於同一鎖夾時,舊版之「判定死鎖後以路徑刪夾」仍可誤刪新版之鎖——**共用同一狀態根之所有程序須同時升級**,不可新舊混跑.狀態根之檔案(`extensions.json`、`proposals.json` 等)格式不變,可續用.

| 風險 | 機制 | 測試 |
|---|---|---|
| 共用檔互相蓋掉 | 所有「讀 → 改 → 整檔重寫」在跨程序鎖(mkdir 原子;逾時拋錯;死鎖自動回收;建鎖夾回 EPERM / EACCES / EBUSY ⇒ 視同被占用而等候,回收持續失敗時亦依逾時拋錯,2026-11-14;**持有者檔 `owner` 為持有之憑證**:只以 `wx` 建立,回收與釋放皆先把它改名為本方唯一之名而取得、核對後才動作 —— 回收核對原文未變後於同一鎖夾接手〔不刪夾〕、釋放核對 token 相符才刪夾,持有者檔不在即不刪;回收途徑寫入後另確認夾內無他方進行中之取得(回收者核對中、釋放者將刪夾),有則撤回不進臨界區;釋放以整夾改名後再刪而自規範路徑原子移除;無任何檔之空夾逾 2 秒寬限即可占下;原「判定死鎖 → 以路徑刪夾」於判定與刪除之間他方已重取時會誤刪新鎖而兩臨界區重疊,2026-11-14 第 456 項) | `unit-lock`(5 程序 × 40 次 = 200 無遺失;死鎖 + 兩等候者之競態以兩真程序事件同步重現)、`unit-store`(6 程序併行 putNode) |
| 兩 session 出同一份計畫、重複評估 | 認領(鎖內原子)+ 認領衝突後重新出計畫 | `unit-explore`(真競態注入)、`unit-concurrency`(3 程序 × 2 波:規格不重複評估、各 session 執行節點互斥) |
| 輪號重複、報告互蓋;r1000 起字典序取錯末輪 / 摘要序亂 | `allocateRound` 以 mkdir 非遞迴搶號、撞號即取其下一號(不跳號;2026-12-02);輪夾之名與數值序之單一來源 `core/paths.mjs`(`isRoundDir` / `roundNumOf` / `listRoundDirs`;2026-10-09) | `unit-concurrency`(輪號 r003 ~ r008 唯一接續)、`unit-roundId`(r998 ~ r1001 之序、peekRound、取號、摘要序與連續欠額) |
| 子程序總數超過機器上限;建槽者寫 owner 被延遲 > 2 秒 ⇒ 他方判死重取而同持一槽(已觀察某次驗收 peak 5 > 4) | 全域槽位(持有者存活即不回收);**原子建槽**(暫存夾內寫 owner 後 rename 為 `s{i}` ⇒ 槽出現即帶 owner)、釋放 / 回收先移走再刪、回收核對 owner 未變(不同則移回)、輔助夾之殘留依名內 pid 掃除(2026-10-09) | `unit-slots`(跨程序峰值 ≤ max)、`unit-slotsAtomic`(延遲寫 owner 之決定性重現、多程序併搶、回收之核對、殘留)、`unit-concurrency`(spawn 模式三 session 峰值 ≤ 3) |
| 認領者中途死亡,或行程仍在而該輪中途拋錯 | `reclaimStale`(認領者之行程已結束 → `stale`;仍存活者不回收,`claims.staleMs` 只用於沒有 `claim.pid` 之舊紀錄);認領之後任何一處拋錯(評估層整體失敗、領域鉤子、寫檔)⇒ 未入樹之認領釋放為 `stale` 並於 `notes.stale` 記原因,已完成者照樣入樹,原錯誤照拋;同一行程之下一次 `explore` 即可續跑(`cfg.resume`)或重提(晚於 1.0.73) | `unit-store`、`unit-explore`、`unit-exploreRecover` |
| 節點階段中斷 ⇒ 本輪已完成之節點全部作廢、再起開新輪;兩行程同時接續同一輪(`cfg.resume`,2026-12-11;預設關閉) | 同程序評估之每個 job 一完成即入樹並原子寫 `rounds/rNNN/nodes/<id>.json`(完成紀錄:輪 + job 鍵);再起時 explore 接續末輪之開著之輪(同輪號、原計畫項、已完成且 job 鍵相符者不再評估);接手於樹鎖內:先判輪之心跳未存活並改寫為本程序,再逐項 CAS(`store.resumeClaims`),任一項之認領者存活即不接手;`opt.shouldPause` 停在節點之間(在跑者做完)與做夢之前;**加派**:`rsi.addToRound({ spec, brief, reason, parentId, by }, { round })` 對開著之輪寫 `rounds/rNNN/add/<名>.json`(預檢閘門),執行中之 explore 於節點之間(runner 之 `pullJobs`)以同一組閘門 + 樹鎖內認領受理並寫 `<名>.result.json`,暫停中者於接續時受理;節點階段結束後之請求記 rejected(`roundClosed`)。**2026-12-12 修正**(邏輯抽至 `src/loop/resume.mjs`;規則帳本 REC-24):本輪之節點清單 = `plan.json.items` ∪ 已受理之加派,被回收為 stale 者仍屬本輪;`rsi.resumableRound()` 與接手以同一函數判(節點檔之認領);樹上同輪已結而無完成紀錄者重跑一次;認領 / 心跳之 pid 存活而其現行程序晚於紀錄之時刻啟動(重開機或 pid 被重用)⇒ 視為已死;未接手時,心跳與認領皆已死之舊開著之輪先結案(`summary.json` 帶 `abandoned`、未處理之加派記 `roundAbandoned`、`resumed.json` 留紀錄)再開新輪;`opt.expectRound`(正整數)⇒ 未接手該輪即拋 `RSI_ROUND_MISMATCH` 而不開新輪、不寫任何檔;`addToRound` 只收末輪(`opt.round` 非正整數 ⇒ `RSI_BAD_ARG`),閘門另含本輪之 `useArms`(續跑取 `plan.json.useArms`)與 `childBlock`(父在樹上者),寫入後再查輪已結束 ⇒ 自寫 rejected 並拋 `RSI_ROUND_CLOSED`;拒收之理由為固定詞彙(`ADD_CODES`;`RSI_ADD_REJECTED.reason` 與 `result.code` 同;`why` 原樣轉交領域鉤子之訊息或本輪之臂 id),受理時領域鉤子拋錯 ⇒ 該筆記 `admitError`(本輪照常);`plan.json`、`resumed.json`、加派結果讀不到或損毀 ⇒ 拋 `RSI_ROUND_UNREADABLE`(不當作不存在)。**限制**:乾跑與 `opt.resume === false` 不接續、不結案;spawn 模式不支援節點之間之暫停與執行中之加派(給 `shouldPause` 即警告一次;加派於起跑時取,其後之請求於輪末記 `roundClosed`);暫停後原行程仍存活者(其認領存活)他行程不接手,須原行程結束或於同程序再續;結案之輪其未完成之認領由下次回收(持有者已死者)釋放 | `unit-resume`(殺行程後接續、協定改了即重跑、兩行程同時接續只一個接手、暫停於節點之間 / 做夢之前、執行中 / 暫停中加派、輪已結束不收、未啟用者逐字同);`unit-resumeFix`(上列修正各一案以上,修前紅、修後綠) |
| 兩 session 同時接受不同策略 | `policies` 鎖 + 鎖內確認 current 未變(變則重讀重比,最多 3 次) | `unit-auto` |
| 策略開發請求重複 | 全域標記(TTL)| `unit-auto`(5 輪只寫一份) |
| 被放棄之輪(寫生成請求後死亡)之標記吸收他輪欠額;A 輪兌現時刪掉 B 輪剛寫之標記 | 標記記 pid / 行程啟動時刻 / 輪夾 + 輪次心跳:輪次未完成且持有者已死或心跳停止 ⇒ 失效接手;清除於 `policies` 鎖內且只刪本輪所寫 / 所見之標記(2026-09-29) | `unit-genRequest` |
| 閘門拒絕存根覆寫已執行 / 認領中之節點(策略重提已執行而驗證已收緊之規格) | `putNode(node, { skipIfStatus: OCCUPIED })`(鎖內判)(2026-09-29) | `unit-frontierOutcome` |
| 只經前緣進入之臂評估錯誤後永不重試 | `resolveFrontier`:錯誤維持 proposed 並記 retries,達上限 status blocked(2026-09-29) | `unit-frontierOutcome` |
| 非候選本身之失敗(外部資源一時不可用)亦計入 retries,兩次即把前緣之提案封鎖 | 評估器拋出之值帶 `transient: true` ⇒ 結果列、error 節點之 `notes`、前緣結案皆帶此標記;前緣不計 retries,另記 `transients` / `transientNote`;`frontier.maxTransient`(選配)設上限(使用端 Gitea #157) | `unit-frontierTransient` |
| 同 tag 重複呼叫 `runJobs`,worker 追加寫出之舊列蓋掉新結果(同 id 換桶 / 換協定) | job 鍵 = id + 規格 + 有效協定:worker 續跑與 runner 讀回皆以鍵比對(2026-09-23 實際踩到) | `unit-worker`(同 tag 兩次呼叫,舊列不污染、不在本次之 id 不出現) |
| runner 工作夾永不清(某領域累積 369 夾 193 MB);讀回結果後、持久化前被殺即無可續 | `keepDir: false` 時由呼叫端於持久化後 `commit()` 才刪(全部 ok ∧ 無他方同 tag 進行中;刪前日誌歸檔);未提交者保留, 逾 `reclaimDays` 日回收(2026-09-29) | `unit-runnerCleanup` |
| 整檔重寫中途被鎖外讀者讀到截斷 / 空檔(index / 節點檔) | `writeFileAtomic`(同目錄暫存檔 + rename;Windows 之 EPERM / EACCES / EBUSY 以有界重試等候(`opt.retryMs`,預設 15 秒),**用盡即拋 `ERSI_ATOMIC_RENAME`、目標檔不變,不退回直接覆寫**——2026-11-14 改:原於約 2 秒後退回直寫 = 截斷再寫,高負載下讀者讀到截斷檔;時限以單調時鐘計;拋錯前盡力刪暫存檔,刪不掉者錯誤之 `tmpLeft` 列其路徑;觀察回調 `opt.onTrace`)(2026-09-24 實測:舊寫法讀者 671 / 5018 次解析錯) | `unit-atomic`(他程序反覆改寫時讀者 0 解析錯、列數恆完整;目標被持有時不直寫、拋錯而目標不變) |
| 只追加之紀錄檔中間一列損壞 ⇒ 全部讀者失敗(單點故障) | `readJsonl(fp, { skipBad: true })`:中間壞列略過並 stderr 一行警示(預設仍拋錯;只給唯讀之消費端)(2026-09-29) | `unit-atomic` |
| 重 job 落同一 worker、他 worker 做完即閒置;爭用時晚到者只拿到少數槽位整批序列跑 | 2026-09-25 起 runner 為**動態佇列**:待辦 job 依 `costOf` 由大到小寫成單一佇列,worker 以 `mkdir(claims/<序>)` 原子認領下一個;**運行中補槽**:每 `expandMs`(5 秒)試取空槽加開 worker(總數 ≤ 所求;全部 worker 已結束即停,壞評估器不無限重開)(原:起跑時靜態輪流分桶且不擴增;某次實例閒置 18 分、另一實例 8 臂單 worker 84 分) | `unit-runnerQueue`(慢 1 快 5 × 2 worker ⇒ 1 / 5,靜態分桶為 3 / 3;3 槽剩 1 ⇒ 釋放後加開至 3) |
| worker 中途崩潰,或起不來 | 動態佇列下只失去進行中之那個 job(記「worker 無結果」並指明該 worker 之離開碼),其餘由他 worker 認領完成(原:同桶之後續 job 全失);仍有未認領之 job 而該 worker 至少認領過一件 ⇒ 沿用其槽位補起一個,啟動即失敗者不補;啟動失敗(如 `cwd` 不存在、日誌檔開不成)視為該 worker 以失敗結束:釋放槽位,不懸置、不拋未處理之錯誤(晚於 1.0.73) | `unit-runnerQueue`、`unit-runnerSpawnFail` |
| 持有者已死之槽位佔位 | 取槽時自動回收;`slotsStatus` / `reclaimDeadSlots` 與 CLI(`node w-recursi/src/core/slotsCli.mjs --status <dir>` / `--reclaim <dir>`)⇒ 查看 / 清理**只動死槽**,不以 `rm` 手刪(手刪會誤刪活槽而超開) | `unit-runnerQueue`、`unit-slots` |
| 領域鉤子鍵名拼錯 ⇒ 靜默失效(套件不讀未知鍵) | 已知鍵單一來源 `core/domainContract.mjs` 之 `DOMAIN_KEYS`;`createRsi` 開機檢查:缺必填 / 型別不符拋錯,未知鍵警告(`strictDomain` 拋錯) | `unit-domainContract`(套件原始碼讀取之 `domain.<鍵>` 全數已登錄、README 表齊全) |
| cfg 鍵名拼錯 ⇒ 靜默失效(如 `dreem` ⇒ 做夢設定不生效) | 已知頂層鍵 `CFG_KEYS`(`index.mjs`;純函式 `checkCfg`):未知鍵警告一次、`strictDomain` 拋錯;有 `cfg.dream` 而未設 `targetLadder` 提示(2026-10-01) | `unit-cfgContract`(套件原始碼讀取之 cfg 頂層鍵全數已登錄) |
| 兩 session 同批各做一次全量做夢(判定讀 scores.jsonl 末列 = 做夢**結束**時刻;每批多 16 ~ 29 分) | `minIntervalMs > 0` 時以槽位租約 `policies/.mtx_dream`(max 1;pid / ISO / token、死者回收)登記進行中:取不到 ⇒「同批進行中」略過;取得後重讀末列;`--accept` 與 `minIntervalMs 0` 不經互斥(2026-10-01) | `unit-dreamGate`(他方持有 ⇒ 略過且不寫分數;持有者已死 ⇒ 回收並做夢、做完釋放) |
| 新區域臂被他 session 先認領、重計畫補不回 ⇒ 仍以第一次計畫記欠 0(生成請求不寫、連續欠額歸零) | `generation.debtAfterClaims`(opt-in):欠額以認領 / 重計畫後之實得計、生成判定於認領之後;summary 另記第一次計畫之值(2026-10-02) | `unit-debtClaims` |
| 認領衝突之重計畫依整份預算重出計畫、新臂全收 ⇒ 實計畫臂數超出預算(某些輪超 2 ~ 4 臂)、各流額比失真;plan.json 之策略備註只有第一次計畫 | `claims.replanFillOnly`(opt-in):只補被他 session 先領之額(`replanFillOf`:依第一次計畫之各流組成補同流, 不足依新計畫之原序);plan.json 另寫 `notesReplans` / `replanFillOnly`、報告列實得之組成、`reportExtra` 第三參數 `{ items, getNode }`(2026-10-02) | `unit-replanFill` |

## 4. 依賴注入契約(`createRsi({ root, domain, budget, claims, dream, policyDev, generation, frontier, turning, slots, runner, maintenance, tmpDir, arms })`)

**臂目錄**(`arms`;2026-11-07 使用端需求:套件須能由外部注入指定多臂, 讓節點 agent 於探索 / 測試 / 計算時自選單臂或多臂去寫程式;`src/search/arms.mjs`):臂 = 探索之「可選方向」之一級概念(原只有 operators / carriers / frontier arm, 臂種與狀態散在 lore / 前緣 / 策略碼 / 派工說明). `cfg.arms = { catalog, defaults?, use?, known? }`(已知鍵 `ARMS_CFG_KEYS`;未知鍵 / 形不合 / 目錄不合 / `use` 被拒 ⇒ **組裝期拋錯**;無目錄 ⇒ `rsi.arms` 為空目錄, 行為與無此功能前逐字同). 目錄為**資料**(JSON 可;他專案換一份即用):`{ layers?: { 代號: 名 }(給了須為一般物件), arms: [{ id, layer, title, desc?, status: done|partial|sparse|proposed|blocked, selectable?(預設非 blocked 即可選), realize: [{ kind: operator|fragment|spec|carrier|generative|manual|origin, op|mech|path|name|module|how|op }](`origin` 只供覆蓋對應:節點 `origin.operator` 為此值者計入, 如全域取樣 / 轉折 / 生成之來源名, 不可限臂), grid?, used?, verdict?, reopen?, blockedBy?(blocked 必填), requires?, conflicts?, n?, refs? }] }`(條目鍵 `ARM_KEYS`, 未知鍵拋錯;`realize` 之算子須在登錄表, 片段 / 生成模組 / 載體之名給了 `known` 才核對). 實例 `rsi.arms`:`validate / get / list / pick(ids, { reopen })`(封鎖、不可選、`defaults.requireReopenFor`(預設 `['done']`)之狀態未附重啟理由、`conflicts`、`requires` 缺 ⇒ 拒;`requires` 反覆套用到不再變動,循環依賴者全部不選)、`restrict(ids)`(本輪只用所選臂之算子與載體)、`compose(ids, parentSpec, { childrenOf, validateSpec, max })`(多臂依序施用產子規格, 去重、過 validateSpec)、`coverage(nodes)`(每臂之節點 / 階 ≥ 1 / 階 ≥ 4, 依 `origin.arms` ∪ `origin.operator`;另 `feature` = 規格含該臂特徵之節點)、`menu({ coverage, statuses, selectable })`(markdown 選單)、`unusedOf(a)`(grid − used = 待探索空間). 接線:`explore` 之 `opt.useArms` / `cfg.arms.use`(選臂被拒 ⇒ 於取輪號前拋 `RSI_ARMS_REJECTED`, 不開輪;計畫項與節點記 `origin.arms`;策略仍可能自行取樣 ⇒ 計畫後濾只留所選臂之算子 / 載體, 略過數記計畫備註「臂限制」;載體項以 `origin.carrier` 判所屬之臂, 策略未給該欄者以 `reason` 之起首「載體 <名>」比對目錄之載體名;plan.json / summary / 報告記 `useArms`)、`makeCtx(…, { useArms })`(childrenOf / controlsFor / carriers 限所選臂, `ctx.useArms`)、生成請求文加一節「臂目錄之待探索臂」(sparse / proposed 且可選者)、`status` 印覆蓋前 8、CLI `--use-arms <id,…> [--reopen <理由>]` 與 `--mode arms [--out <檔>]`(`--out` 不得指向狀態根之 `governance` 夾,同 §2c 之 `--mode proposals`;給 `--out` 即屬寫入類而經 `cfg.beforeWrite`). 測試 `unit-arms`、`unit-armsCarrier`(玩具目錄 `test/tools/toyArms.mjs`).

**治理**(`governance`;2026-11-14,使用端 Gitea #138;`src/search/governance.mjs`;§2c):`cfg.governance = { requireReview?(預設 false), maxPendingRounds?(預設 0), gateKinds?(預設 new / layer / revise / retire) }`(已知鍵 `GOVERNANCE_CFG_KEYS`;未知鍵 / 型別不符 ⇒ **組裝期拋錯**;值為 `undefined` / `null` 之鍵取預設).實例之入口 `rsi.governance`(`propose` / `decide` / `list` / `pending` / `ledger` / `extensions` / `effectiveCatalog` / `gate` / `inbox` / `render` / `exists` / `opt`)與 `rsi.reloadArms()`、`rsi.syncArms()`(擴充檔有變即重載,回是否重載)、`rsi.baseCatalog`、`rsi.checkCatalog(catalog, { lenient, lenientNames })`(試建:結構、本程序之登錄表與 `cfg.arms.use`;與組裝同一檢查);`explore` 之 `opt.ackPending`;錯誤碼 `RSI_GOVERNANCE_PENDING`、`RSI_GOVERNANCE_PARTIAL`、`RSI_GOVERNANCE_COMMITTED`.臂目錄條目另有 `origin` 欄(出處;物件),`makeArms` / `validateCatalog` 另有 `lenient` / `lenientNames` 選項(所列之臂、以及落成名為寬鬆之名之臂,其落成名未登錄 ⇒ 不拋錯:可選者警告且不可選,本就不可選者不警告;`lenientIdsOf(擴充)` 取擴充所加、所停,或修訂了 `realize` / `selectable` / `status` 之臂,`lenientNamesOf(擴充, 基底)` 取其於基底與擴充項內之落成名).具名匯出:`makeGovernance`、`checkGovernanceCfg`、`checkProposals`、`applyArmExtensions`、`readArmExtensions`、`lenientIdsOf`、`lenientNamesOf`(2026-11-14 補匯出 / 新增,Gitea #144;自行以 `applyArmExtensions` + `makeArms` 組裝或檢查目錄者取得與引擎一致之清單)、`effectiveCatalogOf`、`nextArmId`、`nextLayerId`、`renderProposals`、`PROPOSAL_KINDS`、`PROPOSAL_STATUS`、`GOVERNANCE_DEFAULTS`、`GOVERNANCE_CFG_KEYS`.

`domain` 之已知鍵、型別與簽名以 `src/core/domainContract.mjs` 之 `DOMAIN_KEYS` 為單一來源(本表由其抄錄;`unit-domainContract` 驗兩者一致,且套件原始碼讀取之 `domain.<鍵>` 全數已登錄).`createRsi` 開機即檢:缺必填或型別不符 ⇒ 拋錯;`domain` 本身與表中型別為物件之鍵須為**一般物件**(類別實例之方法在原型上,引擎讀不到;晚於 1.0.73);未知鍵(多為拼錯,套件不讀 ⇒ 該鉤子靜默失效)⇒ 警告(同鍵每程序一次),`cfg.strictDomain = true` 時拋錯.新增鉤子:先登錄 `DOMAIN_KEYS`,再於使用處讀 `domain.<鍵>`,並補本表.

| 鍵 | 型別 | 說明 |
|---|---|---|
| `score` | 函式(**必填**) | `score(raw, node) → { S, ladder, flags:{ vetoed, … }, evaluator, … }`:判讀層,可重算不重跑(`rescoreAll`) |
| `evaluator` | 物件 | `{ mode:'spawn', module:'<abs .mjs>', ctxOpt, protocol, costOf(job) }`(模組匯出 `createContext(ctxOpt)`、`evaluate(spec, ctx, protocol)`、可選 `meta(ctx)` / `dispose(ctx)`)或 `{ mode:'inProcess', evaluate, createContext, ctxOpt, protocol }`;`costOf(job)` 供 runner 大者先入佇列(與做夢用之 `domain.costOf(node)` 不同);`explore` 才需要;同一次評估(`evaluate` 與其後之 `meta`)拋出之值帶 `transient: true`(嚴格比對)⇒ 暫時性失敗(非候選本身之問題,如外部資源一時不可用;前緣不計重試,見 §2 第 5 步) |
| `evaluatorVersion` | 數字 / 字串 | 評估器版本(`status` 顯示) |
| `name` | 字串 | 領域名稱 |
| `validateSpec` | 函式 | `validateSpec(spec)`:拋錯即無效 |
| `summarize` | 函式 | `summarize(spec) → 字串` |
| `carrierOf` | 函式 | `carrierOf(spec) → 分組標籤` |
| `envHash` | 函式 | `envHash(spec) → 節點 id 之環境雜湊` |
| `operators` | 陣列 | `[{ name, family, applies(spec), children(spec) → [{ spec, params, reason }], controls?:[算子名], rank? }]` |
| `familyRank` | 物件 | `{ family: rank }`(策略展開順位) |
| `carriers` | 物件 / 函式 | `{ name: spec }` 或 `() => ({ name: spec })`(函式每次出計畫時求值;非物件回傳視為無載體) |
| `fingerprint` | 函式 | `fingerprint(raw, node)`:行為指紋 → 別名(規格不同而行為相同者不再展開、不重複後續處理) |
| `aliasShortOf` | 函式 | `aliasShortOf(node) → { of, what? } \| null`:評估器是否因本臂原料指紋 = 某父(`cfg.aliasPre` 之提示)而略過部分計算;`summary.nAliasShort` 與報告「行為別名短路」計之(`what` 為報告用語;未給 ⇒ 0)。2026-10-01 起引擎不再讀領域原料之欄位(原寫死讀領域原料之固定欄位, 已移為領域之鉤子) |
| `isAnchor` | 函式 | `isAnchor(node)`:如基準節點,不作別名亦不作正本 |
| `excludeParent` | 函式 | `excludeParent(view)`:不作父節點 |
| `mask` | 函式 | `mask(score, node)`:策略視圖(遮蔽) |
| `maskNode` | 函式 | `maskNode(view, node) → view`:策略視圖之節點層遮蔽 / 附加(於 `mask` 之後;如移除可能含窗外資訊之 `evidence` / `notes`、加領域標記;2026-09-27) |
| `ctxExtra` | 函式 | `ctxExtra({ executed, views, lineage }) → 物件`:併入策略之 `ctx`(如全域取樣器 `sampleGlobal(n, opt)`、規格判定;不得覆寫引擎之鍵;2026-09-27) |
| `turningParentOk` | 函式 | `turningParentOk(view) → bool`:轉折點提取之父 / 有效邊之子之領域條件(如只取某類節點;2026-09-27;引擎不再以 `score.flags.vetoed` 篩) |
| `normSpec` | 函式 | `normSpec(spec) → spec`:規格之正規形 —— 轉折點提取之提案先正規化再判占用 / 去重 / `validateSpec`(如某哨兵值一律歸一;未給時不正規化;2026-09-30) |
| `proposalBlock` | 函式 | `proposalBlock(spec, ctx) → 擋下理由 或 null`:轉折點提取之三種提案(搬移 / 外推 / 交叉)共用之產生端守門,於 `normSpec` / 占用 / `validateSpec` 之後呼叫;`ctx = { op, origin, byId, parent?, parents, kidOp? }`(`parent`:搬移 = 目標父、外推 = 邊之子;`kidOp` = 邊之算子);擋下者入回傳之 `blocked`(`by: 'proposalBlock'`,另回 `nProposalBlocked`)、不入去重集;未給時逐字不變(2026-10-04) |
| `forbidden` | 陣列 | `[regex]`:策略碼靜態檢查(套件另擋 child_process / 樹寫入 / 暫存;範圍 = 策略檔 + 其相對匯入閉包) |
| `gates` | 物件 | `{ pre(spec, { view }) → { ok, why }, post(node) → { ok, why } }` |
| `excludeArm` | 函式 | `excludeArm(spec, ctx) → { exclude, why? } 或 null`:生成端之臂排除(`explore` 出計畫時, 於 `validateSpec` 與 `gates.pre` 之後;如領域已結案之臂 —— 再評估無新資訊);`ctx = { id, spec, specHash, parent, kindOf, op, origin: { topic, operator, controlOf, … }, round, item }`(節點形, 可直接交領域之對照臂判定;`item` = 計畫項之 `op` / `controlOf` / `kindOf` / `parentId` / `reason` / `origin`);`exclude === true` ⇒ 入計畫之 `rejected`(`excluded: true`;`why` 缺 ⇒ `excludeArm`)、寫拒絕存根(`notes.excluded`, 已占用 ⇒ 策略不再提;要重開以 `invalidate`)、前緣結案 `rejectedByGate`、本輪重計畫不再提;拋錯 ⇒ 不排除並記計畫備註;未給 ⇒ 逐字不變;做夢重放不經此鉤子(同 `gates.pre`)(2026-10-09) |
| `hooks` | 物件 | `{ afterRound({ rsi, round, fd, nodes, … }) → { lines } }`(如自動衍生處理) |
| `childBlock` | 函式 | `childBlock({ op, params, parent, child, byId }) → 擋下理由 或 null`:策略展開之參數型子臂前過濾(`makeCtx(executed, views, lineage?)` 給出視圖時生效;擋下者記 `ctx.blockedChildren`);`byId` = 譜系 Map(id → 視圖;由 `lineage` 建, 省略則由 `views` 建, 惰性一次;2026-09-25 起, 供「同一改動已於父之父大跌」一類之譜系判定);`explore` 傳全樹視圖(含別名)、做夢重放傳可見節點(含別名)為 lineage;**以規格為單位**(2026-09-25):計畫以 specHash 去重、同一規格可經多條路徑(兩改動可交換), 故視圖內任一父之路徑擋下某子規格, 經他父展開亦不出(記錄沿用擋下路徑之父 / 算子 / 理由;首次展開時預掃視圖內全部父一次) |
| `transferBlock` | 函式 | `transferBlock({ op, params, from, child, to, spec, byId }) → 擋下理由 或 null`:轉折點搬移提案前過濾(`byId` = 已執行節點 Map) |
| `costOf` | 函式 | `costOf(node)`:做夢重放之成本估算;`node` 為樹上之節點,設定在 `node.spec`;未給時取節點之 `cost.replays`;結果不是有限數者用預設成本(`dream.defaultReplays`).與 `evaluator.costOf(job)`(收 job,決定評估之派工次序)是兩個選項 |
| `reportColumns` | 陣列 | `[{ header, of(node) }]`:輪次報告之欄 |
| `reportExtra` | 函式 | `reportExtra(nodes, plan, { items, getNode }) → [lines]`(第三參數 2026-10-02 起:items = 本 session 實得之計畫項, 含認領衝突之重計畫, 無則 null;getNode(id) → 節點或 null) |
| `indexExtra` | 函式 | `indexExtra(node)`:index 列之附加欄 |
| `policyDevText` | 函式 | `policyDevText({ why })`:策略開發請求之文字 |
| `generationText` | 函式 | `generationText({ base, debt, streak })`:生成請求之文字 |

**數值設定之無效值**(2026-12-19;晚於 1.0.59):`cfg`、函式選項與單次覆寫之數值鍵只有「有效數字」(有限數或十進位數字字串,且在該鍵之值域內)才採用,其餘(`null`、`''`、`NaN`、`Infinity`、布林、`'0x10'`、超出值域)一律用該鍵之預設。**例外:決定刪除或回收時機之鍵**(晚於 1.0.61)——`reclaimJobDirs` 之 `days`、`runJobs` 之 `reclaimDays`(含 `cfg.runner.reclaimDays`)、`withLock` 之 `staleMs`、`cfg.claims.staleMs` 與 `reclaimStale` 之 `staleMs`、`cfg.generation.ttlMs` / `heartbeatStaleMs`(含 `markerStale`)、策略開發之 `ttlMs`(`cfg.policyDev` 與 `policyDevCheck` 之 `opt`)——**給了而非有效數字(或超出值域)即拒**:拋 `invalid <名稱>: must be a <valid / positive / non-negative> number`(不回顯給入之值,先於任何寫入與刪除;`createRsi` 於組裝期即以 `cfg.<鍵>` 拒絕),`null` / 未給仍用預設;決定寫入 / 刪除目標之 `runJobs` 之 `tag`(spawn)與 `reclaimJobDirs` 之 `opt` / `logDir` / `exclude` 給了而不合則拋錯(於任何寫入之前)。**決定寫入 / 刪除位置之路徑鍵**——`runJobs` 之 `tmpDir` / `logDir` / `slots`(須為一般物件且 `dir` 有給)、`reclaimJobDirs` 之路徑、`createRsi` 之 `cfg.root` / `cfg.tmpDir` / `cfg.runner.logDir`(組裝期拒)、`makePaths` 之 `root` / `opt.tmp`、`withLock` 之 `opt.dir` / `opt.name`——**給了而非「非空且不含 NUL 之字串」即拒**(訊息 `invalid <名稱>: …`,不回顯,先於任何寫入與刪除),`null` / 未給仍用預設。**寫入共用紀錄之上限**(晚於 1.0.69;會寫入 `<槽位夾>/.max` 而影響其他行程)——`acquireSlots` / `tryAcquireSlots` 之 `max`(及 `want`)、`runJobs` 之 `slots.max`、`cfg.budget.maxGlobalWorkers`(組裝期拒)——**給了而非正整數(`want` 為非負整數)即拒**(訊息 `invalid <名稱>: must be a positive integer`,不回顯,先於任何寫入),十進位數字字串照其值,`null` / 未給仍用預設;該兩取槽函數之 `opt` 與 `cfg.budget` 給了而非一般物件亦拒。數值鍵經 wsemi `getOptReader` 讀取(晚於 1.0.68):只讀一般物件之自有屬性,類別實例、陣列、函式與繼承而來之鍵視為未給(差異見〈Breaking changes〉)。逐鍵之預設與站點見 `sgud/rule/rulebook.md` REC-25。

**布林選項**(晚於 1.0.73):`explore` 之 `dry`、`ackPending`、`resume`,`auto` 之上列與 `accept`、`noDream`,`dream` 之 `accept`、`currentOnly`,`turning` 之 `push`(晚於 1.0.74)給了而非布林(如字串 `'false'`)即拋 `invalid opt.<鍵>: must be a boolean`,先於任何寫入;`null` / 未給仍用預設.只認選項物件自有之鍵,繼承而來者視為未給(晚於 1.0.74).命令列之旗標照舊.

**相對路徑**(晚於 1.0.75):依呼叫當時之工作目錄定案,其後切換工作目錄不影響已開始之工作.`createRsi` 之 `root`、`tmpDir`、`runner.logDir` 與 `evaluator.cwd`(未給 ⇒ 當時之工作目錄)於建立實例時定案;`runJobs` 之 `tmpDir`、`logDir`、`slots.dir`、`cwd`,`withLock` 之 `dir`,與取槽函數之 `dir` 於呼叫時定案;命令列之 `--config`、`--out` 於執行時定案.回傳值與訊息仍為所給之寫法(如 `runJobs` 回傳之 `fd`、槽位之 `fd`).`releaseSlots` 須交回取槽所得之原物件;複製或經 JSON 還原者依其 `fd` 於釋放當時解析.`RSI_WRITE_ROOT` 之相對根於每次寫入時解析,宜給絕對路徑.

**cfg 之非 domain 選項**(2026-09-29 所加者皆 opt-in,未設 = 舊行為):`runner = { keepDir(預設 true;false ⇒ runJobs 之 commit() 刪工作夾), logDir(刪夾前歸檔 worker 日誌), reclaimDays(keepDir false 時回收逾期未動之 tag 夾, 預設 7) }`;runJobs 之 `retryFailed`(2026-10-02;預設 false):同 tag 續跑時重算失敗列(讀回以 ok 列為準);`maintenance: () → 理由字串 | null`(維護中 ⇒ 做夢只印不寫 `scores.jsonl`、`--accept` 不升版);`dream.minIntervalMs`(0 = 每輪);`generation.heartbeatMs` / `heartbeatStaleMs`;`claims.replanFillOnly`(2026-10-02):認領衝突之重計畫只補被他 session 先領之額(依第一次計畫之各流(kindOf)組成補同流, 不足依新計畫之原序;純函式 `replanFillOf`), 未設 ⇒ 新計畫之臂全收(實計畫臂數可超出預算);有重計畫之輪 plan.json 另寫 `notesReplans`(各次重計畫之策略備註)與 `replanFillOnly`;`generation.debtAfterClaims`(2026-10-02;預設 false = 舊行為):真 ⇒ 新區域欠額以認領 / 重計畫後實際認領之臂計「得」、生成判定(請求 / streak)移至認領之後, `summary.noveltyDebtPlan` 與報告另記第一次計畫之值(乾跑恆為計畫值;見 §2b);`frontier.maxRetries`(預設 2)、`frontier.maxTransient`(2026-11-16,使用端 Gitea #157;暫時性失敗〔評估器拋出之值帶 `transient: true`〕之上限,預設不設;給正整數〔1 ~ 4294967295,數字或其數字字串,以 wsemi `iseint` 之 `count` 範圍判定〕⇒ 前緣條目之 `transients` 達此數即 `blocked`,其餘值皆視為不設);`aliasPre: true` ⇒ 帶父之臂(計畫項之 `parentId`(≠ root)、`parents`、轉折點提取之 `origin.from` 全部來源節點)之 job 協定附 `aliasPre: { fps: [{ id, fp }] }`(`fp = domain.fingerprint(父.raw, 父)`, null 者略過),供領域評估器於本臂評估後判「行為別名」而略過虛無(逐位精確之指紋相等, 非抽樣);`summary.nAliasShort` 與報告「行為別名短路 N」計領域鉤子 `domain.aliasShortOf(node)` 為真者(2026-09-29;2026-10-01 起由鉤子判, 原寫死讀領域原料之固定欄位).**2026-10-01 起**:`evidenceKeys`(陣列 ⇒ CLI 之 evidence 只收所列之證據鍵);已知頂層鍵 = `CFG_KEYS`(未知鍵警告一次、`strictDomain` 拋錯;純函式 `checkCfg`);`dream.targetLadder` 由領域明設(引擎預設 3 為玩具領域之值, 階梯之意義由領域定;有 `cfg.dream` 而未設即提示).**階梯之語義**(契約,`DOMAIN_KEYS.score`):序數,≥ 1 = 通過領域之第一道真偽 —— 引擎據以計 `summary.ladderGe1` 與策略開發之停滯判定(連續兩輪無 ladder ≥ 1);`flags.vetoed` = 否決,只供紀錄與顯示,引擎不據以篩選;做夢之目標只看 `ladder` 是否達 `targetLadder`,要使被否決者不入目標,由領域把 `ladder` 給到低於 `targetLadder`.**`beforeWrite(what)`**:只由命令列(`src/cli.mjs`)之寫入類模式於執行前呼叫,拋錯即不執行;程式介面(`rsi.explore`、`rsi.auto` 等)不呼叫,要守門者由呼叫端於呼叫前自行檢查.

策略介面(與 `policies/v0.mjs` 相同,既有策略可直接沿用):`policy(view, budget, ctx) → { expand, novelty, global?, requests, stop, notes }`,`budget = { arms, novelty, global, workers }`(0 為有效值:不取該類之臂),須為同步函式並回傳計畫物件(`explore` 遇不合者拋錯;做夢時記為該候選評分失敗,不升版).策略所得之視圖、前緣、預算與載體為副本:就地改寫不影響樹與領域物件(晚於 1.0.73).新區域之載體項宜於 `origin` 帶 `carrier: <載體名>`.`ctx = { childrenOf, controlsFor, rankOf, carriers, specHash, executed:Set, excludeParent, blockedChildren, …domain.ctxExtra }`.**`global`**(2026-09-27):全域取樣臂(根節點;`explore` 以 `kindOf 'global'` 入計畫)—— 與 `novelty` 分列, **不計入新區域欠額**(生成請求照常觸發).做夢(`sim/replay.mjs`)讀策略視圖之分數 / 階梯;視圖有 `score.cell` 時品質項為各格之最高 S 之和(QD);`defaultReplays: 'visibleMedian'` 以可見節點之成本中位記樹外臂;`minGlobal > 0` 時未達之候選不得升版(探索保底);別名表於一次做夢內求一次、全部策略與切分共用(`opt.aliasMap`,2026-09-29).

實例 API:`init()`(`current.mjs` 缺時建之;**不覆寫既有之 `v0.mjs`**,2026-09-29)、`explore(opt)`(`dry: true` ⇒ 只出計畫,不建任何夾或檔,未初始化之狀態根以預設策略計算)、`dream({ accept })`、`auto(opt)`、`status()`、`resumableRound()` / `addToRound(req, opt)`(`cfg.resume`)、`lastRound()`(2026-12-19;末輪之唯讀狀態:`null` = 尚無任何輪,否則 `{ round, open, resumable, why }`,`why` 為 `finished` / `noPlan` / `resumeOff` / `running` / `claimed` / `empty` / `null`〔可接續〕;`resumable` 與 `resumableRound()` 是否非 `null` 一致 ⇒ 據以分辨「無開著之輪」與「開著但不可接手」)、`setEvidence(id, set, { ref, note })`、`rescoreAll()`、`invalidate(ids, why)`、`clearGenRequest({ round })`、`store.*`(`putNode / claimNodes / reclaimStale / pushFrontier / resolveFrontier / appendLore …`)、`idOf(spec)`、`aliasMap()`.

CLI:`node w-recursi/src/cli.mjs --config <cfg.mjs> --mode init|status|explore|dream|auto|reclaim|rescore|evidence|invalidate|turning [--arms --novelty --workers --dry --accept --rounds --no-dream --by …]`;evidence 之證據鍵以 `--set k=v,…` 給(`cfg.evidenceKeys` 有宣告時只收所列之鍵;`--mech / --usability / --btcOK` 為別名;2026-10-01;整數寫法只在轉為數字後值不變時才轉,有前導零或超出安全整數範圍者保留字串,小數寫法轉為數字).`--dry` 不建任何夾或檔;選臂或治理被拒 ⇒ 離開碼 2,狀態根之檔案不變(晚於 1.0.73).**統一解析器之通用參數 `--args-file <json>`**(`core/cli.mjs`,凡經 `parseCli` 之 CLI 皆可;2026-10-01):以 JSON 物件給參數(鍵 = 選項名或模式鍵)⇒ 免 shell 引號之包裝;與命令列同鍵 ⇒ 拒、未知鍵 ⇒ 拒、值走同一驗證.同一選項只可給一次(長名與短名、開關皆然;清單以逗號給多個值).參數有誤、`--config` 之檔不存在、evidence 之 `--node` 之節點不存在 ⇒ stderr 一行、離開碼 2(不列給入之值與路徑;設定檔存在而其內容拋錯者照拋).**用途界線**:領域另有 CLI 者**輪次一律經領域 CLI**(如領域 CLI 之 `auto` 之後另重產清單 / 總表、可設旗標、worker 上限較嚴;同名模式之語義以領域 CLI 為準);本 CLI 供玩具領域 / 測試,以及 init / status / rescore / evidence / invalidate / reclaim / turning 之通用維運.

槽位工具:`node w-recursi/src/core/slotsCli.mjs --status <slotsDir> [--max N]`(各槽持有者 pid / 取得時刻 / 存活 / 逾時)、`--reclaim <slotsDir>`(只回收持有者已死或逾時之槽;活槽不動);**未帶 `--max` ⇒ `maxOfDir`**(取槽時記於 `<slotsDir>/.max` 之上限、現存最大槽號 + 1、8 之大者;2026-09-25 起, 原固定印 8 ⇒ 上限 10 之領域看不到 s8 / s9).`.max` 之內容須為正整數才採用, 其餘視同無記錄;取槽之 `want` / `max` 給了而無效即拋錯, 不寫入 `.max`(晚於 1.0.69).程式介面 `tryAcquireSlots(dir, { want, max })`(不等待)、`slotsStatus`、`reclaimDeadSlots`、`maxOfDir`.持有者檔 `owner` 須為「正整數 pid + 完整 ISO 時間」才算數, 空檔 / 半寫視同尚未寫(建槽之 2 秒寬限內不回收;2026-09-25 修同槽雙持有之競態, 見 `unit-slots`).**原子建槽**(2026-10-09;已觀察之上限違反 peak 5 > 4):新碼之槽於出現時即帶 owner —— 先於同夾建 `s{i}.tmp-<pid>.…` 寫 owner, 再 rename 為 `s{i}`(目標已存在 ⇒ Windows 一律 EPERM、POSIX 非空夾 ENOTEMPTY ⇒ 只有一方取得;目標不在而暫時被開啟 ⇒ 短重試);2 秒寬限只對舊形(無 owner 之 `s{i}`:舊碼之槽 / 刪到一半);釋放 / 回收先 rename 為 `.rel-` / `.dead-` 再刪(回收另核對 owner 未變, 不同則移回);輔助夾之殘留依名內 pid 已死掃除(不依時間), `slotAuxOf(dir)` 列之, CLI `--status` 另印一行.

**公開面**(2026-10-01):套件入口只有二 ——
- `w-recursi/src/index.mjs`:引擎 API(`createRsi`、`runJobs` / `jobKey`、`simulate` / `accept`、`STATUS`、`specDiff`、`ADD_CODES` / `ADD_CODE_TEXT`〔加派結果碼與其固定說明;2026-12-19〕…).`runJobs` 之 `opt.onTrace`(2026-12-19;觀察回調,事件 `idleStart` / `idleWake` / `idleTimeout`〔同程序模式〕與 `spawn`〔子程序模式〕)供以事件同步取代固定延時.
- `w-recursi/src/protocol.mjs`:**協定件** = 引擎與領域共用同一批檔案與鎖時必須同格式之讀寫件 —— jsonl(原子寫 / 逐列讀 / 附寫一列之 `appendLine`:檔尾缺換行者先補、文字含換行者拒)、鎖、槽位(租約:pid / ISO 時刻 / token、半寫寬限、死者回收)、持有者列、規格雜湊與節點 id 公式(凍結契約);輪夾之名與數值序(`isRoundDir` / `roundNumOf` / `roundNameOf` / `listRoundDirs` / `ROUND_NAME_SRC`)、鉤子失敗之結果形(`hookFailureOf` / `HOOK_FAIL_HEAD`)、寫域守門(`assertWriteRoot` / `writeAllowed` / `writeRootsOf`:環境變數 `RSI_WRITE_ROOT`(一或多根, 以 `path.delimiter` 分隔)有值 ⇒ jsonl 原語與引擎之輪夾 / 報告 / 請求 / 升版 / init 之寫入於根外拋 `ERSI_WRITE_ROOT`;未設 ⇒ 不檢;目標之絕對路徑與實際路徑皆須嚴格位於根之下〔wsemi `isPathInside`;根本身(含檔案系統根)不算;實際位置讀不到(懸空連結、權限等)者不可寫〕;槽位 / 鎖之 owner 與 job 暫存不守 —— 預寫沙箱之防誤寫)(2026-10-09);另暫附 cli 統一解析器(非協定, 抽提時可能分出;`parseCli` 回傳另有 `given` = 明給之鍵, 命令列與 `--args-file` 皆算, 2026-10-09).只轉匯出、無副作用、不載引擎 index ⇒ 輕量 CLI 由此取.
- `package.json` **不設 `exports` / `files` / `type`**(自有套件慣例:下游可深層匯入 `src/**`;兩入口以路徑取 `w-recursi/src/index.mjs` / `w-recursi/src/protocol.mjs`).`main` 指 rollup 產出之 `dist/w-recursi.umd.js`(來源為聚合入口 `src/WRecursi.mjs`:預設匯出 index 之全部 API + `protocol` 一組, 不放邏輯;`require('w-recursi')` 得此物件;dist 之限制見 `sgud/state/state.md`).匯出名快照在 `test/unit-protocol.test.mjs`(改匯出 ⇒ 同步改快照與本段;PR04 核深層匯入 / `WRecursi` 與兩入口同一實例, dist 存在時另核其鍵集合與型別).

## 5. 狀態根目錄佈局(凍結契約:領域與引擎共用同一佈局,可互換)

```
<root>/tree/nodes/{id}.json.gz  index.jsonl  frontier.jsonl  lore.jsonl  .lock_*  .slots/
<root>/rounds/r{nnn}/plan.json  summary.json  report.md  [POLICY_DEV_REQUEST.md]  [GENERATION_REQUEST.md]  [.alive.json(探索期間之心跳, 完成即刪)]
                     [nodes/{id}.json(cfg.resume:節點之完成紀錄 { v, id, round, key, status, at, by, pid };入樹之後原子寫)]  [resumed.json(cfg.resume:各次接續與結案之紀錄;陣列只增,結案列帶 abandoned: true)]  [add/<名>.json、add/<名>.result.json(cfg.resume:加派之請求與受理結果;<名> = 時刻 36 進位 9 碼 + _ + 8 碼亂碼,以 . 開頭者為寫入中之暫存;result = { v, file, round, at, by, status: accepted(id、item、addProto?)| rejected(code ∈ ADD_CODES、why、id?)})]
                     (cfg.resume:plan.json 另帶 resumable = { v, tag, debt, genSeen, nTurning, genFp, nArms };有 plan.json 而無 summary.json = 輪仍開著,心跳停且無存活認領 ⇒ 可接續,見 rsi.resumableRound();末輪以外之開著之輪於下次開新輪前結案,其 summary.json 另帶 abandoned = { at, by, pid, nDone, nPending, nAddRejected, why };各檔之寫者、鎖與半檔見規則帳本 REC-24)
<root>/policies/current.mjs  v{n}.mjs  candidates/*.mjs  scores.jsonl  changelog.md  .dev_request.json  .gen_request.json
<root>/governance/proposals.json  PROPOSALS.md  extensions.json  .lock_governance  (治理, §2c;首次提案或審定時才建 —— 未用治理之狀態根無此夾)
<tmpDir>/jobs/<tag>/  (runner 工作夾;tmpDir 未給 ⇒ <root>/tmp;領域另設 tmpDir 時 ⇒ <tmpDir>/jobs/<tag>)
<logDir>/<tag>.log    (runner.logDir 有給時:提交 / 回收刪夾前之 worker 日誌;如 <tmpDir>/jobs/_logs)
```

runner 工作夾之生命週期(2026-09-29):`queue_<run>.json` / `claims_<run>/` / `out_w<i>.jsonl` / `w<i>.log` / 進行中標記 `.active_<pid>_<亂碼>`;`keepDir: false` 時呼叫端於結果持久化後呼叫 `runJobs` 回傳之 `commit()` 才刪(全部 job ok 讀回且無他方同 tag 進行中;否則保留供診斷與同 tag 續跑);未提交者(中斷 / 失敗 / 呼叫端未接)保留,**逾 `reclaimDays` 日未動且無存活標記者於該程序首次派工時回收**(`reclaimJobDirs(fdJobs, { days, logDir })` 亦可單獨呼叫,如維護窗清理舊佈局).`explore` 於入樹後自動提交.**worker 日誌**(含「抽驗不符」一類之警示):進行中或未提交者在 `<tag>/w*.log`,已提交者在 `<logDir>/<tag>.log`.

節點狀態:`planned`(已認領)→ `executed` | `error`;`rejectedByGate`;`invalid`;`stale`.已占用(策略不再提)= executed / rejectedByGate / planned / running;error / stale / invalid 可重提.節點 id 須為非空字串(寫入之各方法一致).評估之原料(`raw`)只有 `undefined`、`null` 視為沒有原料,`0`、空字串、`false` 照常保存與判讀.前緣條目之 status:`proposed` → `executed` | `rejectedByGate` | `blocked`(評估錯誤達重試上限;與 kind `blocked` 之裁示封鎖不同)| 生成代理認領之 `implementing` / `implemented` / `stopped`.

## 6. 測試(`npm test`;mocha,`test/unit-*.test.mjs`,暫存 `test/_tmp/` 各案自刪)

玩具領域 `test/tools/toy.mjs`:二維整數格點,訓練期為有確定性雜訊之凹面(最佳 (3,−5)),留出期(backtest)最佳點不同以製造否決;`tag` 為無效變異(供別名);`cond` 為兩分支複合(供對照臂:對調 / 恆用單分支);可設 `delayMs`(模擬耗時)、`failIf`(模擬失敗)、`logFile`(記錄每次評估區間供併行驗證).

| 檔 | 驗什麼 |
|---|---|
| `unit-canonical` | 正規化、雜湊、id 與領域既有公式相容(領域端宜自備對拍測試) |
| `unit-lock` / `unit-slots` | 多程序鎖無遺失;槽位跨程序峰值 ≤ max;逾時 / 死鎖 / 死行程回收;建鎖夾之 EPERM / EACCES / EBUSY 視同被占用(持續則逾時拋錯附碼、非暫時性錯誤即拋);死鎖回收之競態(A 判定後、動作前 B 已回收並進臨界區 ⇒ 不重疊;兩真程序、事件同步)、釋放時持有者檔不在不刪、持有者檔被暫時取得時等其移回、建夾後 wx 遇 EEXIST 不進臨界區、他方之取得檔(存活 / 已死)之處置(2026-11-14 第 456 項);owner 空檔 / 每個截斷位置之半寫皆不回收(寬限後才回收);上限記錄 `.max` 與 CLI(`core/slotsCli.mjs`)據之顯示 / 回收;`want` / `max` 給了而無效、`opt` 非一般物件 ⇒ 拋錯且不建夾、不寫 `.max`;`null` 與十進位數字字串(SL01～SL04);`.max` 只採正整數(SL05)(2026-12-24) |
| `unit-store` | 覆寫、反向連結、認領 / 跳過 / 釋放 / 回收、前緣、lore、併行寫入;接手之 `guard` 拒絕回傳與閘門拒絕附註之接續(2026-12-20);`appendLore` 之檔尾半列先移除再附寫、`updateNode` / 前緣之訊息不回顯(ST04、ST05);帶 BOM 之單列 lore 附寫後仍在(ST06)、節點檔毀損之固定訊息(ST07)(2026-12-24);`appendLore` 寫不進時指名 `tree/lore.jsonl`(ST08)(2026-12-25) |
| `unit-operators` / `unit-policy` | 算子閉包與對照臂;策略預算(對照整族)、不重提、每父上限、譜系停止、別名不作父、決定性、新區域 |
| `unit-view` | 遮蔽、靜態檢查、別名(全樹判定) |
| `unit-replay` | 揭露 / 未知 / 成本會計、時間切分、時間切分不外洩未來(視圖 `children` 只含可見節點;2026-09-23 補)、回溯、接受規則 |
| `unit-explore` | 乾跑、落地、前緣拒絕、評估失敗、後置閘、整體失敗釋放認領、真競態重新出計畫、遺留回收;報告之表格列與清單列不被變動文字之換行與 `\|` 截斷、不含者逐字不變(含階梯、veto、回放三欄與現行文未能產生之原因),未給之欄之預設字樣、筆數與字數之上限逐字固定(2026-12-24);現行請求文之各種換行皆在引用區塊內、表格欄之 `\|` 可還原而 HTML 標籤不生效、清單列之規格與兩個路徑之空白原樣(2026-12-25) |
| `unit-worker` | 子程序評估與同程序一致、續跑、模組錯誤(含 worker 日誌訊息);`createContext` / `meta` / `dispose` 之接線與固定清單模式(2026-12-20);`out` 檔尾之半列不使續跑之結果列遺失(2026-12-24);`--ctx`、`--protocol`、佇列、工作清單毀損時日誌不含其內容,工作清單帶 BOM 者可讀,結果檔寫不進時日誌指名該檔(2026-12-25) |
| `unit-concurrency` | 3 session 併行:輪號唯一、規格不重複、樹一致;spawn + 全域槽位峰值 ≤ 3 |
| `unit-auto` | 每輪做夢快照、請求全域一份、`everyRound` / `minIntervalMs`、接受升版與拒絕、候選靜態檢查;升版紀錄檔尾為缺換行之備註時新列獨立成列;`scores.jsonl`、`changelog.md` 寫不進時指名該檔,後者註明新版策略已生效(2026-12-25) |
| `unit-cli` | 真實呼叫端(CLI)之 init / explore / auto / status / dream / evidence / invalidate / reclaim;evidence 之 `--set k=v` 與別名同效、未宣告於 `cfg.evidenceKeys` 之鍵 / 格式錯 / 同鍵重複 ⇒ exit 2 且未寫(2026-10-01);訊息不回顯(`--set` 之誤列第幾個)、`--set __proto__=1` 被拒;`--node` 之節點與 `--config` 之檔不存在 ⇒ exit 2;經目錄連結執行有輸出(`isMainModule`)(2026-12-24);`--set` 給兩次 ⇒ exit 2 且未寫(2026-12-25);`--rounds`、`--stale-ms` 之範圍與 `--accept`、`--no-dream`、`--push` 之收受(2026-12-31) |
| `unit-cliArgsFile` | `--args-file`(2026-10-01):檔內之鍵與命令列同效(型別、清單陣列、旗標、模式鍵;字串之引號 / 反引號 / 前導減號原樣);與命令列同鍵、未知鍵、重複給檔 ⇒ 拒;值錯走同一驗證;檔缺 / 非 JSON / 非物件 ⇒ 拒;錯誤訊息只含規則、允許集合與個數而不回顯給入值;原型鏈上之名非已知之鍵或模式;檔首之 BOM 略過;未知參數列其位置、檔內未知鍵列個數(AF05～AF11)(2026-12-24) |
| `unit-cfgContract` | cfg 契約(2026-10-01):套件原始碼讀取之 cfg 頂層鍵全數登錄於 `CFG_KEYS`;`checkCfg` 之未知鍵 / targetLadder 提示 / evidenceKeys 型別;`createRsi` 未知鍵警告一次、`strictDomain` 拋錯 |
| `unit-stress` | 12 輪 × 12 臂:≥ 80 節點、無重複、最佳 S 爬升、單輪與做夢秒級 |
| `unit-turning` | specDiff / applyDiff;搬移 / 外推(越界被擋)/ 交叉(同路徑不合併、去重);占用 / 別名 / 否決 / 排除來源;整合(前緣出現 turning 臂並被取用);欠額 → 生成請求全域一份 → 生成節點入樹後清除;冷啟動不算欠額 |
| `unit-proposalBlock` | 三種提案之產生端守門(2026-10-04;`opt.proposalBlock`):未給 / 回 null ⇒ 提案與回傳逐字同舊版(無 `nProposalBlocked`);搬移 / 外推 / 交叉三分支皆呼叫且 ctx 之 `op` / `origin` / `byId` / `parent` / `parents` / `kidOp` 正確;擋下者入 `blocked`(`by: 'proposalBlock'`)、不入去重集(他路徑之同規格再判)、已占用 / 不合法者不問鉤子;報告分列兩種擋下(無守門之列時與舊版逐字同);`createRsi().turning` 與 `explore` 皆傳 `domain.proposalBlock` |
| `unit-genStreak` | 早退之連續欠額(2026-10-04;`loop/generation.mjs`):有效標記 + 本輪欠 ⇒ 回傳之 `streak` = `debtStreakOf(sums)`、標記之 `at` / `round` / `pid` 不變而 `debt` / `streak` 更新、達門檻 `escalate` 且報告有升級行;無標記 ⇒ 寫檔內容與舊版逐字同;`clearGenRequest` 之 `seen` 判定不受 streak 更新影響 |
| `unit-atomic` | 原子寫檔:內容完整、可覆寫、不留暫存檔;他程序反覆改寫時鎖外讀者 0 解析錯(事件同步:讀者見足夠多輪後令寫者停,不以固定時長判定);目標被持有而改名持續失敗 ⇒ 拋 `ERSI_ATOMIC_RENAME`、目標不變、從未直接覆寫(AT10)、於重試事件中釋放 ⇒ 改名成功(AT11)、觀察回調五種結果相同與 `retryMs`(AT12)(2026-11-14);`readJsonl` 之 `skipBad`(中間壞列略過 + stderr 警示;預設仍拋錯);`readJsonl` 之訊息只含檔與列號(AT13);`appendJsonl` 於檔尾缺換行時先補換行、正常檔逐位元組不變(AT14、AT15);`appendLine` / `dropTornTail`(AT16);空白列視同空行、檔首之 BOM 略過而原檔不變、`readJson` 之固定訊息與系統錯誤照拋(AT17～AT20)(2026-12-24);`appendLine` 一次一列之契約(AT21～AT28):自動建上層資料夾、無效之文字與路徑不寫、錯誤只帶 `code` 而不含路徑;套件自寫之紀錄檔寫不進時指名上層資料夾名與檔名(AT29～AT30b)(2026-12-25) |
| `unit-childBlock` | 展開鉤子:未給鉤子 / 未傳視圖時逐字不變;擋下之子不回傳並記 `blockedChildren`;鉤子拋錯視同不擋;explore 與做夢重放皆生效;譜系 `byId`(給 lineage 以之建、否則以 views 建, 同一 ctx 共用;重放傳 lineage ⊇ views);規格級(同一子規格經兩父可達、只在其一路徑被擋 ⇒ 兩路徑皆不出, 同一列只記一次) |
| `unit-replayAlias` | 做夢重放之別名揭露:正本已可見 ⇒ 只記成本(duplicates);正本未可見 ⇒ 以正本計揭露;回溯目標不含別名 |
| `unit-runnerQueue` | 動態派工:佇列認領(慢 1 快 5 ⇒ 1 / 5)、運行中補槽加開、崩潰隔離、壞評估器不無限重開、續跑不開 worker、槽位工具(不等待取槽 / 死槽回收 / 狀態)、`opt.onTrace` 之事件(閒置起始 / 喚醒 / 逾時、子程序起程;2026-12-19) |
| `unit-cfgInvalid` | 設定鍵之無效值處置(2026-12-19;REC-25):預算、runner、槽位、鎖之等待、認領之重計畫、前緣、生成之欠額、轉折點、臂目錄、做夢各類鍵之無效值 ⇒ 預設(合法值行為不變對照);決定刪除或回收時機之鍵(`days`、`reclaimDays`、`staleMs`、`ttlMs`、`heartbeatStaleMs`)給了而無效 ⇒ 拒絕且不寫不刪(`createRsi` 組裝期即拒),`null` / 未給仍用預設;寫入 / 刪除目標之參數不合 ⇒ 拋錯且不寫不刪;鎖名與節點 id 須為單一檔名片段(跳出夾外者拒,不建不刪);時機鍵之存取器拋錯亦以固定訊息拒絕(CI37);`staleMs` / `heartbeatStaleMs` 之值域下界與接續判定之預設 2 小時(CI38);寫入共用紀錄之上限(`slots.max`、`cfg.budget.maxGlobalWorkers`)給了而無效 ⇒ 拒絕且不寫(CI42～CI44)(2026-12-24);`clearGenRequest` 只給 `debug`、`funLog` ⇒ 不刪(CI29b)(2026-12-25) |
| `unit-domainContract` | 領域介面:原始碼讀取之鍵全數登錄、README 表齊全、缺必填 / 型別不符拋錯、未知鍵警告一次、`strictDomain` 拋錯、錯誤訊息附該鍵之說明 |
| `unit-genRequest` | 生成請求標記(2026-09-29):新標記記 pid / 行程啟動時刻 / 輪夾;活標記照舊吸收欠額;死亡標記(pid 已死 ∧ 輪夾無 summary / DONE)被接手;完成之輪之標記不失效;pid 存活而心跳停止 / 心跳行程不符 ⇒ 失效;他輪於本輪計畫後寫之標記不被本輪清除;作廢用 `clearGenRequest({ round })` 只刪該輪;標記檔非 JSON ⇒ `null` 且只印一行不含內容之說明(2026-12-24) |
| `unit-frontierOutcome` | 前緣結案與拒絕存根(2026-09-29):評估錯誤之前緣臂維持 proposed、retries 遞增、第 2 次 blocked;後閘 / 前閘拒絕 ⇒ rejectedByGate;閘門拒絕存根不覆寫已執行節點;`putNode` 之 `skipIfStatus` |
| `unit-frontierTransient` | 暫時性失敗不計入前緣重試(使用端 Gitea #157):評估器拋 `transient: true` 之前緣臂連續多輪維持 proposed、不記 retries、恢復後照常執行(同程序與子程序兩種模式之整輪);與一般錯誤同輪並存時分開計數;`resolveFrontier` 之回傳於無暫時性失敗時逐字不變、`transient` 只認嚴格 `true`、只動 proposed 之列;`maxTransient` 之值域(正整數與其數字字串採用、其餘皆視為不設)、邊界(恰達封鎖、`count` 範圍上界)與整輪經 `cfg.frontier.maxTransient`;`frontierOutcomesOf` 之標記;`runJobs` 兩種模式之失敗列(含 `transient` 為存取器拋錯者) |
| `unit-policyLoad` | 策略載入與觸發(2026-09-29):轉匯出目標之靜態檢查(含鏈、環、缺檔、註解列);changelog 之末次改版時刻只取列首 ISO;`init` 不覆寫既有 v0.mjs |
| `unit-dreamGate` | 做夢(2026-09-29):維護中不寫 scores.jsonl 且不升版;`minIntervalMs` 略過(報告「略過:同批已做」)、`--accept` 不略過;別名表一次做夢只算一次且分數逐位不變;auto 回傳各段牆鐘;同批互斥(2026-10-01):他方持租約 ⇒「同批進行中」且不寫分數、`--accept` 與 `minIntervalMs 0` 不經互斥、持有者已死 ⇒ 回收並做夢、做完釋放;略過之先後(先判間隔、後判互斥)與 `minIntervalMs` 為 0、1 之界線(2026-12-31) |
| `unit-autoDeadline` | 輪之截止點(2026-10-09):`deadlineAt` 未給 ⇒ 舊行為(做夢照做、鉤子之參數無 `deadlineAt`、不呼叫 `mayStart`);已過 ⇒ 略過「輪截止點」(報告照現形、不寫分數、鉤子收 `deadlineAt`);注入之 `mayStart` 為準(臨界 / 遠);「--no-dream / 同批已做 / 同批進行中」不判截止點;`--accept` 亦受之;`deadlineAt` 非數 ⇒ 探索前拋錯 |
| `unit-runnerCleanup` | runner 工作夾(2026-09-29):預設保留;`keepDir: false` 須 `commit()` 才刪(日誌歸檔);有失敗保留;同 tag 併行由最後提交者清;逾期回收只動 runner 夾;explore 入樹後自動提交 |
| `unit-runnerRetry` | 續跑之失敗列(2026-10-02):預設失敗列視為已完成(舊行為);`retryFailed: true` 只重算失敗之 job、讀回以 ok 列為準 |
| `unit-resume` | 輪內續跑(`cfg.resume`;2026-12-11):未中斷之輪開 / 關逐字同(去時刻);節點階段殺行程後再起 ⇒ 同輪號、已完成者不重跑、全部入樹、不開新輪;協定改了 ⇒ 重跑;兩行程同時接續只一個接手;暫停於節點之間(已取者做完、不寫 summary)與做夢之前(鉤子不執行);runner 之 onResult / shouldStop;未啟用者無完成紀錄;加派(執行中於節點之間受理且鉤子收到、暫停中加派於接續時派、輪已結束 / 閘門不過 / 已占用 / 不合之請求) |
| `unit-resumeFix` | 輪內續跑之修正(2026-12-12;REC-24):回收為 stale 者仍續跑、非末輪不收加派、舊開著之輪結案、`expectRound` 不符即拋且不開輪、認領存活時預判與接手一致、無完成紀錄者重跑、寫入後輪已結束 ⇒ 自寫 rejected、pid 重用(含重開機)判死、`pullMs` 之檢測與閒置等候之喚醒、讀不到之 `plan.json` / `resumed.json` / 加派結果即拋、受理時鉤子拋錯記 `admitError`、`opt.round` 之檢測、加派遵守 `useArms` 與 `childBlock`、各結果碼與結果之欄、存活判定之邊界、未啟用者之 job 工作夾名逐字同、spawn 給 `shouldPause` 警告一次、生成請求標記於續跑後之判讀(REC-11)、寫入站點盤點;外審之補案:已受理而未跑之加派於續跑時併入、輪末到達之加派記 `roundClosed`、同毫秒加派之檔名不相撞、pid 重用之 60 秒寬限、非末輪之開著之輪心跳存活即不結案、結案前 `resumed.json` 讀不到即拋、接手時登記後拋錯即撤除心跳與登記、`resumed.json` 之接續紀錄與 `summary.resumed` 同口徑;變異存活之補案:暫停之回傳帶 `reclaimed`、接手時鎖內重判心跳、本程序 pid 之寬限含界、協定已改而重跑時不奪存活他程序之認領、`resumed.json` 之 `skipped` 只取 `{ id, why }`、`admitError` 之 `why` 帶錯誤碼、`peekResume` 之 `skipped` 之 `why`、結案之 summary 之欠額與 `ladderGe1`、`plan.json.resumable` 之 `nTurning` / `genFp`、續跑之 `items` 帶 `policy`;2026-12-19:續跑輪報告之「計畫 N 臂」取開輪時記錄、已結束輪之未處理加派補記 `roundClosed`、結案時之 `nAddRejected` 以實際筆數、`rsi.lastRound()` 各 `why`、`ADD_CODE_TEXT` 凍結且鍵即 `ADD_CODES`;2026-12-25:`plan.json` 毀損之錯誤不帶 `cause`、檔首帶 BOM 者可讀(RF09、RF09b) |
| `unit-runnerSpawnHide` | 起子行程隱藏視窗(2026-11-10;使用端 Gitea #127):spawn 模式每個 worker 之 `spawn` 選項皆含 `windowsHide: true` 且 job 照常完成;`src/`、`test/`、`toolg/` 內每一處起子行程之呼叫(`spawn`、`spawnSync`、`exec*`、`fork`)皆含 `windowsHide: true`(附盤點器自檢) |
| `unit-structural` | 做夢之結構保底(2026-10-02;sim/replay.mjs ⑥):`cfg.dream.structural(plan, { view, round })` → 違規數;違規(或拋錯)之重放輪計 structuralShort、evaluatePolicy 彙總、accept 與 dream 之升版皆拒、scores.jsonl 記之;未給 ⇒ 舊行為 |
| `unit-roundPlanned` | 重計畫之 `ctx.roundPlanned`(2026-10-02;loop/explore.mjs):首次出計畫為 [];認領衝突後之重計畫收到本 session 本輪已認領之臂(策略之每輪上限可承接);不讀者行為不變 |
| `unit-replanFill` | 認領衝突之重計畫只補被先領之額(2026-10-02;`cfg.claims.replanFillOnly`):純函式 `replanFillOf`(先補各流之缺、再依原序補足、總數已足 ⇒ []、新臂不足 ⇒ 全收);固定策略之真競態(第一次計畫 = 新區域 2 + 全域 4, 他 session 先領 2 全域臂)⇒ opt 開:實得 6(= 第一次計畫之臂數)且補回全域(依原序會補新區域)、plan.json 之 `notesReplans` 與 `replanFillOnly`、報告之重計畫行;opt 關:新臂全收(實得 8 > 預算);`reportExtra` 之第三參數(items = 實得、getNode)於 explore 與 auto 之重繪皆傳;無重計畫之輪 plan.json 無 `notesReplans` |
| `unit-debtClaims` | 新區域欠額於認領之後計(2026-10-02;`cfg.generation.debtAfterClaims`):兩 session 真競態 —— 第一次計畫之新區域 2 臂於認領前被他 session 領走、重計畫補不回(前緣臂已占用、載體皆已入樹)⇒ opt 開:`noveltyDebt` 2(= need)、`noveltyDebtPlan` 0、認領後寫生成請求且 streak 承接(下一輪達 3 輪之升級文字);opt 關(預設):欠 0、summary 無 `noveltyDebtPlan`、不寫請求、streak 歸零(舊行為);對稱:重計畫補得回(前緣另有臂)⇒ opt 開亦欠 0;新區域臂被閘門拒絕 ⇒ opt 開計為未填(欠 1)、opt 關仍計得;乾跑恆為計畫值;`noveltyDebtOf` 之 items 與計畫同一定義(全域臂不計) |
| `unit-numInput` | 數值與時限輸入之檢測(排程第 951 項⑤;REC-23):命令列 `int` 拒超出安全整數範圍者(`99999999999999999999`)、`num` 為有效數字(拒 `0x10` / `0b11` / `0o7` / 下溢);`--args-file` 內容須為一般物件;`pidAlive` 採 wsemi `isPidAlive` 之語意(ESRCH ⇒ 已死、其餘錯誤 ⇒ 存活、無效 pid 不探測);`auto` 之 `deadlineAt` 給了而非有效數字 ⇒ 探索前拋錯、不回顯其值(合法值含數字字串、0、負數行為不變;超出 `Date` 表示範圍之有效數字不於探索後拋 `RangeError`,略過紀錄之 `deadlineAt` 為 `null`);`startHeartbeat` 之 `ms` 交給 `setInterval` 之延遲恆在 [1000, 2147483647];`writeFileAtomic` 之 `retryMs`(以假單調時鐘量嘗試次數)、`cfg.dream.minIntervalMs`(僅正值經同批互斥)之有效值照舊、其餘改用預設;`runJobs` 之 `reclaimDays` 之有效值照舊、給了而無效 ⇒ reject 且舊夾不動 |
| `unit-protocol` | 公開面(2026-10-01):index / protocol 之匯出名快照;`package.json` 之 name = `w-recursi`、不設 `exports` / `files` / `type`、`main` 指 dist UMD、聚合入口存在、src 實用之外部套件皆已宣告於 `dependencies`;深層匯入 / `WRecursi` 與兩入口為同一模組實例(dist 存在時另核);protocol 入口只有轉匯出列 |
| `unit-aliasPreJob` | 父指紋提示(2026-09-29):`parentIdsOf`(parentId / parents / origin.from, 去 root 去重)、`aliasPreOf`(指紋 null 者略過、全無則不附);`cfg.aliasPre` 時展開臂之 job 協定附 `aliasPre.fps`(新區域不附;預設不附);`summary.nAliasShort` 與報告之「行為別名短路」(2026-10-01 起由領域鉤子 `aliasShortOf` 判, 報告用語取其 `what`;未給鉤子 ⇒ 計 0、用語中性);0 回放之節點於做夢之成本為 0(不再成字串 / NaN) |
| `unit-roundId` | 輪夾之名與數值序(2026-10-09):`isRoundDir` 只收正規名(前導零 / r000 / 非法名拒)、與 `roundNameOf` 之雙射(1 ~ 12,000 與 3 ~ 5 位之全部字串)、`listRoundDirs` / `roundDirs` 依輪號升冪(r998 < r999 < r1000 < r1001)、`peekRound` / `allocateRound` 跨 r1000、`loadSummaries` 之序與連續欠額 / 策略開發之「最近兩輪」、`allocateRound` 撞號後取撞號之下一號而不跳號(2026-12-02;以真實檔案操作於 peek 後 mkdir 前搶同號夾,RI06 ~ RI09) |
| `unit-slotsAtomic` | 原子建槽(2026-10-09):同程序注入「寫 owner 前之延遲」⇒ 他方不可同持(改前 2 > 1);真程序延遲寫 owner 之決定性重現(峰值 ≤ max);多程序 × 多輪併搶(峰值 ≤ max、皆 exit 0);回收之核對(判死後被重取 ⇒ 移回);死槽 / 舊形回收;輔助夾依 pid 掃除(不依時間);CLI(`core/slotsCli.mjs`)之輔助夾行 |
| `unit-cliGiven` | `parseCli` 之明給之鍵 `given`(2026-10-09):命令列(長名 / 短名 / `--k=v` / 旗標)與 `--args-file` 皆算、預設不算、模式鍵居首、依 spec 之序;`values` 不變;同一選項重複(長名、短名加長名、`--k=v`、開關、清單、另帶 `--args-file`、前有兩個位置參數)⇒ 拒,`--help` 重複仍印用法(CG04～CG06)(2026-12-25) |
| `unit-writeRoot` | 寫域守門(2026-10-09):未設 ⇒ 不檢;根內可寫、根外拋(訊息含目標與根、`ERSI_WRITE_ROOT`、不留暫存檔);`..` 穿越、同前綴兄弟夾、junction 指出根外皆擋;多根;Windows 不分大小寫;引擎之輪夾 / 報告 / 請求 / 升版 / init 之寫皆守;根內判定之表列案(以 `..` 起首之名在根內、`..` / `../x` / 根本身 / 另一磁碟在外);邊界輸入皆拒(伺服器名為磁碟代號形之 UNC、根下之磁碟代號形段、檔案系統根本身、含 NUL;WR08);取不到 `process.getBuiltinModule` 之執行環境下寫域守門與 CLI `--out` 守門判定相同(WR09);實際位置讀不到(懸空之 junction / 符號連結,含指向根內者與根本身懸空)一律不可寫且寫入拋守門、根外不受影響(WR10、WR11);`appendLore`、`dropTornTail` 於根外先守門而不截檔(WR12、WR13)(2026-12-24) |
| `unit-excludeArm` | 生成端之臂排除(2026-10-09;`domain.excludeArm`):未給 ⇒ 計畫 / plan.json 逐字同;排除者入 `rejected`(`excluded`)、寫拒絕存根(`notes.excluded`)、不評估、前緣 `rejectedByGate`、重計畫與下一輪不再提;`ctx` 之欄;拋錯 ⇒ 不排除並記備註 |
| `unit-hookResult` | 鉤子失敗之結果形(2026-10-09):`hookFailureOf` 之形與 auto 之 `hook` 欄 / 報告節同一來源;多行之訊息在報告中佔一列(HR03)(2026-12-25) |
| `unit-thrownText` | 使用端函數(評估器、`onResult`、`validateSpec`、`excludeArm`、`reportExtra`、`generationText`、`maintenance`、策略)拋出 `null`、無原型之物件、已撤銷之 Proxy ⇒ 取其文字而不再拋,其餘工作照常(2027-01-01) |
| `unit-pathAtCall` | 相對路徑於呼叫當時定案:呼叫後切換工作目錄 ⇒ 工作夾、日誌、槽位、鎖、心跳、輸出檔與補起之 worker 皆仍在原處,另一工作目錄之同名夾不受影響;絕對路徑之結果不變(2027-01-01) |
| `unit-arms` | 臂目錄(2026-11-07;§4):目錄檢查之每一類錯誤;`pick` 之拒 / 放行 / 衝突 / 依賴;`explore` 之 `useArms`(計畫只含所選臂、`origin.arms`、plan.json / summary / 報告、`cfg.arms.use` 預設、被拒不開輪;無 useArms 與無目錄者逐欄同);`compose` 之去重與 path;`coverage` 兩口徑與 `menu`;CLI `--mode arms` / `--use-arms` / 封鎖 ⇒ exit 2 不寫檔;cfg 契約(`CFG_KEYS` 含 arms、未知鍵拋錯);訊息不回顯、`constructor` 等名之層 / 臂 / 算子之判定與計數、選單之變動文字含換行與 `\|` 時不斷列、外給之 `coverage` 缺某臂印 `-`(AR08～AR13)(2026-12-24);表格欄之 `\|` 可還原、HTML 標籤不生效、選單一個元素一列、層代號之換行(AR14～AR18)(2026-12-25) |
| `unit-governance` | 治理(2026-11-14;§2c):`checkProposals` 之每一類錯誤;`applyArmExtensions` 之新層 / 新臂 / 修訂 / 停用與結構不合;提案帳(入帳、不合格、同鍵再提、同臂之不同修訂另立、渲染、損壞即拋不覆寫〔含逐列之形〕);審定(不採、通過各類、已審定不得再審、結構不合不寫檔、提交點與中斷後之補記、改判不採被拒、渲染失敗不影響);生效之目錄 = 基底 + 擴充(另一實例、`effectiveCatalogOf`、擴充檔損壞即拋、擴充之臂之落成名未登錄 ⇒ 不拋且不可選、只改 title 不放寬基底);起跑之把關(預設不擋、逾期拋 `RSI_GOVERNANCE_PENDING`、`ackPending` / 乾跑 / 審定後放行、`maxPendingRounds`、`gateKinds`、取號時之終檢);收件匣、`status`、報告;未用治理者之可觀察面不變;`cfg.governance` 之形;CLI `proposals` / `decide` / `--ack-pending`;他實例起跑即重載、停用預設選臂之審定被拒、`name` 於鎖內配號;(2026-11-14,Gitea #144)停用或改了 `selectable` / `status` 之審定 ⇒ 由目錄推導算子之領域下一次組裝不拋錯(GV13)、patch 之 `null` 刪除與必填欄 / `undefined` / 純資料(GV14)、`realize` 之 `{id}` 代換(API 與 CLI;GV15)、兩程序同時審定不同新臂皆通過且 id 不同(事件同步;GV16)、共用落成名之他臂不使下一次組裝拋錯(GV17);CLI `proposals --out` 之路徑內判定表列案(`governance` 夾本身與子項〔含以 `..` 起首之名〕拒、上層 / 同前綴兄弟 / 他處 / 另一磁碟放行;字面路徑與經連結之實際路徑;實際位置讀不到〔懸空之 junction / 符號連結〕亦拒;GV21)、`arms --out` 套同一道守門(被拒時提案帳正本不變、不初始化狀態根;GV22);訊息不回顯與層名 `constructor`(GV23)、`maxPendingRounds` 收十進位數字字串(GV24)、`PROPOSALS.md` 每筆提案一列(GV25)(2026-12-24);值內之連續空白與全形空格壓成一格(GV26)(2026-12-25) |
| `unit-genEmbed` | 生成請求早退分支內嵌現行文(2026-10-04;`earlyEmbedOf`):`requestBaseOf` 為改前寫新請求之底稿、`requestMustOf` 取「本輪必須做的事」段;早退 + 未升級 + 領域未改寫該段 ⇒ 無 embed 且報告與改前逐字同;早退 + 升級 ⇒ embed 為一般段、報告改指內嵌段(引用區塊);早退 + 領域改寫(玩具飽和模式)⇒ 內嵌領域之段、不寫任何輪夾、標記只更新 debt / streak;領域文字拋錯 ⇒ `embed.error`(不拋);explore 整合;請求文之各值含換行時不多出標題與清單項(GE07)、`requestMustOf` 之起訖(程式碼區塊、句中提及、各級標題、縮排、CR;GE08)(2026-12-25) |
| `unit-replayCarrier` | 做夢重放之載體時間切分(2026-09-25):`ctx.carriers` 由領域自現存工件推導、不依時間切分;由搜尋所得(`origin.topic` 非 carrier)而於切分時尚不可見之節點,其規格不提供(否則提前揭露未來之發現);carrier 起源之節點與不在樹上之規格照常提供 |
| `unit-runnerSpawnFail` | spawn 模式之 worker 失敗(2026-12-29):`cwd` 不存在、日誌檔開不成、選項無法以 JSON 表示 ⇒ 有結束而槽位可再取得;評估中崩潰 ⇒ 補起而其餘 job 完成、該 job 指明離開碼;啟動即失敗不補起、補起次數有界;評估拋錯不補起 |
| `unit-exploreRecover` | 認領之後各處拋錯一次(評估、寫檔、鉤子、入樹、前緣結案)⇒ 無遺留認領、已完成者保留、同一行程之下一輪可跑或接續;治理把關之輪號(接續第 1 輪放行、開第 2 輪擋下,皆不寫檔);接續前重讀擴充檔而選臂被拒者不寫檔;釋放認領時一項失敗不影響其餘;判讀回 `null`、原料為 `0` / 空字串 / `false`(2026-12-29) |
| `unit-dreamGuard` | 候選或當前策略回傳非計畫物件、拋錯 ⇒ 記原因、不升版而做夢不失敗;策略就地改寫其所得者不影響樹;策略模組之沿用與改版(本檔、相對匯入之檔、互相匯入、頂層拋錯後重試);只有當前策略時之飽和判定、留出分數相差 1% 之界(2026-12-29) |
| `unit-turningDiff` | 隨機規格之 `applyDiff(a, specDiff(a, b))` 等於 `b` 且 `a` 不變;鍵名含 `.`、空字串等之差異;交叉與外推以各段為準;來源父之條件;`transferBlock` 之詢問時點(2026-12-29) |
| `unit-armsCarrier` | 選臂之依賴鏈、循環依賴、依賴者因封鎖或衝突被拒;載體名含空白或括號、互為前綴時之歸屬(2026-12-29) |
| `unit-inputGuard` | 節點 id、領域物件、布林選項、目錄層表、毀損之策略開發請求標記、設定與選項之併合、改版時刻之時區、外來之鍵名、0 為有效值、寫域守門先於建夾(2026-12-29) |
| `unit-cliDry` | 命令列:乾跑與被拒者之狀態根檔案清單不變、`--mode arms --out` 經 `beforeWrite`、`--set` 之數值、`--help` 之內容(2026-12-29) |
| `unit-package` | 套件結構與發布面:`package.json`(scripts / 欄位 / 不設 exports、files、type)、無 `.npmignore`、根目錄範本檔與 `toolg/`、深層路徑穩定、聚合入口之靜態匯入圖內無命令列、依賴對帳與 `lodash-es` 按需引入、`gDistRollup` 之 external 一致(由 `src/` 引用之 node 內建模組推導,以樁驗新增引用即納入)、`npm pack --dry-run` 打包清單、`g.mjs` 輸出與 README Example、README §6 與 `test/` 一致、JSDoc 覆蓋與全部 `@example` 實跑、發布內容去識別 |

## 7. 接回領域(示例)

領域以依賴注入接上本套件.領域端之程式只經**兩個接縫**取用本套件(守門測試宜掃靜態 import / 再匯出 / 副作用匯入 / 動態 `import()` / 以路徑組 URL 四種寫法,確保領域碼取本套件一律經此;套件換來源或改版時只改此兩檔):

```js
//領域端 lib/engineApi.mjs:引擎 API 之接縫(無副作用;閉包不含領域他檔)
export * from 'w-recursi/src/index.mjs'
```

```js
//領域端 lib/engineProtocol.mjs:協定件之接縫(輕量 CLI 由此取,不載引擎 index)
export * from 'w-recursi/src/protocol.mjs'
```

- **主入口(實例)**:領域端單例 `inst = createRsi(cfg).init()`(`createRsi` 經 engineApi 接縫;`cfg` 由領域模組之 `makeCfg()` 給出).
- **領域模組(`domain`)**:領域注入定義(規格 / 算子 / 載體 / 判讀 / 指紋 / 遮蔽 / 報告欄 / 自動衍生處理之鉤子 / 策略開發文字)與 `makeCfg()`(`tmpDir`、`runner` 清理、`dream.minIntervalMs`、`maintenance` 等 cfg 選項).鉤子之已知鍵與簽名見 §4.
- **薄封裝**:領域端若已有既定介面名(鎖、節點、指紋、worker、CLI 解析、重放、樹儲存),可保留原名,內部一律經接縫轉呼叫本套件.
- **領域 CLI**:領域自己之 CLI(`status` / `explore` / `dream` / `auto` 及領域專屬模式)為**輪次入口**;另提供一份設定檔(default 匯出 `createRsi` 之 cfg 物件)供本套件 CLI(`node w-recursi/src/cli.mjs --config <cfg.mjs>`)共用同一設定,只作通用維運(用途界線見 §4).
- **切換驗證**:接上前後 `status` 與 `explore --dry` 逐臂一致;真實引擎單筆評估與樹上節點逐位相同;多 agent 併行實跑無重複評估、輪號唯一、槽位不超限(§3 各列之測試即此類保證之玩具版).
- **凍結契約**:狀態根目錄佈局(§5)、`process.cwd()` 預設、節點 id 公式(`nodeIdOf` / `specHash`)改動即使既有樹失效;領域端宜自備對拍測試(同一規格於領域端與引擎端算出同一 id).

## 8. 待辦與已知限制

待辦(含引擎契約之待辦與 dist 之限制)見 `sgud/state/state.md` 之〈已知缺口與待辦〉.

- **入樹之耗時隨索引列數增加**:每筆入樹與每次認領皆於樹鎖內整檔重寫 `tree/index.jsonl`.某次量測(2026-12-29,本機磁碟):索引 100 / 1,000 / 10,000 列時每筆入樹中位 8 / 11 / 31 毫秒,認領 16 筆 39 / 36 / 57 毫秒;約隨列數線性增加,多個行程共用同一狀態根時依序等候.
- **做夢之耗時隨節點數與時間切分數增加**:每一時間切分各重放一次.同次量測:1,000 個節點時 20 個切分約 0.07 秒、100 個切分約 0.36 秒(預設策略、玩具領域);領域之 `mask`、`operators` 較慢者按比例增加.
- **既有狀態根之 `policies/v0.mjs` 不隨套件更新**:`init()` 只在缺檔時寫入,升級套件不會改寫.要採用新版之預設策略者,把 `w-recursi/src/search/policyV0.mjs` 複製為 `policies/candidates/<名>.mjs` 由做夢比較後接受,或自行覆寫 `policies/v0.mjs`(`current.mjs` 指向它時即生效;曾自行修改者先比對).

## Breaking changes

- Releases after 1.0.75: relative paths are fixed when a function is called, and a value thrown by your own code never stops the handling of that failure.
  - Relative paths are resolved against the working folder at the time of the call, and a later `process.chdir()` has no effect on work that has started. For `runJobs` these are `tmpDir`, `logDir`, `slots.dir` and `cwd`; for `createRsi` they are also `runner.logDir` and `evaluator.cwd`, including the default `cwd`. Before, `commit()`, the release of worker slots and locks, the heartbeat and replacement workers used the working folder of that later moment. Returned paths and messages keep the text you gave.
  - `runJobs` with a relative `tmpDir` and a `cwd` other than the working folder: the workers now use the same job folder as the caller. They used to look for it under `cwd`, and the jobs failed.
  - Pass the handles of `acquireSlots` and `tryAcquireSlots` to `releaseSlots` as they are. A copy of a handle is released by its `fd`, which is resolved when it is released.
  - `hookErrText` (also `protocol.hookErrText`) and every error text taken from your functions (evaluator, hooks, callbacks, policies): `null`, `undefined` and `NaN` give `unknown error`, and a plain object without `message` gives its JSON instead of `[object Object]`. An error with an empty message gives the message of its `cause`, or `unknown error`. An object without a prototype used to throw again, which ended the round or the worker.
  - The reason kept in `note` and `transientNote` of a frontier row ends with `...` when it is cut at 160 characters, and the cut never splits a character such as an emoji.
  - Continuing an open round (`cfg.resume`): a file whose parent is not a folder counts as missing on every platform. It used to throw `RSI_ROUND_UNREADABLE` where the system reports `ENOTDIR`.
- Releases after 1.0.74: a few more inputs are checked, and the arms are read again before an open round is continued.
  - `rsi.turning({ push })` accepts a boolean only. Anything else throws `invalid opt.push: must be a boolean` before anything is written; `null` and `undefined` mean "do not write". Pass `true` or `false`.
  - The boolean options of `rsi.explore`, `rsi.auto`, `rsi.dream` and `rsi.turning` count only when they are own properties of the options object. An inherited value (from a prototype or a class getter) means "not given", as for the other options. Copy such an object first, for example `{ accept: options.accept }`.
  - `putNode` throws `invalid node.id: must be a non-empty string` for every id that is not a non-empty string. Code that compared the message `putNode: 缺 id` must use the new text.
  - `rsi.status({ top })` accepts a non-negative integer (or its decimal string). Any other value, such as `NaN`, `''` or `false`, gives the default of 8. `0` still lists no nodes.
  - `expand`, `novelty` and `global` of a plan must be arrays of plain objects when they are given and not `null`. A policy that returns `0`, `false`, `''`, or an array with other elements (arrays, functions, class instances, empty slots) does not return a valid plan: `rsi.explore()` throws and `rsi.dream()` records the error in the row of that policy. Return an empty array when there is nothing to propose.
  - `runJobs` (spawn mode) also rejects a `ctxOpt` or `protocol` that is a function, a symbol, or an object whose `toJSON` returns `undefined`, before it creates a folder or takes a slot. The error is a `TypeError` with the message `invalid opt.<name>: must be a value that can be written as JSON`.
  - `runJobs` (spawn mode) with `retryFailed`: when a worker ends without the result of a job it has taken, a replacement is started also if the output file has a failed row of that job from an earlier call with the same `tag`. `exits` can have more entries than before.
  - Continuing an open round (`cfg.resume`) reads `governance/extensions.json` again and checks the selected arms again before the round is taken over, as opening a new round does. If a selected arm was retired in the meantime, `rsi.explore()` throws `RSI_ARMS_REJECTED`, does not register as the owner and writes nothing.
  - `ctx.useArms` given to a policy is a copy. Changing it has no effect on the run.
  - When some claims can not be released after a failed round, the other claims are still released.
  - `appendLine` and `appendJsonl`: the error for an invalid path or text also has `reason`, the part of the message after `appendLine: `. The message does not change, and there is still no `code`.
- Releases after 1.0.73: input that used to be ignored or misread is rejected, a failure no longer stops, hangs or blocks later rounds, and several results are corrected.
  - Input checks. Each one happens before anything is written:
    - Boolean options must be booleans: `dry`, `ackPending`, `resume` (`rsi.explore`, `rsi.auto`), `accept`, `noDream` (`rsi.auto`), `accept`, `currentOnly` (`rsi.dream`). Anything else throws `invalid opt.<name>: must be a boolean`. A string such as `'false'` used to be read as true or to be ignored. `null` and `undefined` still mean "not given", and the switches of the command line are unchanged. Pass `true` or `false`.
    - `domain`, and its keys that hold an object (`gates`, `hooks`, `evaluator`, `familyRank`), must be plain objects. `createRsi` throws and `checkDomain` lists an error for a class instance, an array or a function. The methods of a class instance used to be ignored without a message, so its gates did not run. Pass a plain object, for example `{ pre: (spec, o) => inst.pre(spec, o) }`.
    - A node id written by `putNode`, `claimNodes`, `updateNode` or `setStatus` must be a non-empty string; otherwise `invalid <name>: must be a non-empty string` is thrown. A number used to be converted to text, and `undefined` could leave an index row without an id. Convert the id first (`String(id)`). `setStatus` checks all ids before it writes any.
    - `catalog.layers` must be a plain object when it is given. Another type used to switch off the check of `layer` in every arm.
    - `runJobs` (spawn mode) rejects a `ctxOpt` or `protocol` that can not be written as JSON (for example a circular reference) before it takes a slot.
    - `--set k=v` turns an integer into a number only when the value stays the same. `0012` and integers beyond the safe range stay strings; they used to become `12` or a rounded number. Decimals are converted as before. A program that reads such evidence values as numbers must convert them itself.
    - With `RSI_WRITE_ROOT` set, `paths.ensure()` (`rsi.init()`, `rsi.explore()`) checks every folder it is about to create before it creates the first one. It used to create folders outside the allowed roots and fail later. Folders that already exist are not checked, so reading an existing state root still works.
  - Dry runs and refused starts leave no files. `rsi.explore({ dry: true })`, `rsi.auto({ dry: true })` and `--dry` no longer create the folders and the default policy of a missing state root; the plan is made with the default policy. `--mode explore` and `--mode auto` check the arms and the governance before they create anything. A program that used a dry run to create the state root must call `rsi.init()` (or `--mode init`).
  - `--mode arms --out <file>` counts as a writing mode and calls `cfg.beforeWrite` (as `--mode proposals --out` does). A guard that refuses now also refuses this file.
  - Governance: an open proposal is compared with the round that will really run. When `cfg.resume` continues round 1, a proposal made in round 1 no longer blocks it. A refused start does not register as the owner of the round and does not close older open rounds. There is one exception: when another instance that does not use the governance lock takes the round number at the same moment, the check is repeated with the number that was really obtained, and older open rounds are already closed by then.
  - A worker process that can not start (for example `opt.cwd` does not exist) counts as a failed worker: its slot is released and `runJobs` resolves. It used to end the program with an unhandled error or wait forever. When a worker ends abnormally after it has taken at least one job and jobs are left, one replacement is started, so `exits` can have more entries than `nWorkers` asked for. An entry of `exits` is `null` when the worker did not start or was ended by a signal. The error of the lost job names the exit code of its own worker (`worker 無結果(exit <code>:…)`).
  - When a round fails after it has claimed nodes, the claims that are not in the tree are released as `stale` (the reason is in `notes.stale`; the error of a failed `runJobs` used to be in `notes.error`), the finished results are kept, and the error is thrown as before. The same process can run the next round at once. The nodes used to stay claimed until the process ended.
  - Policies:
    - A policy file is imported once for each content of the file and its relative imports. Its top level runs again only after one of these files has changed, and a changed relative import is now really loaded. The top level used to run at every load, and a changed relative import kept its old content. Put work that must happen at every call into the policy function. A file imported by a policy through a relative path is a separate module instance from the same file imported elsewhere.
    - A policy receives copies of the view, the frontier, the budget and the carriers. Changing them no longer changes the tree or the domain objects. Return the change in the plan.
    - A policy that throws or does not return a plan object is a failed candidate in `rsi.dream()`: its row has `error`, and it is not accepted. It used to make `rsi.dream()` and `rsi.auto()` throw. `rsi.explore()` throws `explore: 策略未回傳計畫物件` (or a similar fixed message).
    - `saturated` of `rsi.dream()` can be `true` when there is only the current policy (it proposes nothing outside the tree). It used to be always `false` without a candidate.
    - The default policy `v0` (0.2.1) takes `arms: 0` and `novelty: 0` as zero instead of the default, and writes the carrier name to `origin.carrier`. An existing `policies/v0.mjs` is not rewritten; see section 8.
  - Turning points:
    - Each item of `specDiff` has an additional `segs` (the keys of the path as an array), and `applyDiff` uses it when it is present. Keys that contain `.` or are empty, and `__proto__`, are now applied correctly. `path` is unchanged, and items without `segs` are applied as before. Adjust any comparison with the whole item.
    - The parent of a productive edge must also satisfy `turningParentOk` and `excludeParent` and must not be an alias. Fewer proposals can result.
    - `transferBlock` is asked after normalization, the check for occupied specifications and `validateSpec`, as documented, and receives the normalized specification.
  - Arms: `requires` is applied until nothing changes, and arms that require each other in a circle are all rejected with `循環依賴:…`. A carrier belongs to an arm only when the whole name matches, so names with blanks or parentheses, or one name that begins with another, are no longer confused.
  - Raw results `0`, `''` and `false` are stored and scored; only `undefined` and `null` mean "no result". They used to be stored as `null` without a score. `score` may return `null`; the round then finishes and counts the node under the ladder key `null`.
  - Policy development: a damaged `policies/.dev_request.json` is treated as missing and rewritten, with one line on stderr (it used to make every later round throw). `undefined` in `opt` no longer hides the value of `cfg.policyDev` or `cfg.turning`. An entry of `changelog.md` with a time offset such as `+08:00` is recognized as a policy change.
  - `rsi.status({ top: 0 })` lists no node. It used to list 8.
- Releases after 1.0.71: `appendLine`, `appendJsonl` and the record files of the package report more precise error codes (by `wsemi`).
  - When the parent of the path is a file, `code` is `ENOTDIR`. It used to be `EEXIST`.
  - An incomplete write has the `code` `E_WRITE_PARTIAL`, and a file whose last byte cannot be read has `E_READ_TAIL`. They used to have no `code`. The message of a record file that cannot be written then shows this code in the parentheses, for example `policies/scores.jsonl 寫不進(E_WRITE_PARTIAL)`.
  - Adjust any program that compares these codes or treats a missing `code` as an incomplete write.
- Releases after 1.0.70: `appendLine` writes exactly one line, a command line option may be given only once, the worker-slot tool has its own file, and text placed in the Markdown files is escaped. Node.js 24 or later is required (by `wsemi`).
  - `appendLine` (also `protocol.appendLine`) and `appendJsonl` now write through wsemi `fsAppendLine`. The arguments, the return value and the line break added to a file that does not end with one are unchanged. The differences:
    - A missing parent folder is created. It used to throw `ENOENT`. If a missing folder must be an error, check it before the call.
    - Text that contains a CR or LF throws `appendLine: invalid text: must not contain a CR or LF character` and nothing is written. It used to be written as several lines. Call the function once for each line.
    - Anything that is not a non-empty string or a non-empty array of such strings (for example an empty string, a number, `null`, `undefined`, a boolean, an object, a `Buffer` or an empty array) throws `appendLine: invalid text: must be a non-empty string …` (`appendLine: invalid text[<i>]: …` for an element of an array) and nothing is written. It used to be converted to text and written, for example an empty line, `5` or `undefined`. `appendJsonl(fp, undefined)` throws the same error. Pass a non-empty string.
    - An array of strings is written as one line for each element. It used to be joined with commas into one line. Pass a string.
    - A failure to open, read or write the file throws `appendLine: can not append line` with only the system error `code`. It used to throw the original error, whose message and `path` contain the file path. Check `code`, and add the path yourself when you report the error. An incomplete read or write that is not a system error has no `code`.
    - When the parent of the path is a file, `code` is `EEXIST`; when a higher level is a file, it is `ENOTDIR`. Both used to be `ENOENT`.
    - A path that is an empty string, contains NUL, is `.`, ends with a separator, is a device path (such as `\\.\NUL`) or is not a string (such as a `Buffer` or a `URL` object) throws `appendLine: invalid fp: …` without a `code`, and nothing is written. The first three used to throw `ENOENT`, `ERR_INVALID_ARG_VALUE` and `EISDIR`; a path that ends with a separator, a device path, a `Buffer` and a `URL` object used to be accepted. Pass a string (`fileURLToPath` converts a `URL` object).
  - When the package cannot write one of its own record files, the message names the file by its folder and name, and the system error `code` is kept. It used to be the original error, whose message and `path` contain the full path. After an incomplete write there is no `code`, and the parentheses hold the message of `appendLine`. Adjust any program that reads the message or `path` of these errors:
    - `rsi.dream()` and `rsi.auto()`: `policies/scores.jsonl 寫不進(EPERM)`.
    - Accepting a new policy (`accept: true`, `--accept`): `policies/changelog.md 寫不進(EPERM);新版策略 v2.mjs 與 current.mjs 已生效, 此筆升版紀錄未寫成`. The new policy file and `current.mjs` are already in use; the entry in `changelog.md` is missing.
    - `appendLore` of the store: `tree/lore.jsonl 寫不進(EPERM)`.
    - The log of a worker process: `<tag>/out_w<i>.jsonl 寫不進(EPERM)`.
  - The worker-slot tool moved from `src/core/slots.mjs` to `src/core/slotsCli.mjs`. Use `node w-recursi/src/core/slotsCli.mjs --status <dir>` or `--reclaim <dir>`. The old command `node w-recursi/src/core/slots.mjs …` prints nothing and exits with code 0, so a script that still uses it gets no error: change the path. The functions exported by `src/core/slots.mjs` are unchanged. Running `dist/w-recursi.umd.js` with node no longer starts the slot tool.
  - `parseCli` (every command line tool built on it, including `src/cli.mjs`) rejects an option that is given more than once with `--<name> 只可給一次` and exit code 2. This covers a long name together with its short name, `--key=value`, switches (`--dry --dry`) and lists. It used to keep the last value and drop the earlier ones without a message. Give each option once, and separate the values of a list with commas (`--set a=1,b=2`). Repeating `--help` still prints the usage.
  - The round report, the arm menu, `GENERATION_REQUEST.md`, `governance/PROPOSALS.md` and new entries of `changelog.md` are written differently. Existing files are not rewritten. Adjust any program that compares or parses these texts:
    - Tables use `| --- | --- |` as the separator row, and cells have no leading or trailing blanks. A `|` in a cell is written as `\|` (it used to become `/`) and a `<` that starts an HTML tag as `&lt;`. A missing or `null` ladder, veto or replay count, and a summary of `undefined`, is shown as `-`; an operator of `null` is shown as an empty cell.
    - Text values in headings and list items (titles, topics, reasons, notes, names, messages) take one line: each run of white space, including line breaks, tabs, full-width spaces and no-break spaces, becomes one space, and leading and trailing blanks are removed. Line breaks in a generation request or in the message of a failed hook used to start new headings or list items. When a specification is part of such a text (for example in a reason), blanks inside it are reduced too. A specification shown on its own and the paths of request files keep their blanks. In the list of turning points a `|` stays as it is.
    - The generation request quoted in the report stays inside the quote whatever line breaks it uses, and trailing empty lines are dropped.
  - `mdLine` and `mdCell` of `src/search/arms.mjs` (deep imports) were removed. Use `wsemi/src/strOneline.mjs` for one line of text and `wsemi/src/mdTable.mjs` for a table.
  - `requestMustOf` (deep import of `src/loop/generation.mjs`) finds the section by the heading rules of Markdown. A domain that writes this section itself should use a level-two heading that starts with `## 本輪必須做的事`. The differences:
    - A `##` line inside a code block no longer ends the section, so the rest of the section is no longer lost.
    - A mention of the heading in the middle of a sentence is no longer taken as the section.
    - The section also ends at a level-one heading, at a heading indented by one to three blanks, at `##` followed by a tab or by nothing, and in a text whose line breaks are single CR characters.
    - A level-three heading, a heading inside a quote, a list item or a code block, and one indented by four or more blanks no longer count: the result is `null`.
    - A heading with several blanks or a tab after `##` is now found.
  - `clearGenRequest`: the message for an unknown key is now `invalid opt: must only have keys round, seen`, followed by ` (unknown key: <name>)` when the name is an identifier of at most 32 characters. The keys `debug` and `funLog` are accepted; an object with only these keys selects nothing, and nothing is removed.
  - An error with the code `RSI_ROUND_UNREADABLE` for a damaged file no longer has a `cause`, because the parser message quotes the content of the file. Failures to read a file or list a folder keep their `cause`. The log of a worker process reports damaged arguments and job lists in the same way, without their content. Both now accept a file that starts with a byte order mark.

- Releases after 1.0.69: limits that are written to a record shared with other processes reject a value that is given but invalid, and error messages no longer repeat the given value.
  - `want` / `max` of `acquireSlots` and `tryAcquireSlots`, `slots.max` of `runJobs` (both modes, even with an empty job list) and `cfg.budget.maxGlobalWorkers` (checked by `createRsi`) throw `invalid <name>: must be a positive integer` (`want`: `a non-negative integer`) before anything is written. `slots.max` and `maxGlobalWorkers` used to fall back to 8. A getter that throws counts as invalid. `null` now means "not given" for `want` / `max`, and decimal numeric strings such as `'2'` are accepted.
  - The `opt` of `acquireSlots` / `tryAcquireSlots` and `cfg.budget` must be a plain object; an array, a string, a number, a function or a class instance throws `invalid <name>: must be a readable object`.
  - The recorded limit of a slot folder is used only when it is a positive integer; other content means "no record".
  - Messages of `parseCli`, `src/cli.mjs`, `validateCatalog`, `applyArmExtensions`, `governance.decide`, `setEvidence`, `updateNode`, `claimFrontier` / `releaseFrontier`, `readJsonl` and the arm selection changed: they give the position, the key name or the allowed values. Structured fields such as `rejected` are unchanged. For an unknown command line argument `parseCli` gives its position (options and values each count as one, starting at 1), for unknown keys in an `--args-file` it gives their number, and for a malformed, repeated or `__proto__` pair in `--set` it is the position of the `k=v` pair.
  - A damaged file is reported with a fixed message without the original parser message or a `cause`: `readJson` throws `<file> 非 JSON` (it used to pass on the error of `JSON.parse`, which quotes the content), and reading a node file throws `<file> 解壓失敗` (cannot be decompressed) or `<file> 非 JSON`. A missing file and system errors such as `EBUSY` behave as before.
  - Names such as `constructor` are no longer taken as known option keys, modes, layers, arms, domain keys (`checkDomain` lists them as unknown, and `strictDomain` then throws) or operator families (`rankOf` returns 9), and operators with such names are counted correctly by `coverage()`. A family name is looked up in `familyRank` as one key; a dotted path is no longer followed. The evidence key `__proto__` is rejected by `--set`.
  - `--args-file`, `readJson`, `readJsonl` and node files accept a file that starts with a byte order mark. The mark is kept when a row is appended.
  - `readJsonl` skips rows that contain only white space, like empty lines. Row numbers in its messages and in `onBad` do not count these rows.
  - `src/cli.mjs` exits with code 2 and one line on stderr when the `--config` file does not exist or the node given to `--mode evidence --node` does not exist. It used to exit with code 1 and a stack trace. An error thrown by the configuration file itself is still passed on.
  - The protocol entry also exports `appendLine`.
  - `cfg.governance.maxPendingRounds` accepts decimal numeric strings.
  - `appendJsonl` starts a new line when the file does not end with one. `appendLore` first removes an incomplete last row left by an interrupted append and prints one line to stderr. After an interrupted append, a strict `readJsonl` of another file now reports the incomplete row instead of silently losing the row appended after it.
  - `isMainModule` compares the actual files: it is `true` when the script is started through a link, and returns `false` instead of throwing for a value that is not a file URL.
  - Line breaks in titles, operators, summaries, custom columns, notes and reasons are shown as a space in the round report, in the arm menu and in the proposal list (`governance/PROPOSALS.md`). In the table of the round report, a `|` in operators, custom columns and error text is shown as `/`. (See releases after 1.0.70: a `|` is now escaped instead.)

- Releases after 1.0.68: numeric settings are read with wsemi `getOptReader` (`rd.int` / `rd.num`). Valid values, invalid values and defaults behave as before, with these differences:
  - Only own properties of a plain object (prototype `Object.prototype` or `null`) are read for the following keys. A value that is inherited (from a prototype, including a class getter), or that sits on a class instance, an array or a function passed as the options object, now means "not given" and the default applies: the `opt` of `acquireSlots` (`minWant`, `timeoutMs`, `waitLogMs`), `slotsInUse` / `slotsStatus` / `reclaimDeadSlots` (`max`; also `staleMs` of `slotsStatus`), `store.resolveFrontier()` (`maxRetries`), `extractTurning()` (`minGain`, `topParents`, `maxProposals`) and `accept()` (`margin`, `floor`). `want` / `max` of `acquireSlots` and `tryAcquireSlots` are read as before. (See releases after 1.0.69: `acquireSlots` now throws for an `opt` that is not a plain object, and `want` / `max` are read strictly.)
  - For the keys above, and for `withLock` `timeoutMs` / `waitLogMs`, `runJobs` `slots.max` / `slots.timeoutMs` and `cfg.generation.escalateRounds`: a getter that throws now means "not given" instead of raising its own error (`extractTurning()` still throws, because it copies the whole object), and a value supplied only by the `get` trap of a Proxy is no longer consulted. (See releases after 1.0.69: for `slots.max` a getter that throws now rejects.)
  - Passing `null` as the whole options object of `acquireSlots`, `tryAcquireSlots`, `slotsInUse`, `slotsStatus`, `reclaimDeadSlots` and `store.resolveFrontier()` now means "not given" (every key takes its default) instead of throwing a `TypeError`.
  - `-0` is now read as `0`.
  - With `debug: true` in the options object (or `cfg` section), an invalid value of one of these keys prints a one-time warning `[w-recursi] invalid <object>.<key>: must be …, using default …`. (See releases after 1.0.69: `slots.max` is no longer covered, because an invalid value now rejects.)
  - The setting `slots.staleMs` of `cfg` and of `runJobs` is no longer passed on: it had no effect (a slot whose holder is alive is never taken over). Giving it is harmless. `staleMs` of `slotsStatus()` is unchanged (it only marks a slot as `stale`).

- Releases after 1.0.67: `sleepMs(ms)` (also `protocol.sleepMs`) waits through wsemi `delay` with `useSync: true`. It returns nothing; it used to return the string from `Atomics.wait` (`'timed-out'`). An `ms` that is not a valid number from 0 to 2147483647 now waits the default 10 milliseconds; `NaN` and `Infinity` used to wait forever.
- Releases after 1.0.65: the write-root guard (`writeAllowed`, `assertWriteRoot` and every guarded write) and the `--out` guard of `--mode proposals` / `--mode arms` now **refuse a target whose real location cannot be read**. The typical case is a dangling symbolic link or junction (the link exists, its target does not): a write through it can create the file somewhere else, so it is now rejected even when the link points back inside the allowed folder. Permission errors while reading the location are refused too. With several roots in `RSI_WRITE_ROOT`, only the root that cannot be resolved stops matching; the others are still checked. Earlier releases allowed these targets. `--out` reports `--out 之實際位置無法讀取(懸空連結、無權限等), 無從判定是否在狀態根之 governance 夾內` with exit code 2 and writes nothing. The real location is now resolved by wsemi `isPathInside` with `real: true`: on Windows a path segment of the form `<drive>:…` in the last position (for example `<root>\x:stream`) is rejected as well, and a path that reaches the root through an alias of the same folder is accepted when it is the same folder on disk. To list the dangling links under a write root before upgrading: `node -e "const fs=require('fs'),p=require('path');(function w(d){for(const e of fs.readdirSync(d,{withFileTypes:true})){const f=p.join(d,e.name);if(e.isSymbolicLink()){try{fs.statSync(f)}catch{console.log(f)}}else if(e.isDirectory())w(f)}})(process.argv[1])" <writeRoot>`
- Releases after 1.0.65: the deletion-timing settings (`days`, `reclaimDays`, `staleMs`, `ttlMs`, `heartbeatStaleMs`) and the objects that carry them are read with wsemi `getOptReader`. Error messages are unchanged. Only own properties count now (a value inherited from a prototype is "not given"), a getter that throws is reported as the usual `invalid <name>: …` message instead of its own error, and `-0` is read as `0`. The two internal helpers `strictNumOr` and `strictObjOr` of `src/core/optNum.mjs` (a deep import, not part of the public API) were removed; `readerOf` replaces them.
- Releases after 1.0.63: a **name or id that becomes a folder or file name** under a directory the package writes to and deletes in is now checked before anything is created or removed. `withLock` `opt.name` (also `store.lock(fn, name)` and `protocol.withLock`) must be a single file-name segment (wsemi `isFileName`, basic rules on every platform; `'.'` is still allowed): a string containing `/` or `\` or a lone surrogate, or equal to `..`, now throws `invalid opt.name: must be a valid file name without path separators or ".."` (the value is never repeated). `null` and `undefined` still mean `'tree'`, and the lock folder is `<dir>/.lock_<name>` as before. Earlier releases resolved such a name against `dir`, so the lock folder could land outside `dir` (or be `dir` itself or its parent), and reclaiming an expired lock then **deleted that folder with everything in it**. The same rule applies to node ids where the store writes a node file: `store.putNode` (`node.id`), `store.claimNodes` (`items[i].id`) and `store.updateNode` (`id`, therefore also `rsi.setEvidence`) throw `invalid <name>: …` for an id that is not a single file-name segment, before the state root is touched (earlier releases wrote `<id>.json.gz` outside `tree/nodes`). `putNode` with a missing id now throws before creating any folder. Ids built by `nodeIdOf` are unaffected, and reading (`getNode`, `hasNode`, `fpNode`) is unchanged.
- Releases after 1.0.62: the path settings that decide **where data is written or removed** are now validated strictly. `null` and `undefined` still mean "not given", and non-empty strings without NUL behave as before. Anything else — a number, a boolean, `''`, an array, an object (including a `Buffer` or a `URL`), a string containing NUL — now throws `invalid <name>: must be a non-empty string` (`invalid opt.exclude: must be an array of non-empty strings` for `exclude`) before anything is written or removed (`runJobs` rejects; the value is never repeated). Settings: `runJobs` `tmpDir`, `logDir` and `slots` (`slots` must be a plain object with a `dir`; checked in both modes, even when the job list is empty); `reclaimJobDirs` `logDir` and `exclude` (NUL); `createRsi` `cfg.root`, `cfg.tmpDir` and `cfg.runner.logDir` (thrown at assembly time, before the state root is touched; `checkCfg` reports fatal notes; `runnerOpt()` checks `cfg.runner.logDir` again); `makePaths` `root` and `opt.tmp` (a given `opt` that is not a plain object now throws `invalid opt: must be a readable object`); `withLock` `opt.dir` and `opt.name` (`name: null` now means the default `'tree'`, not a lock folder called `.lock_null`). Earlier releases variously fell back to the default (`tmpDir: ''`, `logDir: ''`), dropped the slot limit (`slots: false`), threw a `TypeError` after having written files, or skipped log archiving and then deleted the job folder.
- Releases after 1.0.62: `clearGenRequest()` now removes "whatever request there is" only when the `opt` argument is omitted, `undefined` or `null`. An object selects what to remove: a `round` and/or a `seen` marker. An object that selects nothing (`{}`, `{ round: undefined }`, `{ seen: null }`) now removes nothing and returns `cleared: false` (it used to remove any request), and an object with a key other than `round` and `seen` (such as `{ Round: 'r076' }`) throws `invalid opt: unknown key (allowed: round, seen)` (it used to remove any request). (See releases after 1.0.70: the message changed.)
- Releases after 1.0.62: an option object (or `cfg` section) that carries a deletion-timing setting, or that selects what gets deleted, must now be a plain object. `null` and `undefined` still mean "not given", and plain objects (prototype `Object.prototype` or `null`) behave as before. Anything else — a number, a string, a boolean (including `0`, `false` and `''`), an array, a function, a class instance, a `Map`, a revoked proxy — used to be read as "not given" (or, for functions and class instances, read for its properties) and now throws `invalid <name>: must be a readable object` before anything is read, written or removed (`runJobs` rejects). Affected: the `opt` of `clearGenRequest()` (`clearGenRequest(rsi, 'r076')`, meant as `{ round: 'r076' }`, used to delete the generation request whatever its round), `runJobs`, `reclaimJobDirs` (which already behaved this way), `withLock`, `store.reclaimStale()`, `markerStale()` and `policyDevCheck()`; `makeStore`'s `claims`; and `cfg.generation` / `cfg.policyDev` where `generationCheck`, `lastRound` / `resumableRound` and `policyDevCheck` read them. `createRsi` now throws at assembly time (`createRsi: invalid cfg.<section>: must be a readable object`) when `cfg.claims`, `cfg.generation`, `cfg.policyDev` or `cfg.runner` is given but is not a plain object, before the state root is touched; `checkCfg` reports these as fatal notes. `withLock(fn, null)` and `markerStale(m, paths, null)`, which used to throw a `TypeError`, now mean the defaults.
- Releases after 1.0.61: the settings that decide **when data is deleted or reclaimed** now reject a value that is given but invalid, instead of falling back to the default. `null` and `undefined` still mean the default, and valid values behave as before. The error is `invalid <name>: must be a <valid | positive | non-negative> number` (the given value is never repeated), and it is thrown before anything is written or removed. The settings and their ranges: `reclaimJobDirs` `days` (non-negative); `runJobs` `reclaimDays` and `cfg.runner.reclaimDays` (any finite number; `0` or negative still means "reclaim nothing"; `runJobs` rejects); `withLock` `staleMs` (positive); `cfg.claims.staleMs` (also `makeStore`'s `claims`) and `store.reclaimStale()`'s `staleMs` (non-negative); `cfg.generation.ttlMs` and `cfg.policyDev.ttlMs` / `policyDevCheck()`'s `ttlMs` (non-negative); `cfg.generation.heartbeatStaleMs` and `markerStale()`'s `heartbeatStaleMs` (positive). `createRsi` now throws at assembly time (`createRsi: invalid cfg.<section>.<key>: …`) for the `cfg` keys above, before the state root is touched, so configurations that earlier releases accepted (for example `claims: { staleMs: -1 }` or `generation: { ttlMs: '' }`) no longer assemble; `checkCfg` reports them as fatal notes.
- Releases after 1.0.59: invalid values of numeric settings now fall back to the default instead of being compared or spread as they are (the delete- and reclaim-timing settings reject such values instead in releases after 1.0.61, and the shared limits `slots.max`, `max` and `cfg.budget.maxGlobalWorkers` do so in releases after 1.0.69, see above). This covers `cfg.budget` and per-call `explore()` overrides, `runJobs` (`workers`, `expandMs`, `slots.max`, `slots.timeoutMs`), `reclaimJobDirs` (`days`), the worker-slot and lock options (`timeoutMs`, `staleMs`, `waitLogMs`, `minWant`, `max`), `cfg.claims.staleMs`, `cfg.frontier.maxRetries`, `cfg.generation` / `cfg.policyDev` / `cfg.turning` / `cfg.arms.defaults` / `cfg.dream` options and `accept()`'s `margin` / `floor`. Notable differences: `reclaimJobDirs` with `days` of `'abc'`, `NaN`, `''`, `null` or `-1` used to delete job folders that had just been written and now keeps them (default 7 days); `Infinity` used to mean "wait forever" for `slots.timeoutMs`, `acquireSlots`'s `timeoutMs` and `withLock`'s `timeoutMs` and now falls back to the default (3600000, 3600000 and 120000 ms); `withLock` with `staleMs` of `0`, `null` or a negative number used to take over a live holder's lock and now uses 300000; a negative `cfg.turning.minGain` (formerly accepted, so that declining steps counted as productive) now uses 0.05; pid strings such as `'0x10'` are no longer accepted from owner files.
- Releases after 1.0.59: write and delete targets are validated strictly and throw before anything is written or removed: `runJobs` (spawn mode) `tag` must name a folder inside the jobs folder (`''` and `'..'` used to make `commit()` delete the whole jobs or tmp folder), and `reclaimJobDirs` throws when `opt` is not a plain object, when `opt.logDir` is given but is not a non-empty string, or when `opt.exclude` is given but is not an array of non-empty strings. In particular `logDir: ''` used to mean "no log archiving" and now throws (`null` or omitting it still means no archiving).
- Numeric and time-limit options now follow one rule: a value is used only if it is a valid number (a finite number or a decimal numeric string such as `'5'`, `' 1e3 '`; not `''`, booleans, `null`, `Infinity`, `'0x10'`, arrays, wrapper objects or BigInt), and the converted number is what is used. Where the earlier releases coerced with `Number()`, the following inputs behave differently (other valid numbers behave as before):
  - CLI option type `int` (every `parseCli` caller, including `src/cli.mjs` and `src/core/slots.mjs`): a decimal integer outside the safe range (absolute value above 9007199254740991, for example `99999999999999999999`) is now rejected with exit code 2; it used to be accepted as a rounded number. CLI option type `num`: `0x10`, `0b11`, `0o7` and strings that underflow to zero (`1e-400`) are now rejected; they used to be accepted.
  - `auto({ deadlineAt })`: a `deadlineAt` that is not a valid number (`''`, whitespace, `true` / `false`, `'0x10'`, an array, a wrapper object, BigInt) now throws before the exploration starts (nothing is created). Earlier releases converted it with `Number()`: `''` and `false` became 0, `true` became 1, so the deadline was treated as long past and the dream stage was skipped. The error message no longer repeats the given value. Numeric strings, `0` and negative numbers are still valid and still mean a deadline in the past. `undefined` and `null` still mean "no deadline". A valid number outside the range that `Date` can represent (for example `-1e20`) used to make the round throw a `RangeError` after the exploration, when the dream stage was skipped; it is now skipped like any other past deadline, with `dreamSkip.deadlineAt` set to `null`.
  - `cfg.generation.heartbeatMs` (and the `ms` option of `startHeartbeat`): a value that is not a positive number up to 2147483647 now falls back to the default (60000). Earlier releases passed `Infinity` or a value above 2147483647 to `setInterval`, which makes Node fire the timer every millisecond, and clamped negative numbers, `true` and `'0x10'` to 1000. Valid values (still raised to at least 1000) are unchanged.
  - `cfg.runner.reclaimDays` (and the `reclaimDays` option of `runJobs`): a value that is not a valid number now means the default of 7 days (superseded after 1.0.61: a given but invalid value is rejected, see the first entry). Earlier releases read `true` as 1 day (job folders were reclaimed early) and `null`, `''` and `'abc'` as "reclaim nothing". `0` and negative numbers still mean "reclaim nothing".
  - `cfg.dream.minIntervalMs`: a value that is not a valid number now means 0 (dream every round). Earlier releases read `Infinity` as "never dream again after the first dream" and `true` as 1 millisecond.
  - `writeFileAtomic` option `retryMs`: a non-negative decimal numeric string (for example `'0'`) is now used as the number; it used to be ignored in favour of the default.
- Process liveness (`pidAlive`, used by the lock, the worker slots, claim reclaiming, the runner's in-progress markers and the generation marker) now follows wsemi `isPidAlive`: any probe error other than "no such process" counts as alive (earlier releases counted only `EPERM` as alive); a pid that is not an integer from 1 to 2147483647, or a decimal numeric string of one, returns `false` without probing (earlier releases still probed negative numbers, hexadecimal strings, arrays and wrapper objects). Real pids behave as before.
- CLI `--mode proposals --out <file>`: a path inside the `governance` folder of the state root whose first segment below that folder starts with `..` (for example `governance/..notes.md` or `governance/..tmp/x.md`) is now rejected like any other path inside the folder (exit code 2, nothing written). This applies to the path as written and to the path resolved through links. Earlier releases treated such a name as being outside the folder and went on to write the file.
- CLI `--mode arms --out <file>`: a path that is the `governance` folder of the state root, or anything inside it (as written or resolved through links), is now rejected with exit code 2 and the same message as for `--mode proposals --out`. Nothing is done: the menu is not printed, no file is written and the state root is not initialized. Earlier releases wrote the arm menu to such a path, which could overwrite the proposal ledger or the catalog extension file.
- Write-root guard (environment variable `RSI_WRITE_ROOT`; `writeAllowed`, `assertWriteRoot` and every guarded write): the following targets are now rejected (`writeAllowed` returns `false`, guarded writes throw `ERSI_WRITE_ROOT`) although earlier releases accepted them: an allowed root that is a filesystem root, when the target is that root itself; a path containing a NUL character; on Windows, a path in which a segment below the allowed root is `<drive>:` and more segments follow it (for example `<root>\<drive>:\file`); and, on Windows, any target below an allowed root that resolves to the bare device prefix `\\.\`. Targets inside an allowed root whose names start with `..` stay accepted.

## Documentation
To view documentation or get support, visit [docs](https://yuda-lyu.github.io/w-recursi/global.html).
