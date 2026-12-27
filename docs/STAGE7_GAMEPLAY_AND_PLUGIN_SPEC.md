# Stage 7 总规格书：全量玩法对齐 `YueJing` + 全预设与三大插件生态运行时

本文件是 `d:\ai项目\Unbound` 阶段七（Stage 7）的总设计宪章与跨窗口交接清单。
**开工铁律**：所有 Stage 7 新窗口开工前必须先读 [AGENTS.md](../AGENTS.md) 与本文件，再只读查阅本文件列出的 `d:\ai项目\YueJing` 对应源码参考，**严禁修改、删除或写入 `d:\ai项目\YueJing` 内任何文件**。

---

## 一、全局核心准则（主人已拍板，Stage 7 全部切片严格执行）

1. **零能力倒退底线**：凡在 `YueJing` 中已跑通的玩法、预设与插件能力，在 `Unbound` 中必须 **100% 对齐甚至更顺畅、动画交互更惊艳**，绝不缩水。
2. **盲盒 Roll 规则**：特质与随身物盲盒坚持 **「抽一次给一个」**（不做三选一），配合 `0.5～0.65s` 干脆利落的单张实体品阶牌 3D 翻牌动画（随时轻点跳过，「减少动态」零延迟直出），抽到负向短板时跳出「厄运补偿 +N 点」即时反馈。
3. **废除旧系统听书包袱，改为「自定义语音 API 接口」**：不再复刻 `YueJing` 已废弃的旧版系统机械朗读队列；改为在模型路由中新增独立 **语音合成（TTS）路线**（OpenAI 兼容 `/v1/audio/speech`，原生支持 `gpt-4o-mini-tts` / `tts-1` / Fish Audio / 硅基流动 / 本地 CosyVoice 等自定义端点、独立安全密钥、音色/语速/语气指令，按需保留系统朗读作无配置兜底）。
4. **3D 无相因果骰默认开启且接入数值**：非纯酒馆模式的新开剧场 **默认开启** 命运骰子（`enabled: true, mode: 'hybrid'`），并将主角的 **六维属性高低分、特质、随身物** 真正接入因果骰与续写判定提示（纯酒馆模式依然严格不注入增强提示）。
5. **酒馆权限最大放开准则（核心红线）**：
   - **尽可能与原版 SillyTavern 权限相当，该放开的全放开**，严禁因过度防御而人为设限或截断大文件（实测用户本机预设已达 `5.2 MB`，双马尾脚本包达 `3.07 MB`）。
   - **权限开关默认开启，游玩中绝不弹二次确认弹窗打断沉浸感**（导入预设/角色卡/插件后，其内嵌脚本、显示正则 HTML 卡片、外部字体/图片/CDN 资源、`TavernHelper` / `STscript` 桥接、小白X定时任务均默认就绪可用；用户仍可在「酒馆工坊 → 扩展中心」按单条插件/脚本一键停用或回滚）。
   - **仅守不可妥协的底层物理红线**：原生安全密钥库（Android KeyStore / iOS Keychain）中的原始 API Key **永不暴露**给第三方 JS/iframe 全局变量（脚本调用 `generate()` / `generateRaw()` 一律经由宿主 `StreamHttpPort` 代发并安全返回结果）；变量与消息写入默认隔离在目标分支，防止静默污染其他存档分支。
6. **架构与兼容底线**：
   - `src/core/` 保持 100% 纯 TypeScript（零 React / DOM / Three.js / Capacitor 依赖）；
   - 全站 CSS 严格零 `color-mix()`、零 `100dvh`、零 `accent-color:`（保障 Android 12 WebView 91 与 iOS 16.6+ 视觉完全一致）；
   - 未获主人明确指示严禁执行 `git push`。
7. **全局统一作用域准则（对齐酒馆习惯，主人 2026-12-25 拍板选 2）**：
   - **纯全局引擎设置**：对话预设（`activePresetId`）、纯酒馆模式、原著防剧透召回、分支连续记忆账本、角色档案与外貌锁、无相 3D 因果骰（开关/判定模式/命运强度）、世界书启停、正则脚本、快捷回复集、模型路线/摘要路由/TTS 与后台自动场记开关一律**全局统一生效**，修改一处立即同步所有已有故事与新开故事，告别逐局重复配置。
   - **7E 插件生态作用域**：独立导入的酒馆插件/脚本包（如双马尾、全局酒馆助手脚本、全局小白X定时任务）默认**全局安装、全局启停、全剧场生效**；预设内嵌的正则、`SPreset`、`tavern_helper.scripts` 与 `xiaobai_ext.scheduledTasks` 自动跟随当前激活的**全局预设**联动启停。
   - **仅保留故事自身数据为单局/分支隔离**：正文消息、绑定角色卡、主角建卡档案与气运值（`fortune`）、配角羁绊手牌、本局变量、连续性账本、原著时间线偏离度、题材氛围与排版疏密。

---

## 二、优化后的 Stage 7 两拍研发工作流（1 窗口 = 1 垂直切片）

为避免「还没让主人试手感就先花 6 分钟跑完模拟器 + 重编 APK 再返工」，Stage 7 全部切片采用**两拍闭环**：

- **第一拍（快闭环 → 立刻可试玩）**：
  1. 先写 `src/core/` 纯 TS 领域模型、算法与解析器 + 补齐 Vitest 单元测试（1 秒级反馈）；
  2. 再落 `src/ui/` 交互界面与动效（遵守 [STAGE5_CRAFT_SPEC.md](./STAGE5_CRAFT_SPEC.md) 反模板美学）；
  3. 跑 `npm run typecheck` + `npm run test:unit` + `npm run build` + 受影响切片的 **Playwright（Chromium + WebKit）** E2E + `390×844` & `1280×800`（柔雾 + 墨夜）实拍逐张 `read_file` 审丑；
  4. 保持 `http://127.0.0.1:5173/` 本地热重载常驻，请主人直接上手试玩并反馈微调。
- **第二拍（重封板 → 确认对味后一次性执行）**：
  1. 主人确认本切片手感/UI/玩法通过后，向 [tests/android-emu/run-android-emu-e2e.mjs](../tests/android-emu/run-android-emu-e2e.mjs) 增量追加 1 条真原生回归用例；
  2. 执行 `npm run build:android:local` + `npm run test:android:emu`（审阅真模拟器截图与 `logcat` 零致命报错）+ `npm run cap:sync:ios`；
  3. 记录四层诚实证据至 [DECISIONS.md](./DECISIONS.md)，本切片封板，开新窗口进入下一切片。

---

## 三、用户本机真实样本结构基线（2026-12-24 只读结构扫描）

基于对用户本机 `C:\Users\78083\Downloads` 真实文件的只读结构扫描（零正文/凭据输出），Stage 7E 必须以这些真实生态结构为验收基准（绝不硬编码单一预设名，全部走通用引擎）：

| 真实样本（结构特征） | 体积 | 暴露出的必备通用兼容能力 |
| --- | --- | --- |
| `Meowssiah-2.1.9-3.json`（小猫神域） | `747 KB` | `prompt_order[0]`（`100000`）含 `xiaobai_ext.{regexBindings, scheduledTasks}`；`prompt_order[1]`（`100001`）为 54 条排序；`extensions` 含 `SPreset`（10 项全开）、8 条 `regex_scripts`（4 条带 HTML）、2 个 `tavern_helper.scripts`（`SPreset`、`菜单`，调用 `SillyTavern` / `getPreset` / `generate`）；宏含 `{{//}}`、`{{trim}}`、`{{lastUserMessage}}` |
| `-_v5.5.16.json`（双马尾） | `3.07 MB` | 独立 JS-Slash-Runner 脚本包（`type: "script"`, `content` 2.91 MB, `button.buttons: ["⚙ 双马尾插件"]`）；调用 `TavernHelper`、`SillyTavern`、`eventOn`、`getButtonEvent`、`getScriptButtons`、`replaceScriptButtons`、`appendInexistentScriptButtons`、`getChatMessages`、`getVariables`、`replaceVariables`、`getPreset`、`generate`、`toastr` |
| `_Gemini_4N.json` | `4.92 MB` | 163 条提示词、30 条 `regex_scripts`（14 条 HTML）、9 个 `tavern_helper.scripts`、`SPreset`、大量 `{{setvar::...}}` 与 `{{random::a::b::...}}` 宏 |
| `Eclipse_v4.2.1.json` | `2.83 MB` | 204 条提示词、43 条 `regex_scripts`（21 条 HTML）、13 个 `tavern_helper.scripts`、`SPreset`、`baibaiToolkit` |
| `TRANS-AM-v1.5.1.16.json` | `3.11 MB` | 113 条提示词、24 条 `regex_scripts`（10 条 HTML）、6 个 `tavern_helper.scripts`、`baibaiToolkit`、`transam_console`、`injection_position: 0/1`、`{{lastGenerationType}}`、`{{roll}}` |
| `我即浪潮-1214-Clarté.json` | `1.77 MB` | 163 条提示词、16 条 `regex_scripts`（10 条 HTML）、3 个 `tavern_helper.scripts`、`SPreset`、`baibaiToolkit`、大量 `{{setvar::...}}` 配置开关宏 |
| `xixiNSFW-v5-.json` | `464 KB` | 独立世界书 JSON（顶层 `entries`） |

---

## 四、五个垂直切片详细规格（7A → 7B → 7C → 7D → 7E）

### 切片 7A · 穿书建卡四步向导 + AI 拆书情报卡 + 单抽盲盒与 3D 因果骰联动

- **目标**：把「开启新故事」升级为完整对齐 `YueJing` 的 4 步穿书建卡向导，同时保留大厅「快速入戏 / 纯酒馆开局」零强迫入口；将非纯酒馆新局的 3D 因果骰设为默认开启，并让六维属性、特质、随身物真实参与判定。
- **`YueJing` 只读参考源码**：
  - `Sources/ReaderDomain/StoryCharacterAttributes.swift`（六维 30 点属性与档位）
  - `Sources/ReaderDomain/StoryCharacterBuild.swift`（难度、预算账本、特质/随身物单抽盲盒引擎 + 厄运补偿、性格罗盘、初始境界、同行伙伴）
  - `Sources/ReaderDomain/StoryCharacterTraitCatalog.swift` & `StoryCharacterTraitExpansionA/B/C.swift`（负向短板返点 + 凡/良/珍/绝品全量特质库）
  - `Sources/ReaderDomain/StoryCharacterKeepsakeCatalog.swift`（150+ 跨题材随身物/奇物/整活库）
  - `Sources/ReaderDomain/StoryWorldDeconstruction.swift`（AI 拆书世界情报卡 + 缓存 + 导出世界书）
  - `App/Story/StoryLaunchView.swift` & `StorySetupCreationViews.swift` & `StoryGameplayEnhancementSheets.swift`（四步向导节奏与点数账本明细弹窗）
- **`Unbound` 核心新增模块**：
  - `src/core/theater/characterBuild.ts`（六维属性、难度账本、单抽盲盒引擎、性格罗盘、初始境界、同行伙伴、角色档案序列化与 Prompt 判定块格式化）
  - `src/core/theater/traitCatalog.ts` & `src/core/theater/keepsakeCatalog.ts`（完整去芜存菁的跨题材特质与随身物目录）
  - `src/core/theater/worldDeconstruction.ts`（原著 AI 拆书 Prompt、容错 JSON 解析、本地缓存、一键转为 `TavernWorldBook`）
  - `src/core/theater/characterTemplateStore.ts`（主角卡模板本地保存、加载与复用）
  - `src/ui/theater/StoryLaunchWizard.tsx` + `BuildRollCardStage.tsx` + `AttributeRadarSvg.tsx` + `storyWizard.css`
- **关键体验与交互细节**：
  - **四步向导**：① 选原著与身份（原著角色 / 原创穿书者 / 导入已有模板）+ AI 拆书世界情报卡（一键拆书 + 一键存为世界书）→ ② 性格罗盘 → ③ 种族、出身、初始境界、开局同行伙伴 → ④ 难度与点数账本（顶置账本明细条）+ 六维属性与实时六维 SVG 雷达图 + 特质/随身物自选与**单抽盲盒** + 流式生成/编辑/重生成开场白；
  - **短平快动效**：盲盒单抽触发 1 张实体品阶卡 `0.5s` 3D 翻转揭晓（轻点秒跳过，短板弹「厄运补偿 +N 点」）；六维随机投点触发快速 3D 棱晶反馈 + 雷达图弹性变形；
  - **数值联动**：扩展 `TheaterSession.protagonistProfile` 与 `DEFAULT_FATE_DICE_CONFIG`（新开非纯酒馆会话默认 `enabled: true`），在 `promptAssembler.ts` 与因果骰判定中注入主角六维优势/弱点、特质、随身物与同行伙伴。
- **验收标准**：Vitest 覆盖账本平衡、单抽概率与厄运补偿、拆书 JSON 容错、模板复用与 Prompt 注入；Playwright 覆盖四步建卡入戏、单抽盲盒、模板复用、纯酒馆零侵入；手机 `390×844` + 桌面 `1280×800` 双主题实拍目审通过。

---

### 切片 7B · 局内主角 3D 收藏卡册 + 配角动态羁绊 + 多开场白与快捷行动模板

- **目标**：把 7A 建出的主角与局内配角做成可随时翻阅、随剧情成长的实体收藏卡册；补齐多开场白预览、玩家身份（Persona）快选、自定义快捷行动收藏与正文 `<options>` / `<small>` 互动选项块自动提取。
- **`YueJing` 只读参考源码**：
  - `App/Story/StoryGameplayEnhancementSheets.swift`（`StoryCharacterProfileSheet`、`StoryCollectible3DCard`、`StoryActionTemplatesSheet`）
  - `App/Story/StoryGreetingPreview.swift` & `StoryHostPersonaPicker.swift`
  - `Sources/ReaderDomain/StoryActionTemplate.swift` & `StoryCharacterVisualSheet.swift`（`StoryFavorabilityTier`、`StoryFavorabilityShiftSignal`）
- **`Unbound` 核心新增模块**：
  - `src/core/theater/actionTemplates.ts`（快捷行动模板分类收藏、追加/替换草稿模式、持久化）
  - `src/core/theater/personaStore.ts`（多套玩家身份 Persona 管理与按局绑定）
  - `src/core/theater/choiceBlockParser.ts`（通用解析正文末尾 `<options>` / `<small>` / 编号选项块，不破坏原文，提取为可点行动气泡）
  - `src/core/theater/castBondLogic.ts`（配角好感阶梯 `FavorabilityTier` 与动态羁绊记录）
  - `src/ui/theater/ProtagonistCardBook.tsx`（正面定妆照 + 背面 3D 翻转六维雷达图/特质/随身物/境界/性格罗盘 + 局内微调 + 存为模板）
  - `src/ui/theater/ActionTemplatesSheet.tsx` & `GreetingSwitcher.tsx` & `PersonaPickerSheet.tsx`
- **关键体验与交互细节**：
  - 所有新能力收进剧场顶栏与右侧悬浮书签耳子面板，正文区保持 100% 干净；
  - 3D 翻转手牌升级：首位展示主角收藏卡，其余为配角动态羁绊卡（含好感阶梯徽章与近期关系变动）；
  - 角色卡自带 `alternate_greetings` 时，首幕未发送前支持丝滑左右切换开场白并实时预览。

---

### 切片 7C · 导演生图防换脸进阶 + 多角色群聊轮次 + 自定义语音（TTS）API 接口

- **目标**：彻底解决长篇生图人物换脸/旧衣旧剑乱入问题；补全多角色群聊轮次调度；以干净的自定义 OpenAI 兼容语音 API 取代旧版系统听书。
- **`YueJing` 只读参考源码**：
  - `Sources/ReaderDomain/StoryCharacterVisualSheet.swift`（世界观视觉锚点 + 分层辨识核锁定 + 动态衣着/伤势/持械模式）
  - `Sources/ReaderDomain/StoryImageStylePreset.swift`（多画风预设与中英双语提示词适配）
  - `Sources/ReaderDomain/StoryImageGeneration.swift`（`[img: ...]` 预设生图标签解析）
  - `App/Story/StoryCinemaRetakeSheet.swift` & `StoryImageStyleSheet.swift` & `StoryPortraitStudioSheet.swift`
  - `Sources/ReaderDomain/StoryGroupRound.swift` & `App/Story/StoryGroupRoundSheet.swift`
- **`Unbound` 核心新增/改造模块**：
  - `src/core/theater/visualConsistency.ts`（`WorldVisualProfile`、`CharacterVisualSheet`、持械模式、场景变化检测与防换脸指纹）
  - `src/core/theater/imageStylePresets.ts`（内置水墨/胶片/厚涂/赛璐璐/暗黑油画等预设 + 用户自定义画风）
  - `src/core/theater/imageTagParser.ts`（解析正文 `[img: ...]` 标签并直连导演生图）
  - `src/core/theater/groupRound.ts`（多角色顺序/随机/点名轮次接龙调度器）
  - `src/core/ai/speechApi.ts`（OpenAI 兼容 `/v1/audio/speech` 自定义 TTS 路线协议：支持 `baseUrl`、`model`、`voice`、`speed`、`instructions`、`response_format`、按角色绑定声线；走 `UnboundBridge` 原生通道支持局域网与规避 CORS，独立 API Key 存 Keychain/KeyStore）
  - `src/ui/theater/VisualAnchorSheet.tsx`、`CinemaRetakeSheet.tsx`、`GroupRoundSheet.tsx`；在模型路由（`ModelRoutes.tsx` / `TavernCompassStudio.tsx`）新增「语音合成（TTS）」路线页签，并在剧场单幕提供轻巧播报按钮（配置了自定义 TTS 走自定义 API，未配置给出清晰入口或按需回落）。

---

### 切片 7D · 长篇防吃书闭环（连续性账本冲突检测 + 原著时间线沙盒 + 思考与内心想法精修）

- **目标**：补齐百幕长篇不断线的最后两块拼图（连续性账本 + 原著偏离时间线），并彻底打磨思考流与预设内心想法折叠面板的流式体验。
- **`YueJing` 只读参考源码**：
  - `Sources/ReaderDomain/StoryContinuityLedger.swift`（事实分类、状态迁移信号、矛盾冲突检测与人工纠偏）
  - `Sources/ReaderDomain/StoryCanonTimeline.swift`（原著事件锚点、地平线推进节奏、幕后暗线、玩家改写偏离度档案）
  - `Sources/ReaderDomain/StoryRegexThoughtPanels.swift`（内心想法正则提取与防原标泄露）
  - `App/Story/StoryCanonTimelineEditor.swift` & `StoryPresetThoughtPanel.swift`
- **`Unbound` 核心新增模块**：
  - `src/core/theater/continuityLedger.ts`（事实账本存储、状态迁移合并、冲突检测、按分支切片回滚、Prompt 注入）
  - `src/core/theater/canonTimeline.ts`（原著切入锚点、事件状态 `upcoming / unfolded / diverged / averted`、幕后暗线 `OffstageThread`、偏离度沙盒）
  - `src/core/theater/thoughtPanelParser.ts`（统一分层处理模型原生 `reasoning_content`、`<think>` 标签与预设自定义内心想法标签，保证流式实时折叠不跳底、不外露裸标签）
  - `src/ui/theater/ContinuityLedgerSheet.tsx` & `CanonTimelineSheet.tsx`

---

### 切片 7E · 全预设深层兼容 & 三大插件生态运行时（小猫神域 / NY / 小白X / 酒馆助手 / 双马尾）

- **目标**：把 Unbound 的酒馆生态兼容做到与原版 SillyTavern 能力高度对齐、**默认开启免打扰**，并基于真实样本（`Meowssiah-2.1.9-3.json`、双马尾 `-_v5.5.16.json`、`_Gemini_4N.json`、`Eclipse_v4.2.1.json`、`TRANS-AM`、`我即浪潮` 及小白X/酒馆助手脚本包）全链路离线回归跑通。
- **`YueJing` 只读参考源码**：
  - `Sources/ReaderDomain/StoryPresetParser.swift` & `StoryPresetPromptExtensions.swift` & `StoryPromptPostProcessing.swift`
  - `Sources/ReaderDomain/StoryMacroExpander.swift` & `StoryVariablePath.swift`
  - `Sources/ReaderDomain/StoryTavernPluginMapper.swift` & `StoryTavernHostPlan.swift` & `StoryTavernScriptRuntime.swift` & `StoryPluginHost.swift` & `StoryTavernRemoteInstaller.swift`
  - `Sources/ReaderDomain/StoryChatDependencyPreview.swift` & `StoryRegexTrace.swift`
  - `App/Story/StoryHTMLBlockWebView.swift` & `StoryPresetScheduleEditor.swift` & `StoryTavernWorkshopView.swift`
- **`Unbound` 核心升级模块**：
  1. **全预设解析与提示词管线升级**（`src/core/tavern/preset.ts`、`macros.ts`、`promptLayout.ts`、`spresetEngine.ts`）：
     - 完整保留 `100001` 提示词排序与 `100000` 内嵌扩展配置（`xiaobai_ext`），绝不互相覆盖；
     - 支持 `extensions.SPreset` 核心机制：`MacroNest`（递归嵌套宏展开）、`ChatSquash`（消息压扁/合并策略）、`RegexBinding`、`OutputPreprocessing`、`ForcedPostProcessing`、`FinalRequestProcessing`；
     - 补全宏集：`{{// 注释}}`、`{{trim}}`、`{{random::...}}`、`{{pick::...}}`、`{{lastGenerationType}}`、`{{xbgetvar::nested.path}}`、多行 `setvar`/`getvar` 与嵌套路径读写（`variablePath.ts`）；
     - 预设导入时自动提取并关联内嵌 `extensions.regex_scripts`、`extensions.tavern_helper.scripts` 与 `xiaobai_ext.scheduledTasks`（按预设切换自动联动启停，告别手动逐条导入）；
     - 补齐 `.jsonl` 导入依赖预检（缺失角色卡/世界书清晰提示）与正则命中追踪调试（`RegexTrace`）。
  2. **小白X（LittleWhiteBox / `xiaobaix`）完整运行时**（`src/core/tavern/scheduledTasks.ts` + `src/ui/tavern/ScheduledTasksSheet.tsx`）：
     - 支持四栏作用域任务（全局 / 预设 / 角色 / 会话）与手动/周期/初始化触发（如 Sogon / Sigon 分析任务、`SPreset` 周期任务）；
     - 支持 `<<taskjs>>` 隔离脚本执行、分支隔离变量回写、楼层显示范围（`5/10/20/全部`）与内联前端渲染开关；默认开启零弹窗打扰。
  3. **酒馆助手（`TavernHelper` / `JS-Slash-Runner`）& 双马尾（Twintails）完整运行时**（`src/core/tavern/pluginImporter.ts`、`stscriptParser.ts`、`tavernHostRuntime.ts` + `src/ui/sandbox/TavernScriptHost.tsx` + 升级 `SandboxedHtmlCard.tsx` & `TavernExtensionsCenter.tsx`）：
     - **全格式导入**：本地 `.json` / `.js` / `.mjs`（识别 `type: "script"` 单项/数组、`scripts` 包装、扩展 `manifest.json`、声明式规则、工具声明）+ GitHub 仓库/直链拉取分流；支持 5 MB+ 大预设与 3 MB+ 脚本包零截断加载；
     - **完整 ST-Host & `TavernHelper` 桥接层（默认开启、无二次弹窗）**：
       - 事件系统：`eventOn` / `eventOnce` / `eventEmit` / `eventRemoveListener` / `tavern_events` / `getButtonEvent`；
       - 脚本按钮：`getScriptButtons` / `replaceScriptButtons` / `appendInexistentScriptButtons` → 自动挂载至剧场悬浮书签耳与快捷工具条（如「⚙ 双马尾插件」「菜单」）；
       - 数据读写（严格分支隔离）：`getChatMessages` / `setChatMessages` / `createChatMessages` / `deleteChatMessages`、`getVariables` / `replaceVariables` / `insertOrAssignVariables`、`getPreset` / `getPresetNames` / `replacePreset` / `updatePresetWith`、`getWorldbook` / `getWorldbookNames` / `replaceWorldbook` / `createWorldbookEntries`、`getCharData`；
       - `STscript` 命令桥：`triggerSlash`（`/setvar` `/getvar` `/addvar` `/send` `/sendas` `/echo` `/trigger` `/sys` 等）+ `toastr` 接入 `ToastProvider`；
       - 安全代发模型：`generate` / `generateRaw` / `stopGenerationById` 经由 Unbound 宿主 `StreamHttpPort` 代理执行，**原始 API Key 永不落入脚本作用域**；
       - **前端卡片渲染放开**：`SandboxedHtmlCard` 升级支持预设/角色卡内嵌 HTML/CSS/JS、外链图片/字体/CDN 资源、`jQuery` 轻量兼容垫片、`triggerSlash` 与 `TavernHelper` 实时通信、切主题热推不重置卡片状态；
       - **诚实依赖诊断与一键回滚**：工坊「扩展中心」真实展示已装脚本/预设任务/按钮列表，支持一键停用、日志查看与删除回滚；如遇极少数依赖桌面端 Node 后端或原生 ST DOM 的冷门接口，在诊断详情中诚实标明，不装作可用。

---

## 五、全线收官验收清单（Stage 7 全部完工后核对）

- [ ] 7A：四步穿书建卡、AI 拆书情报卡、六维 30 点 + 雷达图、单抽盲盒 3D 翻牌 + 厄运补偿、模板复用、默认开启 3D 因果骰并接入属性/特质；
- [ ] 7B：主角 3D 收藏卡册、配角动态羁绊卡、多开场白预览切换、Persona 快选、快捷行动收藏、正文 `<options>`/`<small>` 自动气泡；
- [ ] 7C：世界观与分层角色视觉锚点库、画风预设、定向重拍、`[img: ...]` 消费、多角色群聊轮次、自定义 OpenAI 兼容语音（TTS）API 路线；
- [ ] 7D：故事连续性账本与冲突纠偏、原著时间线与偏离度编辑器、思考流与内心想法折叠面板零泄露零跳底；
- [ ] 7E：用脱敏后的真实生态结构夹具（小猫神域、双马尾、Gemini_4N、Eclipse、TRANS-AM、我即浪潮、小白X、酒馆助手）全部跑通导入 → 启用 → 按钮/卡片渲染 → 宏/变量/任务执行 → 请求体组装与分支隔离；
- [ ] 性能与双端门禁：全站零 `color-mix()` / `100dvh` / `accent-color:`、`src/core/` 零平台侵入、Vitest + Playwright（Chromium + WebKit）+ Android 12 模拟器全量通过 + iOS 同步完好 + 双端实拍审丑通过。
