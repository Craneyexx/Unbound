# 未完（Unbound）精雕重构开工总文档（一阶段一窗口）

> 本文件是 `d:\ai项目\Unbound` 进入**分阶段精雕打磨期**的唯一开工与交接基准。
> 任何新窗口的「猫娘小氢」在动手改代码前，必须先完整阅读：
> 1. [AGENTS.md](../AGENTS.md)（最高工程铁律）
> 2. [docs/PRODUCT_CHARTER.md](./PRODUCT_CHARTER.md)（产品宪章）
> 3. **本文件**（当前基线、痛点诊断、四阶段精雕清单与验收门禁）

---

## 一、核心协作纪律（必须刻在脑子里）

1. **绝不赶进度，一次只做当前指定的一个阶段**：宁可花时间把一个页面、一条交互、一张视觉稿打磨到主人打开浏览器眼前一亮，也绝不再用 10 分钟糊一叠 `<input>` 表单凑“功能清单”。
2. **先读 `YueJing` 真精华，再写 `Unbound` 干净模块**：`d:\ai项目\YueJing`（Build 85）是成熟参考库，**严禁修改、删除或写入 `YueJing` 内任何文件**；每阶段开工前只读对应参考文件，吸收其真实交互、数据结构与视觉气质，用纯 TypeScript + React 干净重构。
3. **视觉与双端（Android 12 + iOS 16.6+）设计红线**：
   - 严禁使用 CSS `color-mix()`（会导致 Android 12 WebView 91 透明度坍塌成全透明）；
   - **iOS 16.6+ / iPhone 13 WKWebView 专项硬约束（每阶段必查）**：
     - 全站所有页头、悬浮岛、底部工作表、剧场输入栏、全屏灯箱必须严格适配刘海与底部横条 `env(safe-area-inset-top / bottom / left / right)`，禁止使用 `100dvh` 替代已稳固的 `position: fixed; inset: 0;`；
     - 移动端文本输入框与 `<textarea>` 字体统一 **`>= 16px`**（或确保 iOS WKWebView 聚焦不触发页面自动缩放）；
     - 浮层/菜单外部关闭统一用 `pointerdown` 而非仅靠 `click`，兼容 iOS 触控；
     - 导出功能（JSON / Markdown / 图片 / ZIP）除 `<a download>` 外，在 iOS WKWebView 场景下须保证可稳定导出或提供一键复制/原生落盘路径，避免点完无反应；
     - iOS 原生插件 `native-plugins/unbound-bridge/ios/` 与 `ios/App/App/Info.plist`（ATS 局域网明文 HTTP、Keychain、SQLite、Filesystem）随双端同步核验，严禁破坏 iOS 编译兼容。
   - 严禁“双顶栏叠罗汉”“同一本书出现两次”“开发调试按钮（如演示流/自检）暴露在主舞台”“满屏同质化灰框表单”；
   - 桌面宽屏（1280×800）与手机窄屏（390×844 / Android 12 模拟器 / iPhone 13 390×844 逻辑尺寸）都要舒服、有留白、有层次、无遮挡。
4. **工程与安全红线**：
   - `src/core/` 保持 100% 纯 TypeScript（严禁 import React / DOM / Capacitor）；
   - 严禁私自添加人为业务截断上限或过严白名单（酒馆格式未知字段原样透传，仅剥离凭据）；
   - API Key 仅存原生 Keychain/KeyStore，绝不进 `localStorage` 或明文导出；第三方 HTML 卡片强制 `sandbox="allow-scripts"` 无 `allow-same-origin`。
5. **诚实四层验证与「视觉自查」门禁**：
   - 每阶段收尾必须跑通：`typecheck` → `Vitest` → `Vite build` → `Playwright` → `build:android:local` → `test:android:emu`（真原生 Android 12 模拟器回归）；
   - **必须亲眼 `read_file` 审查本阶段在桌面 + 手机/安卓模拟器下的真实截图**，自己先挑刺改到真正顺眼，再拉起 `npm run dev`（`http://127.0.0.1:5173/`）请主人验收；
   - **严禁把模拟器通过或出包成功说成真机通过**；**严禁未经主人同意自动 `git push` 触发云端构建**。

---

## 二、当前项目真实基线盘点（截至 2026-12-23）

### 2.1 已经打牢、可以放心复用的底座
- **原生与双端管线**：
  - 应用标识 `app.unbound.story`（与 `dev.yuejing.app` 彻底隔离）；
  - 自研插件 `native-plugins/unbound-bridge/`（Swift `URLSession.bytes` + Android 原生流式 SSE + Keychain/KeyStore 密钥库）；
  - 本地存储抽象：`src/adapters/capacitor/`（SQLite + Filesystem）与 `src/adapters/web/`（IndexedDB + `/__dev_proxy` 透传代理）；
  - Android 12 硬件加速模拟器 `unbound_api31`（WebView `91.0.4472.114`）已配齐，一条命令 `npm run test:android:emu` 即可真原生验证 + 截图采样；
  - GitHub Actions [.github/workflows/ci-build.yml](../.github/workflows/ci-build.yml) 已实测跑通 Android APK 与 `macos-26` iOS 未签名 `Unbound-unsigned.ipa`（`publish-release` 的 `--repo` 已在本地修复，待后续发布时一并推送）。
- **已验证通过的领域内核与测试护栏**：
  - `src/core/` 已具备完整可运行骨架：AI 协议/SSE/多路线降级、TXT 解析与多编码、书签/书内搜索/自定义字体/自动阅读/听书分句/阅读时长账本、酒馆预设/角色卡/世界书/正则与追踪/快捷回复/JSONL、防剧透原著双跳召回、分支连续记忆与预览补记、分支树对比、角色档案与防 OOC 外貌锁、单次合并命运骰子、零 OOC 导演生图、开放 JSON/ZIP 与阅境开放包互通、参考资料库/前情提要/原著蒸馏、脱敏请求日志；
  - 阶段 1 验收基线为**Vitest 14 文件 / 52 用例**、**Playwright 13/13**、**Android 12 模拟器真原生 11/11**。
  - 阶段 2 工程验证已通过 **Vitest 19 文件 / 115 用例**、**Chromium 35/35**、**Android 12 模拟器真原生 14/14**，另有 **WebKit 22/22**。
  - 阶段 3 工程验证已通过 **Vitest 24 文件 / 214 用例**、**Chromium 69/69**、**Android 12 模拟器真原生 18/18**。同版补跑 WebKit 工坊 33/33、剧场 23/23。阶段 2、3 的主人验收单独保留。
  - 阶段 4 工程验证已通过 **Vitest 28 文件 / 293 用例**、**Chromium 77/77**、**WebKit 阶段 4 回归 8/8**、**Android 12 模拟器真原生 21/21** 及 **`npm run cap:sync:ios`** 同步校验。阶段 2～4 待主人统一验收后决定是否提交打 `v0.4.0` tag。
- **Git 工作区状态说明**：
  - `HEAD` 为 `a223f75`（`v0.3.0`）。当前工作区保留阶段 1 至 3 的本地未提交改动。新窗口开工前先核对 `git status`，按需在本地做好阶段基线，不要未经要求推送远端。

### 2.2 必须诚实面对、将在 4 个阶段逐一彻底解决的痛点
1. **全局与藏书阁**：顶栏 `未完` 与正文大图标 `藏书阁` 叠罗汉；「最近品读」与下方列表把同一本书展示两遍；列表项文字换行拥挤、「阅读」「移除」裸摆在每行右侧；宽屏桌面下缺乏精心编排的网格与留白。
2. **阅读器**：缺少独立于 App 主题的**专属阅读主题**（`素纸 / 羊皮 / 松绿 / 墨夜`）与**实时排版预览卡**（字号/行距/段距/页边距所见即所得）；TXT 编码切换被勉强塞在「字体」页签内；底部工具面板层次与交互还不够细腻。
3. **剧场舞台**（阶段 2 已处理，以下为开工前问题）：每幕上方排满 6 个带框小按钮（`朗读/生图/重生成/分叉/编辑/删除`），严重打断文学阅读感；测试用的 `演示流` 按钮占着主舞台顶栏；剧场抽屉内部十几个表单卡片纵向无尽堆叠；角色档案与导演摄影棚缺少独立精致的工作表体验；缺少可选 AI 行动建议。
4. **酒馆工坊**（阶段 3 已处理，以下为开工前问题）。角色卡、预设、快捷回复、世界书、正则、全局变量挤在同一长页。世界书缺少次关键词、选择逻辑、位置与深度编辑、实时触发试扫。正则缺少作用域、深度与显示、提示词路径配置。资料库藏在剧场抽屉里，无法导入 `.txt / .md`。角色卡缺少完整详情和编辑体验。
5. **设置与进阶能力**：设置页把外观、模型、归档与开发自检混成一页长表单；外接 Embedding 向量端点尚未接入模型配置与实际召回链路；大书极限性能与自动人物/摘要辅助能力还待做实。

---

## 三、四阶段「一阶段一窗口」精雕路线图

> **执行原则**：每完成一个阶段，必须在本文对应阶段勾选状态，拉起本地预览并请主人亲自体验确认；**未获主人确认前，绝不擅自进入下一阶段**。

---

### 阶段 1｜全局视觉架构重塑 + 藏书阁（书架）+ 沉浸阅读器
**状态**：`[x] 已验收通过（2026-12-22）` — 已完成三轮视觉精雕，Vitest 14/52、Playwright 13/13、Android 12 模拟器 11/11 全绿。

#### 必读 `YueJing` 只读参考（开工前先精读）
- `D:\ai项目\YueJing\App\AppVisualStyle.swift`（三色典藏体系与字阶）
- `D:\ai项目\YueJing\App\YuePaper.swift` & `YueJingAmbientCanvas.swift`（纸面质感与星轨氛围）
- `D:\ai项目\YueJing\App\Library\LibraryShelfContent.swift`、`LibraryBookRow.swift`、`LibraryBookCoverView.swift`、`LibraryHeaderView.swift`
- `D:\ai项目\YueJing\App\Reading\ReaderSettingsView.swift`、`ReaderTypographyPreview.swift`、`ReaderFloatingToolsView.swift`、`ReaderVisualStyle.swift`

#### 精雕改造目标
1. **全局视觉与布局骨架重构**：
   - 消除重复顶栏与双图标叠罗汉：桌面宽屏可采用优雅的左侧轻导航栏或极简统一顶栏 + 居中文学画布；手机窄屏保持底部固定图标 Dock + 极简顶栏，无任何重复标题；
   - 精修三色典藏主题（`柔雾·缃叶冷玉`、`清朗·天青琉璃`、`墨夜·玄漆鎏金`）的对比度、字重层级、呼吸感留白与按压微反馈，确保**暗色与浅色都同样耐看**；
   - 顺手修掉 Android WebView 抽屉 `scrollIntoView` 导致顶栏微移的细节（`overflow: clip` 或滚动隔离）。
2. **藏书阁（书架）深度精修**：
   - 单一干净页头（书名/藏书量 + 阅读时长胶囊 + 导入书籍主按钮，不再出现重复大图标）；
   - **去重展示**：如果顶部展示「最近在读」焦点卡（仅在书籍数 ≥ 2 且用户未在搜索时显示，或直接用精致的「在读高亮行」不重复列出同一本书）；
   - 书籍卡片重设计：大器舒展的 3D 封面（真实 EPUB 封面提取 + 精装中式书封回退）、单行/双行清晰元信息（不再把字节数断成两行）、**整卡点击直接进入阅读**，把「从此处入戏 / 书籍详情 / 移除」优雅收纳进右侧 `⋯` 轻菜单（保留现有测试所需语义或同步更新回归测试）；
   - 精致的 `书列 / 书墙` 双视图、搜索与排序栏、以及可展开的**阅读时长账本面板**（今日时长、累计时长、连续天数、单书阅读时长）。
3. **沉浸阅读器深度精修**：
   - **阅读主题与 App 外观彻底独立**（`素纸 / 羊皮 / 松绿 / 墨夜` 四套专属护眼阅读底色，离开阅读器即恢复 App 主题）；
   - **独立「排版」底部工作表（含实时排版预览卡）**：所见即所得微调字号、行距、段距、左右页边距、首行缩进（TXT）与一键恢复默认；
   - **独立清晰的阅读工具入口**：目录 / 书签 / 全书搜索（TXT + EPUB 跨未加载章节）/ 排版与本地字体 / TXT 编码独立切换面板（不再塞在字体页签里）/ 平滑自动阅读胶囊 / 系统听书胶囊；
   - 核验 EPUB 作者 CSS 原样保留（居中/右对齐/缩进/插图）与连续长卷/拖拽翻页丝滑手感。

#### 阶段 1 验收门禁
- `typecheck` + `Vitest` + `Vite build` + `Playwright` + `build:android:local` + `test:android:emu` 全绿；
- 亲眼审查 **桌面宽屏（1280×800）+ 手机（390×844）+ Android 12 模拟器** 在「柔雾」与「墨夜」下的藏书阁与阅读器（含排版面板/阅读主题切换）真实截图；
- 拉起 `http://127.0.0.1:5173/` 请主人验收通过。

---

### 阶段 2｜文学剧场舞台 + 人物工作室 + 电影导演摄影棚
**状态**：`[x] 四项功能、精修与工程验证已完成（2026-12-22）`　`[ ] 待主人本地浏览器验收`

#### 必读 `YueJing` 只读参考
- `D:\ai项目\YueJing\App\Story\StorySessionTheaterView.swift`、`StoryTheaterMessageTools.swift`、`StoryTheaterFloatingHub.swift`
- `D:\ai项目\YueJing\App\Story\StoryVisualStyle.swift`、`StoryAtmosphereCanvas.swift`、`StoryHandDeckPresentation.swift`
- `D:\ai项目\YueJing\App\Story\StoryPersonDossierEditor.swift`、`StoryCastManagerView.swift`、`StoryCastRelationshipEditor.swift`
- `D:\ai项目\YueJing\App\Story\StoryCinemaStudioViews.swift`、`StoryCinemaRetakeSheet.swift`、`StoryPortraitStudioSheet.swift`
- `D:\ai项目\YueJing\App\Story\StoryRecapTimelineSheet.swift`

#### 精雕改造目标
1. [x] **净化文学剧场舞台（把 90% 画面还给故事正文）**：
   - 彻底移除主顶栏的 `演示流` 测试按钮（移入设置→诊断工具）；
   - 顶栏收束为：会话标题（点击切换存档/分支树）+ 命运/模式轻徽章 + `手牌` + `舞台菜单`；
   - 每幕操作降噪：不再每幕上方摆 6 个方框按钮！正文干净展示（支持对话引号视觉分层、题材氛围色板、3 档疏密），仅在幕尾提供克制的轻图标栏（`重生成 / Swipes 切换 / 导演生图 / ⋯ 更多（朗读/分叉/编辑/删除）`）；
   - 底部输入区升级：极简优雅的多人群聊「接戏主讲」条、精致可折叠行动建议区（支持**本地规则 + 可选 AI 生成情境建议**双模式，仍严守草稿保护铁律）、零跳屏单滚动源与回看保护。
2. [x] **重做剧场控制台与独立模态工作表**：
   - 拆分原来堆满 12 个输入框的抽屉，改为清晰的入口卡片 + 独立子面板：
     - **分支树与对比工作表**（可视化谱系树 + 父子事实 diff）；
     - **本局记忆账本与无损补记工作表**（现状事实、原文证据、本地恢复、透明预览后确认补记）；
     - **前情提要时间轴工作表**（支持一键复制 Markdown 与可选模型润色摘要）；
     - **完整请求报文日志工作表**（脱敏报文、Token 估算、世界书/召回/资料库命中明细，一键复制）。
3. [x] **人物档案完整工作室 & 暗夜鎏金扇面手牌**：
   - 完整编辑器支持：角色名、身份标签、在场/离场/未知状态、性格与说话口吻、立场目标、已揭晓知情边界、外貌分项（发型/眼眸/身形/特征/当前穿搭 + 独立防 OOC 锁）、人物关系网增删改；
   - 扇面手牌浮层支持流畅切换牌面、大定妆照展示、关系标签、一键点名接戏与直达定妆照拍摄。
4. [x] **零 OOC 电影导演摄影棚**：
   - 独立导演设置与本机画廊工作表：画幅/景别/原文范围（片段/整幕/高光时刻）、画面质感偏好、**可复用的场景地点库（保存/切换/删除常用场景锚点）**；
   - 同幕多变体画廊切换、无损重拍（Retake，可写重拍微调意见）、角色定妆照工作室、高清灯箱预览与导出单图。

#### 阶段 2 验收门禁
- 同阶段 1 全链路自动化 + 桌面/手机（390×844 iPhone 13 逻辑尺寸）/Android 12 模拟器真截图审查（重点审查舞台阅读质感、手牌、导演画廊、记忆补记工作表，以及 iOS 输入框 `>= 16px` 防缩放、`env(safe-area-inset-bottom)` 与 `pointerdown` 浮层兼容）+ 主人本地浏览器验收通过。

- [x] `typecheck`、Vitest（19 文件 / 115 项）、生产构建、Chromium（35/35）全过。补充的 Windows Playwright WebKit 阶段 2 回归 22/22。分层和样式检查通过。
- [x] 1280×800 桌面、390×844 手机、Android 12 模拟器的柔雾和墨夜截图已逐项复核。首轮 176 张，精修终版 184 张。已修复补记按钮挤出屏幕、手牌透影与横溢、竖版定妆图越界、回看时主讲栏被挤、工作表入场重影等问题。
- [x] 本机 Debug 和未签名 Release APK 已核验。Android 12 API 31、WebView 91 原生回归 14/14，安装哈希与 Debug 相符，日志检查未见致命报错。实测、故障复盘和终审步骤见 [阶段 2 台账](./DECISIONS.md#阶段-2-精雕重构实测台账2026-12-22)。
- [ ] 待主人在[本地预览](http://127.0.0.1:5173/)验收。可另开[独立试读](http://127.0.0.1:52732/)或[截图对照册](http://127.0.0.1:5173/artifacts/stage2/index.html)。这些是本机审阅工具。OPPO A72 5G、iPhone 13 和真实模型渠道尚未实测。阶段 3 按主人单独指令开展，阶段 2 的人工验收仍保留。

---

### 阶段 3｜专业级酒馆工坊工作台（SillyTavern 生态全深度）
**状态**　`[x] 六项功能、两轮精修与工程验证已完成（2026-12-23）`　`[ ] 待主人本地浏览器验收`

#### 必读 `YueJing` 只读参考
- `D:\ai项目\YueJing\App\Story\StoryTavernWorkshopView.swift`、`StoryPresetWorkshopView.swift`、`StoryPresetOrderEditor.swift`
- `D:\ai项目\YueJing\App\Story\StoryCharacterCardPreview.swift`、`StoryCharacterCardPackView.swift`
- `D:\ai项目\YueJing\App\Story\StoryWorldBookManagerSheet.swift`、`StoryWorldBookTriggerForm.swift`、`StoryWorldBookScanPanel.swift`
- `D:\ai项目\YueJing\App\Story\StoryRegexTraceView.swift`、`StoryDataBankView.swift`、`StoryQuickReplySetsView.swift`

#### 精雕改造目标
1. [x] **工作台顶部分段导航（告别一页长滚）**：
   - 清晰拆分为 6 个专精页签：`角色卡` / `预设` / `世界书` / `正则` / `快捷回复` / `资料库`（外加全局变量收纳入口），每个页签有独立搜索、导入/新建/导出与空态引导。
2. [x] **角色卡画廊与详情编辑器**：
   - 精美的角色卡网格（大头像 + V1/V2/V3 徽章 + 内嵌世界书/正则数）；
   - 点击打开详情页：完整查看/编辑描述、性格、场景、对话示例、**多开场白逐条预览并任选其一开局**、查看内嵌世界书与内嵌正则、导出 V2 JSON。
3. [x] **预设编排工作室**：
   - 清晰展示主系统提示、槽位（`worldInfoBefore` / `charDescription` / `chatHistory` 等）、自定义条目；
   - 支持上移/下移排序、开关、新建自定义提示词条、编辑角色（system/user/assistant）与正文、完整采样参数（Temperature / Top-P / Top-K / Presence / Frequency / Max Tokens）以及预设导出。
4. [x] **世界书全功能编辑器 & 触发扫描测试台**：
   - 每条支持完整编辑：标题备注、主关键词、次关键词、选择逻辑（`AND_ANY / NOT_ALL / NOT_ANY / AND_ALL`）、蓝灯常驻/绿灯关键词切换、插入位置（角色前/后、作者注前/后、指定深度 `at_depth`）、插入深度、优先级 `order`、大小写/整词开关；
   - **实时扫描触发测试器**：输入几句模拟对话，立刻高亮显示哪些条目被哪个关键词激活、最终注入顺序与文本；
   - 保留防剧透「原著蒸馏世界书」向导（支持选已导入的书、按当前已读水位一键生成并可继续微调）。
5. [x] **正则全功能编辑器 & 逐条追踪调试器**：
   - 支持完整编辑：规则名、查找正则、替换内容、剔除词（`trimStrings`）、作用域（用户输入/AI 输出/世界书/思考过程）、仅显示（`markdownOnly`）/ 仅提示词（`promptOnly`）、深度区间（`minDepth / maxDepth`）；
   - 配套实时逐条命中追踪面板（显示命中/未命中/跳过原因与每步 diff）。
6. [x] **独立参考资料库（DataBank）**：
   - 支持直接导入本地 `.txt / .md` 文档或新建笔记，支持全局/按会话作用域、标签管理、启用开关，以及实时关键词召回片段预览。

#### 阶段 3 验收门禁
- 同前全链路自动化（补齐世界书全属性编辑、扫描测试、正则完整配置、资料库文件导入的单测 + E2E + Android 12 回归）+ 真截图视觉审查 + 主人本地浏览器验收通过。

- [x] 类型、Vitest（24 文件、214/214）、生产构建、全量 Chromium（69/69）和分层、样式、沙盒检查通过。另跑 Windows Playwright WebKit，阶段 3 为 33/33，阶段 2 为 23/23。
- [x] 柔雾和墨夜各在 1280×800、390×844 和 Android 12 模拟器实拍。首轮 210 张、终版 222 张已目审。另测清朗窄屏、横屏和键盘压缩。修正工作表跳位、排序错列、试扫反馈被挤出首屏、正则双栏拥挤、头像加载时点按丢失等问题。
- [x] Android 12 API 31、WebView 91 原生回归 18/18，含重载后一次原生 SSE 请求、74 张工坊实拍、2.7 MB 开场白往返。未捕获异常 0，logcat 未见致命报错。已检查 Debug 与未签名 Release，两包内容与生产构建对应，模拟器安装哈希与 Debug 一致。详见[阶段 3 台账](./DECISIONS.md#阶段-3-工坊实测台账2026-12-23)。
- [ ] 待主人在[本地预览](http://127.0.0.1:5173/)或[独立工坊试用库](http://127.0.0.1:52734/)验收，可用[工坊实拍对照册](http://127.0.0.1:5173/artifacts/stage3/index.html)核对两轮变化。OPPO A72 5G、iPhone 13 和真实模型渠道尚未实测。本轮仅本地交付，阶段 4 未开工。

---

### 阶段 4｜设置中心重构 + 进阶自动化引擎 + 大书压测与双端发布准备
**状态**：`[x] 功能、iOS 16.6+ 专项体检、二轮冷眼精修与工程验证已完成（2026-12-23）`　`[ ] 待主人本地浏览器验收及拍板 v0.4.0 发包`

#### 必读 `YueJing` 只读参考
- `D:\ai项目\YueJing\App\Story\StoryConfigCenterView.swift`、`StoryModelConfigSheet.swift`、`StoryEmbeddingModelCard.swift`
- `D:\ai项目\YueJing\App\Story\StoryAutomaticAssistance.swift`、`StoryTaskScheduler.swift`
- `D:\ai项目\YueJing\App\Diagnostics\ReaderDiagnosticsView.swift`

#### 精雕改造目标
1. [x] **设置中心清爽分组重构**：
   - 分区清晰、克制留白：`外观与主题`（三色典藏卡、强调色、字号圆角、自定义 CSS、酒馆主题导入导出）/ `模型路线管理`（多路线优先级排序、主备自动降级、局域网明文 HTTP 精确端点确认、独立生图路线绑定、独立 Embedding 向量路线配置与单独授权）/ `开放归档与阅境互通`（JSON/ZIP 零密钥导出与导入、同名冲突确认、`yuejing.production.v1` 导入）/ `高级与诊断`（独立二级分区与卡片层次：存储/密钥库自检、离线流式演示工具、版本与折叠式 AltStore 安装指南）。
2. [x] **进阶 AI 辅助闭环（全部可独立开关、故障隔离、零静默扣费）**：
   - 将 **Embedding 向量路线** 真正接入原著召回与资料库检索（配置并单独授权后优先向量语义排序，未配置或出错自动无感回落离线双跳召回，重生成与纯酒馆自动旁路，不共享正文密钥）；
   - 可选**剧情出场人物自动提取建议**（纯本地零请求提取，在人物工作室给出待确认的新人物/外貌变化草稿卡片，由用户一键采纳，绝不静默篡改锁定外貌）；
   - 可选**AI 前情提要润色**（显式点击触发并在预览确认后单次发送，不自动后台偷跑费用）。
3. [x] **iOS 16.6+ 专项体检 + 大书极限压测与双端发布就绪**：
   - **iOS 原生专项核查**：逐行审计并加固 `native-plugins/unbound-bridge/ios/Sources/UnboundBridgePlugin/UnboundBridgePlugin.swift`（修复 `URLSessionConfiguration.ephemeral` 默认 60s 请求超时截断至 600s/3600s、`deinit` 释放、`exportCopy` 文件名校验与 iPad Popover 锚点、Keychain 隔离与 UTF-8 防撕裂）、`ios/App/App/Info.plist`（补齐 `zh_CN`/`en` 本地化、保留 ATS 局域网明文 HTTP 与文件声明）、`capacitor.config.ts`（`ios.contentInset: 'never'` 消除与 `viewport-fit=cover` 冲突）、全站 4 处遗漏 `env(safe-area-inset-*)` 补齐，并实跑 `npm run cap:sync:ios` 同步 3 个原生插件通过；
   - 在 Chromium、WebKit 与 Android 12 模拟器三端跑通大体积 192 章 TXT（883,205 汉字 / 2.97 MB）与 144 章带图 EPUB（662,405 汉字 / 144 张 SVG / 2.83 MB）冷开、219–236 屏连续长滚、重启章内位置 `0.38` 精确恢复、切换编码、全书搜索无上限分批展开、原书物理文件 SHA-256 零篡改，以及 EPUB 连续/分页双模式被动安全隔离（彻底阻断作者 `<script>`）；
   - [ ] 全部 4 阶段获主人最终验收后，由主人拍板提交并打 `v0.4.0` tag 推送 GitHub Actions，在 `macos-26` 上实际产出最新双端 APK + iOS 未签名 `Unbound-unsigned.ipa` + AltStore/SideStore 源更新，进入 OPPO A72 5G 与 iPhone 13 真机验收。

#### 阶段 4 验收门禁
- [x] `npm run typecheck`、Vitest（28 文件 / 293/293）、`npm run cap:sync:ios`、全量 Chromium（77/77）、阶段 4 WebKit（8/8）、静态红线审计（`CSS_VIOLATIONS=0`、`CORE_VIOLATIONS=0`）全绿。
- [x] 已完成二轮冷眼视觉精修与独立只读全项目（阶段 1～4）边界终审，桌面 1280×800、手机 390×844 与 Android 12 模拟器柔雾/墨夜终版截图均已逐张目审通过。
- [x] Android 12 模拟器（API 31 / WebView `91.0.4472.114`）真原生回归 **21/21 全绿**（含 Case 18 大 TXT、Case 19 大 EPUB、Case 20 阶段 4 原生向量与人物建议、Case 21 零未捕获异常），`logcat` 零致命报错。Debug 与未签名 Release APK 已本地产出并核验哈希。详见 [阶段 4 台账](./DECISIONS.md#阶段-4-精雕重构ios-166-专项体检与全项目终审台账2026-12-23)。
- [ ] 待主人在 [本地预览](http://127.0.0.1:5173/) 统一验收阶段 2～4。OPPO A72 5G、iPhone 13（iOS 16.6.1）真机实测与云端 `macos-26` IPA 出包尚未执行，本地改动未自动推送。

---

## 四、常用本地验证命令速查

```powershell
# 启动 Windows 本地热重载预览（http://127.0.0.1:5173/）
npm run dev

# 完整本地验证
npm run typecheck
npm run test:unit
npm run build
npm run test:e2e

# 本地构建 Android Debug + Release APK
npm run build:android:local

# Android 12 模拟器真原生 E2E + 截图采样
npm run test:android:emu
```

---

## 五、小氢下士「自我精雕审阅」强制闭环（每阶段必做）

为了彻底杜绝“跑通测试就交差、功能做成浅壳子、UI 凑合能看”，每个阶段必须严格执行以下 **4 条自我打磨机制**：

1. **小切分、小回头（Micro-Slice Review）**：
   - 把当前阶段拆成 2～3 个清晰子切片（如阶段 1 拆为 `1A 全局骨架与三色典藏 → 1B 藏书阁 → 1C 沉浸阅读器`）。
   - 每做完一个子切片，停下来问自己三个问题：**① 这块比 `YueJing` 差在哪里？② 有没有退化成「表单堆砌 / 重复控件 / 浅壳子」？③ 手机 390px 和桌面 1280px 是否都像一款值得收藏的正式 App？**
2. **一票否决清单（命中任意一条禁止交差）**：
   - 出现双顶栏 / 重复大图标 / 同内容重复展示两遍；
   - 把删除/移除或开发调试按钮（如 `演示流` / 自检）赤裸裸摆在主阅读或主舞台上；
   - 长页面堆满外观一模一样的灰框表单却没有信息层级与呼吸留白；
   - 浅色好看但「墨夜」深色对比度糊掉，或按钮/弹层出现白块刺眼；
   - 任何核心功能做成“只有文本框能存、不能真实联动/预览/导入导出”的浅实现；
   - 桌面宽屏被压成一条细窄手机条，或手机窄屏 390px 发生按钮折断/横向溢出。
3. **强制「第二轮回头打磨（Polish Pass）」**：
   - 第一轮功能与基础测试全绿后，**严禁立刻汇报完工**！
   - 必须启动一轮**冷眼审阅**：亲自用 Playwright / Android 12 模拟器拍下本阶段所有核心界面在**桌面 1280×800 + 手机 390×844 + 安卓 12 模拟器**下的**浅色（柔雾）+ 深色（墨夜）**真实截图，并用 `read_file` 逐张放大审视；
   - 强制给自己挑出 **至少 3 处真实可改进的视觉/交互/体验瑕疵**，真实改代码落地，再重跑全量测试并重新截图复核，直到自己挑不出硬伤为止！
4. **独立冷眼复核与无缝交棒**：
   - 改动较大的阶段，可调用只读 `research` 子代理对本阶段改动做一次独立冷眼代码与边界审计（核查 `src/core/` 纯净度、零 `color-mix()`、零人为上限、旧功能零退化）；
   - 本阶段通过主人验收后，更新本文件对应阶段勾选状态与 [DECISIONS.md](./DECISIONS.md) 实测台账，并直接生成下一阶段的交接提示词。

