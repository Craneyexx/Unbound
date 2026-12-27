# Unbound 架构决策记录（ADR）与里程碑台账

---

## 架构决策记录（ADR）

### ADR-001：跨平台形态与技术栈（Capacitor + React + TypeScript + Vite）
- **决策**：采用 Capacitor 封装原生 iOS（16.6+）与 Android（API 29+）离线安装包，应用 ID 为 `app.unbound.story`；业务逻辑全量放在纯 TS `src/core/`，UI 使用 React + Vite。
- **理由**：双端共享 100% 领域逻辑与界面渲染，配合 `foliate-js` 复用成熟 EPUB 排版，并借助内部原生桥接插件补齐 WebView 在流式 HTTP、CORS、Keychain/Keystore、原生 SQLite 与私有文件存储上的短板。
- **状态**：已采纳（M0）。

### ADR-002：视觉气质、可扩展主题引擎与图标（方案 A：断线书页）
- **决策**：
  - 默认提供日间「素笺（Paper）」与夜间「松烟（Ink Night）」两套出版级配色（朱砂 `#B8432E` 主强调 + 青黛 `#2F5266` 辅助）；
  - 全部视觉参数（色板、字族、字号、行距、圆角、表面材质与自定义 CSS 注入）通过统一 `ThemeToken` + CSS Custom Properties 驱动，支持用户高度自定义及后续酒馆美化样式扩展；
  - App 主图标采用 **浅暖米纸底（`#F4F3EE`）× 纯平圆角陶朱红（`#A64B3A`）「未闭合 U 框 + 跃出翻页」极简符号**（与阅境保持姊妹级的东方极简平面质感，源文件位于 `public/icons/app-icon-source.jpg`）。
- **状态**：已采纳（M0）。

### ADR-003：自研内部原生插件 `UnboundBridge`（流式 SSE + 安全密钥库）
- **决策**：在 `native-plugins/unbound-bridge/` 维护自研 Capacitor 本地插件，而非依赖不支持流式的 `CapacitorHttp` 或碎片化社区插件：
  - **流式 HTTP/SSE**：
    - iOS：`URLSession.shared.bytes(for:)` 逐块推送至 JS，原生支持 Abort 取消，免受 WebView CORS 限制；`Info.plist` 仅启用 `NSAllowsLocalNetworking = true` 并附带 `NSLocalNetworkUsageDescription`。
    - Android：`HttpURLConnection` 后台线程逐块流式读取并回推 JS，支持取消；`network_security_config.xml` 允许局域网明文连接。
    - Web Dev：Vite 本地中间件 `/__dev_proxy` 转发并原样 `pipe` 流式响应，保持同源无 CORS。
  - **安全存储**：iOS Keychain Services / Android KeyStore（AES-GCM 加密封装于私有 Preferences），Web Dev 使用独立前缀隔离存储并显式标明仅限开发态。
  - **端点策略**：`core/net/endpointPolicy.ts` 规范化 URL，对明文 HTTP 端点实行显式确认绑定与空令牌支持，改址不跨端点带走旧 Key。
- **状态**：已采纳（M0）。

### ADR-004：本地持久化抽象（SQLite + Filesystem + Web 开发适配）
- **决策**：
  - 在 `src/core/ports/` 定义 `StoragePort` 与 `FilePort`；
  - 真机端（`src/adapters/capacitor/`）对接 `@capacitor-community/sqlite` 与 `@capacitor/filesystem`（`Directory.Data`）；
  - Windows 浏览器开发态（`src/adapters/web/`）自动切换至 IndexedDB 适配层，保障毫秒级 HMR 与零阻塞 Playwright E2E。
- **状态**：已采纳（M0）。

### ADR-005：完全开放的酒馆生态兼容与零人为业务上限
- **决策**：
  - M1 原生完整兼容 SillyTavern 预设、角色卡 V1/V2/V3（JSON/PNG）、世界书、正则、快捷回复与 `.jsonl` 聊天记录（自动剥离连接凭据，保留所有未知扩展字段原样透传）；
  - M2 支持导入阅境开放包（`yuejing.production.v1` / `yuejing.world.v1`）并推出未完开放归档（`unbound.archive.v1` JSON/ZIP，永不包含 API Key）；
  - 明确不直接读取阅境内部 GRDB `.sqlite` 或 iOS Keychain；
  - 严禁一切非安全红线的人为字数、回合数、文件大小或字段白名单限制。
- **状态**：已采纳（M0）。

### ADR-006：M1 阅读器边界（TXT + `foliate-js` EPUB + 一键入戏）
- **决策**：M1 实现纯 TS 高速 TXT 断章阅读 + `foliate-js` 轻量 EPUB 阅读（目录、翻页/滚动、基础排版与主题同步、进度保存）+ 任意阅读位置一键携带已读水位进入未完剧场；听书、自动滚屏、复杂划线社区等留作后续扩展。
- **状态**：已采纳（M0）。

### ADR-007：全链路构建与测试策略
- **决策**：不因轻量化而妥协工具链效率。Windows 本地具备完整 `typecheck + Vitest + Vite build + Playwright E2E`，并补齐本地 Android JDK/SDK 构建能力；同时在 GitHub Actions 配置免费双端流水线（Ubuntu 校验并打 Android APK，macOS 打 iOS 未签名 arm64 IPA）。
- **状态**：已采纳（M0）。

---

## 里程碑台账

| 里程碑 | 目标范围 | 状态 |
| :--- | :--- | :--- |
| **M0** | 治理文档、可扩展主题与方案 A 图标、Vite/React/TS/Capacitor 骨架、`UnboundBridge`（原生 SSE + 安全存储）、SQLite/FS 抽象、Android/iOS 原生工程与双端 CI、本地全量校验与本地 Android APK 出包 | 本地与 Android 出包完成（待推送 GitHub 跑 iOS 云端 IPA + 真机实测） |
| **M1** | 本地 TXT/EPUB（`foliate-js`）轻量阅读器 + 一键入戏 + OpenAI/Gemini 流式与备用路由 + 完整酒馆预设/角色卡/世界书/正则/变量 + 沙盒 iframe 卡片 + 稳定滚动与存档 | 本地验证与 Android APK 出包完成（待推送 GitHub 跑 iOS 云端 IPA + 双端真机实测） |
| **M2** | 原著双跳语义召回 + 分支连续记忆账本与无损修复 + 交互式分支回溯树 + 通用世界观角色档案与外貌防 OOC 锁定 + 内联命运因果骰子 + 零 OOC 电影导演生图与定妆照（`Directory.Data` 本地压缩画廊）+ `unbound.archive.v1` JSON/ZIP 零密钥归档与阅境开放包导入 | 本地全量验证 + Android 12 模拟器 7/7 真原生 E2E + 本地 Android APK 出包完成（待里程碑推送 iOS 云端 IPA + 真机实测） |
| **M3** | 书内搜正文与「回到搜索前」+ 去重文字锚点书签 + 酒馆主题扩展 JSON 导入/导出 + AltStore/SideStore 官方订阅源与双端安装指南 + GitHub Releases 双端自动发包（v0.3.0） | 本地全量验证 + Android 12 模拟器 8/8 真原生 E2E + 本地 Android APK 出包完成，正在推送触发双端云端构建与 Release |

---

## M0 实测验证台账（2026-12-20）

1. **本地验证通过**：
   - `npm run typecheck`：退出码 0（含 `unbound-bridge` 插件与主工程 `tsc --noEmit`）。
   - `npm run test:unit`：Vitest 3 文件 / 9 用例全部通过（SSE 任意分片与 480 KB 大块无截断解析、端点规范化与明文确认隔离、可扩展主题与自定义 CSS 变量）。
   - `npm run build`：Vite 8.4.4 生产构建通过。
   - `npm run test:e2e`：Playwright 真实 Chromium 通过（主题切换 + 自定义 CSS 注入 + IndexedDB 刷新持久化 + 存储/文件/密钥库往返 + 真实多块 SSE 流式输出 + 上滑回看防跳屏 + 零控制台报错）。
   - 架构自检：已对 `src/` 与 `native-plugins/` 扫描确认无人为业务截断上限或严格字段白名单；`d:\ai项目\YueJing` 未做任何修改。
2. **本地出包成功（Android）**：
   - 已在 `D:\DevTools\jdk-21` 与 `D:\DevTools\android-sdk` 补齐本地 JDK 21 + Android SDK 36，`npm run build:android:local`（432 Gradle tasks）退出码 0。
   - 产物：`android/app/build/outputs/apk/debug/app-debug.apk`（21,061,167 字节，SHA-256 `8A524FAD7ACE688EDDD29D7E97BACCA6A67A47287EEBDF68C0BC462E99DDA244`）与 `app-release-unsigned.apk`（18,741,288 字节）。
   - `aapt2` 与 APK 解包核验：`package='app.unbound.story'`、`versionName='0.1.0'`、`minSdkVersion='29'`、`targetSdkVersion='36'`、`application-label='未完'`、`app/unbound/bridge/UnboundBridgePlugin` 已编入 `classes8.dex`、`network_security_config.xml` 与方案 A 图标资源均存在。
3. **尚未完成项（诚实边界）**：
   - **iOS 云端出包**：iOS SPM 工程（`IPHONEOS_DEPLOYMENT_TARGET=16.6`、`NSAllowsLocalNetworking=true`、`UnboundBridge` Swift 包、1024×1024 方案 A 图标）及 `.github/workflows/ci-build.yml`（`macos-26`）已就绪，需推送至 GitHub 仓库后触发首次云端 macOS 编译与 IPA 校验。
   - **真机实测**：Android 手机与 iPhone 13（iOS 16.6.1）真机安装与局域网流式实测尚未进行。


---

## M1 实测验证台账（2026-12-20）

1. **本地验证通过（全部退出码 0）**：
   - `npm run typecheck`：退出码 0（含 `unbound-bridge` 插件与全仓 `tsc --noEmit`）。
   - `npm run test:unit`：Vitest 6 文件 / 19 用例全绿（覆盖 TXT UTF-8/BOM/UTF-16LE/GB18030 解码与防剧透水位摘录、酒馆预设凭据剥离与未知字段透传、PNG `ccv3`/`chara` 角色卡解析与内嵌世界书/正则、605 条世界书无上限扫描与主次关键词/正则逻辑、display/prompt 双模式正则管线、酒馆宏与变量读写、`.jsonl` 往返、OpenAI/Gemini 协议构造与自动备用路由切换、HTML 前端卡片与 `<think>` 分离）。
   - `npm run build`：Vite 8.4.4 生产构建通过（75 模块，`foliate-js` 自动按需拆包）。
   - `npm run test:e2e`：Playwright 真实 Chromium 2 套 E2E 全绿（TXT 导入→阅读器目录切章→一键入戏带原著水位、酒馆 V2 角色卡导入→`<iframe sandbox="allow-scripts">` 严格零宿主越权隔离 `ISOLATED_OK` + 白名单 `UnboundCardBridge` 预填草稿与变量同步、刷新持久化、主题/自定义 CSS、存储/密钥库往返、多块真实 SSE 流式与上滑防跳屏）。
   - 无上限审计：全仓扫描确认仅存字节单位换算，零人为业务截断上限；`d:\ai项目\YueJing` 保持只读未改动。
2. **本地出包成功（Android M1 APK）**：
   - `npm run cap:sync` + `npm run build:android:local`（432 任务）通过。
   - 产物：`android/app/build/outputs/apk/debug/app-debug.apk`（21,435,182 字节，SHA-256 `E9081F0693D67D3D976BE5493C8A6EEDC3A3BF347BEC3F35461CB241B1F89A93`）与 `app-release-unsigned.apk`（19,048,509 字节，SHA-256 `BFF0677C2018ED6CCB2FDE20493A75E1881C5602C3B2ABDED33E7CFF2DB84EE6`）。
3. **尚未完成项（诚实边界）**：
   - **iOS 云端出包**：M1 产物已 `cap sync` 同步至 `ios/`，仍待推送 GitHub 仓库触发 `macos-26` 云端编译产出 `Unbound-unsigned.ipa`。
   - **真机实测**：Android 手机与 iPhone 13（iOS 16.6.1）真机安装、真实 EPUB `foliate-js` 触屏翻页、局域网反代与云端真实模型实测尚未执行。


---

## Slice 1 实测验证台账（Soft Editorial UI + 酒馆实战打磨，2026-12-20）

1. **治理承袭**：已将阅境《产品宪章》与 16 条核心原则 + 收尾十项自检落盘至 `docs/PRODUCT_CHARTER.md` 与 `AGENTS.md`，并固化 Android 优先极速闭环工作流。
2. **本地验证通过（全部退出码 0）**：
   - `npm run typecheck`：通过。
   - `npm run test:unit`：Vitest 7 文件 / 22 用例全绿（新增 `slice1TavernUx.test.ts` 覆盖行动建议草稿防覆盖与空白前缀保留、ST Quick Reply v2 宽容导入与凭据剥离、预设条目开关排序及纯酒馆模式隔离原著注入）。
   - `npm run build`：Vite 生产构建通过（77 模块，130ms）。
   - `npm run test:e2e`：Playwright 真实 Chromium 6 套 E2E 全绿（4.9s），含 390×844 手机视口下未配模型写草稿 + 建议安全追加 + 快捷回复 + 预设条目开关 + 纯酒馆模式持久化、沉浸式阅读浮层点按隐藏/唤出、长发票无缝跨章阅读、沙盒 iframe 零越权隔离与流式防跳屏。
3. **本地出包成功（Android Slice 1 APK）**：
   - `android/app/build/outputs/apk/debug/app-debug.apk`（21,435,182 字节，SHA-256 `650A393A3D259187AA7FD4F3C434C2FEB451EAA913F7F9336B44FE7C987C5C09`）
   - `android/app/build/outputs/apk/release/app-release-unsigned.apk`（19,055,485 字节，SHA-256 `0654F44D4A5F1C1E5F054952A635A5F2704999949C6381EF224F67C5CA5B8799`）
4. **诚实边界**：
   - 按 Android 优先工作流，本切片未推送 GitHub 触发云端 iOS 编译；
   - Android 真机实测（OPPO A72 5G）尚待用户覆盖安装核验。

### 回归教训：Android 12 WebView / iOS 16.6 Safari 兼容与 EPUB 排版修复（2026-12-20）
- **现象**：
  1. OPPO A72 5G（Android 12）打开本地 EPUB《神秘复苏》时 `foliate-js/epub.js` 抛 `Object.groupBy is not a function`（iOS 16.6 Safari 16.6 同样缺失 `Object.groupBy` / `Map.groupBy`，这两项仅在 Chrome 117 / Safari 17.4 原生提供）。
  2. 旧版阅读器悬浮栏使用了 `background: color-mix(...)`，在 Chromium < 111 的 Android 12 WebView 上触发 CSS Custom Property IACVT（Invalid At Computed-Value Time），导致回退声明失效、悬浮栏退化为完全透明并与正文重叠。
  3. 旧版 EPUB 长卷模式仅提取 `body.innerHTML`，丢弃了 EPUB `<head>` 中的原书作者 CSS 样式表，导致居中标题、右对齐题记与首行缩进失效。
- **修复**：
  1. 新增 [src/app/polyfills.ts](file:///d:/ai项目/Unbound/src/app/polyfills.ts) 在应用最入口补齐 ES2022–ES2024 运行时垫片（`Object.groupBy` / `Map.groupBy` / `Object.hasOwn` / `Array.prototype.at/findLast/findLastIndex/toSorted/toReversed` / `String.prototype.at` / `Promise.withResolvers`）；`vite.config.ts` 设 `build.target: ['es2020', 'chrome89', 'safari16']`。
  2. 移除 `styles.css` 中全部 `color-mix()`，阅读器默认以无遮挡纯净模式进入，底部使用不遮挡正文的独立底栏（`.ub-reader-footer-bar`），唤出 HUD 时顶部/底部浮层均为 100% 不透明实底纸色（`--ub-bg-elevated`）。
  3. EPUB 连续长卷升级为 `EpubReceiptSectionFrame`：每章通过 `foliate-js` 的 `section.load()` Blob URL 渲染在自动高度无缝 `<iframe>` 中，完整保留原书作者 CSS、居中/右对齐、缩进、内嵌字体与插图。
- **本地 Android 12 模拟器真原生 E2E 回归套件（`npm run test:android:emu`）**：
  - 在 `D:\DevTools\android-sdk` 配齐硬件加速（WHPX）Android 12（API 31, `unbound_api31`, WebView `91.0.4472.114`）模拟器，并建立完整真原生 E2E 回归套件 [tests/android-emu/run-android-emu-e2e.mjs](file:///d:/ai项目/Unbound/tests/android-emu/run-android-emu-e2e.mjs) + [scripts/test-android-emu.ps1](file:///d:/ai项目/Unbound/scripts/test-android-emu.ps1)，已在 [AGENTS.md](file:///d:/ai项目/Unbound/AGENTS.md) 固化为发包前门禁（四层诚实验证口径）。
  - **首跑即捕获真实竞态缺陷并修复**：`SettingsView.tsx` 中 `runStorageSelfTest` 曾在 `vaultInfo` 尚未异步返回前误显示 `Vault(unknown)`；已改为 `const info = vaultInfo ?? (await runtime.vault.getInfo())`，彻底消除竞态并重打 APK。
- **分层验证记录**：
  - **本地自动化验证通过**：`npm run typecheck` + `Vitest` 8 文件 / 24 用例全绿 + `Vite` 生产构建 + `Playwright` 6/6 E2E 全绿。
  - **Android 12 模拟器真原生 E2E 回归通过（5/5 全绿，WebView `91.0.4472.114`，1m28s）**：
    1. `Native SQLite + Filesystem + AndroidKeyStore & WebView 91 Polyfills`：`Storage(capacitor-sqlite) + Files(capacitor-filesystem) + Vault(android-keystore) 往返一致`。
    2. `Mobile Bottom Dock Pinning, Opaque Surfaces & Tall Page Scrolling`：`dockBottom=799/799`、不透明底栏、`settingsScrollTop=674`。
    3. `Styled EPUB Author CSS, Clean Reading Mode, Opaque HUD & Canon Handoff`：`h1=center`、`epigraph=right`、`indent=36px`、纯净无遮挡阅读、不透明实底 HUD（`rgb(252, 249, 243)`）、一键带原著水位入戏。
    4. `Real Java UnboundBridge LAN HTTP SSE, KeyStore Auth, Sandboxed Card & Stream Abort`：经 `http://10.0.2.2:<port>/v1` 实测未勾选明文确认前拦截、AndroidKeyStore 凭据往返 `/models` 与 `/chat/completions`（`modelsHits=1, chatHits=2`）、真 Java 流式 6 分片回传、沙盒 `<iframe sandbox="allow-scripts">` 零宿主越权隔离 + `UnboundCardBridge.setVar` 写回会话变量、以及慢流中途 `中止` 不破坏既有正文。
    5. `Zero Unhandled JS Runtime Exceptions` & `logcat` 零致命报错，4 张真模拟器截图均已目视核验。
  - **本地出包成功（Android）**：`app-debug.apk`（SHA-256 `A0351C5B449A3B204D4109AAD635AF923194F6807D302C321219401CA18AFE8D`）与 `app-release-unsigned.apk`（SHA-256 `D92D4063BA7D1C25E5F3D553DC82D992691F86F04E9FDA71965E1E7264A675F9`）。
  - **真机实测（OPPO A72 5G）**：待用户覆盖安装最新 APK 核验《神秘复苏》实机阅读观感。

---

## Slice 2 实测验证台账（原著防剧透双跳召回 + 分支连续记忆账本与无损修复 + 交互式分支回溯树，2026-12-21）

1. **核心模块（纯 TS，零 React/DOM/Capacitor 依赖，零人为上限）**：
   - [src/core/theater/canonRecall.ts](file:///d:/ai项目/Unbound/src/core/theater/canonRecall.ts)：离线 512 维哈希字/二元向量余弦 + 关键词桥接的**防剧透双跳原著召回**（严格按 `maxChapterIndex` 截断未读章节，绝不剧透）及本分支逐字重逢旧引文召回。
   - [src/core/theater/memoryLedger.ts](file:///d:/ai项目/Unbound/src/core/theater/memoryLedger.ts)：**正文先落盘、派生记忆独立提交**的连续记忆账本；流式隐藏 `<UB_MEMORY_V1>`/`<YJ_MEMORY_V1>` 协议尾标；严格原文逐字证据校验（拒绝对白引号内传闻、否定/假设与漏报 `[]`）；按**原幕次升序**投影现状而非补记时间；坏清单/失败保留正文与待办，支持免费本地恢复与**先透明预览（端点/模型/明文提示/完整消息）再由用户显式确认**的单幕模型补记。
   - [src/core/theater/branchGraph.ts](file:///d:/ai项目/Unbound/src/core/theater/branchGraph.ts)：任意幕次纯本地零调用非破坏性分叉（同步切片记忆账本、原分支零改动）、防环分支家族树与父子分支事实差异对比。
   - 独立开关：`原著防剧透双跳召回`、`分支连续记忆账本` 可独立开关，开启 `纯酒馆模式` 时自动全部旁路，100% 尊重原版预设与角色卡。
2. **本地自动化验证通过（全部退出码 0）**：
   - `npm run typecheck`：通过；`src/core/` 分层纯净度与零人为上限自检通过。
   - `npm run test:unit`：Vitest **9 文件 / 29 用例**全绿（新增 [slice2RecallMemoryBranch.test.ts](file:///d:/ai项目/Unbound/tests/unit/slice2RecallMemoryBranch.test.ts)，含同书两局经 10 轮填充后于请求边界检验分支隔离、原幕次投影压倒晚补记时间、防剧透二跳召回、坏 JSON 保正文与混合对白传闻防护、纯酒馆模式零注入）。
   - `npm run build`：Vite 生产构建通过（91 模块）。
   - `npm run test:e2e`：Playwright **7/7 用例**全绿（19.2s），新增 [slice2-recall-memory-branch.spec.ts](file:///d:/ai项目/Unbound/tests/e2e/slice2-recall-memory-branch.spec.ts) 全链路实测 390×844 手机视口下 3 章 TXT 防剧透二跳召回、坏 JSON 刷新保正文、预览零发送→确认模型补记、零调用分叉与父子事实差异对比。
3. **Android 12 模拟器真原生 E2E 通过（6/6 全绿，WebView `91.0.4472.114`，55s）**：
   - 新增 Case 5（`Slice 2: Lossless Memory Pending, Explicit Repair Preview & Local Branch Fork`）在真原生 SQLite + Java `UnboundBridge` 上实测通过：`pending->repaired(铜钥匙→阿宁), branchTree=2 nodes, zeroModelFork=OK`，`logcat` 零致命报错，真模拟器截图已目视审查。
4. **本地出包成功（Android Slice 2 APK）**：
   - Debug APK：`android/app/build/outputs/apk/debug/app-debug.apk`（SHA-256 `431E5E6133334DA0ACE0148057411BA1BCDE75941219A335C28B8B594DC66C7F`）
   - Release 未签名 APK：`android/app/build/outputs/apk/release/app-release-unsigned.apk`（SHA-256 `112AC42D13EBF20728E99ABBE4395B0A7EE0616E255523F7AEA288B916B01CD7`）
5. **真机实测与 iOS 口径（诚实边界）**：
   - 按 Android 优先闭环，本次未推送 GitHub 触发云端 iOS 编译；
   - **OPPO A72 5G 真机实测**尚待用户覆盖安装验证。

---

## M2 全量收官台账（Slices 3 + 4 + 5：角色档案/命运骰子/零 OOC 导演生图/开放归档互通，2026-12-21）

1. **新增核心纯 TS 模块（零 React/DOM/Capacitor 依赖，零人为上限）**：
   - **Slice 3**：[src/core/theater/castDossier.ts](file:///d:/ai项目/Unbound/src/core/theater/castDossier.ts)（通用世界观角色档案、外貌/穿搭防 OOC 锁定、人物关系网、扮演/对话/旁观互动模式）与 [src/core/theater/fateDice.ts](file:///d:/ai项目/Unbound/src/core/theater/fateDice.ts)（单次合并 0 额外请求命运因果骰子、弹性防连顺/防连崩动量、日常过渡 `calm` 保护、8..16 幕随机冷却稀缺机缘窗口）；`pureTavernMode` 开启时自动完全旁路。
   - **Slice 4**：[src/core/theater/cinemaDirector.ts](file:///d:/ai项目/Unbound/src/core/theater/cinemaDirector.ts) + [src/ui/utils/imageCompress.ts](file:///d:/ai项目/Unbound/src/ui/utils/imageCompress.ts)（`fragment`/`scene`/`throughMoment` 三档原文范围、在场/锁定外貌穿搭零 OOC 导演分镜与角色定妆照、经 `StreamHttpPort` 无 CORS 请求 `/images/generations`、Canvas 压缩后存入 `Directory.Data` 本地画廊，生图失败绝不影响已保存正文）。
   - **Slice 5**：[src/core/archive/simpleZip.ts](file:///d:/ai项目/Unbound/src/core/archive/simpleZip.ts) + [src/core/archive/openArchive.ts](file:///d:/ai项目/Unbound/src/core/archive/openArchive.ts)（`unbound.archive.v1` JSON & 含本地画廊图 ZIP 导出/导入，强制剥离所有凭据字段且永不含 API Key；兼容导入阅境 `yuejing.production.v1` / `yuejing.world.v1` 开放包并自动转换为可用预设）。
2. **本地自动化验证通过（全部退出码 0）**：
   - `npm run typecheck`：通过（`src/core/` 分层纯净度、零 `color-mix`、零人为上限审计全部通过）。
   - `npm run test:unit`：Vitest **10 文件 / 33 用例**全绿（新增 [slice345GameplayAndArchive.test.ts](file:///d:/ai项目/Unbound/tests/unit/slice345GameplayAndArchive.test.ts)）。
   - `npm run build`：Vite 生产构建通过（97 模块，215ms）。
   - `npm run test:e2e`：Playwright **8/8 用例**全绿（6.5s，新增 [slice345-cast-fate-cinema-archive.spec.ts](file:///d:/ai项目/Unbound/tests/e2e/slice345-cast-fate-cinema-archive.spec.ts)）。
3. **Android 12 模拟器真原生 E2E 通过（7/7 全绿，WebView `91.0.4472.114`，总耗时 1m26s 含编包）**：
   - 新增 Case 6（`Slices 3/4/5: Cast Lock, Inline Fate Dice, Native Cinema Shot & YueJing Open Import`）在真原生 SQLite + `Directory.Data` + Java `UnboundBridge` 上实测通过：`fate=🌿 失中得机（因果偏折 -2）, imageHits=1, yjImport=OK`，`logcat` 零致命报错，真模拟器截图 `06-slice34-cinema-fate.png` 已目视审查通过。
4. **本地出包成功（Android M2 全功能 APK）**：
   - Debug APK：`android/app/build/outputs/apk/debug/app-debug.apk`（SHA-256 `2E05A7CEFA92EB756B46DA41B2E9474EF7CBEB612B668BCE2ED9B5E9FC8E07F1`）
   - Release 未签名 APK：`android/app/build/outputs/apk/release/app-release-unsigned.apk`（SHA-256 `14169D35B9006F231170AC028B8CA26646802AC4D77081209943D60B50C9AF85`）
5. **诚实边界（待确认项）**：
   - 已达到 **M2 完整阶段里程碑**；按 Android 优先纪律，暂未擅自推送 GitHub 触发云端 iOS 编译（待主人确认是否现在推送打一版双端 M2 包 / iOS 未签名 IPA）；
   - OPPO A72 5G 与 iPhone 13 真机实测待后续上机核验。

---

## M3 实测验证台账（0.3.0 / Build 3：书内搜索与锚点书签 + 酒馆主题扩展 + AltStore 订阅源，2026-12-21）

1. **新增功能与文档**：
   - [src/core/books/readerSearchBookmarks.ts](file:///d:/ai项目/Unbound/src/core/books/readerSearchBookmarks.ts) + [BookReaderView.tsx](file:///d:/ai项目/Unbound/src/ui/reader/BookReaderView.tsx)：书内字面非重叠正文搜索（精确 `hasMore` 100/101 判定，搜索与关面板不改进度）、首次跳转采样「回到搜索前」原点、以及独立于阅读进度的去重文字锚点书签（`目录 / 书签 / 搜正文` 三页签面板）。
   - [src/core/theme/stThemeImport.ts](file:///d:/ai项目/Unbound/src/core/theme/stThemeImport.ts) + [SettingsView.tsx](file:///d:/ai项目/Unbound/src/ui/settings/SettingsView.tsx)：宽容导入 SillyTavern 主题 JSON（色板 + `custom_css`）与导出/导入 `unbound.theme.v1` 主题包。
   - [docs/altstore-source.json](file:///d:/ai项目/Unbound/docs/altstore-source.json)、[docs/INSTALL_GUIDE.md](file:///d:/ai项目/Unbound/docs/INSTALL_GUIDE.md) 及 [.github/workflows/ci-build.yml](file:///d:/ai项目/Unbound/.github/workflows/ci-build.yml) `v*` tag 自动发布双端 GitHub Release（`Unbound-debug.apk` / `Unbound-release-unsigned.apk` / `Unbound-unsigned.ipa`）。
2. **本地自动化验证通过（退出码 0）**：
   - `npm run typecheck`：通过（`src/core/` 分层纯净度与零 `color-mix` 审计全绿）。
   - `npm run test:unit`：Vitest **11 文件 / 37 用例**全绿（新增 [m3ReaderSearchThemeAltstore.test.ts](file:///d:/ai项目/Unbound/tests/unit/m3ReaderSearchThemeAltstore.test.ts)）。
   - `npm run build`：Vite 生产构建通过（99 模块，393ms）。
   - `npm run test:e2e`：Playwright **9/9 用例**全绿（8.2s，新增 [m3-reader-search-bookmarks-theme.spec.ts](file:///d:/ai项目/Unbound/tests/e2e/m3-reader-search-bookmarks-theme.spec.ts)）。
3. **Android 12 模拟器真原生 E2E 通过（8/8 全绿，WebView `91.0.4472.114`）**：
   - 新增 Case 7 实测通过：`stTheme=OK, bmDedup=1, searchJump=Ch2->ReturnCh1`，`logcat` 零致命报错。
4. **本地出包成功（Android 0.3.0 / versionCode 3）**：
   - `aapt2` 核验：`package='app.unbound.story' versionCode='3' versionName='0.3.0' minSdkVersion='29' targetSdkVersion='36' application-label='未完'`。
   - Debug APK：`android/app/build/outputs/apk/debug/app-debug.apk`（SHA-256 `29201903AC623CD122969743F4DB0D3F6F9D6023CBE40F5718345E02DB48F530`）
   - Release 未签名 APK：`android/app/build/outputs/apk/release/app-release-unsigned.apk`（SHA-256 `AD4F2ECEAE0947A17A74FAB2E63DF958D1B45482474049CCB821EBB89384FE39`）

---

## M3 深度推进台账（视觉精修 + 阅读器深度能力 + 多人群聊舞台与实时检视，2026-12-21）

1. **三阶段落地清单（纯离线、零人为上限、零 `color-mix()`）**：
   - **第一阶段（Soft Editorial 2.0 视觉与交互精修）**：
     - [BookshelfView.tsx](file:///d:/ai项目/Unbound/src/ui/bookshelf/BookshelfView.tsx) + [styles.css](file:///d:/ai项目/Unbound/src/app/styles.css)：书架卡片阅读进度细轨、沙盒前端卡片头部窄屏自然换行修复；
     - [TheaterView.tsx](file:///d:/ai项目/Unbound/src/ui/theater/TheaterView.tsx)：剧场控制台新增 `全部 / 会话 / 记忆 / 人物` 分栏切换，手机单手无需长滑即可定位。
   - **第二阶段（阅读器深度能力）**：
     - [src/core/books/readerExtras.ts](file:///d:/ai项目/Unbound/src/core/books/readerExtras.ts) + [BookReaderView.tsx](file:///d:/ai项目/Unbound/src/ui/reader/BookReaderView.tsx)：按书独立自定义本地正文字体（TTF/OTF/WOFF/WOFF2 二进制魔数校验、内容指纹去重、EPUB iframe 与 TXT 双通道注入、一键「跟随原书」还原且保留阅读位置）；`requestAnimationFrame` 亚像素平滑自动阅读（`dt > 100ms` 丢帧保护、手动触控/滚轮即时暂停、悬浮调速胶囊）；系统语音听书（自然分句保护 `3.14` 小数与闭合引号、倍速/暂停/退出悬浮条）。
   - **第三阶段（多人群聊舞台与实时检视）**：
     - [src/core/theater/groupTheater.ts](file:///d:/ai项目/Unbound/src/core/theater/groupTheater.ts) + [promptAssembler.ts](file:///d:/ai项目/Unbound/src/core/theater/promptAssembler.ts) + [TheaterView.tsx](file:///d:/ai项目/Unbound/src/ui/theater/TheaterView.tsx)：舞台顶部「接戏主讲」横条（`全员叙事` / 指定在场角色 / 一键 `↻ 轮流接戏`，`pureTavernMode` 自动旁路）、抽屉内「本局变量」实时增删编辑器与「本轮命中世界书」实时检视面板。
   - **顺带修复 CI 教训**：[.github/workflows/ci-build.yml](file:///d:/ai项目/Unbound/.github/workflows/ci-build.yml) 中 `publish-release` 补齐 `--repo "$GITHUB_REPOSITORY"`（上次 `v0.3.0` Run `#50716255248` 中 `verify-web`、`build-android`、`build-ios-unsigned` (`Unbound-unsigned.ipa`) 均已成功产出，仅 `publish-release` 因无 checkout 缺 `--repo` 报错）。
2. **本地自动化验证通过（退出码 0）**：
   - `npm run typecheck`：通过（`src/core/` 分层纯净度 + 零 `color-mix()` 检查通过）。
   - `npm run test:unit`：Vitest **12 文件 / 43 用例**全绿（新增 [m3DeepPolish.test.ts](file:///d:/ai项目/Unbound/tests/unit/m3DeepPolish.test.ts) 6 项单测）。
   - `npm run build`：Vite 生产构建通过（101 模块，194ms）。
   - `npm run test:e2e`：Playwright **11/11 用例**全绿（7.4s，新增 [m3-deep-polish.spec.ts](file:///d:/ai项目/Unbound/tests/e2e/m3-deep-polish.spec.ts)）。
3. **Android 12 模拟器真原生 E2E 通过（9/9 全绿，WebView `91.0.4472.114`）**：
   - 新增 Case 8（`M3 Deep Polish: Custom Font Store, Auto-Read Pill, Tabbed Drawer & Group Speaker`）在真原生 SQLite + `Directory.Data` + WebView 91 上实测通过：`font=OK, autoReadPill=OK, speaker=● 沈青崖, drawerTabs=OK, liveVar=OK`，`logcat` 零致命报错。
   - 真模拟器截图 `01-bookshelf-books.png`、`03-epub-hud.png`、`04-theater-native-sse.png`、`07-m3-polish-theater.png` 已逐张目视核验通过。
4. **本地出包成功（Android APK，未自动推送 GitHub）**：
   - Debug APK：`android/app/build/outputs/apk/debug/app-debug.apk`（SHA-256 `562DB54CC29C361B668F59D5B7977BF9F736409D82D209990E307D3BA750718C`）
   - Release 未签名 APK：`android/app/build/outputs/apk/release/app-release-unsigned.apk`（SHA-256 `6559B4475596DEA132A6EA6529B001442122D891E41DA223CE044360BEC9F85A`）
5. **诚实边界**：
   - 按主人要求保持本地迭代、未擅自推送 GitHub；
   - **OPPO A72 5G / iPhone 13 真机实测**尚待上机验证。

---

## 阅境 2.0 典藏美学重构与 95% 功能深度追平台账（波次 1–5，2026-12-22）

1. **五波次全量落地清单（零 `color-mix()`，零人为业务上限，`src/core/` 100% 零平台耦合）**：
   - **波次 1（阅境 2.0 典藏视觉与书架/剧场美学）**：
     - [tokens.ts](file:///d:/ai项目/Unbound/src/core/theme/tokens.ts) + [ThemeProvider.tsx](file:///d:/ai项目/Unbound/src/app/ThemeProvider.tsx) + [styles.css](file:///d:/ai项目/Unbound/src/app/styles.css)：完整移植阅境三色典藏体系——**柔雾（缃叶冷玉 `#F3EEE3 / #1F6B57 / #BD4738`）**、**清朗（天青琉璃 `#EEF4FA / #185B94 / #C66A2B`）**、**墨夜（玄漆鎏金 `#0A0E13 / #D9A95B / #E06B58`）**，切换内置色板自动清理冲突覆写色；
     - [CelestialBackdrop.tsx](file:///d:/ai项目/Unbound/src/ui/components/CelestialBackdrop.tsx)：纯静态 SVG 星轨经纬弧、极光晕染与微尘（仅切页签平缓视差，零空转计时器）；
     - [BookCoverArtwork.tsx](file:///d:/ai项目/Unbound/src/ui/components/BookCoverArtwork.tsx) + [readingTimeLedger.ts](file:///d:/ai项目/Unbound/src/core/books/readingTimeLedger.ts) + [BookshelfView.tsx](file:///d:/ai项目/Unbound/src/ui/bookshelf/BookshelfView.tsx)：EPUB 自动提取真实封面并压缩落盘、3D 书脊折光与朱砂印章典藏封面、「最近品读」焦点大卡、书架检索/排序/`书列↔书墙` 切换、本地阅读时长账本；
     - [storyVisualTheme.ts](file:///d:/ai项目/Unbound/src/core/theater/storyVisualTheme.ts) + [CharacterDeckOverlay.tsx](file:///d:/ai项目/Unbound/src/ui/theater/CharacterDeckOverlay.tsx)：剧场 6 套题材世界观氛围（云岚宣纸/江湖麻纸/绢黄朱印/羊皮古金/深靛星图/雾港铜绿）+ 3 档排版疏密 + 暗夜鎏金「扇面人物手牌」浮层。
   - **波次 2（阅读器终极补齐）**：
     - [txtParser.ts](file:///d:/ai项目/Unbound/src/core/books/txtParser.ts) + [BookReaderView.tsx](file:///d:/ai项目/Unbound/src/ui/reader/BookReaderView.tsx)：EPUB 跨未加载章节离线全书扫描搜索、TXT 手动编码切换（UTF-8 / GB18030 / Big5 / UTF-16LE / Shift-JIS）且保留当前章节；[TheaterView.tsx](file:///d:/ai项目/Unbound/src/ui/theater/TheaterView.tsx) 新增逐幕「朗读」按钮。
   - **波次 3（酒馆高级工坊编辑器与完整排障台）**：
     - [TavernHubView.tsx](file:///d:/ai项目/Unbound/src/ui/tavern/TavernHubView.tsx) + [regexPipeline.ts](file:///d:/ai项目/Unbound/src/core/tavern/regexPipeline.ts) + [requestLog.ts](file:///d:/ai项目/Unbound/src/core/theater/requestLog.ts)：预设条目正文编辑与采样参数（Temperature / Top-P）微调、世界书在线新建/增删条目/蓝绿灯开关与酒馆 JSON 导出、自定义正则规则与实时逐条命中追踪调试器（`traceRegexPipeline`）、持久化脱敏完整请求报文日志（`RequestLogStore`，跨页签与重启保留且永不含密钥）。
   - **波次 4（资料库、前情提要、原著蒸馏、导演重拍与外接向量）**：
     - [dataBankAndRecap.ts](file:///d:/ai项目/Unbound/src/core/theater/dataBankAndRecap.ts) + [promptAssembler.ts](file:///d:/ai项目/Unbound/src/core/theater/promptAssembler.ts) + [TheaterView.tsx](file:///d:/ai项目/Unbound/src/ui/theater/TheaterView.tsx)：独立参考资料库（`DataBankStore`，本地零费用召回注入，`pureTavernMode` 自动旁路）、分支前情提要时间轴、防剧透原著一键离线蒸馏世界书、导演生图多变体切换（`◀ 1/2 ▶`）+ 重拍（`Retake`）+ 全屏灯箱预览 + 场景地点锚点、以及可选 `/v1/embeddings` 外接向量相似度模块。
2. **本地自动化验证通过（退出码全部 0）**：
   - `npm run typecheck`：通过（`src/core/` 分层纯净度 + 零 `color-mix()` 全绿）；
   - `npm run test:unit`：Vitest **13 文件 / 50 用例**全绿（新增 [yuejingParity95.test.ts](file:///d:/ai项目/Unbound/tests/unit/yuejingParity95.test.ts) 含 12 万字 40 章大书解析耗时校验）；
   - `npm run build`：Vite 生产构建通过（108 模块，213ms）；
   - `npm run test:e2e`：Playwright **12/12 用例**全绿（新增 [yuejing-parity-95.spec.ts](file:///d:/ai项目/Unbound/tests/e2e/yuejing-parity-95.spec.ts)）。
3. **Android 12 模拟器真原生 E2E 通过（10/10 全绿，WebView `91.0.4472.114`）**：
   - 新增 Case 9 实测通过：`deck=OK, reqLogs=4, dataBank=OK, regexTracer=OK, theme=ink-night`，`0 unhandled exceptions`，`logcat` 零致命报错；
   - 真模拟器截图（`01-bookshelf-books.png` 柔雾藏书阁、`07-m3-polish-theater.png` 剧场、`08-character-deck.png` 扇面人物手牌、`09-ink-night-bookshelf.png` 墨夜玄漆鎏金）全部目视核验通过。
4. **本地出包成功（Android APK，暂未推云端）**：
   - Debug APK：`android/app/build/outputs/apk/debug/app-debug.apk`（SHA-256 `4512C9DC6AD37BE7EE87FC64E1343C285ADD5F1524F726A98AFE2E7D2B70C525`）
   - Release 未签名 APK：`android/app/build/outputs/apk/release/app-release-unsigned.apk`（SHA-256 `00C7F3311885558D041B063B6F2526E22E0E13AFBC828209D609392E1A440F1B`）
5. **诚实边界**：
   - 代码能力、典藏 UI 质感、工坊深度与 Android 12 模拟器真原生 10/10 均已落地通过；
   - **OPPO A72 5G / iPhone 13 实体真机实测**尚待主人安装上机验收（模拟器通过不冒充真机通过）。

---

## 阶段 1 精雕重构实测台账（全局视觉骨架 + 藏书阁 + 沉浸阅读器，2026-12-22）

1. **三切片落地清单（零 `color-mix()`，零人为业务上限，`src/core/` 100% 纯净，同时面向 iOS 16.6+ 与 Android 12 WebView 91）**：
   - **1A（全局视觉骨架与三色典藏）**：
     - [src/app/App.tsx](file:///d:/ai项目/Unbound/src/app/App.tsx) + [src/core/theme/tokens.ts](file:///d:/ai项目/Unbound/src/core/theme/tokens.ts) + [src/app/ThemeProvider.tsx](file:///d:/ai项目/Unbound/src/app/ThemeProvider.tsx) + [src/app/styles.css](file:///d:/ai项目/Unbound/src/app/styles.css)：桌面宽屏（`≥ 900px`）采用 232px 左侧静谧书脊导航栏 + 居中文学主画布，手机窄屏（`< 900px`）彻底移除冗余全局顶栏 `.ub-topbar`，消灭双顶栏叠罗汉与重复品牌图标；新增 `--ub-on-accent` 修复墨夜鎏金底白字对比度问题；外壳容器使用 `overflow: hidden; overflow: clip` + `scrollTop` 归零保护彻底阻断 WebView `scrollIntoView` 顶栏微移；全站补齐 iOS 竖/横屏 `env(safe-area-inset-*)`（含 EPUB 翻页模式顶部刘海安全区）。
   - **1B（藏书阁深度精修）**：
     - [src/ui/components/BookCoverArtwork.tsx](file:///d:/ai项目/Unbound/src/ui/components/BookCoverArtwork.tsx) + [src/ui/bookshelf/BookshelfView.tsx](file:///d:/ai项目/Unbound/src/ui/bookshelf/BookshelfView.tsx)：承袭 `YueJing` 6 套典藏布面配色（浅深双适配）+ EPUB 真实封面提取；单行紧凑页头 + 可展开「阅读时长账本」面板；严格去重展示（默认编目态顶部「案头正读」Hero 卡 + 下方「其余藏书」从索引 1 开始，每本书永远只出现 1 次）；整卡点击直接阅读，移除裸摆「移除」按钮，将「打开阅读 / 从此处入戏 / 书籍详情 / 移出藏书阁（带二次确认）」收纳进右侧 `⋯` 轻菜单。
   - **1C（沉浸阅读器深度精修）**：
     - 新增纯 TS 模块 [src/core/books/readerPreferences.ts](file:///d:/ai项目/Unbound/src/core/books/readerPreferences.ts) 与独立工作表 [src/ui/reader/ReaderTypographySheet.tsx](file:///d:/ai项目/Unbound/src/ui/reader/ReaderTypographySheet.tsx)、[src/ui/reader/TxtEncodingSheet.tsx](file:///d:/ai项目/Unbound/src/ui/reader/TxtEncodingSheet.tsx)，全面升级 [src/ui/reader/BookReaderView.tsx](file:///d:/ai项目/Unbound/src/ui/reader/BookReaderView.tsx)：4 套独立护眼阅读纸色（`素纸 / 羊皮 / 松绿 / 墨夜`）通过局部 `--ub-rd-*` 与 App 外观彻底解耦；全新底部「排版」工作表顶部固定所见即所得「书页预览」样张卡（字号/行距/段距/页边距/TXT首行缩进/EPUB原书排版与自定义模式/按书本地字体库）；独立「TXT 编码」底表附带实时首段解码预览；目录抽屉净化为 `目录 / 书签 / 搜正文` 三页签。
2. **第二轮「冷眼截图审阅 + 独立只读审计」挑出并修复的真实缺陷（留存教训）**：
   - **Flex 预览卡坍塌**：首轮真截图暴露 `.ub-rd-sheet-body`（flex-column）将无 `flex-shrink: 0` 的 `.ub-rd-preview-card` 压扁成 24px 细缝；已将其独立为固定顶部 `.ub-rd-preview-dock`（`flex-shrink: 0`），并在 [stage1-visual-shelf-reader.spec.ts](file:///d:/ai项目/Unbound/tests/e2e/stage1-visual-shelf-reader.spec.ts) 增加 `height >= 120` 回归断言。
   - **TXT 章节首行重复标题**：首轮截图暴露 `getChapterText` 首行与 `<h2>` 重复渲染；已在阅读器渲染与编码预览中规范化去重并加 E2E 回归断言。
   - **Android WebView 91 滑块默认蓝条**：WebView 91 不支持 `accent-color`；已改用跨引擎 `-webkit-slider-runnable-track` / `-webkit-slider-thumb` 自定义滑块。
   - **手机端书架页头折行松散 & 桌面侧栏三色重复**：重构为手机单行紧凑页头（节省 48px 高度），桌面侧栏改用简洁「↻ 轮换」按钮。
   - **独立审计发现的双端工程隐患全部清零**：`App.tsx` 移除 WebView 91 不支持的 `100dvh`；EPUB 翻页模式补齐 iPhone 刘海顶部安全区与左右页边距联动；滚动进度持久化改为 450ms 节流 + 退出刷盘；修复 EPUB 翻页 `window.pointerup` 监听器泄漏；`⋯` 外部关闭改用 `pointerdown` 兼容 iOS WKWebView；补全模态窗/抽屉 `Escape` 关闭、隐藏 HUD `aria-hidden` + `visibility: hidden` 及全站 `:focus-visible` 焦点环。
   - **第三轮「对标阅境真机截图」深度质感重塑（Round 3 Polish Pass）**：
     - **透明矢量品牌徽章**：将 [UnboundMark.tsx](file:///d:/ai项目/Unbound/src/ui/components/UnboundMark.tsx) 重构为透明背景 SVG 星穹拱门＋翻开书卷＋朱砂星印，彻底告别白底 PNG 贴纸在「清朗 / 墨夜」背景下的违和方块；
     - **精制混天仪月相盘**：新增 [ArmillaryMoonMark.tsx](file:///d:/ai项目/Unbound/src/ui/components/ArmillaryMoonMark.tsx)，按 `YueJing` 正交球面投影算法绘制真实月相＋赤道虚线环＋黄道斜环，点缀在「案头正读」Hero 卡右上角；
     - **彻底消灭手机端冗余双标题与书架密度对标**：移除手机端 `.ub-mobile-slim-header`（同步给 `设置` 页补齐独立编辑页头），将手机底栏升级为「贴底承载轨＋居中悬浮圆角胶囊 Dock」；书架默认切换为阅境同款「2 列画廊书墙」+ 右侧 `[ 田 | ≡ ]` 图标分段药丸，收起封面角标贴纸与冗余控件，改用宽搜索框 + `46×46` 纯图标 `⇅` 排序钮；
     - **阅读器悬浮圆角岛与页签切回置顶修复**：阅读器底部 HUD 升级为居中悬浮圆角岛（带朱砂点＋色条章节标记），展开 HUD 时自动淡隐底层状态条（`is-hud-open`）彻底消除圆角后方露出「菜单」按钮的穿帮；在 [App.tsx](file:///d:/ai项目/Unbound/src/app/App.tsx) 为 `<main>` 补齐切页签自动 `scrollTop = 0` 归零保护（并在 Android 12 Case 10 补齐 `mainScrollTop === 0` 回归断言），彻底修掉从长设置页切回书架时顶头被卷出视野的真实缺陷。
3. **四层诚实验证证据（第三轮最终复测）**：
   - **① 本地自动化验证通过（退出码全部 0）**：
     - `npm run typecheck`：通过（`src/core/` 纯净度 `CORE_VIOLATIONS=0` & 零 `color-mix()` `COLOR_MIX_COUNT=0` 审计全绿）；
     - `npm run test:unit`：Vitest **14 文件 / 52 用例**全绿（新增 [readerPreferences.test.ts](file:///d:/ai项目/Unbound/tests/unit/readerPreferences.test.ts)）；
     - `npm run build`：Vite 生产构建通过（112 模块，336ms，0 动态导入告警）；
     - `npm run test:e2e`：Playwright **13/13 用例**全绿（12.2s，新增 [stage1-visual-shelf-reader.spec.ts](file:///d:/ai项目/Unbound/tests/e2e/stage1-visual-shelf-reader.spec.ts)）；桌面 1280×800 与手机 390×844 在「柔雾 / 清朗 / 墨夜」下的最新截图全部目视复核通过。
   - **② Android 12 模拟器真原生 E2E 通过（11/11 全绿，WebView `91.0.4472.114`）**：
     - 新增 Case 10（`Stage 1 Polish: Single Header, Deduplicated Shelf, Independent Reader Paper Themes & Encoding Sheet`）含 `mainScrollTop === 0` 断言实测通过：`singleHeader=OK, dedupBooks=2, readerThemes=sage+night, appThemePreserved=paper`，Case 3 EPUB 作者 CSS（`h1=center, epigraph=right, indent=36px`）持续全绿，`logcat` 零致命报错；最新真模拟器截图 `10a-stage1-paper-bookshelf.png`、`09-ink-night-bookshelf.png`、`10b-stage1-reader-typography-sage.png` 已逐张放大复核通过。
   - **③ 本地出包成功（Android APK，未自动推送 GitHub）**：
     - Debug APK：`android/app/build/outputs/apk/debug/app-debug.apk`（21,628,155 bytes，SHA-256 `7710F3433D634B4C0D85063F72447848082902A21DC529B676FF92022075924B`）
     - Release 未签名 APK：`android/app/build/outputs/apk/release/app-release-unsigned.apk`（19,126,913 bytes，SHA-256 `1E4303627EEAD4A639A2A245549B81A95AD3C0FE3180693E96A971FC5C63C338`）
   - **④ 真机实测边界**：
     - 尚未在 OPPO A72 5G 或 iPhone 13（iOS 16.6.1+）实体真机上安装实测（且未推送触发云端 iOS IPA 打包）；待主人浏览器验收阶段 1 并确认后续节奏。

---

## 阶段 2 精雕重构实测台账（2026-12-22）

本次范围是文学舞台、人物工作室和导演摄影棚。开工时 `HEAD` 为 `a223f75`，已有阶段 1 的本地改动。按开工前的文件快照核对，书架、阅读器、主题 token、透明品牌标志和混天仪月相源码未改。沿用 232px 桌面侧栏、手机胶囊 Dock 与柔雾、清朗、墨夜三套外观。只读查阅了路线图列出的 13 份阅境 Swift 源码。未更改原生插件或 iOS 工程，未推送。

### 实现与数据边界

- **2A 文学舞台**　[主视图](../src/ui/theater/TheaterView.tsx) 按需加载。[正文与幕尾工具](../src/ui/theater/StageTranscript.tsx) 负责对白着色、三档疏密、重生成、Swipes、取景、朗读、分叉、编辑与删除。标题直达存档。演示流收进设置的诊断工具。[输入区](../src/ui/theater/StageComposer.tsx) 支持点名或轮换主讲、回看定位、本地与 AI 建议。已有草稿时需确认追加，多行快捷回复按完整块去重。AI 建议只取可见情节，不带未发送的草稿。
- **2A 工作表**　[记录与存档](../src/ui/theater/StageRecords.tsx) 展示分支谱系、父子事实差异、原文证据、记忆待办、本地恢复、前情时间轴、搜索与跳转。补记、情境建议、前情润色均先核对路线、正文与费用提示，再单次触发。润色结果不写入事实。请求日志展示脱敏后的文字请求、用时、Token 估算和世界书、召回、资料库命中明细。复制前仍应留意报文含私人剧情。模式、排版、资料、变量各有独立入口。
- **2B 人物工作室**　[身份、心性、外貌、关系](../src/ui/theater/CastStudio.tsx) 按页编辑。已知事实与未知边界分开，发型、眼眸、身形、特征、穿搭、随身物件分别锁定，人物关系按 ID 保存方向、称谓和备注。[暗夜鎏金手牌](../src/ui/theater/CharacterDeckOverlay.tsx) 支持滑动、按键、翻面、点名和恢复全员，直达编辑与定妆。人物状态、口吻、关系和外观约束进入对应叙事或取景提示。
- **2C 摄影棚**　[镜头与地点库](../src/ui/theater/CinemaStudio.tsx) 支持画幅、景别、片段、整幕、高光取景、质感、生图路线和地点选择。开拍前可核对原文和请求。重拍沿用原镜头资料与微调意见，另存版本。定妆支持本机选图和拍摄候选照，明确采用后才更新手牌。请求只发送文字描述，不把已有照片外传，画面也不会改写剧情事实。[画廊存储](../src/core/theater/cinemaDirector.ts) 关联分支、幕次及 Swipe，保存原图与缩略图，分叉继承已采用的定妆照。灯箱支持放大、复制及原图分享或下载。
- **本地持久化与隔离**　[会话存储](../src/core/theater/sessionStore.ts) 分开保存当前存档、每局草稿与正文，串行合并并发写入。原生端使用 SQLite 和私有 `Directory.Data`。第三方卡片只用 `sandbox="allow-scripts"`，校验来源窗口、卡片 ID 和消息类型，变量更新走定向通道。JSON、JSONL、Markdown 和日志可复制。导入保留陌生扩展字段，剥离连接凭据。

### 冷眼审阅、故障与新增护栏

首轮跑通类型检查、Vitest 17 文件 80 项、构建、Chromium 20 项和 Android 12 模拟器 14 项后，检查了首轮 176 张核心截图。按 1280×800、390×844、Android 12 真模拟器逐项对照柔雾与墨夜，另做独立只读复核。以下问题均已修改并加回归。

| 观察到的问题 | 修改与验证 |
| --- | --- |
| 长补记和前情预览把确认操作挤出屏幕 | 单独显示本次请求，正文可滚动，系统提示可展开，固定操作区。只有下方还有内容才提示继续滚动。浏览器和原生断言确认键完整可见。 |
| 氛围选项在手机和桌面都剩孤立的末项，长标题与命运信息抢宽度 | 常规宽度改为两行四列，极窄屏降列。标题压缩分支标记，完整状态可从菜单查看。 |
| 回到最新曾遮挡正文，移入工具行后又在 390px 挤掉第二位主讲人的姓名 | 手机缩短按钮文案，保留读屏名称和轮换键。两人样本的横向裁切从 31px 降至 0。Chromium 与 WebKit 额外核对 320、360、375、390、412px。多人仍可横向滑动，点名后保持所选人物可见。 |
| 手牌背面透影、第二张牌方向不对，Android 第 13 条发现扇面横溢 14px | 全屏背景改为不透明，邻牌按相对位置布局。长档案可滚动，关系可查看与编辑。校验手牌无横溢和双主题背景。 |
| 竖版定妆照在 WebView 91 越过画廊分组，重拍和灯箱版本号不一致 | 约束缩略图比例，元数据排在照片旁。人物相机默认竖幅近景，和横幅分镜分别保存。画廊、幕内切换和灯箱共用版本顺序。 |
| 原生第 4 条发现流式保存时卡片变量丢失，旧任务也有机会覆盖分支与草稿 | 同一存档按字段合并，保留并发变量。分叉、导入、切换、取消与迟到回调分别校验。原生测试同时检查卡片隔离与服务端实际断流。 |
| 异常的 2xx 响应可能被当成空回复而重复请求，生成后写盘失败也可能丢稿 | 支持分片 SSE 和整包 JSON。异常成功响应、收到有效载荷后断流均阻止自动补发。保留已配置的请求前失败或 HTTP 错误备用路线。首次写盘失败后暂存在内存，可复制和仅重试本机保存，退出应用前必须处理。 |
| 长姓名、长段落后部的命中证据不全，冲突或传闻有误记风险 | 识别保留完整姓名、物品与命中段落。待核实内容保留原文，不自动确认为事实。增加长文本、冲突、缺失协议和深层分支测试。 |
| 慢速 SQLite 刷新使原生第 8、9 条过早读取旧状态 | 第 8 条等待实际主讲人。第 9 条用延迟 IndexedDB 回调复现并修复，正则更新时暂停追踪并保留下一条草稿。原生等待规则真实出现，同时断言匹配步骤和替换结果。工坊仅修复此回归和补齐复制路径，阶段 3 改造未启动。 |
| 工作表淡入时正文透过控件，Android 截图在柔雾取景、墨夜菜单及重拍看到相互重叠的字 | 删掉工作表透明度动画，保留轻微位移与减少动态效果支持。对起点、四分之一、半程、终点采样，旧版前三帧失败。修复后 Chromium 与 WebKit 四帧全过。模拟器等待有限动画结束，检查底色、透明度与最终位置。长标题、日志等下拉框统一箭头和省略显示，数据仍完整保留。 |
| 原生第 10 项已选松绿，原有 200 ms 等待有时仍截到素纸，导致第 10b 张图与断言不相符 | 保留阅读器实现。核对主题状态、预览文字与色板，等待绘制后检查 adb 拉回的 PNG。画面未更新时只等待并取图，不重复点击。用旧截图验证，round1 的松绿通过，accept 与 sealed 的素纸都被拒绝。 |

### 冷启动自检复盘

在后续全量回归中，模拟器原有第 1 项出现两次冷启动超时。与其他测试并跑和单独运行都可复现，详见本地 `artifacts/stage2/emu-checked.log`、`emu-solo.log`。拆开计时后，首次共耗时 10,225 ms，其中等待 `vaultInfo` 桥回调 8,526 ms，首次 SQLite 写入 1,302 ms。第二轮共用 204 ms。回调等待时间包含桥初始化和调度，不能据此判断密钥加密慢。诊断记录在 `timings-cold.log`，未计入完整回归。

设置页原先可能在挂载和点击时重复读取密钥库信息。现在共用正在进行的查询，展示准备和读写进度，防止连点，失败可再试。模拟器测试分开等待原生初始化（最多 20 秒）和读写（保留原 10 秒），分别计时，仍核实每项后端和实际往返结果。新增 [浏览器延迟写盘回归](../tests/e2e/stage2-resilience.spec.ts) 对自检中连点和真实写入次数做断言。

上述修改后，`emu-verified.log` 又在第 1 项读写超时。追加诊断发现阻塞可能落在**不同的桥调用**。在 `probe2.log` 中密钥库信息仅耗时 44 ms，首次 SQLite 写入却等了 12,651 ms，第二次写入 253 ms。`probe3.log` 将 JavaScript 的时间戳与 Android 系统日志对齐，首次写入在 22:01:38.280 发起，22:01:46.694 才到达原生端，同期 Android 主线程报告跳过 515 帧。这段时间不能算作 SQLite 执行耗时。

- 同一 Debug APK 与 API 31 设备，停掉本地开发预览后，SwiftShader 的冷读写仍用 10,348 ms。SDK 的自动模式也选中 SwiftShader，测得 8,377 ms。改用宿主机 GPU 后测得 1,521 ms。对照日志为 `probe-novite.log`、`probe-auto.log`、`probe-host.log`。这些数字是单次诊断样本。
- 原生测试现先滚动到自检按钮，等两次绘制帧并确认中心坐标能点中按钮，再点击计时。初始化、界面可点和实际往返分别报时。保留 10 秒读写断言，无额外预热或试错重发。恢复开发预览，在原软件渲染模式复测单项，初始化 343 ms、控件绘制与可点击等待 7,434 ms、实际读写 962 ms，见 `probe-check-sw.log`。
- 本机全量测试默认用 `-gpu host`，启动后记录系统报告的 GLES 渲染器。无可用宿主机 GPU 时可显式使用 `npm run test:android:emu -- -GpuMode software`。同时查主日志和 crash 缓冲区，防止较长的画廊用例挤掉早期崩溃记录。单项诊断不计入全量结果。
- 纸色取样加入后，完整的 14 项已通过，logcat 正常，但 `emu-validated.log` 最后还出现了 PowerShell 的 `InvalidOperationException`。跟踪到模拟器在固定等待结束到 `Stop-Process` 操作之间自行退出。已改为等待本次启动的进程句柄，只有等候超时才尝试结束该进程，未能退出则报错。用 Windows PowerShell 5.1 直接提取脚本的清理段，检查复用、已退出、自然退出、保留运行、超时退出五种情形，详见 `cleanup-probe.log`。本次只修改了 `scripts/test-android-emu.ps1`，随后重新执行全套验证。

### 性能与双端处理

- 剧场独立加载。入口脚本由首轮 644.82 kB 降到 498.07 kB，剧场代码单独 169.89 kB。历史正文按幕复用，输入时不重复渲染全部历史。精修期间在 Windows Chromium 生产构建导入 1,200 幕，预热 5 次后取 30 次输入到读取布局的耗时，中位数 15.3 → 1.3 ms，P90 为 17.0 → 1.6 ms，回看位置保持 97px。详见本地 `artifacts/stage2/bench-pre.log` 和 `bench-post.log`。这是特定样本的输入开销，没有测得实体设备帧率。
- 舞台、工作表、手牌与灯箱用四边安全区，按可视视口响应键盘压缩与平移。文本输入字号至少 16px。浮层支持外侧 `pointerdown`、Escape、焦点恢复与键盘焦点环。桌面与手机测试另模拟了非零安全区、输入中途缩小视口、折叠候选、取消与重新打开。极低可用高度优先保留编辑和发送区域，辅助内容允许在面板内滚动。375×160 的极端可用尺寸下，追加确认需滚动查看。
- 保留 Windows PowerShell 5.1 构建时的哈希检查，修复不同 PowerShell 环境间模块路径和多份 Node 路径干扰。[模拟器脚本](../scripts/test-android-emu.ps1) 限定 AVD 名称、模拟器序列号、API 31 与实际 WebView 91，确认后才清空该测试机的未完数据。只清理本次建立的端口转发与模拟器进程。

### 最终四层验证与本地复核

本轮在 Windows 从头执行，未把此前单项诊断或失败的整轮计为通过。原始日志、前后截图和包检查保存在当前工作区的 `artifacts/stage2/`，随本地交付保留，Git 忽略。以下日志均相对该目录。

| 层次 | 结果与边界 | 本地证据 |
| --- | --- | --- |
| 本地自动化 | `npm run typecheck`、`npm run test:unit`（19 文件，115/115）、`npm run build`（130 模块）、`npm run test:e2e`（Chromium 35/35）全部退出 0。相对阶段 1 增加 5 个单测文件、63 项单测、22 项 Chromium 回归。Windows Playwright WebKit 另跑阶段 2 的 22 项，全部通过。 | `gates-delivery.json`、`type-delivery.log`、`unit-delivery.log`、`build-delivery.log`、`e2e-delivery.log`、`webkit-delivery.log` |
| Android 12 模拟器 | `npm run test:android:emu` 退出 0。WHPX、宿主机 GPU、`unbound_api31`、API 31、WebView `91.0.4472.114`。安装后从模拟器读取的 APK 与本地 Debug 的 SHA-256 相同。14/14 逐项通过，含原有 11 项。WebView 未捕获异常 0，logcat 检查未见致命报错。启动和退出的模拟器 PID 一致。 | `emu-delivery.log`、`native-install-delivery.log`、`delivery/android/` |
| 本地出包 | `npm run build:android:local` 退出 0。Debug 验签通过，Release 未签名。核对了 `app.unbound.story`、minSdk 29、targetSdk 36、arm64-v8a、网络安全配置、SQLite、Filesystem、AndroidKeyStore 和原生流式插件注册及 DEX 符号。两包中 22 个网页构建文件与 `dist/` 逐件哈希一致，测试插画未入包。 | `android-delivery.log`、`apk-delivery.log`、`delivery/apk/` |
| 实体设备 | **尚未实测**。没有安装到 OPPO A72 5G 或 iPhone 13（iOS 16.6.1）。390×844 是逻辑视口。Windows WebKit、Android WebView 自动点击都不能代替真机触控和系统软键盘。未打 iOS IPA，未发版。 | 终审需实测刘海与底部横条、键盘与滑动、系统朗读、剪贴板、图片分享和文件落盘。 |

- `node artifacts/stage2/audit.mjs` 退出 0。`src/app/styles.css` 的 `color-mix` 计数为 0。五份 CSS 中 `color-mix`、`100dvh`、`accent-color` 声明均为 0。38 个领域 TS 文件未检出 React、DOM 专属全局、Capacitor 或上层引用。见 `audit-delivery.log`。补充 WebKit 命令为 `npm exec -- playwright test stage2- --config=playwright.stage2.config.ts --workers=2`。
- [原生新增用例](../tests/android-emu/stage2-native.mjs) 中第 11 项覆盖人物关系、手牌点名、草稿保护与主动辅助。第 12 项覆盖地点库、重拍、定妆采纳、SQLite 分支隔离及三张私有原图。第 13 项复核双主题、输入字号、横向溢出、预览确认键位置与重复请求。原异常兜底移至第 14 项。最终第 1 项的实测时间为初始化 163 ms、等待控件可点 155 ms、实际读写 460 ms。局域网测试使用真实 Java 桥、HTTP SSE 与取消。模型回复和[画廊三张插画](../tests/fixtures/stage2-images.md)由本地测试服务回放。未向真实付费路线发起请求，不据此判断模型的角色还原质量。
- [阶段 2 浏览器主流程](../tests/e2e/stage2-theater.spec.ts)、[异常与恢复](../tests/e2e/stage2-resilience.spec.ts)、[键盘与浮层](../tests/e2e/stage2-focus.spec.ts) 均保留可重复执行的验证。最终复核 1280×800 与 390×844 各 31 界面 × 2 主题，Android 1080×2340 另有 30 界面 × 2 主题，共 184 张。逐项目视复核，浏览器字节相同的图片沿用同图已审结论。另复核原有路径 11 张模拟器截图。首轮 176 张与终版 184 张收在本地 `index.html`，可离线打开，对照主题或首轮与终版。已核验全部 360 张图的尺寸与解码，哈希在 `photos.json`。
- 构建日志保留了 `android.overridePathCheck` 实验选项、`flatDir` 元数据及 SDK XML 3/4 版本提示。没有为消除这些提示改动阶段 2 之外的原生依赖。第 10 项的纸色已通过实际截图取样。`reader-delivery.log` 中，两张松绿画面通过，另外两张提前截到的素纸画面均未通过取样检查。
- 源码、脚本、测试和配置清单共 133 个文件。`source-final.sha256` 的 SHA-256 为 `54864a1eab41ee9ae44a8d1f7c8ebc8b36565afde28f7249883e76d49f10d660`，结束时重算一致。`changes.md`、`stage2-only.diff` 供本地终审，基于开工快照单独列出本次变更，两个原本干净的脚本按开工提交对比。APK 位于 `android/app/build/outputs/apk/`，在 `delivery/apk/` 保留一份同哈希本地副本，后续构建不会覆盖本次副本。独立核对脚本 `node artifacts/stage2/check-evidence.mjs delivery` 检查测试项、源码、原生安装、截图时间和包内容，结果见 `receipt-delivery.json`。

| Android 产物 | 字节数 | SHA-256 |
| --- | ---: | --- |
| `debug/app-debug.apk` | 21,604,128 | `DF76BC2A5E7E59DE557E3D7522F9EF3B2B3B80843D914A1C5116018488B771D7` |
| `release/app-release-unsigned.apk` | 19,178,432 | `A64796B510023CBC72954367CC3D3AEBE5AF3AD7B9E619E9C067D548B4FAA716` |

### 阶段 2 交接

从 `npm run dev` 打开 [常规预览](http://127.0.0.1:5173/)。本机另有[独立试读《雾渡来信》](http://127.0.0.1:52732/)，停止后可在本地构建完成的工作区运行 `node artifacts/stage2/open-sample.mjs`。试读使用独立浏览器存储，首次打开写入合成样本，只回放固定回应。不要在试读库放入密钥或私人资料。可按下列顺序核验。

1. 在手牌看沈青崖的定妆照，滑到阿宁，翻面查看她与沈青崖的关系。
2. 点标题展开父子存档对比，核实铜钥匙的归属。进入本局记忆，先预览再补记。
3. 留下一行草稿，试用行动建议并取消追加，刷新验证草稿仍在。打开第四幕的两版分镜，重拍后查看新旧版本。

已用桌面 Chromium 和手机视口 WebKit 实际走通试读流程，见 `sample-delivery.log`。阶段 2 待主人本地审阅。保留全部改动在本机，未提交、打标签或推送，阶段 3 未开工。

## 阶段 3 工坊实测台账（2026-12-23）

主人单独指定开展[阶段 3](./REBUILD_ROADMAP.md#阶段-3专业级酒馆工坊工作台sillytavern-生态全深度)。起点是包含前两阶段未提交成果的工作区。开工时已有 19 个文件的 115 项单测、35 项 Chromium 和 14 项模拟器测试。保留前两阶段的验收状态。只读查阅路线图所列 11 个阅境 Swift 文件，未写入旧工程。以下时间按本机 UTC+8 记录，日志路径均相对本地 `artifacts/stage3/`，终版以 `polished/` 为准。

### 三个切片与实现取舍

1. **3A 工作台与角色卡**　沿用阅境工坊的分区、角色预览和资料包层次。保留 232px 侧栏、手机胶囊 Dock、透明标志、月相和独立阅读纸色。[工坊](../src/ui/tavern/TavernHubView.tsx)按需加载，桌面横排六签，手机两行，每区独立搜索、新建、导入、导出和空态。全局变量另开工作表。[卡廊](../src/ui/tavern/CharacterGallery.tsx)读 V1/V2/V3、JSON 和 PNG，双块 PNG 优先识别 V3。头像留本机，V2 JSON 导出角色资料。先选预设和开场再入戏。设定用同一个大编辑区逐项切换，预览用变量副本，开局才落入存档。内嵌世界书和正则随卡使用，不重复写到全局。
2. **3B 预设与世界书**　按阅境的编排表、触发条件和扫描面板分开编辑与试算。[预设](../src/ui/tavern/PresetStudio.tsx)编辑主提示、槽位和自定义消息的顺序、开关、角色、正文及深度，六项采样可留空。[世界书](../src/ui/tavern/WorldLibrary.tsx)分设定、触发条件、落位三页，涵盖主次词、四种逻辑、蓝绿灯、大小写、整词、扫描范围、优先级、角色前后、作者注前后和指定深度。试扫支持单书和合并，显示命中依据、未注入原因、最终序号及报文。与真实发言共用[提示词组装](../src/core/theater/promptAssembler.ts)和[槽位布局](../src/core/tavern/promptLayout.ts)。新局默认跟随工坊，手动选择的书目可为空，旧局按其原有选择读取。
3. **3C 正则、回复与资料库**　对照阅境逐条路径和资料分组。[追踪器](../src/ui/tavern/RegexTrace.tsx)区分用户输入、AI 输出、世界书、思考过程及显示、提示词两条路径，可带入卡内规则。复用真实替换、剔除词和深度判断，展示未命中、跳过、无变化、错误和每步差异。回复集可逐条编辑排序，在剧场只追加草稿，保留导入指令原文，不执行脚本或自动发送。[资料库](../src/ui/tavern/DataLibrary.tsx)支持 TXT、Markdown、JSON 和手写笔记。按启用、全局或指定会话和标签筛选，按段显示命中并联动报文。纯酒馆模式排除资料增强。开放归档保存资料和正则顺序，导出可核对原文、复制或下载。

### 数据与兼容边界

- [工坊存储](../src/core/tavern/workshopRecords.ts)把含本机头像或序列化超过 1 MiB 的记录放入私有文件，SQLite 保留索引。这个值只影响放在哪里。资料库正文也用私有文件。先写新文件再换引用，提交回执丢失先回读指针，不能确认时保留文件。坏记录单独报告，不允许覆盖。已保存但刷新失败时只重读，未恢复的资料不会沿用旧值发送。文件名由宿主生成，导入内容不能指定要读写的本机路径。
- [原著蒸馏](../src/core/theater/canonDistiller.ts)从书架和剧场共用[本地提取](../src/ui/tavern/readCanon.ts)。TXT 记录段落和字位，EPUB 记录正文节点路径和字位。阅读器开局允许引用当前可见文字，蒸馏只取已经翻过的文字。书架入口只用已存进度。既有存档的水位不随继续阅读自动前移。自动跟随需原书、编码和进度相符，不能确认当前章位置就不提取该部分。生成后可逐条修改、停用再保存。没有批量重写修复前的历史正文或旧摘录。
- 酒馆扩展字段随原格式保留，剥离连接凭据，编辑后同步原格式中的复合字段，避免已删内容从旧副本重新出现。原生密钥仍走安全存储。第三方 HTML 仅允许 `sandbox="allow-scripts"`。此前掷骰宏默默把骰数改到 100，已去掉。超出安全整数或同步展开成为长任务时保留原宏，不返回部分总和。回归含 223 枚骰子。
- 用 SillyTavern 的[默认 OpenAI 预设](https://github.com/SillyTavern/SillyTavern/blob/591f1ebe607ef8939317be695b4c6235b98ae4fc/default/content/presets/openai/Default.json)和[旧版快捷回复](https://github.com/SillyTavern/SillyTavern/blob/591f1ebe607ef8939317be695b4c6235b98ae4fc/default/content/presets/quick-replies/Default.json)做本地样本。发现 `quickReplySlots[].mes` 导入 3 条显示 0 条，补齐旧格式和重复 ID 的独立编辑。两浏览器均核对 12 个提示定义、两组 11 和 12 项顺序、3 条回复、去凭据和重载后只入草稿。见 `compat/public-before.log`、`polished/public.log`。这组证据限于上述格式与行为，未联调原版插件运行环境。

### 首轮与冷眼审阅

首轮 `unit-first.log` 为 190/190，`browser-first2.log` 为 Chromium 49/49、WebKit 14/14。首次模拟器第 16 项要求 AND_ALL 命中却只给了一个次词。用 `and-all-probe.log` 对照后保留缺词不命中、补上“落雨”命中两种断言，首轮 `emu-first2.log` 为 17/17。先记录 `assessment-before-review.md`，独立只读复核和实拍之后继续修改。

| 实际问题 | 修复与回归 |
| --- | --- |
| 手机角色详情换页，顶部从 12px 移到 258px 再到 90px。正则两页相差 189px。编辑后还会跳回第一条开场。 | 多分段面板固定上沿和工具栏，正文独立滚动。保留预设与开场原始序号，跳过空白项。WebView 91 的方角焦点环改为随控件圆角。见 `first/review.jsonl` 和终版 02–07、24–25。 |
| 预设条目操作数不同，移除键落到下一行下移箭头的正上方。 | 桌面给排序动作固定列，手机另起一行。Chromium 和 WebKit 的 1280、844、681px 横坐标差从 82px 降为 0，680、390、320px 也为 0。见 `order-before.log` 与 `order-after.log`。 |
| 试扫首屏全是设置，看不到触发结果。命中次词红色像错误，蒸馏长标题会压扁蓝灯。 | 折起次要配置，首屏露出命中依据、次词和注入正文。次词用蓝色和文字标记，灯点固定尺寸，长标题可换行。见终版 19–22。 |
| 390px 正则替换与剔除词受共享样式影响仍挤在一行。快捷回复有两个相同的垃圾桶。Markdown 摘要被标题和空行占满。 | 修正移动端网格优先级，分开单条移除与删除整组。卡片显示可读摘要，召回在段内标出命中，编辑和导出保留标记与空行。见 `rx-columns-before.log`、终版 24、28–32 和 36。 |
| 清朗小屏空库提示靠近 Dock，横屏或键盘压缩时编辑区受遮挡。 | [通用工作表](../src/ui/tavern/Workshop.tsx)跟随可视视口高度和偏移，用四边安全区、至少 16px 的输入、外侧 pointerdown、Escape、焦点归还及未保存确认。补测 320×568、390×345、844×390 和 50 行草稿。见[短屏测试](../tests/e2e/stage3-compact.spec.ts)。 |
| 阶段 2 WebKit 曾 21/22。按下与松开之间占位图换成实图会丢点击，卡面回退也能复现。 | 只让按钮内部的可替换图像忽略命中测试，由稳定的外层按钮接收点击。保留灯箱原图交互。`portrait/red.log` 和 `red-card.log` 在修复前复现，`portrait/fixed.log` 为 WebKit 12 项和 Chromium 4 项通过。随后重跑整套。 |

### 跨入口故障与回归

- **同章剧透。** 书架与阅读器曾按章提取，未读的同章密信会出现在开场或召回。TXT、EPUB 四项在 `bank-check/handoff-before.log` 失败。把可见边界和已读边界分开，分页 Range 停在元素时只找该边界之前的正文。读不到可靠位置不扩到整章。两入口、首屏、翻页和入戏后继续阅读见[读书与蒸馏回归](../tests/e2e/stage3-bank-reader.spec.ts)，中间复测 `bank-check/current-handoff-suite.log` 18 项通过。
- **EPUB 与分支。** 收尾首次全量 Chromium 63/65，记录在 `final/00-未通过.md`。分页器的尺寸回调可能先于章节正文到达，快速退出也可能留下旧回调。限定在当前实例、正文就绪后排栏，解除挂载时解绑。对照 `pager/red.log`、`bank-check/lifecycle/prior-tests.log` 和 `production-tests.log`。分叉后等待新草稿时保护输入，面板退出只释放原操作的锁。补回关闭工作表再切档、并发写入和首次开书立即退出的回归。
- **旧值回流。** 首轮存在开场变量覆盖后续手改值、旧世界书进入请求、卡内正则漏出追踪、归档重现已删条目和并发更新丢失后加消息的风险。只合并原消息仍拥有的开场变量，更新后用最新集合组装，重试不重放写入。对照 `additional-first.log` 与 `additional-after.log`、`polish-negative.log` 与 `polish2.log`、`precise-before.log` 和最终 [一致性单测](../tests/unit/stage3Consistency.test.ts)、[浏览器回归](../tests/e2e/stage3-consistency.spec.ts)。中间运行出现过旧构建或 trace 文件占用，均未作终版证据。

### 终版四层验证

同一份 171 文件清单覆盖源码、插件源文件、脚本、测试及配置。终版从类型检查到模拟器结束前后重算一致。`source-polished.sha256` 的 SHA-256 为 `dfbc218d302de2bd07b62af0d1f6cc5a533141d608d61b8027c2e32692c9cbf4`。下面的命令均实际执行，`polished/execution.jsonl` 记录 16 步的完整参数、起止时间、退出码及日志摘要。各项退出码为 0。

| 验证层 | 结果 | 证据，相对 `polished/` |
| --- | --- | --- |
| 本地自动化 | `npm run typecheck`、`npm run test:unit`（24 文件、214/214）、`npm run build`（152 模块）、`npm run test:e2e`（完整 Chromium 69/69）。比开工增加 99 项单测、34 项 Chromium。Windows Playwright WebKit 另跑阶段 3 的 33/33 与阶段 2 的 23/23。 | `typecheck.log`、`unit.log`、`build.log`、`chromium.log`、`webkit3.log`、`webkit2.log` |
| Android 12 模拟器 | `npm run test:android:emu` 为 18/18。WHPX 加速，宿主 GPU，`unbound_api31`，API 31，WebView `91.0.4472.114`。ADB 回读安装包 SHA-256 与 Debug 一致。未捕获 JS 异常 0，logcat 未检出致命崩溃或 JS 语法、引用错误，测试模拟器 PID 3268 正常退出。 | `emulator.log`、`installed-check.log`、`acceleration.log`、`android/` |
| 本地出包 | `npm run build:android:local` 成功。Debug 通过 v2 验签，Release 未签名。两包均为 `app.unbound.story`、0.3.0（3）、minSdk 29、targetSdk 36，含 arm64-v8a。核对网络配置、原生桥注册和流式开始与取消、SQLite、Filesystem、AndroidKeyStore 符号。两包各 27 个网页资源与浏览器生产构建逐件哈希相同，未混入测试插画。 | `apk.log`、`inspection.log`、`desktop-assets.json` |
| 实体设备 | **未实测**。未在 OPPO A72 5G 或 iPhone 13 iOS 16.6.1 上安装。390×844 为逻辑视口。Windows WebKit 不证明 WKWebView 的安全区、软键盘、系统文件选择、剪贴板或分享行为。未构建 IPA，未请求真实模型。 | 仍需真机及真实渠道验收。 |

- `node artifacts/stage3/audit.mjs` 对 43 个领域 TS 文件做静态检查，React、Capacitor、DOM 专属全局及越层依赖违规 0。主样式 `src/app/styles.css` 中 `color-mix` 为 0。所有 10 份 CSS 中 `color-mix`、`100dvh`、`accent-color` 声明均为 0，工坊和剧场受查的 WebView 91 不兼容用法为 0。见 `polished/staticAudit.log`。工坊独立加载，入口脚本 493.59 kB，工坊脚本 93.21 kB。未测得真机帧率。
- 原生第 1 项实测初始化 159 ms、等待界面 153 ms、读写往返 305 ms。第 4 项走 Java UnboundBridge、KeyStore 与本地 HTTP SSE，取消后服务端在 25 个分块中的第 1 个断开，沙盒仅 `allow-scripts`。实测的是原生传输，回复由本地测试服务器回放。
- [原生新增四项](../tests/android-emu/stage3-native.mjs)由[主脚本](../tests/android-emu/run-android-emu-e2e.mjs)调用。第 14 项走 PNG V3、两张 JSON 卡、备选开场、六项采样、世界书、正则、TXT/MD、标签与会话范围。第 15 项重载 SQLite 后只发一次原生 SSE 请求，核验角色、参数、两类世界书、宏及召回段落。第 16 项跑双主题几何检查与 74 张 ADB 实拍。第 17 项核对 90 万汉字及补充平面字符的 2.7 MB 开场白重载和导出。原异常检查移至第 18 项。
- [实拍脚本](../tests/workshop/visit.mjs)走真实控件。1280×800、390×844 与 Android 1080×2340（内容区 393×799）两色首轮各 35 个画面，共 210 张。终版各 37 个，新增空库和 Markdown 导出，共 222 张。逐项目审，字节一致的浏览器截图按 SHA-256 沿用已审结论。含补充 WebKit 的 288 张在内，共 720 张通过尺寸和解码检查。另复核清朗窄屏、旧路径与试用入口，见 `first/review.jsonl`、`polished/review.jsonl`、`polished/other-review.json`、`photos.json`。Android 系统状态栏沿用原生浅色，墨夜内容区未压到系统栏。
- 保留原构建的 `android.overridePathCheck`、`flatDir`、SDK XML 版本和 Gradle 弃用提示，未为消除提示改动原生依赖。APK 在 `android/app/build/outputs/apk/`，以下同哈希副本单存于 `artifacts/stage3/delivery/apk/`。

| 本机副本 | 字节数 | SHA-256 |
| --- | ---: | --- |
| `Unbound-Stage3-Debug.apk` | 21,606,098 | `66D6BAEAD5040A5B752CAE92E341085302ECF8DDE27C18D8E222F878BC946CA7` |
| `Unbound-Stage3-Release-unsigned.apk` | 19,226,119 | `2BFF0702817044505EE25964149E28AD825C39046F17014884BBE46B9B7CC31E` |

### 收尾自检与本机终审

1. 六项目标均有浏览器入口、持久化和回归。世界书、正则与资料库的效果在实际报文中核对。
2. 保留既有布局、阅读纸色与剧场，快捷回复仍只填入草稿。
3. 未给开场、资料、条目数或会话添加字数和大小上限，已核对长开场原文。
4. 旧入口变化只调整相应交互步骤，保留旧用例并增加分支、缩略图和阅读回归。
5. 预览只在本机试算。原生回归确认发言请求一次，截图切换期间没有追加请求。
6. 已回查书架、阅读器、剧场、开放归档和两类缩略图。
7. 浏览器和模拟器均从界面操作，核对原生文件、SQLite 重载及 SSE 请求内容。
8. 已检查焦点、短屏、草稿保护、重载和故障重试，未把模拟器表现推断为真机帧率。
9. 工程验证、模拟器、出包、实体设备分别记录，待主人审阅的项目保持未勾选。
10. 留下单测、浏览器与原生回归、失败复盘和两轮原图。

开工快照和当前文件的对比见本机 `artifacts/stage3/changes.md` 和 `stage3-only.diff`，含原先未跟踪的文件。可用 `node artifacts/stage3/check-evidence.mjs` 复核源码、日志、截图、差异和包哈希，回执在 `delivery/receipt.json`。审阅资料未打入安装包。

1. [常规开发预览](http://127.0.0.1:5173/)使用现有本地数据。[独立试用库](http://127.0.0.1:52734/)使用单独来源，只在空库首次写入合成样本，不配置模型。该进程停止后可在工作区有生产构建时运行 `node artifacts/stage3/review.mjs`。不要在试用库填写真实密钥或私密资料。
2. 点沈青崖，预览第 2 条开场和内嵌资料。进入南汀水志，试扫“渡口亮起一盏灯”，查看渡口暗号和完整报文。正则追踪中试“【台词】他指向河心，「那艘船要回来了。」”。在资料库选择沈青崖的会话，搜索“南汀渡口”，核对段号，修改笔记后刷新。
3. [实拍对照册](http://127.0.0.1:5173/artifacts/stage3/index.html)可切换设备、主题和首轮对照，原图在本机，也可直接打开 `artifacts/stage3/index.html`。桌面 Chromium、移动视口 WebKit 已核验图册及上述试用路径，未见向本机之外发出请求。见 `polished/review-tools.log`。

等待主人本地终审。未提交、打标签、推送或发版。阶段 4 的专项 iOS 审计和同步、大书压测与双端发布准备均未启动。

---

## 阶段 4 精雕重构、iOS 16.6+ 专项体检与全项目终审台账（2026-12-23）

本次接棒续接阶段 4 半成品现场，在严格保持 `d:\ai项目\YueJing` 只读与零自动 `git push` 的前提下，补齐大书极限压测与安全隔离、完成 iOS 16.6+ 逐行专项体检与 `cap:sync:ios` 同步、执行强制二轮「冷眼挑刺视觉精修」及独立只读全项目（阶段 1～4）工程与安全终审，最终跑通完整本地自动化、WebKit、Android 12 真原生模拟器 21/21 回归与本地 APK 出包。

### 一、接棒现场排查与核心功能补齐

1. **设置中心清爽分组重构**：
   - [SettingsView.tsx](../src/ui/settings/SettingsView.tsx) 与 [Appearance.tsx](../src/ui/settings/Appearance.tsx)、[ModelRoutes.tsx](../src/ui/settings/ModelRoutes.tsx)、[RouteEditor.tsx](../src/ui/settings/RouteEditor.tsx)、[OpenArchive.tsx](../src/ui/settings/OpenArchive.tsx)、[Advanced.tsx](../src/ui/settings/Advanced.tsx) 将设置清晰拆分为 4 个独立分区（桌面左侧目录 / 手机二级导航），配套 `exportFile` + 原生双端 `exportCopy` 系统文件保存器与 `CopyButton` 兜底。
2. **进阶 AI 辅助闭环（零静默扣费、独立开关、故障隔离）**：
   - [semanticRecall.ts](../src/core/theater/semanticRecall.ts)：独立 `purpose === 'embedding'` 向量路线需单独授权，真实接入原著防剧透召回与资料库语义排序；未授权、失败或纯酒馆/重生成自动无感回落离线双跳召回，不与正文共享密钥。
   - [peopleSuggestions.ts](../src/core/theater/peopleSuggestions.ts) + [PeopleReview.tsx](../src/ui/theater/PeopleReview.tsx)：正文保存后纯本地零请求提取新人物与外貌变化草稿，在人物工作室显式确认采纳，严格遵守外貌防 OOC 锁。
   - [StageRecords.tsx](../src/ui/theater/StageRecords.tsx)：AI 前情提要润色受独立开关控制，仅在显式点击并经预览确认后单次请求。
3. **大书极限压测与阅读器硬核修复（补齐前任中断缺口）**：
   - **章内精确滚动恢复**：修复 [BookReaderView.tsx](../src/ui/reader/BookReaderView.tsx) 在 TXT 与 EPUB 连续滚动模式下退出前异步刷盘、章内比例 `chapterRatio` 精确存储、重启后按章内比例精准对齐（含 WebKit 极速 `blob:` iframe 补触发 `handleLoad`、高度撑开门控与章节跳转 `restoringScrollRef` 防旧 DOM `onScroll` 覆盖）。
   - **无硬上限全书搜索展开**：保留首次默认 100 条保护首屏渲染，新增 `btn-more-book-hits` 分批展开剩余命中，消除大书搜索硬截断；同时剥离 EPUB 章节 `<script>`/`<style>` 避免 CSS 文本误命中。
   - **EPUB 被动章节防脚本执行**：新增 [epubSanitize.ts](../src/ui/reader/epubSanitize.ts) 包装 `FoliateBook` 的 `sections[i].load()`（连续长卷与 `foliate-view` 分页双模式通吃），剥离 `<script>`/`<iframe>`/`<object>`/`<embed>`/`<applet>`/`<base>`、`on*`、`srcdoc`、`javascript:`/`vbscript:`/可执行 `data:` 负载并注入 `<meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none';">`，同时将连续长卷 `EpubReceiptSectionFrame` 收紧为 `sandbox="allow-same-origin"`（彻底移除 `allow-scripts`）并拦截外站链接导航。
   - **补建 Android 模拟器大书脚本**：新增 [stage4-largebooks.mjs](../tests/android-emu/stage4-largebooks.mjs) 接入 `run-android-emu-e2e.mjs` Case 18–19，通过 `adb run-as` 直接核验真机私有磁盘 `files/unbound/books/` 物理文件 SHA-256 零篡改；修正 [stage3-native.mjs](../tests/android-emu/stage3-native.mjs) Case 17 兼容 Android 12 `dumpsys window` 焦点输出格式。

### 二、第二轮冷眼挑刺精修 + 独立只读全项目终审（阶段 1～4）

结合 Round 1 桌面 1280×800 + 手机 390×844 + Android 12 模拟器双主题实拍与独立只读审计子代理结果，共挑出并实际修复以下真实瑕疵与工程隐患：

| 类别 | 发现的真实问题 | 修复与验证 |
| --- | --- | --- |
| 视觉 / 手机布局 | 390×844 设置子页底部内容紧贴或被悬浮胶囊 Dock 遮住半行字 | [settings.css](../src/ui/settings/settings.css) 移动端 `.ub-container.prefs` 补齐 `padding-bottom: calc(96px + env(safe-area-inset-bottom, 0px))` |
| 视觉 / 质感 | 柔雾与墨夜的路线编辑器中原生复选框呈刺眼浏览器默认亮蓝 | [settings.css](../src/ui/settings/settings.css) 改用纯 CSS `appearance: none` 主题同步复选框（零 `accent-color`、零 `color-mix()`），柔雾冷玉青 / 墨夜玄漆鎏金已在 WebView 91 实拍复核 |
| 视觉 / 层级 | 「高级与诊断」裸线堆砌且空闲态「尚未运行读写自检」呈大块告警色；手机触控返回目录首项残留突兀外框；人物待确认卡片缺少状态徽章层次 | [Advanced.tsx](../src/ui/settings/Advanced.tsx) 升级为三张独立纸面卡片 + 低调空闲状态条；[SettingsView.tsx](../src/ui/settings/SettingsView.tsx) 区分键盘与触控返回焦点；[PeopleReview.tsx](../src/ui/theater/PeopleReview.tsx) 与 [castStudio.css](../src/ui/theater/castStudio.css) 新增圆角身份徽章与结构化外貌属性标签 |
| iOS 16.6+ 致命隐患 | [UnboundBridgePlugin.swift](../native-plugins/unbound-bridge/ios/Sources/UnboundBridgePlugin/UnboundBridgePlugin.swift) 的 `URLSessionConfiguration.ephemeral` 未显式设 `timeoutIntervalForRequest`，被系统静默截断在 60s（慢思考模型与导演生图易报 `-1001`）；`exportCopy` 缺少 iPad Popover 锚点与额外非法字符拦截；`Info.plist` 缺中文语言声明 | 设 `timeoutIntervalForRequest = 600`、`timeoutIntervalForResource = 3600` 与 `deinit` 释放；补全文件名非法字符检查与 `popoverPresentationController` 锚点；[Info.plist](../ios/App/App/Info.plist) 补齐 `zh_CN`/`en` 本地化；[capacitor.config.ts](../capacitor.config.ts) 改为 `ios.contentInset: 'never'` 消除与 `viewport-fit=cover` 双倍边距冲突，并执行 `npm run cap:sync:ios` 同步验证 |
| 安全纵深 / 双端 | 连续滚动 EPUB iframe 冗余带 `allow-scripts`；EPUB 分页模式 `jumpToChapterByIndex` 缺 `foliateViewRef.goTo`；4 处固定浮层/横屏抽屉缺 `safe-area-inset`；Android Bridge 缺少 scheme 校验与错误脱敏 | 连续滚动 EPUB 收紧为 `sandbox="allow-same-origin"` + sanitizer 剥离嵌入标签与危险 `data:`；补齐分页 `jumpToChapterByIndex` 与分页书签摘录；[styles.css](../src/app/styles.css) 与 [BookReaderView.tsx](../src/ui/reader/BookReaderView.tsx) 补齐 `.ub-modal-backdrop` / `.ub-toc-drawer` / `.ub-rd-sheet` / `.ub-reader-floating-pill` 安全区；[UnboundBridgePlugin.java](../native-plugins/unbound-bridge/android/src/main/java/app/unbound/bridge/UnboundBridgePlugin.java) 补齐 `http`/`https` 校验与错误脱敏 |

### 三、全项目终版四层诚实验证证据

| 验证层 | 实测结果 | 实测细节与边界 |
| --- | --- | --- |
| **1. 本地自动化验证** | **全部退出码 0** | `npm run typecheck` 通过；`npm run test:unit` **28 文件 / 293 用例全绿（711ms）**；`npm run build`（168 模块，150ms）；静态审计全站 11 份 CSS `color-mix()`/`100dvh`/`accent-color` 均为 `0`、`src/core/` 跨层违规为 `0`；`npm run test:e2e` 全量 Chromium **77/77 全绿**；阶段 4 WebKit 回归 **8/8 全绿**（含 192 章 88.3 万字大 TXT `restoredRatio=0.3799`、144 章带图 66.2 万字大 EPUB `restoredRatio=0.3799` 与双模式脚本阻断）。终版 1280×800 与 390×844 柔雾/墨夜截图保存于本地 `artifacts/stage4/polished/` 并已逐张目审。 |
| **2. Android 12 模拟器真原生实测** | **21/21 全绿，退出码 0** | WHPX 硬件加速 + 宿主 GPU（`unbound_api31`，API 31，WebView `91.0.4472.114`）。Case 18 大 TXT（192 章 / 883,205 汉字 / 2,901 KB：冷开 189ms、长滚 236 屏、重启恢复 0.38、全书搜 85ms、`files/unbound/books` SHA-256 一致）；Case 19 大 EPUB（144 章 / 662,405 汉字 / 2,765 KB：冷开 452ms、作者 CSS + SVG 保留、长滚 232 屏、重启恢复 0.38、全书搜 852ms、SHA-256 一致）；Case 20 阶段 4 设置/原生向量批处理/人物建议（26 张 ADB 实拍、独立密钥、0 额外扣费）；Case 21 WebView 未捕获异常 **0**，`logcat` 零致命报错。终版 Android 12 截图均已逐张目审通过。 |
| **3. 本地出包与 iOS 同步** | **Android APK 出包成功；iOS 同步成功** | `npm run build:android:local` 与 `npm run cap:sync:ios`（3 个原生插件：`sqlite`、`filesystem`、`unbound-bridge`）均退出码 0。<br>• Debug APK：`android/app/build/outputs/apk/debug/app-debug.apk`（21,622,470 bytes，SHA-256 `62DB8C0AB177DFE4912BA75F9988469BC93535BEE287FCF6835439DC88B4A211`）<br>• Release 未签名 APK：`android/app/build/outputs/apk/release/app-release-unsigned.apk`（19,248,280 bytes，SHA-256 `F13A2B17C3BDA25894B41B3EA83A209D4185E4639859CCDCF89A1F1CB3EB36BD`）<br>• **iOS 未签名 IPA**：尚未推送 GitHub 触发 `macos-26` 云端编译（按铁律严格等待主人验收拍板）。 |
| **4. 实体真机实测** | **尚未执行（诚实边界）** | 尚未在 OPPO A72 5G 或 iPhone 13（iOS 16.6.1）实体设备上安装实测；模拟器通过、WebKit 回归与本地出包均不冒充真机通过。 |


---

## v0.4.0（Build 4）封版前全量审计加固实测台账（2026-12-23）

依据 [PRE_RELEASE_AUDIT.md](./PRE_RELEASE_AUDIT.md) 清单，按「批次 A（P0 真机硬伤 & 双端原生桥）→ 批次 B（P1 核心稳定性与双端体验）→ 批次 C（P2 旗舰质感补丁、代码清理与 v0.4.0 发包卫生）」全量逐项修复并勾选完毕（17/17 全部 `[x]`），严格遵守 `d:\ai项目\YueJing` 只读、`src/core/` 零 UI/Capacitor 引用、零 `color-mix()`/`100dvh`/`accent-color`、零人为业务上限与未获批准不 `git push` 铁律。

### 一、三大批次落地摘要

1. **批次 A（A1～A5，P0 真机硬伤 & 双端原生桥）**：
   - **A1 空白剧场首发防锁死**：[useNarration.ts](../src/ui/theater/useNarration.ts) `useStageDraft` 按草稿键独立记录编辑版本并在切换会话时仅清理原键持久化草稿、不再将 `value` 误写回旧 `@opening`，彻底消除首次发送后输入栏与顶栏永久锁死。
   - **A2 EPUB 分页触控区与自定义字体**：[BookReaderView.tsx](../src/ui/reader/BookReaderView.tsx) 通过 `frameElement.getBoundingClientRect().left + e.clientX - hostRect.left`（含跨视口取模兜底）精准换算第 2 页起的左/中/右三区点击，并补齐 `pointercancel` 保护与分页 iframe `doc.fonts` 自定义字体注入。
   - **A3 工坊与剧场统一原生导出**：[Workshop.tsx](../src/ui/tavern/Workshop.tsx)、[StageUI.tsx](../src/ui/theater/StageUI.tsx)、[StageRecords.tsx](../src/ui/theater/StageRecords.tsx) 全部改走 [exportFile.ts](../src/ui/components/exportFile.ts)（真机走 `UnboundBridge.exportCopy()`），清理非法文件名字符并反馈导出状态。
   - **A4 双端原生桥与 TS 适配器加固**：[unboundBridgeAdapter.ts](../src/adapters/bridge/unboundBridgeAdapter.ts) `abort()` 同步兜底 settle；[UnboundBridgePlugin.swift](../native-plugins/unbound-bridge/ios/Sources/UnboundBridgePlugin/UnboundBridgePlugin.swift) 隔离 `@MainActor ExportPickerCoordinator`（含 `presentationControllerDidDismiss` 防永久锁死与 `view.window != nil` 校验）、重构为 `URLSessionDataDelegate` 整块分片推送（性能大幅提升且消除 Swift 5.9/6 并发捕获隐患）、`GET`/`HEAD` 不附 body、默认 `Accept-Encoding: identity`、错误保留 `domain + code + 简述` 且保证每个 `streamId` 恰好发一次终结事件；[UnboundBridgePlugin.java](../native-plugins/unbound-bridge/android/src/main/java/app/unbound/bridge/UnboundBridgePlugin.java) 校验文件名、包裹 `startActivityForResult` 防无文件管理器崩溃、`openOutputStream("wt" → "w")` 回落、SSE 默认 `Accept-Encoding: identity`、统一重复 `streamId` 拒绝、提前中止发 `streamDone`、覆写 `handleOnDestroy()`、KeyStore `SharedPreferences` 改用同步 `commit()` 并通过 `KeyInfo.isInsideSecureHardware()` 真实汇报 `hardwareBacked`。
   - **A5 沙盒 HTML 卡片严格 CSP 与高度稳定**：[SandboxedHtmlCard.tsx](../src/ui/sandbox/SandboxedHtmlCard.tsx) 注入 `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:;` CSP 并加 `referrerPolicy="no-referrer"`，以 `#__ub_card_root` 测量真实高度（允许折叠回缩、防 `height: 100%` 死循环、设 16384px GPU 纹理防崩上限），合并节流 `unbound:setvar`，切主题经 `MessagePort` 热推 CSS 变量而不销毁卡片交互态。
2. **批次 B（B1～B9，P1 核心稳定性与双端体验）**：
   - **设置与向量（B1～B4）**：[RouteEditor.tsx](../src/ui/settings/RouteEditor.tsx) 改回原址自动恢复保留原密钥且切换协议不清空用户自定义网址；[OpenArchive.tsx](../src/ui/settings/OpenArchive.tsx) 允许在本地存在损坏记录时容错检测冲突并导入恢复；[dataBankAndRecap.ts](../src/core/theater/dataBankAndRecap.ts) & [semanticRecall.ts](../src/core/theater/semanticRecall.ts) 向量请求按 `≤ 24` 条分批并按 `WeakMap<StreamHttpPort>` + 路由版本 + 内容哈希缓存，且补齐 `{ resume: true }` 续写向量召回；[ModelRoutes.tsx](../src/ui/settings/ModelRoutes.tsx) 透出明确中文校验报错，[peopleSuggestions.ts](../src/core/theater/peopleSuggestions.ts) 按成对引号逐一剥离防未闭合引号吞掉剩余正文。
   - **阅读器与书架（B5～B7）**：真实可视段首 `quoteAnchor` + 章内精确 `chapterRatio`/`cfi` 书签与搜索高亮定位及「回到搜索前」精准还原；持久化 `epubFlowMode`、切模式重载当前章与分页重开优先 `goTo(cfi)`；EPUB 滚动 iframe 缩小字号正常回缩；[readAnchor.ts](../src/ui/reader/readAnchor.ts) 邻近探测 + TreeWalker 兜底且保留同章有效水位；滚动 rAF 节流、远离视野 EPUB 释放 `sec.unload()` 与搜索取消守卫、前置插章 `scrollTop` 补偿；读书计时锁屏/切后台自动停计且串行写入 + 本地日历日连读天数；横屏左右安全区与悬浮胶囊去重安全区；补入 `utf-16be` 并剥离强制重解码 BOM；删书级联清理书签与字体偏好；书架增量封面缓存不闪烁、持久化布局/排序、放宽 iOS 16 文件 MIME、同步 `<meta name="theme-color">` 与 Android 默认浅底；听书强引用 `utt` 防 iOS GC、40ms 取消启动、支持多章续读推进进度并按正文语种自适应 `lang`。
   - **剧场与导演（B8～B9）**：[CinemaStudio.tsx](../src/ui/theater/CinemaStudio.tsx) 按 `session.id` + `turnId`/`castId` 校验不再因无关 `updatedAt` 丢弃付费生图；删会话清理孤儿图片（保留分叉子会话仍在使用的定妆照）、会话级资料库与内存 `recoveries`；`globalVarsPatch` 增量合并；类型化 `StageRequestError` 替代字符串判断；原著蒸馏局部刷新 `worldBooks`；流式思考模型实时展示 `思考中（N 字）…` 与可展开预览；活跃流式期间切换主导航弹出内联确认保护；手机键盘 `ResizeObserver` 追底防误切回看、`visualViewport.scale` 容差与键盘态去重底部安全区；手牌仅横向确认拖动且排除 `.ub-hand-bio` 才 `setPointerCapture`；灯箱改用 `ObjectURL` 并在卸载时 `revokeObjectURL`、以 `onClick` 区分背景关闭、`copyImage` 不再往剪贴板塞多 MB base64；放宽 `.jsonl` 选择器与状态栏直接可见「停止朗读」按钮。
3. **批次 C（C1～C3，P2 旗舰质感补丁、代码清理与 v0.4.0 卫生）**：
   - 新增删除角色（[castDossier.ts](../src/core/theater/castDossier.ts) / [CastStudio.tsx](../src/ui/theater/CastStudio.tsx)）、画廊与灯箱删单图及灯箱左右切换同幕变体（[CinemaStudio.tsx](../src/ui/theater/CinemaStudio.tsx) / [CinemaMedia.tsx](../src/ui/theater/CinemaMedia.tsx)）、删自定义预设条目（[preset.ts](../src/core/tavern/preset.ts) / [PresetStudio.tsx](../src/ui/tavern/PresetStudio.tsx)）、舞台顶栏待审人物与待补记小红点/计数角标、命运骰子气运 1–10 滑块/步进器与模式切换、单幕一键复制正文、剧场资料库全局/本局作用域选择、阅读器 HUD 上/下章与 EPUB 按 `sectionIndex` 高亮自动滚入及 `#fragment` 锚点、书架封面墙进度细条 / 44px 页头触达区 / 底行 `⋯` 自动上翻、**彻底以优雅内联确认替换全部 8 处 `window.confirm()`（0 处残留）**。
   - 合并重复 `cosineSimilarity`、统一 `cinemaDirector.ts` 可见正文清洗复用 `assistanceText`、统一 `DataBankDocument` 导入路径、清理 `BookCoverArtwork` 冗余 `author` prop 与确认无引用的旧版死 CSS。
   - 同步版本号至 **`0.4.0`（Build 4）**（[package.json](../package.json)、[android/app/build.gradle](../android/app/build.gradle)、[project.pbxproj](../ios/App/App.xcodeproj/project.pbxproj) 并移除 Debug 残留 `-D COCOAPODS`、[openArchive.ts](../src/core/archive/openArchive.ts)、[UnboundBridge.podspec](../native-plugins/unbound-bridge/UnboundBridge.podspec)、[altstore-source.json](./altstore-source.json)），加强 [.github/workflows/ci-build.yml](../.github/workflows/ci-build.yml) iOS IPA 版本/符号/字节数核验与 Release 说明，将零散 `playwright.stage2/3/4.config.ts` 归并整洁为 [tests/playwright.webkit.config.ts](../tests/playwright.webkit.config.ts)。

### 二、本轮留存教训

- **React 条件 return 后的 Hook 顺序陷阱**：重构期间 `AppShell` 曾将新增的 `requestTabChange = useCallback(...)` 放在 `if (readingBook) return ...` 之后，导致打开阅读器时触发 React Error #300；已移至条件返回前并通过 80/80 E2E 与 21/21 模拟器全绿回归。
- **跨测试向量缓存隔离与凭据门控**：向量缓存绑定 `WeakMap<StreamHttpPort>` + `profile.id/updatedAt`，且先校验 `getProfileApiKey` 再查缓存，既保证单应用实例跨幕高效命中，又杜绝跨测试污染或绕过失效凭据。

### 三、最终四层诚实验证证据

| 验证层 | 实测结果 | 实测细节与边界 |
| --- | --- | --- |
| **1. 本地自动化验证** | **全部退出码 0** | • `npm run typecheck`：通过<br>• `npm run test:unit`：**31 文件 / 302 用例全绿（960ms）**（新增 `batchAP0.test.ts`、`batchB.test.ts`、`batchC.test.ts`）<br>• `npm run build`：168 模块生产构建通过（245ms）<br>• 静态边界审计：`CSS_VIOLATIONS=0`（零 `color-mix()`/`100dvh`/`accent-color`）、`CORE_VIOLATIONS=0`（`src/core/` 100% 纯 TS）、`CONFIRM_VIOLATIONS=0`（0 处 `window.confirm()`）<br>• `npm run test:e2e`：全量 Chromium **80/80 全绿（1.4m）**（新增 `pre-release-audit.spec.ts` 3 项回归）<br>• `npm run test:e2e:webkit`：WebKit 手机视口关键回归 **12/12 全绿（22.9s）**<br>• 桌面 1280×800 与手机 390×844 双主题（柔雾/墨夜）冷眼复查截图已全部目视审阅通过。 |
| **2. Android 12 模拟器真原生实测** | **21/21 全绿，退出码 0** | `npm run test:android:emu` 在 WHPX + 宿主 GPU（`unbound_api31`，API 31，WebView `91.0.4472.114`）上全量跑通 **21/21**（4m31s）：涵盖原生 SQLite/Filesystem/AndroidKeyStore、新版 Java `UnboundBridgePlugin` 局域网 HTTP SSE 与提前中止流（`abort=OK, serverDisconnectAfterChunks=1/25`）、`blob:` 低内存画廊、2.7 MB 长卡重载导出、88.3 万字大 TXT（236 屏、冷开 369ms、恢复 0.38）与 66.2 万字大 EPUB（232 屏、冷开 671ms、恢复 0.38）、160+ 张 ADB 实拍几何校验、WebView 91 未捕获 JS 异常 **0**、`logcat` 零致命报错。模拟器截图已目视审阅通过。 |
| **3. 本地出包与 iOS 同步** | **Android APK 出包成功；iOS 同步成功** | • `npm run build:android:local`（v0.4.0 Build 4）退出码 0：<br>&nbsp;&nbsp;- Debug APK：`android/app/build/outputs/apk/debug/app-debug.apk`（21,639,794 bytes，SHA-256 `547E04BC4B2509885471874F88365CD4238AD2615144AC893B802560A4CF8F7B`）<br>&nbsp;&nbsp;- Release 未签名 APK：`android/app/build/outputs/apk/release/app-release-unsigned.apk`（19,257,239 bytes，SHA-256 `2AB7EEE0318B211599F2D03DFE13683EC3C25623643555DF35EDB56D9F874E27`）<br>• `npm run cap:sync:ios` 退出码 0（3 个插件含 `unbound-bridge@0.1.0` 已同步到 `ios/App/CapApp-SPM/Package.swift` 与 `ios/App/App/public`）。<br>• **iOS 未签名 arm64 IPA**：尚未推送 GitHub 触发 `macos-26` 云端编译（按指示等待主人确认后提交并推送 `v0.4.0`）。 |
| **4. 实体真机实测** | **尚未执行（诚实边界）** | 尚未在 OPPO A72 5G 或 iPhone 13（iOS 16.6.1）实体设备上安装实测；本地验证、WebKit、Android 12 模拟器通过与本地出包成功均不冒充真机通过。 |


---

## 阶段五 · 切片 5A 实测台账（全站视觉底座、基础组件重铸与声震引擎，2026-12-23）

严格对照 [STAGE5_CRAFT_SPEC.md](./STAGE5_CRAFT_SPEC.md) 与 [AGENTS.md](../AGENTS.md) 第 7 节门禁完成阶段五首个垂直切片（**5A**），零 `color-mix()`、零 `100dvh`、`src/core/` 保持 100% 零 React/DOM/Capacitor 耦合、`d:\ai项目\YueJing` 零改动，严禁擅自 `git push`。

### 一、落地清单

1. **清除杂乱背景装饰与重塑品牌徽章**：
   - 彻底移除 `src/ui/components/CelestialBackdrop.tsx` 及全部 `.ub-celestial-backdrop` 漂浮圆点/虚线圆弧/极光脏底样式；
   - 重绘 [UnboundMark.tsx](../src/ui/components/UnboundMark.tsx) 为「未封之卷 · 纸墨装帧」极简矢量徽标（无虚线环、无白底贴纸）；
   - 彻底移除设置页顶部「翻至此页，故事由你续写」文青标语卡片与浮动月牙，替换为承载真实实时字号/圆角/纸墨信息的活体样张卡；清除 `BookshelfView.tsx` 中 `EPUB · 文字占位` 工程文案与旧虚线圆圈空状态。
2. **离线内置思源宋体双字族骨相与三套精装纸墨令牌**：
   - 安装开源商用友好（OFL-1.1）`@fontsource-variable/noto-serif-sc`，在 [main.tsx](../src/main.tsx) 全量按 Unicode-Range 分片离线打包 `.woff2`（单包覆盖 200–900 全字重，零联网）；
   - 在 [tokens.ts](../src/core/theme/tokens.ts) 暴露 `--ub-font-serif` / `--ub-font-reading`（思源宋体）× `--ub-font-ui`（无衬线 + `tabular-nums`）与全站字阶/动效曲线令牌（`--ub-ease-spring` / `--ub-ease-snap` / `--ub-ease-press`）；
   - 重调三套材质并经单测校验全部文本与按钮对比度满足 WCAG AA：
     - **柔雾（Paper）**：暖棉纸 `#F4EFE6` → 浮纸 `#FCF9F2` + `1px` 暖白高光边 `rgba(255,253,248,0.85)` + 极细墨线 `rgba(38,32,24,0.08)` + 松烟深墨 `#24352E` + 朱印 `#B53E2F`（彻底去除灰绿脏雾渐变）；
     - **清朗（Clear）**：冷宣纸 `#F3F5F7` → 纯白 `#FFFFFF` + 靛青主墨 `#1A2736`；
     - **墨夜（Ink-Night）**：深漆黑 `#0F1215` → 暗房 `#171B20` + 暖香槟金 `#D4B06A` + `rgba(212,176,106,0.14)` 微金细边。
3. **可复用 5A 基础组件原语与全局导航重塑**：
   - 新增 [src/ui/components/primitives/](../src/ui/components/primitives/index.ts)：`useSlidingIndicator` / `SlidingSegmented`（纯 GPU `translate3d` 共享滑动光囊）、`useSheetDragDismiss`（原生下拉阻尼关闭 + 向上橡皮筋阻力）、`FolioSwitch`（弹簧滑珠开关）、`ToastProvider` / `useToast`（存档墨囊轻提示）、`EmptyState`（克制单色墨线空状态）；
   - 全量接入：`SettingsSheet`、`StageSheet`、`Workshop.Sheet`、`ReaderTypographySheet`、`TxtEncodingSheet` 均具备顶部极简拉手条与下拉阻尼关闭；工坊六分区、设置路线分段、书架墙/列切换、EPUB 排版分段均升级为共享滑动光囊；
   - **移动端悬浮 Dock** 升级为 GPU 滑动光囊 + 激活图标微弹；**桌面端 232px 侧栏** 移除左下角笨重三卡片，升级为单行极简「三色墨滴切换器」与左侧滑动朱印书签细线。
4. **真机触感反馈与程序化拟物微音效底座**：
   - 安装 `@capacitor/haptics@8.0.3` 并同步至 Android 与 iOS 原生工程（4 个原生插件）；
   - 新增纯 TS 偏好与碰撞声学映射 [feedbackPrefs.ts](../src/core/theme/feedbackPrefs.ts) 及统一服务 [tactileFeedback.ts](../src/ui/feedback/tactileFeedback.ts)（真机走原生线性马达 / Taptic Engine、Web 静默无报错降级；Web Audio API 零音频文件程序化合成纸页/拨动/撞击微音效，支持速度映射复用至 5C 因果骰）；
   - 在 [Appearance.tsx](../src/ui/settings/Appearance.tsx) 暴露独立开关「触感反馈」「拟物微音效（含试听轻音）」「减少动态效果（支持系统及应用内双开关）」并持久化至 `StoragePort`。

### 二、本轮留存教训与根因修复

- **阅读器快速目录跳转后返回书架进度回退竞态**：引入离线字体加载时机变化后，`stage3-bank-reader.spec.ts:375` 稳定暴露出一条既有真实竞态——用户在第 1 章滚动挂起 450ms 防抖存档后，若通过目录点击 `jumpToTxtChapter` 跳往第 2 章并迅速返回，旧的 `pendingProgressRef`、`scrollRafRef` 与未串行化的 `BookStore.updateProgress` 会把第 1 章写回覆盖第 2 章。已在 [BookReaderView.tsx](../src/ui/reader/BookReaderView.tsx) 增加单调 `restoreGuardEpochRef` 与 `cancelPendingProgress()`（同步取消 `progressTimerRef` 与 `scrollRafRef`），并在 [bookStore.ts](../src/core/books/bookStore.ts) 串行化 `updateProgress` 写队列，彻底消除该隐患。
- **墨夜模式未开启开关对比度审丑返工**：首轮 `390×844` 与 `1280×800` 目视审丑发现墨夜态未开启滑珠与深色轨道对比度不足、手机书架主题胶囊偏厚，已当场返工补足暖银灰高光滑珠与收紧胶囊高度，并经二次截图及 Android 12 实拍确认。

### 三、四层诚实验证证据

| 验证层 | 实测结果 | 实测细节与边界 |
| --- | --- | --- |
| **1. 本地自动化验证** | **核心全绿** | • 静态审计：`color-mix()=0`、`100dvh=0`、`CelestialBackdrop=0`、`src/core/` 越层 `=0`<br>• `npm run typecheck`：退出码 0<br>• `npm run test:unit`：**32 文件 / 307 用例全绿**（更新 `themeTokens.test.ts` 含三套主题 WCAG AA 对比度校验，新增 `stage5aFeedback.test.ts`）<br>• `npm run build`：179 模块生产构建通过（离线打包全部 `noto-serif-sc` `.woff2` 分片）<br>• `npm run test:e2e`（Chromium）：**81/81 全绿（100% 零回退）**，含新增 `stage5a-foundation.spec.ts`（覆盖无杂乱背景、离线宋体加载、滑动光囊、三色墨滴、触感/音效/减少动态持久化、下拉阻尼关闭）<br>• `npm run test:e2e:webkit`（移动 WebKit 模拟）：**78/81 通过**（`stage5a-foundation.spec.ts` 及全部阶段 1～4 回归全绿；仅 3 项既有旧用例因移动 WebKit 不支持 `mouse.wheel`、无 Windows `speechSynthesis` 与快速双击竞态未过，非 5A 回归）<br>• `1280×800` 与 `390×844`（柔雾 + 墨夜双主题）Chromium / WebKit 截图已逐张 `read_file` 目视审阅并通过。 |
| **2. Android 12 模拟器真原生实测** | **22/22 全绿，退出码 0** | `scripts/test-android-emu.ps1` 在 WHPX + GPU 硬件加速 `unbound_api31`（API 31，WebView `91.0.4472.114`）上全量跑通 **22/22**（4m09s），含新增 **Case 21（Stage 5A）**：`celestial=0, serif=NotoSerifSC, dockSlide=19->288, haptics+foley+reducedMotion=OK`；Case 22 未捕获 JS 异常 **0**，`logcat` 零致命报错。真模拟器实拍图 `21a-stage5a-paper-settings.png`、`21b-stage5a-ink-settings.png`、`21c-stage5a-paper-bookshelf.png`、`09-ink-night-bookshelf.png` 均已逐张目视审查通过。 |
| **3. 本地出包与 iOS 同步** | **Android APK 出包成功；iOS 同步成功** | • `npm run cap:sync:android` & `npm run cap:sync:ios` 退出码 0（均已同步 4 个原生插件，含 `@capacitor/haptics@8.0.3`）<br>• `npm run build:android:local` 退出码 0：<br>&nbsp;&nbsp;- Debug APK：`android/app/build/outputs/apk/debug/app-debug.apk`（27,750,554 bytes，SHA-256 `34DA3652ABC16D20FF1FF5FB8BABC6032D05C4CA2C309A31EAD5D051CAF2F4B4`）<br>&nbsp;&nbsp;- Release 未签名 APK：`android/app/build/outputs/apk/release/app-release-unsigned.apk`（25,351,406 bytes，SHA-256 `FE7690D14FE2A4A332E0EEC0DAA7A240D3B1D8E4352AE46B7070E806E4D3E43A`）<br>• **iOS 未签名 arm64 IPA**：按约束未执行 `git push`，尚未触发云端 `macos-26` 出包。 |
| **4. 实体真机实测** | **尚未执行（诚实边界）** | 尚未在 OPPO A72 5G（Android 12）或 iPhone 13（iOS 16.6.1）实体机安装实测（特别是实体线性马达震感、真机外放微音效音量与物理手感需实机体验验收）；模拟器通过与出包成功不冒充真机通过。 |


---

## 阶段五 · 切片 5B 实测台账（藏书阁与沉浸阅读器全量精雕，2026-12-23）

严格对照 [STAGE5_CRAFT_SPEC.md](./STAGE5_CRAFT_SPEC.md)（含「七大反毕业设计感禁令」与切片 5B 全范围验收标准）及 [AGENTS.md](../AGENTS.md) 第 7 节完成阶段五第二个垂直切片（**5B**），严守零 `color-mix()`、零 `100dvh`、零 `accent-color`、`src/core/` 纯 TS 分层、GPU 合成 60 帧与「减少动态」无障碍降级红线，`d:\ai项目\YueJing` 保持只读零改动，未执行 `git push`。

### 一、落地清单

1. **独立出版社精装硬壳书封（`BookCoverArtwork` 重铸）**：
   - 彻底删除卡通三道杠（`.ub-cover-stitches`）、白方块首字贴纸（`.ub-cover-cartouche`）与封面环装饰；
   - 重铸 [BookCoverArtwork.tsx](../src/ui/components/BookCoverArtwork.tsx) 为 6 套沉稳克制布面色系（深墨、松烟、赭石、靛青、古缃、暗褐），具备真实左侧书脊凹槽（暗折痕 + 1px 高光棱）、右侧极薄层叠书页切口、纯 CSS 微妙棉麻布纹、思源宋体书名/作者排版与极小朱印书标；在读书籍顶角自然垂坠细朱红书签丝带（`isReading`）；父卡片悬停/轻按支持纯 GPU 3D 抽书微倾抬起与斜向哑光纸光，且具备 `<img>` 加载失败自动优雅回退至精装布面保护。
2. **藏书阁整页重构与去套娃（`BookshelfView`）**：
   - **顶栏对齐与减噪**：统一顶栏基线（移动端单品牌徽标 + 宋体「藏书阁」+ 右侧紧凑墨滴外观切换与克制「导入」按钮），彻底移除悬空 `● 柔雾` 胶囊与重复顶栏搜索钮；搜索框、内联格式筛选（仅 TXT/EPUB 共存时展示）与排序收束为紧凑单行条；
   - **书案在读区**：彻底移除 `案头正读` 粉胶囊、书架浮月（`ArmillaryMoonMark`）、脏渐变与 `继续展卷 →` 粗笨绿药丸，改用单一净纸书案区，左侧大号精装书封配垂坠朱红丝带，右侧呈现真实当前章名、极细朱印阅读进度丝带与克制「继续阅读」操作；
   - **去套娃封面墙**：移除 `.ub-wall-cover-stage` 双层白套灰结构，让实体精装书封直接站立于书案之上占 70%+ 视觉重心，并将 `⋯` 轻菜单收纳于书封下方标题行右侧，保持书封与朱红书签丝带 100% 无遮挡；
   - **原生手势详情抽屉 + 手动换封**：书籍详情升级为 5A `useSheetDragDismiss` 原生下拉阻尼抽屉（通过 `createPortal(..., document.body)` 覆盖移动端底部 Dock），TXT 与 EPUB 均支持从本地相册「更换封面」（压缩存入私有 `Directory.Data`）及「恢复原书封面 / 恢复布面精装」。
3. **EPUB 多策略真实封面提取 + 旧书静默补提**：
   - 新增纯 TS 解析模块 [src/core/books/epubCoverResolver.ts](../src/core/books/epubCoverResolver.ts) 与 UI 提取器 [src/ui/bookshelf/epubCoverExtract.ts](../src/ui/bookshelf/epubCoverExtract.ts)：构建「标准 `foliate-js getCover()`（严格校验 JPEG/PNG/WebP/GIF/BMP 真实魔数，拒绝 XHTML 误返）→ OPF manifest 大小写无关/ID/路径/中文 `封面` 匹配 → 首章封面页 `cover.xhtml`/`titlepage.xhtml` 解析 `<img>` 与 Calibre `<svg><image xlink:href>`」三层兜底链；
   - 升级 [bookStore.ts](../src/core/books/bookStore.ts) 串行化 `updateMetadata` 写队列并新增 `saveBookCover(..., source)` / `removeBookCover()`，确保封面更新与清理旧文件绝不影响原书与阅读进度；
   - 对旧库已导入且 `coverPath` 为空的 EPUB，在书架挂载后 600ms 空闲期静默单次补提真实封面（`coverBackfillAttempted` 标记防重复、不改原书与进度）。
4. **展卷进入/合卷返回与沉浸阅读器全套精修**：
   - [App.tsx](../src/app/App.tsx) 为进入/退出阅读器增加约 `220ms` 纯 GPU 合成展卷/合卷过渡与轻量翻页微音效（逻辑状态优先提交、绝不阻塞阅读器挂载，「减少动态」模式下零延迟关闭）；
   - [BookReaderView.tsx](../src/ui/reader/BookReaderView.tsx) 与 [ReaderTypographySheet.tsx](../src/ui/reader/ReaderTypographySheet.tsx)：顶/底实底浮岛工具栏升级为错峰弹簧进出（`240ms`/`250ms` + `24ms` 错峰）；目录抽屉三页签升级为 5A 共享滑动光囊、当前章配左侧朱印细竖标并支持手势左滑关闭；切换 4 套独立阅读纸色执行 `220ms` 柔和色温过渡；排版滑块拖动联动顶部固定样张卡微律动反馈；EPUB 翻页模式拖拽支持纯 GPU `translate3d` 细腻跟手位移与边缘弹性回弹。

### 二、本轮冷眼审丑与真模拟器捕获的真实根因修复

1. **目录抽屉滑动光囊对比度缺陷（首轮桌面/手机审丑捕获）**：`.ub-seg-pill` 在样式表后部覆盖了 `.ub-toc-tab-pill` 背景，导致浅色阅读纸色下「目录」呈白底白字；已提升 `.ub-toc-tabs .ub-toc-tab-pill` 优先级并改为实底浮面配主强调字色（全 4 套阅读纸色清晰可读），同步修正墨夜排版抽屉拉手条 `.ub-rd-sheet .ub-rd-sheet-handle` 对比度。
2. **Android `audioserver` 静置看门狗隐患（Android 12 模拟器捕获，真机同样受益）**：早期交互触发 `ProceduralFoleySynth` 后，Web Audio `AudioContext` 长期处于 `running` 态未空闲释放，既增加真机功耗又在无音频设备模拟器长跑超过 180 秒后引发 `audioserver TimeCheckThread SIGABRT`；已在 [tactileFeedback.ts](../src/ui/feedback/tactileFeedback.ts) 补齐 **650ms 空闲自动 `suspend()` 与页面切后台立即挂起**，此后 `logcat` 彻底清零且 Case 17 恢复至 5.3s 秒过。
3. **书墙丝带与角标重叠 & 详情抽屉层级（首轮 Android 12 实拍审丑捕获）**：真模拟器截图暴露书墙在读书籍右上朱红丝带与 `⋯` 按钮重叠、以及详情抽屉被移动端底部 Dock 叠压；已将 `⋯` 移至书封下方标题行右侧并把书籍详情抽屉与删除确认框改为 `createPortal(..., document.body)`，复拍 Android 12 终版截图彻底消除。

### 三、四层诚实验证证据

| 验证层 | 实测结果 | 实测细节与边界 |
| --- | --- | --- |
| **1. 本地自动化验证** | **全部退出码 0** | • 静态审计：全站 CSS `color-mix()=0`、`100dvh=0`、`accent-color=0`，`src/core/` 跨层违规 `=0`，`d:\ai项目\YueJing` 零修改<br>• `npm run typecheck`：退出码 0<br>• `npm run test:unit`：**33 文件 / 313 用例全绿（926ms）**（新增 [stage5bBookshelfCover.test.ts](../tests/unit/stage5bBookshelfCover.test.ts) 6 项核心单测）<br>• `npm run build`：181 模块生产构建通过（239ms）<br>• `npm run test:e2e`（Chromium 全量）：**82/82 全绿（1.3m，100% 零回退）**，含新增 [stage5b-bookshelf-reader.spec.ts](../tests/e2e/stage5b-bookshelf-reader.spec.ts)（覆盖非规范 Calibre/中文 SVG 封面 EPUB 提取、旧书静默后台补提保进度、自定义封面更换/刷新持久/恢复、无模板元素、阅读器 HUD/滑动目录/暗夜排版抽屉下滑关闭）<br>• WebKit（移动模拟）：`stage5b-bookshelf-reader.spec.ts`、`stage5a-foundation.spec.ts`、`stage1-visual-shelf-reader.spec.ts` **3/3 全绿（12.5s）**<br>• 桌面 `1280×800` 与手机 `390×844`（柔雾 + 墨夜双主题）两轮截图已逐张 `read_file` 目视审丑并通过。 |
| **2. Android 12 模拟器真原生实测** | **23/23 全绿，退出码 0** | `npm run test:android:emu` 在 WHPX + GPU 硬件加速 `unbound_api31`（API 31，WebView `91.0.4472.114`）全量跑通 **23/23**（4m57s 含同步与编包），含新增 **Case 22（Stage 5B）**：`hardcover=OK, customCover+restore=OK, tocSlidingPill=OK, readerHud=OK`；大 TXT（冷开 266ms、恢复 0.38）与大 EPUB（冷开 524ms、恢复 0.38）全绿；Case 23 未捕获 JS 异常 **0**，`logcat` 零致命报错。终版真模拟器实拍图 `22a-stage5b-paper-bookshelf.png`、`22b-stage5b-ink-bookshelf.png`、`22c-stage5b-book-detail-cover.png`、`22d-stage5b-reader-hud.png` 已逐张目视审查通过。 |
| **3. 本地出包与 iOS 同步** | **Android APK 出包成功；iOS 同步成功** | • `npm run cap:sync:ios` & `npm run cap:sync:android` 退出码 0（4 个原生插件均同步完成）<br>• `npm run build:android:local` 退出码 0：<br>&nbsp;&nbsp;- Debug APK：`android/app/build/outputs/apk/debug/app-debug.apk`（27,912,869 bytes，SHA-256 `85AB2B48E7404FC140E94EEB65F4ED5C40A9395788ABB921B83810CAB1446C54`）<br>&nbsp;&nbsp;- Release 未签名 APK：`android/app/build/outputs/apk/release/app-release-unsigned.apk`（25,356,394 bytes，SHA-256 `6BDF08F3D602CFE375860CD0C8BFFA97706CE751CD2CC73C2AE82AF43F3C0567`）<br>• **iOS 未签名 arm64 IPA**：按纪律未执行 `git push`，尚未触发云端 `macos-26` 编译出包。 |
| **4. 实体真机实测** | **尚未执行（诚实边界）** | 尚未在 OPPO A72 5G（Android 12）或 iPhone 13（iOS 16.6.1）实体设备上安装验收（含真实相册选图更换封面、实机中文网文 EPUB 补提、真机触屏翻页阻尼与 60fps 观感）；本地验证、WebKit、Android 12 模拟器通过与出包成功均不冒充真机通过。 |


---

## 阶段五 · 切片 5C 实测台账（通用无相 3D 物理因果骰，2026-12-23）

严格对照 [STAGE5_CRAFT_SPEC.md](./STAGE5_CRAFT_SPEC.md)（含「七大反毕业设计感禁令」与切片 5C 全范围验收标准）及 [AGENTS.md](../AGENTS.md) 第 7 节完成阶段五第三个垂直切片（**5C · 镇馆级独立专项**），严守零 `color-mix()`、零 `100dvh`、零 `accent-color`、`src/core/` 纯 TS 零平台耦合、GPU 合成 60 帧、按需 WebGL 释放与「减少动态」无障碍降级红线，`d:\ai项目\YueJing` 保持只读零改动，未执行 `git push`。

### 一、落地清单

1. **纯 TS 精确几何、刚体物理与通用材质核心（零 React/DOM/Three/Capacitor）**：
   - [src/core/theater/fateDiceGeometry.ts](../src/core/theater/fateDiceGeometry.ts)：精确数学构造水密凸**倒角正十二面体（D12 柏拉图棱晶）**（12 枚平切五边形主面 + 30 条斜切金属倒角棱 + 20 枚角部倒角三角，共 116 三角面、对面之和恒为 13、精确解析外法线与 4×3 图集平面 UV），并提供任意目标面（1–12）精准朝上且正向面向读者的四元数求解；
   - [src/core/theater/fateDicePhysics.ts](../src/core/theater/fateDicePhysics.ts)：完整模拟重力抛物线、桌面弹性碰撞（恢复系数随弹跳递减）、四壁边界反弹、滚动摩擦与角动量衰减，并实现手势拖拽轻甩（`computeFlickImpulse`）与末段无穿帮最短测地线四元数平滑收敛至既有命运因果引擎决定的精确顶面；
   - [src/core/theater/fateDiceVisual.ts](../src/core/theater/fateDiceVisual.ts)：将三套主题映射为独立 PBR 材质（**柔雾 = 暖瓷微金**、**清朗 = 磨砂玉银**、**墨夜 = 黑曜鎏金**），并将各因果象限映射至克制因果微光（`顺遂如愿` 鎏金、`得中有患` 青玉、`失中得机` 朱砂、`受阻带耗` 暗赤、`平静推进` 素墨）与通用世界观思源宋体评语。
2. **按需动态拆包 Three.js WebGL 渲染器与零闲置 GPU 释放**：
   - [src/ui/theater/fateDice/fateDiceRenderer.ts](../src/ui/theater/fateDice/fateDiceRenderer.ts)：通过动态 `import()` 独立拆包（`fateDiceRenderer-*.js`，主入口与剧场常规加载零 Three.js 体积）；离线程序化生成 4×3 雕刻纹理图集（微粒哑光漫反射 + 真实凹刻法线高度凹凸 + 胜面微光遮罩，含 6/9 底部横线防歧义）与离线 PMREM 影棚柔光环境反射，搭配随高度动态缩放淡化的柔和接触阴影与桌面微光晕；
   - 退场 `dispose()` 立即取消 `requestAnimationFrame`、释放全部几何/材质/纹理/PMREM 目标并调用 `WEBGL_lose_context.loseContext()`，暴露 `__ubDiceMetrics` 证实日常闲置与收起后 `activeContexts === 0` 且 `totalDisposed === totalCreated`。
3. **三感联动、双向入口与「减少动态」2D 降级**：
   - 升级 [tactileFeedback.ts](../src/ui/feedback/tactileFeedback.ts) 碰撞声学合成为双泛音木石/瓷器清脆敲击，每次真实桌壁碰撞按实时速度动态驱动 Web Audio 音高/音量 + `@capacitor/haptics` 分级轻重震动（延续 650ms 空闲挂起保护）；
   - 新增 [FateDiceStage.tsx](../src/ui/theater/fateDice/FateDiceStage.tsx)、[FateDiceFallback2D.tsx](../src/ui/theater/fateDice/FateDiceFallback2D.tsx) 与 [fateDice.css](../src/ui/theater/fateDice/fateDice.css)：
     - **交互桌面模式（`interactive`）**：从剧场顶栏棱晶图标（`btn-open-fate-dice`）或模式设置「试掷无相因果骰」（`btn-preview-fate-dice`）唤出，支持手指/鼠标按住拖拽蓄力轻甩（带微弱虚线轨迹指引）或一键轻掷、随时轻触快进、并可将手掷结果封存用于下一幕（零额外 API 请求）；
     - **续写自动伴随模式（`auto`）**：剧场开启命运骰子发送非日常行动时，与流式网络请求并行启动非阻塞抛掷（外层 `pointer-events: none` 绝不阻断点击与滚动），落定浮现思源宋体因果评语后丝滑收拢至顶栏因果徽章；
     - **无障碍与低端降级**：开启「减少动态」或 WebGL 不可用/丢失时自动零报错切换为 2D 克制几何五边形印章（零 WebGL 创建）。

### 二、本轮冷眼审丑与真实根因修复

1. **React 重挂载复用已 `loseContext` 画布缺陷（首轮桌面审丑捕获）**：首轮实拍发现桌面墨夜二次唤出偶发回退 2D 且 Three.js 报 `Cannot read properties of null (reading 'precision')`。根因在于先前复用同一 React `<canvas>` 节点，`useEffect` 清理时调用 `WEBGL_lose_context.loseContext()` 永久失效了该画布后又被二次挂载复用，且 `propOutcome` 等不稳定依赖触发了不必要的重建；已改为在 `useEffect` 内按次动态创建/移除独立 `<canvas>` 并收敛依赖为 `[fallback2D, isReducedMotion, mode, palette.themeId]`，彻底根除该竞态，Chromium / WebKit / Android 12 连续多轮切换零报错、零回退。
2. **暖瓷对比度与棱晶尺度精调（首轮实拍目审返工）**：首轮柔雾实拍发现暖瓷顶面亮度与棉纸卡片偏近；已微调暖瓷基底（`#EAE0D0`）、古金倒角（`#BE944A`）与桌面极淡径向凹晕，并将相机拉近约 12%，使柔雾暖瓷与墨夜黑曜石在 1280×800 与 390×844 下均呈现清晰的雕琢立体感。

### 三、四层诚实验证证据

| 验证层 | 实测结果 | 实测细节与边界 |
| --- | --- | --- |
| **1. 本地自动化验证** | **全部退出码 0** | • 静态审计：全站 CSS `color-mix()=0`、`100dvh=0`、`accent-color=0`，`src/core/` 跨层违规 `=0`，`d:\ai项目\YueJing` 零修改<br>• `npm run typecheck`：退出码 0<br>• `npm run test:unit`：**34 文件 / 318 用例全绿（1.30s）**（新增 [stage5cFateDice.test.ts](../tests/unit/stage5cFateDice.test.ts) 5 项核心单测，覆盖 116 三角水密法线、12 面精准朝上、12 面物理抛掷与壁弹收敛、瞬时停稳及三套材质/因果色映射）<br>• `npm run build`：190 模块生产构建通过（274ms，`fateDiceRenderer` 独立按需拆包）<br>• `npm run test:e2e`（Chromium 全量）：**83/83 全绿（1.5m，100% 零回退）**，含新增 [stage5c-fate-dice.spec.ts](../tests/e2e/stage5c-fate-dice.spec.ts)<br>• WebKit（移动模拟）：`stage5c-fate-dice.spec.ts` **1/1 通过（20.6s）**，零控制台错误<br>• Chromium 与 WebKit 在 `1280×800` 与 `390×844`（柔雾 + 墨夜 + 2D 减少动态降级）全部实拍图均已逐张 `read_file` 目视审阅通过。 |
| **2. Android 12 模拟器真原生实测** | **24/24 全绿，退出码 0** | `scripts/test-android-emu.ps1` 在 WHPX + GPU 硬件加速 `unbound_api31`（API 31，WebView `91.0.4472.114`）全量跑通 **24/24**（4m17s），含新增 **Case 23（Stage 5C）**：`renderer=webgl-3d, face=9, gpuLeak=0, reducedMotion2D=OK`；既有 Case 6（流式并发自动抛掷 + 导演生图）、大书与 5A/5B 全部保持全绿；Case 24 未捕获 JS 异常 **0**，`logcat` 零致命报错。真模拟器实拍图 `23a-stage5c-paper-dice-3d.png`、`23b-stage5c-ink-dice-3d.png`、`06-slice34-cinema-fate.png` 均已逐张目视审阅通过。 |
| **3. 本地出包与 iOS 同步** | **Android APK 出包成功；iOS 同步成功** | • `npm run cap:sync:ios` & `npm run build:android:local` 均退出码 0（4 个原生插件同步完好）<br>• Debug APK：`android/app/build/outputs/apk/debug/app-debug.apk`（28,077,424 bytes，SHA-256 `D9C9FF3EEF680A2D5FFA5DE0DFEC51CDE7E362C4F96C4EBE59EC74FF29AEEA26`）<br>• Release 未签名 APK：`android/app/build/outputs/apk/release/app-release-unsigned.apk`（25,503,321 bytes，SHA-256 `367AD88EDD83AD05998BFE3866751F01A3084A75AE512BE13520719458E616A9`）<br>• **iOS 未签名 arm64 IPA**：按约束未执行 `git push`，尚未触发云端 `macos-26` 出包。 |
| **4. 实体真机实测** | **尚未执行（诚实边界）** | 尚未在 OPPO A72 5G（Android 12）或 iPhone 13（iOS 16.6.1）实体机安装实测（含实体机触屏拖拽轻甩手感、天玑 720 实机 WebGL 帧率、实机线性马达震感与外放敲击微音效音量）；本地验证、WebKit、Android 12 模拟器通过与出包成功均不冒充真机通过。 |


---

## 阶段五 · 切片 5D 实测台账（文学剧场全量重塑与影院仪式，2026-12-23）

严格对照 [STAGE5_CRAFT_SPEC.md](./STAGE5_CRAFT_SPEC.md)（含「七大反毕业设计感禁令」与切片 5D 全范围验收标准）及 [AGENTS.md](../AGENTS.md) 第 7 节完成阶段五第四个垂直切片（**5D**），严守零 `color-mix()`、零 `100dvh`、零 `accent-color`、`src/core/` 100% 纯 TS 分层、GPU 合成 60 帧与「减少动态」无障碍降级红线，`d:\ai项目\YueJing` 保持只读零改动，未执行 `git push`。

### 一、落地清单

1. **剧场主舞台上下栏瘦身、极轻浮眉与墨迹微润流式排版**：
   - [TheaterView.tsx](../src/ui/theater/TheaterView.tsx) + [theater.css](../src/ui/theater/theater.css)：顶栏收束为极轻浮眉（宋体剧名点击切分支 + 朱印活页签 + 克制因果徽章 + 因果骰/手牌/菜单入口），长对话中段上滑阅读正文时经 GPU `translate3d` + `opacity` 自动微隐（在 Android 12 模拟器上正文可视屏占比达 `0.80`），回顶/回滑/聚焦或开抽屉时立即丝滑浮现；
   - [StageComposer.tsx](../src/ui/theater/StageComposer.tsx)：压缩输入区与行动建议/主讲人轻条垂直留白，保留单行低噪横滑与键盘/安全区完整适配，点击接入 `tactile` 声震反馈；
   - [StageText.tsx](../src/ui/theater/StageText.tsx)：剧场正文统一思源宋体（`--ub-font-serif`）黄金行长（`min(var(--st-column), 68ch)`）、压印朱印竖标幕题与克制对白着色；AI 流式输出配备「墨迹微润浮现」+ 呼吸墨点光标（`streaming-ink-cursor`），严守单一滚动源与上翻回看零抢滚铁律；
   - 彻底清除空白开局页与舞台菜单中的 `ArmillaryMoonMark` 浮月装饰，重塑为独立出版物级「未封之卷 · 扉页」与红丝带书标剧目头。
2. **剧情分镜图：绝对无框沉浸 + 迷雾合焦显影 + 全屏影院灯箱**：
   - [CinemaMedia.tsx](../src/ui/theater/CinemaMedia.tsx) + [cinemaStudio.css](../src/ui/theater/cinemaStudio.css)：彻底移除内联分镜的亮底边框与右下角黑底放大镜圆钮遮挡，改为深暗沉底无框铺陈 + 自然落地暗影，适配恐怖、悬疑、暗夜、古风与科幻等全部题材；图片解码完成执行 `450ms` 迷雾柔焦合焦 + 轻沉降（`scale 1.024 → 1`、`blur 8px → 0`，尊重「减少动态」即时显影）；图下脚注收细为静音低噪控制行；
   - 升级无框全屏影院灯箱（`CinemaLightbox`）：新增双指捏合缩放（Pinch-to-Zoom）、放大态单指拖拽平移、1x 态左右滑动切换多版分镜、轻触图片隐显顶底控制浮层，以及灯箱底栏直达「重拍」管理入口。
3. **3D 物理翻转扇形手牌（`CharacterDeckOverlay` 升维）**：
   - [CharacterDeckOverlay.tsx](../src/ui/theater/CharacterDeckOverlay.tsx) + [castStudio.css](../src/ui/theater/castStudio.css) + [tactileFeedback.ts](../src/ui/feedback/tactileFeedback.ts)：彻底删除残余 `.ub-hand-orbit` 虚线轨道与四角星装饰；展开时执行 `40ms` 错峰弹簧扇形摊开并伴随程序化纸牌刷屏微音（`cardFan`）与轻触感；指针横向扫过/拖拽联动微抬倾角与细腻纸面/烫金斜向反光（`.ub-hand-sheen`）；
   - 重构焦点卡牌为真实双面 3D 翻转体（`perspective: 1200px` + `transform-style: preserve-3d` + 双面 `backface-visibility: hidden` + `480ms rotateY(180deg)` 与 `cardFlip` 微音），背面精装角色档案新增「在场 / 离场 / 长期未见」快捷出场控制条。
4. **活页分支切换与剧场二级页全量精修**：
   - [TheaterView.tsx](../src/ui/theater/TheaterView.tsx) + [StageRecords.tsx](../src/ui/theater/StageRecords.tsx)：切换故事分支触发 `260ms` 轻盈活页书页微翻与 `tactile.page()` 纸张微音，分支树当前分支配备朱印「当前活页」签；
   - [CastStudio.tsx](../src/ui/theater/CastStudio.tsx)、[StagePreferences.tsx](../src/ui/theater/StagePreferences.tsx)、[CinemaStudio.tsx](../src/ui/theater/CinemaStudio.tsx) 全量接入 5A 共享滑动光囊（`SlidingSegmented`）、弹簧滑珠开关手感与克制单色墨线出版物空状态。

### 二、本轮冷眼审丑与回归测试捕获的真实根因修复

1. **`SlidingSegmented` `variant="pill"` 类名碰撞隐患（全量回归捕获）**：`SlidingSegmented` 原以 `ub-seg-${variant}` 拼接容器类名，当传入 `variant="pill"` 时与绝对定位光囊 `.ub-seg-pill` 重名，导致整个摄影棚分段器漂移至工作表顶栏下方。已修正为 `ub-seg-variant-${variant}`，根除跨组件类名冲突。
2. **浮眉顶栏透底重影与同步告警条遮挡（首轮截图审丑 & `stage3-consistency` 捕获）**：首轮 `390×844` / `1280×800` 实拍暴露底部渐隐透明顶栏会让卷上的正文与顶栏标题重影，且绝对定位顶栏覆盖了 `.st-workshop-sync` 重试条；已将顶栏本体改为实底纸色 + `::after` 12px 向下柔和雾边过渡，并给 `.st-workshop-sync` 补齐顶栏高度留白，复拍截图零重影、全量回归秒过。
3. **舞台菜单元数据间距塌陷（首轮手机审丑捕获）**：`.st-sheet small { display: block }` 覆盖了 `.st-menu-meta` 的 flex 间距；已提升 `.st-sheet .st-menu-meta` 优先级并经二次截图复核确认。

### 三、四层诚实验证证据

| 验证层 | 实测结果 | 实测细节与边界 |
| --- | --- | --- |
| **1. 本地自动化验证** | **全部退出码 0** | • 静态审计：全站 CSS `color-mix()=0`、`100dvh=0`、`accent-color=0`，剧场模板装饰（`ub-hand-orbit` / `ArmillaryMoonMark`）`=0`，`src/core/` 跨层违规 `=0`，`d:\ai项目\YueJing` 零修改<br>• `npm run typecheck`：退出码 0<br>• `npm run test:unit`：**34 文件 / 318 用例全绿（875ms）**<br>• `npm run build`：189 模块生产构建通过<br>• `npm run test:e2e`（Chromium 全量）：**84/84 全绿（1.5m，100% 零回退）**，含新增 [stage5d-theater-cinema.spec.ts](../tests/e2e/stage5d-theater-cinema.spec.ts)（覆盖扉页去浮月、浮眉自动微隐、暗黑无框分镜零白边 + 迷雾合焦、全屏灯箱重拍/切版/缩放、3D `preserve-3d` 翻牌与快捷出场控制、活页分支切换、二级页滑动光囊与减少动态降级）<br>• WebKit（移动模拟）：`stage5d-theater-cinema.spec.ts`、`stage2-focus.spec.ts`、`stage2-theater.spec.ts`（390 & 1280）**6/6 全绿（1.0m）**<br>• `390×844` 与 `1280×800`（柔雾 + 墨夜双主题）两轮共 14 张实拍截图已逐张 `read_file` 目视审丑并通过。 |
| **2. Android 12 模拟器真原生实测** | **25/25 全绿，退出码 0** | `scripts/test-android-emu.ps1` 在 WHPX + GPU 硬件加速 `unbound_api31`（API 31，WebView `91.0.4472.114`）全量跑通 **25/25**（4m38s），含新增 **Case 24（Stage 5D）**：`frameless=OK, readingShare=0.80, lightboxRetake=OK, deck3d=preserve-3d`；既有 5A/5B/5C、大 TXT/EPUB 与 160+ 张几何截图矩阵全绿；Case 25 未捕获 JS 异常 **0**，`logcat` 零致命报错。真模拟器实拍图 `24a-stage5d-paper-theater-cinema.png`、`24b-stage5d-lightbox.png`、`24c-stage5d-deck-3d-back.png`、`24d-stage5d-ink-theater-cinema.png` 已逐张 `read_file` 目视审查通过。 |
| **3. 本地出包与 iOS 同步** | **Android APK 出包成功；iOS 同步成功** | • `npm run cap:sync:ios` & `npm run build:android:local` 均退出码 0（4 个原生插件同步完好）<br>• Debug APK：`android/app/build/outputs/apk/debug/app-debug.apk`（28,077,824 bytes，SHA-256 `2B58528F868FA764D5B6F528821EDBD42BA71DB4FD052EB434D3584475DC1DB7`）<br>• Release 未签名 APK：`android/app/build/outputs/apk/release/app-release-unsigned.apk`（25,507,133 bytes，SHA-256 `766CB15D9E1F73F4BB8DFF3DB07FA0F4D5CFCA456CC510A91BA2665689151FAE`）<br>• **iOS 未签名 arm64 IPA**：按约束未执行 `git push`，尚未触发云端 `macos-26` 编译出包。 |
| **4. 实体真机实测** | **尚未执行（诚实边界）** | 尚未在 OPPO A72 5G（Android 12）或 iPhone 13（iOS 16.6.1）实体机安装实测（含实体机双指捏合缩放/左右滑动灯箱手感、真机 3D 手牌触屏扫过倾角与纸牌刷屏微音、长对话真机 60fps 滚动跟手度）；本地验证、WebKit、Android 12 模拟器通过与出包成功均不冒充真机通过。 |



---

## 阶段五 · 切片 5E 实测台账（酒馆工坊六大模块 & 偏好设置九大分栏全量精雕，2026-12-23）

严格对照 [STAGE5_CRAFT_SPEC.md](./STAGE5_CRAFT_SPEC.md)（含「七大反毕业设计感禁令」与切片 5E 全范围验收标准）及 [AGENTS.md](../AGENTS.md) 第 7 节完成阶段五收官垂直切片（**5E**），严守零 `color-mix()`、零 `100dvh`、零 `accent-color`、`src/core/` 100% 纯 TS 分层、零人为业务上限、GPU 合成 60 帧与「减少动态」无障碍降级红线，`d:\ai项目\YueJing` 保持只读零改动，未执行 `git push`。

### 一、落地清单

1. **纯 TS 应用默认偏好持久化核心（零 React/DOM/Capacitor、零人为上限）**：
   - 新增 [src/core/theater/appPreferences.ts](../src/core/theater/appPreferences.ts)（`AppPreferencesStore`）：持久化保存「生图导演默认配置（启用/画幅/景别/原文范围/默认生图路线/影调描述，对 `stylePreference` 零截断上限）」与「酒馆兼容默认策略（新局纯酒馆模式、原著召回、分支记忆账本、通用角色档案、无相 3D 因果骰默认开关）」并提供本地字节体积格式化；
   - 在 [App.tsx](../src/app/App.tsx) 接入新会话创建流程（自由开局 / 原著切入 / 角色卡开局均尊重持久化默认策略，默认值 100% 向后兼容既有行为）。
2. **酒馆工坊六大模块整套翻新**：
   - [TavernHubView.tsx](../src/ui/tavern/TavernHubView.tsx) + [Workshop.tsx](../src/ui/tavern/Workshop.tsx) + [workshop.css](../src/ui/tavern/workshop.css)：页头升级为宋体标题 + 资产计数摘要 + 精致悬浮「全局变量」胶囊；六大分区维持 5A 共享 GPU 滑动光囊；工坊开关全面升级为无文字污染的原生弹簧滑珠（附 `wk-sr-only` 状态文本兼顾无障碍与回归兼容），空状态升级为单色墨线出版物方章（彻底移除旧斜叠卡堆模板装饰）；
   - [CharacterGallery.tsx](../src/ui/tavern/CharacterGallery.tsx)：彻底删除「大圆圈 + 椭圆轨道 + 四角星 + 波浪山」模板默认头像，重绘为 **6 套独立出版藏书票 / 水墨留白肖像卡（`EX LIBRIS` 双细线框 + 左侧书脊暗带 + 思源宋体大号首字 + 朱印版本印章，浅深主题独立适配）**，与真实 AI/PNG 立绘混排浑然天成；移除生硬横线底栏与遮挡框角的角标贴纸，版本标签齐平收于标题右侧，底部改为柔和轻底「以此开局」动作条；
   - [PresetStudio.tsx](../src/ui/tavern/PresetStudio.tsx) / [WorldLibrary.tsx](../src/ui/tavern/WorldLibrary.tsx) / [RegexStudio.tsx](../src/ui/tavern/RegexStudio.tsx) / [Rehearsal.tsx](../src/ui/tavern/Rehearsal.tsx)：提示词条目与世界书条目升级为独立浮面创作卡片；采样参数抽屉新增 4 项实时滑块（同时保留文本框任意数值无上限输入）；预设卡片追加温度/Top-P/Max-Tokens 微标签；消息角色（`system` / `user` / `assistant` / `槽位`）与正则匹配式启用克制语法色区分；排序/开关全面接入 `tactile` 声震反馈。
3. **偏好设置九大分栏与旗舰状态摘要全量重塑**：
   - [SettingsView.tsx](../src/ui/settings/SettingsView.tsx) + [SettingsTools.tsx](../src/ui/settings/SettingsTools.tsx) + [settings.css](../src/ui/settings/settings.css)：彻底清除旧文青横幅，索引页顶部呈现紧凑的**实时本机运行摘要卡**（当前外观色珠与字号、主力对话模型名、本地藏书/剧场/画廊数量与真实体积），下方按「视觉与手感 / 模型与导演 / 生态与系统」三组收束 **9 大完整分栏**，每项配独立双色圆角方徽标与实时副标题摘要，桌面激活项配备左侧朱印竖标；
   - 全量对齐 9 个子设置页至同一套精装分组卡片表面：
     1. [Appearance.tsx](../src/ui/settings/Appearance.tsx)（外观与主题：活体样张 + 三色板 + 强调色 + 滑块 + 自定义 CSS + 主题包）；
     2. [ReaderDefaultsSettings.tsx](../src/ui/settings/ReaderDefaultsSettings.tsx)（阅读默认：独立 4 套护眼纸色实时样张卡 + 版式快捷 preset + 字号/行距/段距/页边滑块 + TXT 缩进/EPUB 样式与翻页方式）；
     3. [FeedbackSettings.tsx](../src/ui/settings/FeedbackSettings.tsx)（触感与声效：Haptics / 拟物微音效 / 减少动态三开关 + 实体器物 4 联试音台）；
     4. [ModelRoutes.tsx](../src/ui/settings/ModelRoutes.tsx)（模型路由：文字/生图/向量滑动分段 + 优先级与授权管理）；
     5. [TextParameters.tsx](../src/ui/settings/TextParameters.tsx)（文本参数：直连任意酒馆预设实时调节 6 项采样参数与滑块）；
     6. [CinemaDirectorSettings.tsx](../src/ui/settings/CinemaDirectorSettings.tsx)（生图导演：动态画幅比例暗房预览框 + 路线/画幅/景别/原文范围/通用影调）；
     7. [TavernCompatSettings.tsx](../src/ui/settings/TavernCompatSettings.tsx)（酒馆兼容：6 项资产实时计数网格 + 新局纯酒馆及 4 项特色增强默认开关 + CSP 沙盒隔离说明）；
     8. [OpenArchive.tsx](../src/ui/settings/OpenArchive.tsx)（开放归档与阅境互通）；
     9. [Advanced.tsx](../src/ui/settings/Advanced.tsx)（高级与诊断）。

### 二、本轮冷眼审丑与全量回归捕获的真实根因修复

1. **文本参数保存提示被自身 `useEffect` 立即清空（首轮 E2E 捕获）**：[TextParameters.tsx](../src/ui/settings/TextParameters.tsx) 原在 `[preset?.id, preset?.updatedAt]` 副作用里调用了 `setNotice('')`，导致保存成功后 `updatedAt` 刷新把刚刚写入的「已保存」提示瞬间抹掉；已将清空提示拆至 `[selectedId]`，保存反馈稳定可见。
2. **共享滑动光囊右侧微溢出与参数输入框折行（首轮 `1280×800` / `390×844` 截图审丑捕获）**：首轮实拍暴露 3 项细节——① `16:9 银幕` 滑动光囊右侧超出轨道 2px（`styles.css` `.ub-seg` 缺少 `overflow: hidden` 且 `settings.css` 未给 `.prefs .ub-seg` 设全宽 `display: flex; width: 100%`）；② `TextParameters` 长说明导致输入框被 `flex-wrap` 挤至下一行；③ 角色卡右上角白底 `V3` 角标略微盖住藏书票右上角线。已全部当场根治并通过二次桌面/手机双主题截图复核。
3. **手机端采样滑块 `font-size` 继承 `14px` 触发 iOS 防缩放几何断言（全量 85 用例回归捕获）**：`stage3-visual` 手机几何审计检出新增 4 个滑块继承了 `.wk` 的 `14px`；已为 `.wk-param-range` 显式设置 `font-size: 16px`，同时为无文字弹簧滑珠补齐 `wk-sr-only` 状态文本，85/85 Chromium 与 16/16 WebKit 回归 100% 转绿。

### 三、四层诚实验证证据

| 验证层 | 实测结果 | 实测细节与边界 |
| --- | --- | --- |
| **1. 本地自动化验证** | **全部退出码 0** | • 静态审计：全站 CSS `color-mix()=0`、`100dvh=0`、`accent-color=0`，`src/core/` 跨层违规 `=0`，`d:\ai项目\YueJing` 零修改<br>• `npm run typecheck`：退出码 0<br>• `npm run test:unit`：**35 文件 / 321 用例全绿（1.30s）**（新增 [stage5eWorkshopSettings.test.ts](../tests/unit/stage5eWorkshopSettings.test.ts)）<br>• `npm run build`：195 模块生产构建通过（322ms）<br>• `npm run test:e2e`（Chromium 全量）：**85/85 全绿（2.1m，100% 零回退）**，含新增 [stage5e-workshop-settings.spec.ts](../tests/e2e/stage5e-workshop-settings.spec.ts)<br>• WebKit（移动模拟）：`stage5e-workshop-settings.spec.ts`、`stage4-settings.spec.ts`、`stage3-compact.spec.ts`、`stage3-workshop.spec.ts` **16/16 全绿（32.2s）**<br>• `1280×800` 与 `390×844`（柔雾 + 墨夜双主题）Chromium / WebKit 两轮实拍截图已逐张 `read_file` 目视审丑并通过。 |
| **2. Android 12 模拟器真原生实测** | **26/26 全绿，退出码 0** | `npm run test:android:emu` 在 WHPX + 宿主 GPU（`unbound_api31`，API 31，WebView `91.0.4472.114`）全量跑通 **26/26**，含新增 **Case 25（Stage 5E）**：`exLibris=3, sections=9/9, cinemaWide=OK`；既有 5A/5B/5C/5D、Stage 2/3/4 160+ 张几何矩阵及大 TXT/EPUB 全绿；Case 26 未捕获 JS 异常 **0**，`logcat` 零致命报错。真模拟器实拍图 `25a-stage5e-paper-workshop.png`、`25b-stage5e-paper-settings-index.png`、`25c-stage5e-paper-settings-cinema.png`、`25d-stage5e-ink-settings-index.png` 已逐张 `read_file` 目视审查通过。 |
| **3. 本地出包与 iOS 同步** | **Android APK 出包成功；iOS 同步成功** | • `npm run cap:sync:ios` & `npm run build:android:local` 均退出码 0（4 个原生插件同步完好）<br>• Debug APK：`android/app/build/outputs/apk/debug/app-debug.apk`（28,081,832 bytes，SHA-256 `3C6E69A794C51F31AAB087DA7B0A94B387F589D8E5A1C18D05EDA9A67F3B3A64`）<br>• Release 未签名 APK：`android/app/build/outputs/apk/release/app-release-unsigned.apk`（25,518,037 bytes，SHA-256 `B6B39F50A6F040AE8565AB5090FFCB17961325127E5D3A7BC64E8B312413F8EB`）<br>• **iOS 未签名 arm64 IPA**：阶段五（5A~5E）现已全部封板，按纪律尚未擅自 `git push`，待主人验收确认后决定是否推送触发 `macos-26` 云端构建 iOS IPA。 |
| **4. 实体真机实测** | **尚未执行（诚实边界）** | 尚未在 OPPO A72 5G（Android 12）或 iPhone 13（iOS 16.6.1）实体机安装验收（含实体线性马达 4 联试音台手感、真机大屏/窄屏设置切换流畅度与真实相册/文件导入体验）；本地验证、WebKit、Android 12 模拟器通过与出包成功均不冒充真机通过。 |

---

## 阶段六 · 切片 6A 实测台账（共享 3D 殿堂引擎、琉璃微光材质与原生手机壳层重铸，2026-12-24）

严格对照 [STAGE6_3D_SANCTUARY_SPEC.md](./STAGE6_3D_SANCTUARY_SPEC.md) 第一、二章架构铁律与「切片 6A」全部交付项、[PRODUCT_CHARTER.md](./PRODUCT_CHARTER.md) 第五章及 [AGENTS.md](../AGENTS.md) 第 7 节完成阶段六首片（**6A**），严守零 `color-mix()`、零 `100dvh`、零 `accent-color`、`src/core/` 100% 纯 TS 分层、移动端 `dpr <= 2` 与按需休眠 `0% GPU` 红线，`d:\ai项目\YueJing` 保持只读零改动，未执行 `git push`。

### 一、落地清单

1. **纯 TS 3D 调度数学与性能偏好核心（`src/core/` 零 Three.js/React/DOM/Capacitor）**：
   - 新增 [src/core/theme/sanctuary3dLogic.ts](../src/core/theme/sanctuary3dLogic.ts)：纯函数封装 `resolveSanctuaryRenderMode`（`full/lite` + `reducedMotion` + WebGL 探测统一决策）、`clampSanctuaryDpr`（移动端强钳制 `[1, 2]`）、`stepParallax`（指数阻尼收敛自动停帧）、`clientPointToNdc`（射线拾取 NDC 映射，含 `-0` 归一化）与 `evaluateDemandRenderStep`（静止 2 帧自动休眠状态机）；
   - 扩展 [src/core/theme/feedbackPrefs.ts](../src/core/theme/feedbackPrefs.ts)：新增持久化偏好 `sanctuary3dMode: 'full' | 'lite'`（默认 `'full'`，向后兼容旧记录），在 [Appearance.tsx](../src/ui/settings/Appearance.tsx) 与 [FeedbackSettings.tsx](../src/ui/settings/FeedbackSettings.tsx) 均提供显式切换控件。
2. **单共享 WebGLRenderer 殿堂引擎与程序化 PBR 材质库（`src/ui/sanctuary3d/`）**：
   - [SanctuaryEngine.ts](../src/ui/sanctuary3d/SanctuaryEngine.ts)：全 App 共享唯一 `WebGLRenderer` 实例池（`rendererCreatedCount === 1`，彻底避免 iOS WKWebView 上下文上限黑屏）、`ResizeObserver` 响应式 `dpr <= 2` 钳制、严格事件驱动按需渲染（`invalidate()` 唤醒 60fps、静止收敛自动取消 `rAF` 进入 0 GPU 休眠并同步写入 `data-3d-idle="true"` 与 `window.__ubSanctuary3dMetrics`）、`Raycaster` 点击拾取与 `webglcontextlost/restored` 恢复；
   - [SanctuaryMaterials.ts](../src/ui/sanctuary3d/SanctuaryMaterials.ts)：离线程序化 Canvas PBR 纹理（带 albedo/roughness/bump 与水平无缝环绕）缓存库——覆盖**胡桃木、白橡木、精装布纹（冷玉/天青/朱砂/深墨）、书页切口、拉丝黄铜、羊脂暖玉、天青琉璃、黑曜石**及按主题切换的室内暖灯 `PMREMGenerator` 环境贴图；
   - [SanctuaryViewport.tsx](../src/ui/sanctuary3d/SanctuaryViewport.tsx) + [TriRealmOrbScene.tsx](../src/ui/sanctuary3d/TriRealmOrbScene.tsx) + [TriRealmShowcase.tsx](../src/ui/sanctuary3d/TriRealmShowcase.tsx)：通用 React 3D 挂载容器（触摸/鼠标微视差、点击射线拾取、切换 `lite` 即刻释放共享上下文回退等质感 2.5D 高光态），在「外观与主题」落地三境光影材质球展台。
3. **重塑「阅境琉璃微光气韵」与旗舰手机壳层（390×844 第一视角）**：
   - [tokens.ts](../src/core/theme/tokens.ts) + [styles.css](../src/app/styles.css) + [settings.css](../src/ui/settings/settings.css) + [workshop.css](../src/ui/tavern/workshop.css)：全面恢复阅境同源的**柔雾冷玉 `#1F6B57` + 朱砂 `#BD4738`、清朗天青 `#185B94` + 赭石 `#C66A2B`、墨夜玄漆鎏金 `#D9A95B` + 朱砂 `#E06B58`**，告别 Stage 5 过素的死黑主按钮与死灰选中块；全站卡片与实体按键补齐 **`YuePaper` 左上→右下方向性柔光洗底 + `0.75px` 顶部镜面高光边**；
   - 新增 [YueSealBadge.tsx](../src/ui/components/primitives/YueSealBadge.tsx)（双层圆角内框 + 选中 `-4deg` 微旋印章徽章）全量替换设置页 9 大分栏旧灰底图标；
   - 新增 [CollapsibleHeader.tsx](../src/ui/components/primitives/CollapsibleHeader.tsx)（原生大标题滚动收缩顶栏，接入藏书阁、酒馆工坊与设置页，静止从容留白零顶格，上滑平滑浮现不重影悬眉，轻触回顶）；
   - 升级底部悬浮玻璃 Dock（[App.tsx](../src/app/App.tsx) + [styles.css](../src/app/styles.css)）：冷玉/天青/鎏金琉璃光囊 + 顶部 `0.75px` 高光边 + **32px 柔和渐隐羽化遮罩（`::before`）**彻底消除列表底端一刀腰斩，并支持再点当前 Tab 平滑回顶；
   - 设置子页切入/返回升级 60fps 合成原生推页转场（`.ub-push-enter` / `.ub-pop-back-enter`，仅动画 `transform` + `opacity`，完整受「减少动态」保护）。

### 二、两轮实拍目视审丑与跨端回归捕获的真实根因修复（留存教训）

1. **柔雾羊脂玉球与暖底对比度 + 收缩悬眉透底重影 + 桌面分栏悬眉冲突（第 1 轮 390×844 & 1280×800 审丑捕获）**：
   - 将羊脂玉 PBR 基底微调为温润青白暖玉并加深展台径向微光纵深，显著提升浅色主题立体轮廓；
   - 将收缩悬眉改为不透明实底纸色 + `::after` 12px 柔和向下渐隐边，彻底杜绝上滑后底层分组文字与悬眉重影；
   - 新增 `mobileOnlySticky` 开关，防止桌面分栏设置滚动右侧内容时在左侧顶栏重复浮出悬眉。
2. **WebKit 与 Android 12 隐藏挂载下的 `data-3d-idle` 异步竞态（WebKit & Android 12 首跑捕获）**：
   - 根因：移动端设置页子视图初始处于 `display: none`，切入子页时 `ResizeObserver` 触发 `syncSize() -> invalidate()` 将引擎置为活跃帧，而 React `setIsIdle(false)` 尚未刷新 DOM 属性，导致 `data-3d-idle` 与 `window.__ubSanctuary3dMetrics.isIdle` 短暂错位；
   - 根治：`SanctuaryEngine.setIdleState` 与 `mount` 直接同步更新宿主 `viewportEl.dataset['3dIdle']`，并在 `syncSize()` 中忽略 `0×0` 隐藏态容器，WebKit 与 Android 12 WebView 91 均稳定收敛。
3. **3D 材质球 UV 水平接缝、Dock 左端弹簧越界微颤与 `.prefs button` 样式吞没（Android 12 模拟器第 1 轮真截图审丑捕获）**：
   - 将程序化球体纹理底色改为纯纵向渐变 + 水平环绕云纹（`-size / 0 / +size` 平铺），彻底消除天青琉璃球旋转后的纵向接缝；
   - 将移动端 Dock 光囊过渡曲线收束为平滑阻尼 `--ub-ease-spring`，彻底消除切回最左项时的 2px 越界回弹；
   - 在 `settings.css` 放行 `.ub-tri-mode-chip` 与 `.ub-tri-caption-btn` 免受 `.prefs button:not(.ub-btn)` 通用清零规则影响，恢复 `精雕 3D` 琉璃胶囊与三境按钮完整立体边线。

### 三、四层诚实验证证据

| 验证层 | 实测结果 | 实测细节与边界 |
| --- | --- | --- |
| **1. 本地自动化验证** | **全部退出码 0** | • 静态审计：全站 `color-mix()=0`、`100dvh=0`、`accent-color=0`，`src/core/` 跨层违规 `=0`，`d:\ai项目\YueJing` 本任务零改动<br>• `npm run typecheck`：退出码 0<br>• `npm run test:unit`：**36 文件 / 327 用例全绿（1.25s）**（新增 [stage6aSanctuaryEngine.test.ts](../tests/unit/stage6aSanctuaryEngine.test.ts) 6 项核心单测）<br>• `npm run build`：204 模块生产构建通过（293ms）<br>• Playwright（Chromium）：全量 **86/86 零回退**（含新增 [stage6a-sanctuary-engine.spec.ts](../tests/e2e/stage6a-sanctuary-engine.spec.ts) 及终版复测 `stage6a` + `stage5a` + `stage5e` 3/3 全绿）<br>• Playwright（WebKit 移动模拟）：`stage6a-sanctuary-engine.spec.ts` + `stage5a-foundation.spec.ts` + `stage5e-workshop-settings.spec.ts` **3/3 全绿（19.3s）**，零控制台报错<br>• `390×844`（柔雾 + 清朗 + 墨夜 + 轻量静雅 + 滚动收缩）与 `1280×800`（三主题）全部实拍图均已逐张 `read_file` 目视审丑并通过。 |
| **2. Android 12 模拟器真原生实测** | **27/27 全绿，退出码 0** | `npm run test:android:emu` 在 WHPX + 宿主 GPU（`unbound_api31`，API 31，WebView `91.0.4472.114`）安装终版 Debug APK 全量跑通 **27/27**，含新增 **Case 26（Stage 6A）**：`webgl=1(dpr=2), idle=true, frames=345, seals=9, liteFallback=OK`；既有 5A~5E、Stage 2/3/4 160+ 张几何矩阵及大 TXT/EPUB 全绿；Case 27 未捕获 JS 异常 **0**，`logcat` 零致命报错。终版真模拟器实拍图 `26a-stage6a-paper-appearance-3d.png`、`26b-stage6a-clear-appearance-3d.png`、`26c-stage6a-ink-appearance-3d.png`、`26d-stage6a-paper-settings-index.png`、`26e-stage6a-paper-bookshelf.png` 已逐张 `read_file` 目视审查通过。 |
| **3. 本地出包与 iOS 同步** | **Android APK 出包成功；iOS 同步成功** | • `npm run cap:sync:ios` & `npm run build:android:local` 均退出码 0（4 个原生插件同步完好）<br>• Debug APK：`android/app/build/outputs/apk/debug/app-debug.apk`（28,283,716 bytes，SHA-256 `72FFBEF953592AD4FF2F593E52DFA9FCEF728E2358922C53F77A366C396DBB51`）<br>• Release 未签名 APK：`android/app/build/outputs/apk/release/app-release-unsigned.apk`（25,534,680 bytes，SHA-256 `FB17313940BAF730AC5D7304B908B2FA01C0BD6857E3286C4DC36502F2F83549`）<br>• **iOS 未签名 arm64 IPA**：按纪律未执行 `git push`，尚未触发云端 `macos-26` 出包。 |
| **4. 实体真机实测** | **尚未执行（诚实边界）** | 尚未在 OPPO A72 5G（Android 12 · 天玑 720）或 iPhone 13（iOS 16.6.1）实体机安装验收（含实体机触控微视差跟手度、天玑 720 实机 WebGL 功耗温控、实体机推页转场与收缩顶栏手感）；本地验证、WebKit、Android 12 模拟器通过与出包成功均不冒充真机通过。 |

---

## 阶段六 · 切片 6B 实测台账（藏书阁全 3D 暖灯胡桃木书架与 3D 实体抽书展卷，2026-12-24）

严格对照 [STAGE6_3D_SANCTUARY_SPEC.md](./STAGE6_3D_SANCTUARY_SPEC.md) 第二章 3D 架构铁律与「切片 6B」交付项、[PRODUCT_CHARTER.md](./PRODUCT_CHARTER.md) 第五章及 [AGENTS.md](../AGENTS.md) 第 7 节完成阶段六第二片（**6B**），直接复用 6A 单共享 WebGLRenderer（`SanctuaryEngine`）与 `SanctuaryViewport`，严守零 `color-mix()`、零 `100dvh`、零 `accent-color`、`src/core/` 100% 纯 TS 分层、移动端 `dpr <= 2` 与静止 0 GPU 休眠红线，`d:\ai项目\YueJing` 保持只读零改动，未执行 `git push`。

### 一、落地清单

1. **纯 TS 3D 书架排版与抽书展卷动力学核心（`src/core/` 零 Three.js/React/DOM/Capacitor）**：
   - 新增 [src/core/books/bookshelf3dLayout.ts](../src/core/books/bookshelf3dLayout.ts)：三套主题建筑木阁配置（**柔雾 = `warmWalnut` 浅胡桃温润木阁**、**清朗 = `mapleWood` 素雅枫木画阁**、**墨夜 = `walnut` 深胡桃暗房书柜**）、响应式列数排布（手机 390px 竖屏 3 列×2 层 / 桌面宽屏 5 列×2 层 + 100+ 藏书多阁无上限分页）、依体积与章节数计算的自然书脊厚度与书高、少书（0~2 本）时的黄铜书立与微光添书引位均衡布局、以及阻尼抽书旋转与约 `260ms` 封面翻启收敛状态机。
2. **共享 PBR 实木扩展与高清封面纹理缓存**：
   - 扩展 [SanctuaryMaterials.ts](../src/ui/sanctuary3d/SanctuaryMaterials.ts)：新增 `warmWalnut`（温润浅胡桃）、`mapleWood`（素雅枫木）、`vermilionSilk`（哑光光泽朱红丝带）与 `endpaper`（米白棉纸环衬），保持与 6A 全部材质兼容；
   - 新增 [BookCoverTextureCache.ts](../src/ui/sanctuary3d/BookCoverTextureCache.ts)：离线离屏 Canvas 渲染与显存缓存管理，无缝兼容 EPUB 提取真实封面、手动相册换封与无图 6 套出版级布面自动排版封面，并同步生成竖排宋体精装书脊纹理，随删书/换封/卸载自动 `.dispose()` 释放显存。
3. **全 3D 暖灯胡桃木书架舞台、3D 实体抽书检视与封面翻启展卷**：
   - 新增 [Bookshelf3DScene.ts](../src/ui/sanctuary3d/Bookshelf3DScene.ts) 与 [Bookshelf3DStage.tsx](../src/ui/sanctuary3d/Bookshelf3DStage.tsx)，并轻量扩展 [SanctuaryViewport.tsx](../src/ui/sanctuary3d/SanctuaryViewport.tsx) 支持抽书态横向拖拽旋转与长按拾取（浏览态保持 `touch-action: pan-y` 不抢页面滚动）；
   - 构建凹进式企口木背板、45° 前缘倒角高光木搁板、隐藏式拉丝黄铜暖灯槽、每层独立暖色聚光与接触阴影、多部件真实 3D 精装书（左铰链前封 Pivot、弧形书脊、带飘口纸页切口块、3D 燕尾朱红丝带）、建筑感阶梯黄铜书立与可点击导入的微光添书引位；
   - 点选或长按书架藏书可抽出书本微倾面向读者、横向轻滑旋转查看封皮反光/书脊/纸页切口，浮卡展示作者/章节进度与快捷操作；点击「开始阅读 / 继续阅读」触发约 `260ms` 3D 封面绕书脊翻启 + 镜头微推入书页过渡（逻辑先提交、带硬超时护栏与重复点击瞬时直达，绝不阻塞阅读器挂载）；
   - 同步提供轻量编目清单切换（隐藏 3D 舞台并休眠 GPU，适配 100+ 藏书）与等质感 2.5D 高光木架降级态（适配 `lite` 轻量静雅、`prefers-reduced-motion` 及无 WebGL 环境）。
4. **藏书阁顶栏与工具条质感升级（100% 保留既有业务与测试契约）**：
   - [BookshelfView.tsx](../src/ui/bookshelf/BookshelfView.tsx) + [styles.css](../src/app/styles.css)：取消手机顶栏旧孤立黑圆点，升级为带 `0.75px` 镜面高光棱的三境光影图标触感按钮；搜索/格式筛选/排序/书阁清单切换科学分排，在 390px 下零孤儿换行与零横向溢出；既有 TXT/EPUB 导入、多策略封面提取、旧书静默补提、手动换封/恢复、阅读器打开与进度恢复、删除确认全部 100% 零回退。

### 二、两轮实拍目视审丑与性能排障留存教训

1. **本地 dataURL 封面 `loading="lazy"` 延迟解码缺陷（首轮回归捕获）**：上方加入 3D 书架舞台后，书墙靠下书籍的 `<img loading="lazy">` 在未滚动前延迟解码；已移除 [BookCoverArtwork.tsx](../src/ui/components/BookCoverArtwork.tsx) 对本地 dataURL 的 `loading="lazy"`（改用 `decoding="async"`），确保全库封面即刻清晰解码。
2. **首轮 390×844 & 1280×800 实拍审丑四项精雕**：
   - 将 L 型黄铜书立顶部半圆拱重雕为**阶梯建筑感拉丝黄铜立板与配重块**，彻底消除正视图“小蘑菇”观感；
   - 优化手机工具条在同时存在 EPUB/TXT 格式筛选时的响应式分行，消除视图切换器孤立掉行；
   - 延伸底裙木板并调正相机填充比，彻底消除手机端底角深色缝隙；同时将桌面宽屏（`>= 760px`）由 4 列扩展为 **5 列宽景胡桃木殿堂**；
   - 将 3D 木纹/企口背板/封面 Canvas 尺寸精调至高清晰度低显存甜点（木纹 `256`、封面 `384×546`、书脊 `96×384`），保持像素级锐利的同时将冷启时间与纹理显存占用大幅压缩，并发回归与移动 GPU 体验同步提速。

### 三、四层诚实验证证据

| 验证层 | 实测结果 | 实测细节与边界 |
| --- | --- | --- |
| **1. 本地自动化验证** | **全部退出码 0** | • 静态审计：全站 CSS `color-mix()=0`、`100dvh=0`、`accent-color=0`，`src/core/` 跨层违规 `=0`，`d:\ai项目\YueJing` 零修改<br>• `npm run typecheck`：退出码 0<br>• `npm run test:unit`：**37 文件 / 333 用例全绿（908ms）**（新增 [stage6bBookshelf3d.test.ts](../tests/unit/stage6bBookshelf3d.test.ts) 6 项核心单测）<br>• `npm run build`：208 模块生产构建通过（325ms）<br>• Playwright（Chromium）：**87/87 全量零回退**（含新增 [stage6b-bookshelf-3d.spec.ts](../tests/e2e/stage6b-bookshelf-3d.spec.ts)，86/87 首跑 + `stage5c-fate-dice.spec.ts` 19.9s 复测全绿）<br>• Playwright（WebKit 移动模拟）：`stage6b-bookshelf-3d.spec.ts` + `stage6a-sanctuary-engine.spec.ts` + `stage5b-bookshelf-reader.spec.ts` **3/3 全绿（23.5s）**，零控制台报错<br>• `390×844`（仅 1 本真实封面书柔雾/墨夜 + 多书柔雾/清朗/墨夜 + 3D 抽书旋转 + 2.5D 降级态）与 `1280×800`（柔雾/墨夜宽景）全部实拍图均已逐张 `read_file` 目视审丑并通过。 |
| **2. Android 12 模拟器真原生实测** | **28/28 全绿，退出码 0** | `npm run test:android:emu` 在 WHPX + 宿主 GPU（`unbound_api31`，API 31，WebView `91.0.4472.114`）安装终版 Debug APK 全量跑通 **28/28**，含新增 **Case 27（Stage 6B）**：`webgl=1(dpr=2), inspect+rotate=OK, unfoldToReader=OK, listToggle=OK, inkWalnut=OK`；跨 Case 26（6A 设置页 3D）与 Case 27（6B 书架 3D）始终共享唯一 `WebGLRenderer`（`activeRendererCount=1`），无泄漏；Case 28 未捕获 JS 异常 **0**，`logcat` 零致命报错。真模拟器实拍图 `27a-stage6b-paper-bookshelf-3d.png`、`27b-stage6b-inspect-3d.png`、`27c-stage6b-ink-bookshelf-3d.png` 已归档至 `artifacts/stage6b/android12/` 并逐张 `read_file` 目视审查通过。 |
| **3. 本地出包与 iOS 同步** | **Android APK 出包成功；iOS 同步成功** | • `npm run build:android:local` 与 `npm run cap:sync:ios`（4 个原生插件同步完好）均退出码 0<br>• Debug APK：`android/app/build/outputs/apk/debug/app-debug.apk`（28,112,335 bytes，SHA-256 `1C6570F3C3500E7356226C59B7DF7369851F953D9728BB4869A3DDBEE924FFC8`）<br>• Release 未签名 APK：`android/app/build/outputs/apk/release/app-release-unsigned.apk`（25,555,109 bytes，SHA-256 `F4CEB96A5E24E6805EA14608DA08A55F2E4E347575A577453389983A0D0E4DDB`）<br>• **iOS 未签名 arm64 IPA**：按纪律未执行 `git push`，尚未触发云端 `macos-26` 出包。 |
| **4. 实体真机实测** | **尚未执行（诚实边界）** | 尚未在 OPPO A72 5G（Android 12 · 天玑 720）或 iPhone 13（iOS 16.6.1）实体机安装验收（含实体机单指触控抽书旋转跟手度、260ms 3D 翻启入书视觉连贯性、真机 100+ 藏书翻阁帧率与实机相册换封）；本地验证、WebKit、Android 12 模拟器通过与出包成功均不冒充真机通过。 |


---

## 阶段六 · 切片 6C 实测台账（文学剧场「推门入书」3D 书境舞台、沉浸收 Dock 与磁吸书签球，2026-12-24）

严格对照 [STAGE6_3D_SANCTUARY_SPEC.md](./STAGE6_3D_SANCTUARY_SPEC.md) 第二章 3D 架构铁律与「切片 6C」全部交付项、[PRODUCT_CHARTER.md](./PRODUCT_CHARTER.md) 第五章及 [AGENTS.md](../AGENTS.md) 第 7 节完成阶段六第三片（**6C**），100% 复用 6A 单共享 WebGLRenderer（`SanctuaryEngine` / `SanctuaryViewport` / `SanctuaryMaterials`）与 6B 封面缓存（`BookCoverTextureCache`），严守零 `color-mix()`、零 `100dvh`、零 `accent-color`、`src/core/` 100% 纯 TS 分层、移动端 `dpr <= 2` 与静止 0 GPU 休眠红线，`d:\ai项目\YueJing` 保持只读零改动，未执行 `git push`。

### 一、落地清单

1. **纯 TS 书境光影配方与磁吸书签球动力学核心（`src/core/` 零 Three.js/React/DOM/Capacitor）**：
   - 新增 [src/core/theater/theaterPortal3dLogic.ts](../src/core/theater/theaterPortal3dLogic.ts)：覆盖 6 大题材（`mystery` 雾港幽微 / `cloud` 青岚烟霞 / `orbit` 深空星芒 / `court` 暖灯宫廊 / `bamboo` 夜雨竹廊 / `arch` 圣殿古金）与三境通用书境（柔雾/清朗/墨夜）的 3D 门幕光影配方、`shouldShowTheaterPortalStage` 生命周期判定（仅空白新局或刚从原著切入且尚未发言首幕挂载，进入多幕长阅读即刻卸载 0 GPU）、`extractCanonScrollExcerpt` 原著当章引文提炼与 `stepPortalEntrance` 有界入场收敛；
   - 新增 [src/core/theater/floatingOrbLogic.ts](../src/core/theater/floatingOrbLogic.ts)：提纯移植自 `YueJing/App/Story/StoryTheaterFloatingHub.swift` 的贴边夹紧、释放速度预测磁吸落边（`projectOrbSnapResult`）、防越界玻璃菜单定位（`computeOrbMenuPlacement`）与安全持久化序列化；
   - 升级 [src/core/theater/fateDiceVisual.ts](../src/core/theater/fateDiceVisual.ts)：将 3D 物理因果棱晶骰材质对齐 6A 体系——**柔雾「羊脂暖玉」**、**清朗「天青琉璃」**、**墨夜「黑曜鎏金」**，新增 `clearcoat` / `clearcoatRoughness` / `sheen` 釉面 PBR 令牌。
2. **「推门入书」3D 书境开场扉页舞台（彻底取代空洞白纸）**：
   - 新增 [TheaterPortal3DScene.ts](../src/ui/sanctuary3d/TheaterPortal3DScene.ts) 与 [TheaterPortalStage.tsx](../src/ui/sanctuary3d/TheaterPortalStage.tsx)：复用 6A 单共享 `WebGLRenderer` 与 `SanctuaryViewport`，构建倒角胡桃木/枫木拱门 + 拉丝黄铜嵌线 + 半开双扇格栅木书门 + 门内悬浮精装书（经 `BookCoverTextureCache` 贴原书真实封面与垂坠朱红丝带）+ 极克制微粒光尘；入场与交互时 60fps 唤醒，收敛后严格停止 `rAF` 进入 `data-3d-idle="true"` 0 GPU 休眠；`lite` / `prefers-reduced-motion` / 无 WebGL 无缝降级为 2.5D 高光拱门；
   - 扉页中央展示精致 `YuePaper` **原著当前章引文卷轴卡**（含原书封面微徽、章节进度与当章真实氛围摘录），下方提供 4 格清晰琉璃开局入口（选书开局 / 角色卡开局 / 添加人物或自由新开一局 / 导入 `.jsonl` 记录），为 Stage 7 拆书世界情报卡与六维建卡台预留主位。
3. **消灭移动端底部双下巴：区分「剧场书案大厅」与「沉浸剧场舞台」**：
   - 新增 [TheaterLobby.tsx](../src/ui/theater/TheaterLobby.tsx)：采用 6A `CollapsibleHeader`（不顶格滚动收缩）、「案头续幕」琉璃主卡、「推门入书 · 三径开局」实体卡片（含 `YueSealBadge` 双层印章徽章与快捷选书/选角色卡原生抽屉）及全部书案存档列表；
   - [App.tsx](../src/app/App.tsx) + [TheaterView.tsx](../src/ui/theater/TheaterView.tsx) + [styles.css](../src/app/styles.css) + [theater.css](../src/ui/theater/theater.css)：在手机竖屏（`< 900px`）进入具体某一局沉浸剧场舞台时，全局 4 栏悬浮 Dock 完整收起退场（`data-dock-hidden="true"`，彻底消灭底部双下巴，Android 12 模拟器正文可视屏占比由 `0.80` 跃升至 **`0.88`**），顶栏接入不顶格的轻盈浮眉与清晰的 **`‹ 书案`** 返回按钮（1 Tap 回大厅即恢复全局 Dock，且跨 Tab 记住大厅/舞台状态，绝无死胡同）。
4. **移植阅境「右侧磁吸贴边书签悬浮球」与升级既有 3D 器物**：
   - 新增 [TheaterFloatingBookmarkOrb.tsx](../src/ui/theater/TheaterFloatingBookmarkOrb.tsx)：静止态紧贴右缘（或左缘）缩为不挡正文的半圆微光书签耳，支持全向手指拖拽 60fps 跟随、松手弹簧磁吸贴左右边缘并记住位置；轻触弹开精致玻璃浮窗菜单，直达 **3D 因果棱晶骰、3D 翻转角色手牌、本局变量、分支与存档、导演与画廊、剧场视觉排版**；
   - [fateDiceRenderer.ts](../src/ui/theater/fateDice/fateDiceRenderer.ts) 升级为 `MeshPhysicalMaterial` 清晰度清漆釉面（退场 100% 销毁上下文零泄漏，与主共享引擎零冲突）；[castStudio.css](../src/ui/theater/castStudio.css) 为 3D 翻转手牌升级双层动态香槟金斜光反光（`.ub-hand-sheen`）；严格守住剧情分镜图绝对无框、迷雾合焦显影、全屏影院灯箱与单一滚动源流式不抢上翻铁律。

### 二、两轮实拍审丑与跨端回归留存教训

1. **新开局扉页被底端追底逻辑顶出首屏（第 1 轮 390×844 审丑捕获）**：原 `follow()` 统一将 `.ub-theater-scroll` 滚至底部，导致刚从原著入戏时把 3D 书境门幕顶出视窗外；已改为当 `showPortalStage === true` 时锚定 `scrollTop = 0`，首屏完整呈现 3D 书境拱门与当章引文卷轴卡。
2. **磁吸书签耳在视口大幅缩放后漂移至中屏（第 1 轮 1280×800 桌面审丑捕获）**：原靠 JS 缓存宽度计算 `translateX`，视口由 390 拉伸到 1280 时产生滞后偏位；已改为非拖拽态直接使用 CSS 物理贴边锚定（`right: 0` / `left: 0`），无论横竖屏切换或分屏缩放均 100% 严丝合缝贴边零遮挡。
3. **横屏紧凑视口下沉浸写作浮岛底部安全区被旧样式覆盖（全量安全区 E2E 捕获）**：`[data-stage-size] .st-composer { padding-bottom: 3px }` 覆盖了 `.is-theater-immersive .st-composer` 的 `env(safe-area-inset-bottom)`；已精准限定非软键盘态保留 `calc(6px + env(safe-area-inset-bottom, 0px))`，横屏 iPhone Home Indicator 安全区完全受保护。
4. **手机沉浸态收起 Dock 后的历史 E2E 路径同步**：手机端沉浸剧场消灭底部双下巴后，同步更新了 11 处历史 E2E/辅助脚本中的移动端跨 Tab 导航为真实用户路径（`btn-theater-back-lobby` → 恢复 Dock → 点目标 Tab），无一削弱原有断言。

### 三、四层诚实验证证据

| 验证层 | 实测结果 | 实测细节与边界 |
| --- | --- | --- |
| **1. 本地自动化验证** | **全部退出码 0** | • 静态审计：全站 CSS `color-mix()=0`、`100dvh=0`、`accent-color=0`，`src/core/` 跨层违规 `=0`，`d:\ai项目\YueJing` 本任务零修改<br>• `npm run typecheck`：退出码 0<br>• `npm run test:unit`：**38 文件 / 338 用例全绿（945ms）**（新增 [stage6cTheaterSanctuary.test.ts](../tests/unit/stage6cTheaterSanctuary.test.ts) 5 项核心单测）<br>• `npm run build`：214 模块生产构建通过（321ms）<br>• Playwright（Chromium）：全量 **88/88 零回退**（含新增 [stage6c-theater-sanctuary.spec.ts](../tests/e2e/stage6c-theater-sanctuary.spec.ts)，83/88 首跑 + 修复横屏安全区后复测 22/22 全绿）<br>• Playwright（WebKit 移动模拟）：`stage6c-theater-sanctuary.spec.ts` + `stage5d-theater-cinema.spec.ts` + `stage5c-fate-dice.spec.ts` **3/3 全绿（24.9s）**，零控制台报错<br>• `390×844`（柔雾 + 墨夜：推门入书扉页、正文无框分镜、磁吸书签展开、剧场书案大厅）与 `1280×800`（柔雾 + 墨夜）全部 10 张实拍图均已归档至 `artifacts/stage6c/screenshots/` 并逐张 `read_file` 目视审丑通过。 |
| **2. Android 12 模拟器真原生实测** | **29/29 全绿，退出码 0** | `npm run test:android:emu` 在 WHPX + 宿主 GPU（`unbound_api31`，API 31，WebView `91.0.4472.114`）安装终版 Debug APK 全量跑通 **29/29**（5m55s），含新增 **Case 28（Stage 6C）**：`webgl=1(dpr=2), dockCollapsed+Restored=OK, orbSnapL+R=OK, portalUnmount0GPU=OK`；Case 24 剧场正文可视屏占比由 `0.80` 跃升至 **`0.88`**；跨 6A/6B/6C 全程复用唯一共享 `WebGLRenderer`（`activeRendererCount=1`），3D 因果骰退出后 `activeContexts=0` 无泄漏；Case 29 未捕获 JS 异常 **0**，`logcat` 零致命报错。4 张真原生实拍图 `28a-stage6c-paper-canon-portal.png`、`28b-stage6c-paper-orb-menu.png`、`28c-stage6c-paper-lobby.png`、`28d-stage6c-ink-canon-portal.png` 已归档至 `artifacts/stage6c/android12/` 并逐张 `read_file` 目视审丑通过。 |
| **3. 本地出包与 iOS 同步** | **Android APK 出包成功；iOS 同步成功** | • `npm run cap:sync:ios`（4 个原生插件同步完好）与 `npm run build:android:local` 均退出码 0<br>• Debug APK：`android/app/build/outputs/apk/debug/app-debug.apk`（28,115,297 bytes，SHA-256 `1FCEBD41F7047319D2D09AFE77ABD0F1692F3C69FE8390706522056F05059E18`）<br>• Release 未签名 APK：`android/app/build/outputs/apk/release/app-release-unsigned.apk`（25,574,031 bytes，SHA-256 `9702EB110A4C29EEE6F5F740DAD7D4AAFEC2FB45D8373E91C010B9D54DCA7C41`）<br>• **iOS 未签名 arm64 IPA**：按纪律未执行 `git push`，尚未触发云端 `macos-26` 出包。 |
| **4. 实体真机实测** | **尚未执行（诚实边界）** | 尚未在 OPPO A72 5G（Android 12 · 天玑 720）或 iPhone 13（iOS 16.6.1）实体机安装验收（含实体机单指拖拽磁吸书签球阻尼与马达轻震、3D 书境门幕实机帧率与温控、iOS 软键盘弹起与安全区实机表现）；本地验证、WebKit、Android 12 模拟器通过与出包成功均不冒充真机通过。 |


---

## 阶段六 · 切片 6D 实测台账（酒馆工坊「全 3D 微缩造物案台（5 件精工器物）」与职责收拢，2026-12-24）

严格对照 [STAGE6_3D_SANCTUARY_SPEC.md](./STAGE6_3D_SANCTUARY_SPEC.md) 第二章 3D 架构铁律与「切片 6D」全部交付项、[PRODUCT_CHARTER.md](./PRODUCT_CHARTER.md) 第五章及 [AGENTS.md](../AGENTS.md) 第 7 节完成阶段六第四片（**6D**），100% 复用 6A 单共享 WebGLRenderer（`SanctuaryEngine` / `SanctuaryViewport` / `SanctuaryMaterials`）与 6A 壳层原语（`CollapsibleHeader`、`YueSealBadge`、`SlidingSegmented`），直接挂载复用既有设置页创作模块（`ModelRoutes`、`TextParameters`、`CinemaDirectorSettings`、`TavernCompatSettings`）实现职责收拢与 100% 实时互通，严守零 `color-mix()`、零 `100dvh`、零 `accent-color`、`src/core/` 100% 纯 TS 分层、移动端 `dpr <= 2` 与静止 0 GPU 休眠红线，`d:\ai项目\YueJing` 保持只读零改动，未执行 `git push`。

### 一、落地清单

1. **纯 TS 造物案台排版、主题材质配方、动力学与扩展槽位核心（`src/core/` 零 React/DOM/Three.js/Capacitor）**：
   - 新增 [src/core/tavern/workbench3dLogic.ts](../src/core/tavern/workbench3dLogic.ts)：定义 5 件器物元数据与手机竖屏（390px 二后三前）/ 桌面宽屏（1280px 全景错落）零重叠 3D 桌面布局（`computeWorkbenchArtifactLayout` / `computeMinimumArtifactClearance`）、三套主题光影案台配方（**柔雾 = 温润胡桃暖灯台 + 深苔绿皮桌垫 + 翠玉银行家台灯**、**清朗 = 冷玉枫木星台 + 靛灰桌垫 + 天青灯罩**、**墨夜 = 深漆胡桃鎏金暗房台 + 玄漆桌垫**）、有界阻尼浮升收敛状态机（`stepWorkbenchArtifactMotion`）、`案台 / 清单` 视图偏好持久化解析（`parseWorkshopViewMode`）、案台快速导入多格式分类器（`detectWorkshopImportKind`，支持 PNG/JSON 角色卡、世界书、预设、正则、快捷回复与 MD/TXT 资料）及 Stage 7 标准插件运行时 4 大接口槽位声明（`WORKSHOP_EXTENSION_SLOTS`）。
2. **全 3D 微缩造物案台场景与动态立绘纹理缓存（`src/ui/sanctuary3d/`）**：
   - 新增 [CharacterCardTextureCache.ts](../src/ui/sanctuary3d/CharacterCardTextureCache.ts)：离线离屏 Canvas 渲染与显存缓存，前排角色牌面动态贴上本地角色卡真实 `avatarDataUrl` 立绘（无图时回落出版级 Ex-Libris 藏书票牌面），随变更/卸载自动 `.dispose()` 释放显存；
   - 新增 [TavernWorkbench3DScene.ts](../src/ui/sanctuary3d/TavernWorkbench3DScene.ts) 与 [TavernWorkbench3DStage.tsx](../src/ui/sanctuary3d/TavernWorkbench3DStage.tsx)：复用 6A 单共享 `WebGLRenderer` 与 `SanctuaryViewport`，构建倒角胡桃木/枫木 × 拉丝黄铜嵌边案台、经典翠玉/天青银行家台灯与暖灯光晕，错落陈列 5 件多部件真实倒角 PBR 可拾取器物（① **扇形立绘角色牌组**、② **带凸起书脊筋与朱红丝带的皮面烫金古籍**、③ **带真齿廓相互啮合的黄铜精密齿轮调律仪**、④ **12 棱黄铜框磨砂琉璃扩展魔方**、⑤ **双星轨环与水晶穹顶的星轨水晶罗盘**），悬停/点触微亮浮升 + 细微机械联动 + 声震反馈，停手严格进入 `data-3d-idle="true"` 0% GPU 休眠；同步提供完整 `lite` / `prefers-reduced-motion` / 无 WebGL 2.5D 高光案台降级态（`workshop-25d-fallback`）及 5 枚 `YuePaper` + `YueSealBadge` 触控直达卡与快速导入入口。
3. **工坊重构、职责收拢与二级编辑器琉璃质感升级（`src/ui/tavern/`）**：
   - 重构 [TavernHubView.tsx](../src/ui/tavern/TavernHubView.tsx)、[Workshop.tsx](../src/ui/tavern/Workshop.tsx) 及 [App.tsx](../src/app/App.tsx)：默认呈现 3D 微缩造物案台，顶栏接入 `CollapsibleHeader`（彻底不顶格），常驻可持久化 **`案台 / 清单`** 滑动切换控件与 **`全局变量`** 入口；点选任一器物通过原生推页平滑进入对应工坊模块，同时保留设置页原有路由零破坏（留待 6E 瘦身）；
   - 新增 [TavernExtensionsCenter.tsx](../src/ui/tavern/TavernExtensionsCenter.tsx)（磨砂琉璃扩展魔方：原生沙盒状态 + Stage 7 4 大插件标准接口位 + 直接复用 `TavernCompatSettings` 实时同步纯酒馆与增强默认）与 [TavernCompassStudio.tsx](../src/ui/tavern/TavernCompassStudio.tsx)（星轨水晶罗盘：直接复用 `ModelRoutes` + `CinemaDirectorSettings` + 原生直连/局域网酒馆协议面板）；「黄铜齿轮调律仪」同步整合预设（含彩排）、正则、快捷回复与复用 `TextParameters`；
   - 升级 [workshop.css](../src/ui/tavern/workshop.css)、[presetStudio.css](../src/ui/tavern/presetStudio.css)、[worldLibrary.css](../src/ui/tavern/worldLibrary.css) 全面对齐 6A `YuePaper` 柔光洗底、`0.75px` 镜面高光边与 `YueSealBadge` 印章徽章体系。

### 二、两轮实拍审丑与 Android 12 真原生排障留存教训

1. **首轮 390×844 审丑精雕（银行家台灯、皮质桌垫对比度与标牌间距）**：
   - 将首版锥形灯罩升级为带拉丝黄铜端盖的经典**翠玉/天青银行家玻璃台灯罩**，并将柔雾/清朗桌垫加深为经典图书馆**深苔绿 (`#354841`) / 靛灰 (`#314459`) 哑光桌垫**，让 5 件黄铜/琉璃/立绘器物在浅深三境均具备博物馆级明暗层次；
   - 微调 5 件器物桌面纵深与锚点高度并将 `快速导入` 按钮与 `造物案台 · 五器直达` 标题单行齐平，消除 390×844 标牌轻触邻角与竖屏多余换行。
2. **Android 12 WebView 91 `.ub-push-enter` 永久 `will-change` 合成层冻结缺陷（第 2 轮真模拟器 `29c` 审丑捕获）**：
   - 根因：[styles.css](../src/app/styles.css) 中 `.ub-push-enter` / `.ub-pop-back-enter` 声明了永久 `will-change: transform, opacity`，在 Android 12 WebView 91 (`91.0.4472.114`) 上，若在 200ms 推页动画窗口内立即切换内部子标签（如罗盘切「生图导演」并异步加载 SQLite 配置），合成器会将整块推页子树滞留在半透明旧帧；同时 `.wk :where(button:not(.ub-btn))` 需显式放行 `.ub-seg-item` 以免懒加载样式覆盖分段文字色；
   - 根治：移除 `.ub-push-enter` / `.ub-pop-back-enter` 的永久 `will-change`（保留纯 GPU `transform`/`opacity` 关键帧动画），并在 [workshop.css](../src/ui/tavern/workshop.css) 放行 `.ub-seg-item`，终版 Android 12 真截图 `29c-stage6d-paper-compass.png` 100% 满不透明清晰渲染、SQLite `1792 × 1024` 16:9 实时同步与滑动光囊精准居中。
3. **历史 E2E 工坊默认入口适配**：默认进入 3D 造物案台后，同步在 `navHelper.ts`、`visit.mjs`、Stage 3/4/5 历史用例与 Android 模拟器 Case 14/25 中追加真实点击 `workshop-view-list`（「清单」）切入经典 6 分区工作台，所有既有功能与断言 100% 保留零削弱。

### 三、四层诚实验证证据

| 验证层 | 实测结果 | 实测细节与边界 |
| --- | --- | --- |
| **1. 本地自动化验证** | **全部退出码 0** | • 静态审计：全站 CSS `color-mix()=0`、`100dvh=0`、`accent-color=0`，`src/core/` 跨层违规 `=0`，`d:\ai项目\YueJing` 本任务零修改<br>• `npm run typecheck`：退出码 0<br>• `npm run test:unit`：**39 文件 / 344 用例全绿（950ms）**（新增 [stage6dWorkshop3d.test.ts](../tests/unit/stage6dWorkshop3d.test.ts) 6 项核心单测）<br>• `npm run build`：220 模块生产构建通过（328ms）<br>• Playwright（Chromium）：全量 **89/89 零回退**（含新增 [stage6d-workshop-3d.spec.ts](../tests/e2e/stage6d-workshop-3d.spec.ts)；86/89 首跑 + 3 条并发 30s 超时项 `stage5a/5b/5c` 26.7s 复测全绿 + 终版 `stage6d` 复测通过）<br>• Playwright（WebKit 移动模拟）：`stage6d-workshop-3d.spec.ts` + `stage5e-workshop-settings.spec.ts` + `stage3-compact.spec.ts` + `stage3-workshop.spec.ts` **12/12 全绿**，零控制台报错<br>• `390×844`（柔雾/墨夜 3D 案台、器物高亮、扩展中心、罗盘导演、清单双切、轻量 2.5D 降级）与 `1280×800`（柔雾/墨夜/清朗三境宽景案台）全部 10 张实拍图归档至 `artifacts/stage6d/chromium/` 并已逐张 `read_file` 目视审丑通过。 |
| **2. Android 12 模拟器真原生实测** | **30/30 全绿，退出码 0** | `npm run test:android:emu` 在 WHPX + 宿主 GPU（`unbound_api31`，API 31，WebView `91.0.4472.114`）安装终版 Debug APK 全量跑通 **30/30**（6m27s），含新增 **Case 29（Stage 6D）**：`webgl=1(dpr=2), artifacts=5/5, pins=5/5, ext+compassSync=OK, inkDarkroom=OK`（并验证 Case 25 设置页保存的 `1792 × 1024` 经原生 SQLite 100% 实时同步至工坊罗盘）；跨 6A/6B/6C/6D 全程复用唯一共享 `WebGLRenderer`（`activeRendererCount=1`），无泄漏；Case 30 未捕获 JS 异常 **0**，`logcat` 零致命报错。终版 4 张真原生实拍图 `29a-stage6d-paper-workbench-3d.png`、`29b-stage6d-paper-extensions.png`、`29c-stage6d-paper-compass.png`、`29d-stage6d-ink-workbench-3d.png` 已归档至 `artifacts/stage6d/android12/` 并逐张 `read_file` 目视审丑通过。 |
| **3. 本地出包与 iOS 同步** | **Android APK 出包成功；iOS 同步成功** | • `npm run cap:sync:ios`（4 个原生插件同步完好）与 `npm run build:android:local` 均退出码 0<br>• Debug APK：`android/app/build/outputs/apk/debug/app-debug.apk`（28,116,480 bytes，SHA-256 `54584D36E710ECB69739AD017642AC4B264DE01A806F6944593F8D327C8FC1F0`）<br>• Release 未签名 APK：`android/app/build/outputs/apk/release/app-release-unsigned.apk`（25,595,242 bytes，SHA-256 `71188D9775748CCCB3ACB1374F48DEF0C13CDA6CEC37F592F3BB01BD10FEDF2E`）<br>• **iOS 未签名 arm64 IPA**：按纪律未执行 `git push`，尚未触发云端 `macos-26` 出包。 |
| **4. 实体真机实测** | **尚未执行（诚实边界）** | 尚未在 OPPO A72 5G（Android 12 · 天玑 720）或 iPhone 13（iOS 16.6.1）实体机安装验收（含实体机单指触控微视差与 Raycasting 5 件器物拾取手感、天玑 720 实机 3D 案台渲染帧率与马达震动反馈）；本地验证、WebKit、Android 12 模拟器通过与出包成功均不冒充真机通过。 |

---

## 阶段六 · 切片 6E 及全线收官实测台账（书斋设置对齐 `YueJing` 瘦身 + 全 3D 三境光影材质球圆盘与展卷沙漏，2026-12-24）

严格对照 [STAGE6_3D_SANCTUARY_SPEC.md](./STAGE6_3D_SANCTUARY_SPEC.md) 第二章 3D 架构铁律与「切片 6E」全部交付项、[PRODUCT_CHARTER.md](./PRODUCT_CHARTER.md) 第五章、[AGENTS.md](../AGENTS.md) 第 7 节并只读借鉴 `d:\ai项目\YueJing\App\Library\LibraryExploreSettings.swift` 完成阶段六收官切片（**6E**），至此 **Stage 6（6A → 6B → 6C → 6D → 6E）全线封板**。严守零 `color-mix()`、零 `100dvh`、零 `accent-color`、`src/core/` 100% 纯 TS 分层、全 App 单共享 WebGLRenderer（移动端 `dpr <= 2`、静止 0% GPU 休眠）、`d:\ai项目\YueJing` 零修改与未获批准严禁 `git push` 铁律。

### 一、落地清单

1. **纯 TS 书斋设置与圆盘动力学核心（`src/core/` 零 Three.js/React/DOM/Capacitor）**：
   - 新增 [src/core/theme/settingsSanctuaryLogic.ts](../src/core/theme/settingsSanctuaryLogic.ts)：封装三境材质球椭圆圆盘排布（`computeOrbCarouselPose`）、最短圆弧阻尼收敛（`stepCarouselAngle` / `computeShortestAngleDelta`，保证静止自动进入 0 GPU 休眠）、手指横滑步进（`stepTriRealmBySwipe`）、轻量 2.5D 居中轮盘排序（`getCenteredRealmOrder`）、接入真实 `ReadingTimeLedgerData` 的诚实中文展卷沙漏文案格式化（`formatReadingHourglass`，绝不编造时长）与对齐 `YueJing` 的 4 大全局总控模块定义（`SETTINGS_PRIMARY_SECTIONS`）；
   - 扩展 [tactileFeedback.ts](../src/ui/feedback/tactileFeedback.ts) 新增程序化玉石清脆微音效 `jadeChime` + 原生线性马达轻震联动。
2. **顶部「全 3D 三境光影材质球圆盘展台 + 今日展卷记录沙漏」**：
   - 升级 [SanctuaryViewport.tsx](../src/ui/sanctuary3d/SanctuaryViewport.tsx) 支持保留页面竖向滚动（`pan-y`）前提下的横向拨动实时预览与提交（`onSwipePreview` / `onSwipeEnd`）；
   - 升维 [TriRealmOrbScene.tsx](../src/ui/sanctuary3d/TriRealmOrbScene.tsx) 与 [TriRealmShowcase.tsx](../src/ui/sanctuary3d/TriRealmShowcase.tsx) 为双层胡桃木/白橡木/枫木 × 拉丝黄铜嵌轨圆盘展台：**柔雾（羊脂暖玉 + 细金光环）**、**清朗（天青琉璃 + 银白星环与星珠）**、**墨夜（哑光黑曜石 + 双重鎏金星轨环）**，支持手指左右横滑与点按拾取，选中球体丝滑沿最短圆弧旋至中央微抬自转半周并泛出主题微光盘，严格复用唯一共享 `WebGLRenderer` 并在收敛后停帧休眠（`data-3d-idle="true"`）；`lite` / 减少动态 / 无 WebGL 无缝回退为可横滑点选的 2.5D 居中光环材质球；
   - 在设置主屏紧邻材质球展台下方呈现对齐 `YueJing` 的**「今日展卷记录」精工沙漏徽章卡**（虚线双环沙漏圆徽 + 思源宋体真实今日阅读时长 + 本地藏书/剧场/画廊数与实际占用体积 + 朱印活跃点），并彻底清除旧版平铺状态白框。
3. **书斋设置 4 大总控瘦身与工坊/剧场全链路直达**：
   - 重构 [SettingsView.tsx](../src/ui/settings/SettingsView.tsx)、[Appearance.tsx](../src/ui/settings/Appearance.tsx)、[ReadingAndCraftSettings.tsx](../src/ui/settings/ReadingAndCraftSettings.tsx)、[VaultAndArchiveSettings.tsx](../src/ui/settings/VaultAndArchiveSettings.tsx)、[Advanced.tsx](../src/ui/settings/Advanced.tsx)、[SettingsTools.tsx](../src/ui/settings/SettingsTools.tsx) 及 [settings.css](../src/ui/settings/settings.css)：
     1. **书斋外观与光影**（精修去重：强调色、字号/圆角、自定义 CSS 与酒馆/未完主题包导入导出，不再与主屏顶部 3D 展台重复）；
     2. **阅读与空间手感**（整合 4 套独立护眼阅读纸色/排版默认 + 3D 空间表现「精雕 3D / 轻量静雅」、真机触感、程序化微音效、减少动态与 4 联器物试音台）；
     3. **密钥保险箱与开放归档**（实时展示 Android KeyStore / iOS Keychain / 开发态隔离库状态、三类路线计数与一键跳转工坊管理密钥 + 开放 JSON/ZIP 归档与阅境互通）；
     4. **本机诊断与关于**（本地藏书/剧场/画廊/体积概览、离线存储与流式通道自检、版本与 AltStore / SideStore 安装指南）；
   - 设置主屏配备精致的**「酒馆工坊 · 模型与创作配置」快捷直达卡**（支持一键直达星轨罗盘·模型路由/生图导演、调律仪·采样参数、扩展魔方·酒馆兼容），并在 [App.tsx](../src/app/App.tsx)、[TavernHubView.tsx](../src/ui/tavern/TavernHubView.tsx) 与 [TavernCompassStudio.tsx](../src/ui/tavern/TavernCompassStudio.tsx) 打通一次性消费直达路由，同步将剧场内「去配置」按钮一步直连至工坊星轨罗盘模型路由。

### 二、两轮实拍审丑与真原生回归捕获的真实根因修复（留存教训）

1. **首轮 390×844 / 1280×800 目视审丑 4 项精修**：
   - `.prefs button:not(.ub-btn)...` 通用清零规则意外清掉了 `.pref-audition-btn`（试音台 4 键）与 `.pref-reader-swatch` 的背景与描边；已显式放行，恢复立体纸面卡片质感；
   - 390px 窄屏下 `.pref-metric-grid` 折为 2 列导致 3 项指标出现孤儿尾行；改为紧凑 3 列平齐布局，信息密度与平衡度大幅提升；
   - 密钥库副标题在 390px 窄屏右侧胶囊旁出现单字折行；收紧文案与顶部对齐消除折行；同步微调外观三色板高度使桌面双栏更克制协调。
2. **工坊直达意图 `workshopTarget` 重复消费缺陷（Android 12 模拟器 Case 29 捕获）**：
   - 根因：从设置快捷卡直达「生图导演」后，`App.tsx` 未在 `TavernHubView` 消费 `workshopTarget` 后清空该状态；用户之后手动切回「工坊」Tab 时会被旧意图再次拉回「生图导演」而非 3D 案台；
   - 根治：新增 `onNavigationTargetConsumed` 回调在首次导航后立即清空 `workshopTarget`，并在手动点击 3D 案台星轨罗盘时默认回正「模型路由」，彻底根除跨 Tab 回跳污染。

### 三、阶段六收官四层诚实验证证据

| 验证层 | 实测结果 | 实测细节与边界 |
| --- | --- | --- |
| **1. 本地自动化验证** | **全部退出码 0** | • 静态审计：全站 CSS `color-mix()=0`、`100dvh=0`、`accent-color=0`，`src/core/` 零 Three.js/React/DOM/Capacitor 侵入，`d:\ai项目\YueJing` 本任务零修改<br>• `npm run typecheck`：退出码 0<br>• `npm run test:unit`：**40 文件 / 350 用例全绿（1.02s）**（新增 [stage6eSettingsSanctuary.test.ts](../tests/unit/stage6eSettingsSanctuary.test.ts) 6 项核心单测）<br>• `npm run build`：223 模块生产构建通过（430ms）<br>• Playwright（Chromium）：全量 **90/90 零回退**（含新增 [stage6e-settings-sanctuary.spec.ts](../tests/e2e/stage6e-settings-sanctuary.spec.ts)；87/90 并发首跑 + 3 条 30s 超时项 `stage5a/5b/5c` 27.8s 复测全绿 + 终版 `stage6d` + `stage6e` 复测全绿）<br>• Playwright（WebKit 移动模拟）：`stage6e-settings-sanctuary.spec.ts` + `stage6a-sanctuary-engine.spec.ts` + `stage5e-workshop-settings.spec.ts` + `stage4-settings.spec.ts` **8/8 全绿（30.7s）**，零控制台报错<br>• `390×844`（柔雾/清朗/墨夜主屏、滚动折叠与工坊快捷卡、4 大子页、2.5D 轻量降级态）与 `1280×800`（柔雾/墨夜双栏）全部 11 张实拍图归档至 `artifacts/stage6e/chromium/` 并已逐张 `read_file` 目视审丑通过。 |
| **2. Android 12 模拟器真原生实测** | **31/31 全绿，退出码 0** | `npm run test:android:emu` 在 WHPX + 宿主 GPU（`unbound_api31`，API 31，WebView `91.0.4472.114`）安装终版 Debug APK 全量跑通 **31/31**，含新增 **Case 30（Stage 6E）**：`webgl=1(dpr=2), swipe=paper->clear->ink, modules=4/4, hourglass="今日已展卷 21 秒", keystore+workshopLinks=OK`；跨 **6A/6B/6C/6D/6E 全线 3D 殿堂**全程仅创建并复用唯一共享 `WebGLRenderer`（`rendererCreatedCount=1`、`activeRendererCount=1`），无任何显存或上下文泄漏；Case 31 WebView 91 未捕获 JS 异常 **0**，`logcat` 零致命报错。终版 4 张真原生实拍图 `30a-stage6e-paper-settings-main.png`、`30b-stage6e-clear-settings-main.png`、`30c-stage6e-ink-settings-main.png`、`30d-stage6e-paper-vault-archive.png` 已归档至 `artifacts/stage6e/android12/` 并逐张 `read_file` 目视审丑通过。 |
| **3. 本地出包与 iOS 同步** | **Android APK 出包成功；iOS 同步成功** | • `npm run cap:sync:ios`（4 个原生插件 `@capacitor-community/sqlite`、`@capacitor/filesystem`、`@capacitor/haptics`、`unbound-bridge` 同步完好）与 `npm run build:android:local` 均退出码 0<br>• Debug APK：`android/app/build/outputs/apk/debug/app-debug.apk`（28,208,315 bytes，SHA-256 `D35AD3C2C6725267CA5E79C3A2403930A7147F0ACFD6E25BDD69B270A73B2EDD`）<br>• Release 未签名 APK：`android/app/build/outputs/apk/release/app-release-unsigned.apk`（25,598,086 bytes，SHA-256 `9905D51478DF613E06358457291FB8E1018757B08D80647A7EA4910C25C37346`）<br>• **iOS 未签名 arm64 IPA**：阶段六（6A~6E）现已全线封板，按纪律未执行 `git push`，待主人本地/Android 真机验收拍板后再决定是否推送触发 `macos-26` 云端打包 iOS IPA。 |
| **4. 实体真机实测** | **尚未执行（诚实边界）** | 尚未在 OPPO A72 5G（Android 12 · 天玑 720）或 iPhone 13（iOS 16.6.1）实体机安装验收（含实体机单指横滑三境材质球阻尼手感、玉石微音与线性马达轻震、天玑 720 实机全线 3D 殿堂帧率与温控、iOS WKWebView 安全区与真机触控表现）；本地验证、WebKit、Android 12 模拟器通过与出包成功均不冒充真机通过。 |

---

## 阶段六 · 实木拟真与动效精雕纠偏台账（去塑料感 3D 家具 → 照片级实木书架 + 3D 抽书翻封 + 工坊 Bento + 案头展卷动画 + 书斋去球疏朗分栏，2026-12-24）

根据主人实机审阅反馈（「3D 书柜与拱门有塑料假感、酒馆 3D 案台过重、书斋三个球多余且宽屏分栏挤压、文学剧场大厅与正文上方过长」），确立**「去重建模、强真实材质与电影级交互动效」**原则，完成全站 4 屏 UI 与动画重塑。严守零 `color-mix()`、零 `100dvh`、零 `accent-color`、`src/core/` 零 UI/原生侵入、`d:\ai项目\YueJing` 只读零修改、未执行 `git push`。

### 一、四屏核心重塑

1. **书斋设置（[SettingsView.tsx](../src/ui/settings/SettingsView.tsx)、[Appearance.tsx](../src/ui/settings/Appearance.tsx)、[settings.css](../src/ui/settings/settings.css)）**：
   - 删除顶部 3 个 3D 球展台；单栏/手机首屏改用紧凑的「三境纸感快捷条（温/朗/墨）」，桌面宽屏（`>= 1080px`）左侧目录收窄至 `276px–308px` 并隐藏重复快捷条，右侧「书斋外观与光影」获得宽敞舒展空间，重塑三张真实纸感预览卡（温纸/雪笺/玄墨），彻底根治标题孤字折行与按钮挤压。
2. **酒馆工坊（[TavernBentoHub.tsx](../src/ui/tavern/TavernBentoHub.tsx)、[TavernHubView.tsx](../src/ui/tavern/TavernHubView.tsx)、[workshop.css](../src/ui/tavern/workshop.css)）**：
   - 删除吃力的 3D 五器造物案台，升级为高定 **Bento 错落卡片阵**：顶部单行「智能导入酒馆资产」、首行全宽「角色画廊」主卡（扇形真实立绘叠卡预览）、次行「世界书与资料库 × 预设·正则·采样」、末行「模型与生图路由 × 酒馆规则与扩展」，保留「总览 / 清单」双切与全部工坊功能。
3. **藏书阁（[Bookshelf3DStage.tsx](../src/ui/sanctuary3d/Bookshelf3DStage.tsx)、[BookInspect3DScene.ts](../src/ui/sanctuary3d/BookInspect3DScene.ts)、[styles.css](../src/app/styles.css)）**：
   - 内置 3 套照片级实木高清纹理（`wood-honey-walnut.jpg` / `wood-white-oak.jpg` / `wood-dark-walnut.jpg`），构建通栏满幅实木书架（凹进实木背板 + 墙角 AO 暗影 + 顶光柔晕 + 倒角实木搁板 + 书底双层投影 + 装订压槽 + 右侧纸页切口厚度），彻底去除黑框娃娃屋、假亚克力立牌与黄塑料书立；
   - 保留并升级**单本精装书 3D 抽书检视 & 三段式翻封展卷**：点书时背景实木书架电影景深失焦，经共享 `SanctuaryEngine` 独立呈现高精度单书 3D 拖拽旋转，点击阅读触发绕书脊铰链翻封露出定制扉页并丝滑推镜入书（`lite` / 减动效提供等质感 CSS 3D 降级）。
4. **文学剧场（[TheaterLobby.tsx](../src/ui/theater/TheaterLobby.tsx)、[TheaterPortalStage.tsx](../src/ui/sanctuary3d/TheaterPortalStage.tsx)、[TheaterView.tsx](../src/ui/theater/TheaterView.tsx)、[theater.css](../src/ui/theater/theater.css)）**：
   - 剧场大厅全面对齐 `YueJing` `StoryHubView` 极简 4 层节奏（开启新故事主卡 + 角色与自由开局/导入聊天双卡 + 继续游玩单卡 + 模型预设单行状态条 + 其他故事列表）；
   - 彻底撤掉 3D 拱形木门与正文上方 4 格开局大卡，首开/选书入戏改用**「案头摊书展卷」动画**（实木书桌 + 硬壳封面左翻 + 双层错落纸页轻拂摊开 + 左页原著引文 / 右页第一幕落笔邀请），进入多幕阅读后完全卸载，正文区域纯净无杂物。

### 二、两轮审丑与 WebView 91 细节修复

- 首轮审丑调优了单层书架高度与书籍视觉比例（手机 `88×126` / 桌面 `100×144`）、缩短大厅双卡文案消除 390px 省略号、收紧移动端工坊导入栏为单行；
- Android 12 WebView 91 真截图审丑捕获 2 处细节并当场修复：将 `.st-desk-excerpt` 的 `-webkit-line-clamp` 移入内部 `span` 消除 WebView 91 底部 padding 露半行字；为 `.wk-bento-chevron` 补齐 `margin-left: auto` 使右箭头在 WebView 91 严丝合缝贴右对齐。

### 三、四层诚实验证证据

| 验证层 | 实测结果 | 实测细节与边界 |
| --- | --- | --- |
| **1. 本地自动化验证** | **全部退出码 0** | • 静态审计：CSS `color-mix()=0`、`100dvh=0`、`accent-color=0`，`src/core/` 跨层违规 `=0`，`d:\ai项目\YueJing` 零改动<br>• `npm run typecheck`：退出码 0<br>• `npm run test:unit`：**40 文件 / 350 用例全绿**<br>• `npm run build`：228 模块生产构建通过（内置 3 张实木纹理资产）<br>• Playwright（Chromium）：`stage6a` / `stage6b` / `stage6c` / `stage6d` / `stage6e` / `stage5e` + 新增 `stage6-craft-redesign.spec.ts` **7/7 全绿**（末轮 WebView 91 CSS 细节微调后复测 3/3 全绿）<br>• Playwright（WebKit）：`stage6a`~`stage6e` + `stage6-craft-redesign.spec.ts` **6/6 全绿**<br>• 13 张桌面 `1280×800` 与手机 `390×844`（柔雾 + 墨夜）实拍图归档于 `artifacts/craft-redesign/` 并逐张 `read_file` 目视通过。 |
| **2. Android 12 模拟器真原生实测** | **31/31 全绿，退出码 0** | `scripts/test-android-emu.ps1` 在 WHPX + 宿主 GPU（`unbound_api31`，API 31，WebView `91.0.4472.114`）安装新 Debug APK 全量跑通 **31/31**（6m20s），涵盖更新后的 Case 26~30（无球设置三境纸条、实木书架 + 单书 3D 抽书翻封、案头展卷动画 + 精简大厅、工坊 5 卡 Bento），WebView 91 未捕获 JS 异常 **0**，`logcat` 零致命报错。7 张真原生实拍图已逐张 `read_file` 目视审查并通过（2 处细微排版瑕疵已修复并重编终版 APK，说明：最终微调的 2 条 CSS 尚未再跑一遍 6 分钟模拟器全套，已通过 Chromium 复拍验证）。 |
| **3. 本地出包与 iOS 同步** | **Android APK 出包成功；iOS 同步成功** | • `npm run build:android:local` 与 `npm run cap:sync:ios` 均退出码 0<br>• 终版 Debug APK：`android/app/build/outputs/apk/debug/app-debug.apk`（28,700,001 bytes，SHA-256 `E7D7DB5CBBEB84FADF24E669D74143450C2AE5A97DDFB64FD9935139784619EB`）<br>• 终版 Release 未签名 APK：`android/app/build/outputs/apk/release/app-release-unsigned.apk`（25,859,736 bytes，SHA-256 `5A265C45291CE7E1D9CDC6C42A39AAEF0378B7A8FDFEBC2055087BB34842492E`）<br>• **iOS 未签名 arm64 IPA**：按纪律未执行 `git push`，尚未触发云端打包。 |
| **4. 实体真机实测** | **尚未执行（诚实边界）** | 尚未在 OPPO A72 5G 或 iPhone 13 实体机安装验收；本地验证、WebKit、Android 12 模拟器通过与出包成功均不冒充真机通过。 |

#### 追修闭环（主人本机 127.0.0.1 实测反馈 4 项精修）

- **自适应密度实木书架**：[Bookshelf3DStage.tsx](../src/ui/sanctuary3d/Bookshelf3DStage.tsx) + [styles.css](../src/app/styles.css) 引入 `solo / pair / trio / full` 密度态并将书封传参改为 `size="wall"`，修正 `.ub-book-cover` → `.ub-cover-shell` 选择器，1 本书居中大图展示（手机 `138×198` / 桌面 `164×236`）、2 本对称大开本、3 本均匀陈列、4 本起自动切双层紧凑书墙；
- **案头摊书展卷动画穿模与镜像封面根治**：[TheaterPortalStage.tsx](../src/ui/sanctuary3d/TheaterPortalStage.tsx) + [theater.css](../src/ui/theater/theater.css) 修正 `.st-desk-cover-front .ub-cover-shell` 满幅贴合，改用 `linear` 同步角度关键帧 `st-cover-swing` / `st-cover-front-cut` / `st-cover-inside-cut`（封面在跨越 `-90°` 前于 `36%` 彻底消隐，`38%` 切内衬，`translateZ(8px/4px)` 分层与 `is-open` 隐藏覆层），消除左侧镜像文字与竖向翻页重叠；
- **书斋设置总控挤压与三境光影改版**：[settings.css](../src/ui/settings/settings.css) 将高权重 9 重 `:not()` 清零规则改包 `:where(...)`，恢复「书斋总控」4 项充裕内边距与内缩分隔线；[SettingsView.tsx](../src/ui/settings/SettingsView.tsx) 将三重嵌套「温/朗/墨」大方框替换为单层居中琉璃色珠三联卡（390px 零截断）；
- **3D 无相因果骰核查**：确认 `FateDiceStage` 与 `fateDiceRenderer`（倒角 12 面体 WebGL 建模、拖拽轻甩物理、柔雾暖玉/墨夜黑曜鎏金 PBR 材质与二连掷重开循环）完好无损；新开剧场默认关闭命运骰子需于顶栏「扮演」或右侧悬浮书签耳开启后点顶栏五边形棱晶呼出。
- **追修复测**：CSS 边界零违规、`typecheck` 与 `build` 退出码 0、Vitest `40/40 (350/350)`、Playwright Chromium `6/6`（含 `stage5c-fate-dice` 与 `stage6-craft-redesign`）、Playwright WebKit `4/4`、`1280×800` 与 `390×844` 柔雾/墨夜全态（含案头展卷 90° 前后帧与 3D 墨夜因果骰）逐张目审通过，并同步刷新本地 Android APK 与 iOS Capacitor 同步。

---

## 阶段七 · 切片 7A 封板实测台账（穿书建卡四步向导 + AI 拆书情报卡 + 单抽盲盒与 3D 因果骰默认开启/数值联动 + 模型功能分类与空回稳健修复，2026-12-24）

按 [STAGE7_GAMEPLAY_AND_PLUGIN_SPEC.md](./STAGE7_GAMEPLAY_AND_PLUGIN_SPEC.md) 两拍研发工作流完成 **Stage 7 · 切片 7A** 全部交付项并封板。只读查阅了 `d:\ai项目\YueJing` 8 份角色建卡与拆书参考源码（零写入 `YueJing`）；严守 `src/core/` 100% 纯 TypeScript、零 `color-mix()` / 零 `100dvh` / 零 `accent-color`、零人为业务上限与未获批准严禁 `git push` 铁律。

### 一、落地清单

1. **纯 TS 领域引擎（`src/core/theater/` & `src/core/ai/`）**：
   - 新增 [characterBuild.ts](../src/core/theater/characterBuild.ts)、[traitCatalog.ts](../src/core/theater/traitCatalog.ts)（321 项特质 / 13 分类 / 5 品阶）、[keepsakeCatalog.ts](../src/core/theater/keepsakeCatalog.ts)（155 项随身物 / 3 品阶）、[worldDeconstruction.ts](../src/core/theater/worldDeconstruction.ts)（三层立体拆书 Prompt、容错 JSON 解析、离线题材兜底、按书缓存与一键转防剧透 `TavernWorldBook`）、[characterTemplateStore.ts](../src/core/theater/characterTemplateStore.ts)（主角模板库，零字数上限）；
   - 将非纯酒馆新局的 **3D 无相因果骰默认开启**（`DEFAULT_FATE_DICE_CONFIG.enabled = true, mode = 'hybrid'`），并在 [fateDice.ts](../src/core/theater/fateDice.ts) 与 [promptAssembler.ts](../src/core/theater/promptAssembler.ts) 接入主角六维高低分、特质、随身物、性格罗盘与同行伙伴（纯酒馆模式严格零侵入）；
   - 升级 [modelProfiles.ts](../src/core/ai/modelProfiles.ts)、[client.ts](../src/core/ai/client.ts) 与 [sseParser.ts](../src/core/ai/sseParser.ts)：新增 **4 角色功能模型分类分配**（正文续写 / AI 拆书与序幕 / 记忆补记与前情润色 / AI 情境建议）、同站安全密钥复用（`copyKeyFromProfileId` 仅同 `baseUrl + provider` 在密钥库内部复制）、标准 `Default / None / Low / Medium / High / XHigh` 思考强度映射（OpenAI `reasoning_effort` + Gemini `thinkingConfig`）、Gemini 四类 `BLOCK_NONE` 文学安全配置、OpenAI/Gemini 角色交替归一化（防首条 assistant 或连续 user 触发 HTTP 400）、多代理 SSE/JSON 数组容错与白名单枚举码安全空回诊断；
   - 在 [vite.config.ts](../vite.config.ts) 仅于 `npm run dev` 回环挂载 AES-256-GCM 加密开发密钥库 `/__dev_vault`（存于 `%LOCALAPPDATA%\UnboundDevVault\`，零 `localStorage`、不进仓库、`vite preview` / 生产包不挂载）并剥离代理响应 `content-length` 防 gzip 截断。
2. **四步建卡向导与 API 配置精雕 UI**：
   - 新增 [StoryLaunchWizard.tsx](../src/ui/theater/StoryLaunchWizard.tsx)、[BuildRollCardStage.tsx](../src/ui/theater/BuildRollCardStage.tsx)（单抽盲盒 0.55s 3D 翻牌 + 短板退券与 +1 厄运补偿）、[AttributeRadarSvg.tsx](../src/ui/theater/AttributeRadarSvg.tsx)、[storyWizard.css](../src/ui/theater/storyWizard.css)，并在 [readCanon.ts](../src/ui/tavern/readCanon.ts) 新增章节列表与按章摘录（穿书默认从第 1 章开篇，可选当前进度或自选章节）；
   - 升级 [ModelRoutes.tsx](../src/ui/settings/ModelRoutes.tsx) 与 [RouteEditor.tsx](../src/ui/settings/RouteEditor.tsx) 支持功能分类绑定、卡片角色徽章、一键「+ 同站加模型」与思考强度调节。

### 二、试玩与回归捕获的真实教训

1. **Grid `1fr` 撑宽溢出与墨夜主按钮覆盖**：`390×844` 截图审丑捕获第 1 步性别/年龄横向标签栏将 `.wiz-field-row` 撑出卡片右缘（改为 `minmax(0, 1fr)` + `min-width: 0` 根治）与墨夜底部主按钮被全局 `.ub-btn-primary` 压暗（提高选择器权重并显式设金底玄字）；
2. **隐私边界护栏守护**：`stage2Stream.test.ts` 与 `stage4Routes.test.ts` 拦截了把原始上游错误体拼入错误消息的草稿改动；改为严格白名单固定枚举码诊断（`PROHIBITED_CONTENT` / `SAFETY` / `MAX_TOKENS` 等），兼顾可排查性与零隐私文本泄露；
3. **跨切片真原生契约对齐**：Android 12 模拟器回归暴露 Case 5 桩服务在中止流后用 `===` 匹配被归一化合并的连续用户句，以及 Case 28 旧直选书目与命运骰默认开启的交互衔接，已同步更新回归套件并全量通过。

### 三、四层诚实验证证据

| 验证层 | 实测结果 | 实测细节与边界 |
| --- | --- | --- |
| **1. 本地自动化验证** | **全部退出码 0** | • 静态审计：全站 CSS `color-mix()=0`、`100dvh=0`、`accent-color=0`，`d:\ai项目\YueJing` 零改动<br>• `npm run typecheck`：退出码 0<br>• `npm run test:unit`：**41 文件 / 359 用例全绿（1.03s）**（新增 [stage7aCharacterBuild.test.ts](../tests/unit/stage7aCharacterBuild.test.ts) 9 项单测覆盖盲盒/账本/拆书/模板/因果骰联动/同站密钥隔离/思考强度/消息交替与安全空回诊断）<br>• `npm run build`：237 模块生产构建通过（362ms）<br>• Playwright（Chromium）：[stage7a-character-wizard.spec.ts](../tests/e2e/stage7a-character-wizard.spec.ts) 与 `stage4-settings` / `stage5c` / `stage5e` / `stage6c` / `slice345` / `pre-release-audit` 关联套件全绿；WebKit 上 `stage7a-character-wizard.spec.ts` 通过<br>• 12 张 `390×844` 与 `1280×800`（柔雾 + 墨夜）实拍图归档于 `artifacts/stage7a/screenshots/` 并逐张 `read_file` 目视通过。 |
| **2. Android 12 模拟器真原生实测** | **32/32 全绿，退出码 0** | `npm run test:android:emu` 在 WHPX + 宿主 GPU（`unbound_api31`，API 31，WebView `91.0.4472.114`）安装终版 Debug APK 全量跑通 **32/32**（5m56s），含新增 **Case 31（Stage 7A）**：`ch1Default=OK, templateSQLite=OK, blindBox3D=OK, fateDiceDefaultOn=OK, featureRouting+clone=OK`；Case 32 WebView 91 未捕获 JS 异常 **0**，`logcat` 零致命报错。3 张真原生实拍图 `31a-stage7a-paper-step1.png`、`31b-stage7a-paper-step4-blindbox.png`、`31c-stage7a-paper-model-routing.png` 已归档至 `artifacts/stage7a/android12/` 并逐张 `read_file` 目视审查通过。 |
| **3. 本地出包与 iOS 同步** | **Android APK 出包成功；iOS 同步成功** | • `npm run build:android:local` 与 `npm run cap:sync:ios`（4 个原生插件同步完好）均退出码 0<br>• Debug APK：`android/app/build/outputs/apk/debug/app-debug.apk`（28,739,387 bytes，SHA-256 `FB3621BB843885BDE1F75CB36AC979A1E25D971B5CA5F8629789EDA2A6E5CB03`）<br>• Release 未签名 APK：`android/app/build/outputs/apk/release/app-release-unsigned.apk`（25,959,288 bytes，SHA-256 `DC312C9FD6A1713F46DCD2AD72871E2839FF4BCE475307BF2D97333BA11B5780`）<br>• **iOS 未签名 arm64 IPA**：按纪律未执行 `git push`，尚未触发云端 `macos-26` 打包。 |
| **4. 实体真机实测** | **尚未执行（诚实边界）** | 尚未在 OPPO A72 5G 或 iPhone 13（iOS 16.6.1）实体机安装验收；本地验证、WebKit、Android 12 模拟器通过与出包成功均不冒充真机通过。 |

---

## 阶段七 · 切片 7B 封板实测台账（局内主角 3D 收藏卡册 + 配角动态羁绊 + AI 人物审阅与建档 + 多开场白切换 + 玩家身份 Persona 快选 + 快捷行动模板 + 正文 `<options>` 选项泡提取，2026-12-25）

按 [STAGE7_GAMEPLAY_AND_PLUGIN_SPEC.md](./STAGE7_GAMEPLAY_AND_PLUGIN_SPEC.md) 两拍研发工作流完成 **Stage 7 · 切片 7B** 全部交付项，并依据主人第一拍试玩反馈额外补齐对齐 `YueJing` 的 **AI 人物审阅与动态羁绊自动同步**（替代阶段四易误抓「前门」「一张略显圆润」的纯本机正则抓人）。严守 `d:\ai项目\YueJing` 只读零改动、`src/core/` 100% 纯 TypeScript、零 `color-mix()` / 零 `100dvh` / 零 `accent-color`、零人为业务上限与未获批准严禁 `git push` 铁律。

### 一、落地清单

1. **纯 TS 领域引擎（`src/core/theater/`，零 React/DOM/Capacitor）**：
   - 新增 [castBondLogic.ts](../src/core/theater/castBondLogic.ts)：6 阶无感羁绊刻度（`陌路 / 熟识 / 友善 / 信任 / 亲密 / 生死相托`）、无损好感变化追加、时间序轨迹与自然叙事 Prompt 注入行，零字数/条数硬截断；
   - 新增 [actionTemplates.ts](../src/core/theater/actionTemplates.ts)：内置 8 条三类通用动作模板 + 持久化 `ActionTemplateStore` + `insertActionTemplateIntoDraft`（替换或追加时原样保留已有 UTF-8 草稿前缀并按精确行去重，零联网/零弹配置）；
   - 新增 [personaStore.ts](../src/core/theater/personaStore.ts)：独立玩家身份卡库（`PersonaStore`）、唯一默认身份保障、自由/角色卡新局自动继承默认身份及局内免重开热切/解绑（`applyPersonaToSession` / `unbindSessionPersona`）；
   - 新增 [choiceBlockParser.ts](../src/core/theater/choiceBlockParser.ts)：无损提取正文末尾 `<options>` / `<choices>` / `<small>` 与尾段编号选项并转为单行可点行动胶囊，严格跳过 `<think>`、代码块、HTML 注释与交互按钮卡片，支持 `{{user}}` / `<user>` / `{{char}}` / `<char>` 实时替换；
   - 新增 [castReview.ts](../src/core/theater/castReview.ts)（对齐 `YueJing` `StoryCastReview`）：面向大模型的人物审阅与羁绊动态同步提示词、宽容 JSON 解析与分幕落地，明确排除地点词（如「前门」）、身体局部短语、代词与路人，严格尊重玩家锁定的外貌防 OOC 锚点、支持真名揭晓原位升级并自动同步配角羁绊波动；
   - 同步扩展 [castDossier.ts](../src/core/theater/castDossier.ts)（配角好感/羁绊字段与分叉深拷贝）、[branchGraph.ts](../src/core/theater/branchGraph.ts)（分叉深拷贝 `protagonistProfile`）、[sessionStore.ts](../src/core/theater/sessionStore.ts)（`activePersonaId`）、[characterBuild.ts](../src/core/theater/characterBuild.ts) & [characterTemplateStore.ts](../src/core/theater/characterTemplateStore.ts)（定妆照路径持久化）与 [requestLog.ts](../src/core/theater/requestLog.ts)（新增 `'人物审阅'` 独立日志用途）。
2. **局内 3D 收藏卡册、手牌联动与多入口精雕 UI（`src/ui/theater/` & `src/app/`）**：
   - 新增 [ProtagonistCardBook.tsx](../src/ui/theater/ProtagonistCardBook.tsx) 与 [cardBook.css](../src/ui/theater/cardBook.css)：局内双页签抽屉（`主角卡册` 3D 正反翻面金箔徽章 + 高对比度六维雷达图 + 性格罗盘 + 随身物/特质/定妆照复用；`配角羁绊` 好感档位 + 交互式进度刻度 + 展开式羁绊变动历史 + 手动微调与 AI 审阅触发）；
   - 升级 [CharacterDeckOverlay.tsx](../src/ui/theater/CharacterDeckOverlay.tsx)：有主角建档时将第 0 号位升格为主角 3D 收藏卡（暗房高对比雷达图 + 「卡册」快捷入口），配角手牌正面新增好感胶囊、3D 背面新增实时羁绊刻度条，旧会话无主角建档时 100% 兼容原有手牌布局；
   - 新增 [GreetingSwitcher.tsx](../src/ui/theater/GreetingSwitcher.tsx)（仅首幕未发后续对话时呈现多开场白预览与 `< 1 / N >` 切换）、[PersonaPickerSheet.tsx](../src/ui/theater/PersonaPickerSheet.tsx)（顶栏与悬浮书签耳局内热切/新建/默认玩家身份）、[ActionTemplatesSheet.tsx](../src/ui/theater/ActionTemplatesSheet.tsx)（快捷行动模板抽屉与自定义模板管理）与 [useCastReview.ts](../src/ui/theater/useCastReview.ts)（接入现有 `people` 开关与功能模型分类，正文保存后后台静默同步并在 [PeopleReview.tsx](../src/ui/theater/PeopleReview.tsx) 与人物工作室提供手动补审）；
   - 升级 [StageText.tsx](../src/ui/theater/StageText.tsx) / [StageTranscript.tsx](../src/ui/theater/StageTranscript.tsx) 渲染提取的 `<options>` 可点行动气泡（点选直接回填草稿框并保留原文完整显示）；升级 [StageRecords.tsx](../src/ui/theater/StageRecords.tsx) 使 `LogSheet` 默认定位最新主续写报文同时保留 `'人物审阅'` 可切换查看。

### 二、审丑与跨端真原生回归捕获的真实教训

1. **Android 12 WebView 91 `aspect-ratio` 嵌套 Flex 高度坍塌（真模拟器实拍 `32b` 捕获）**：`.cb-card-stage` 依赖 `aspect-ratio: 3 / 4.25` 在 Chromium 91 WebView 内导致内部 `.cb-card-shell { height: 100% }` 计算为 `0px`（仅渲染顶部角标，雷达图与性格罗盘被裁切）。改为显式 `height: 468px; flex-shrink: 0;` 并去除冗余嵌套 `preserve-3d` 后，Android 12 真截图 `32b` 完整清晰呈现正反面与六维雷达图，并在 Case 32 固化 `cardHeight >= 400` 几何断言与修复禁用态 `当前使用中` 按钮对比度；
2. **后台 AI 人物审阅切页卸载被误中断（Android 12 Case 20 捕获）**：原实现将 `AbortController` 绑在 `TheaterView` 卸载清理中，导致正文刚保存后用户切去设置或书架就中断了后台人物同步。已修复 [useNarration.ts](../src/ui/theater/useNarration.ts)，使后台人物建档在切页后仍安全完成并按 `session.id` + `branchId` 写回 SQLite，仅在离开原会话时抑制多余轻提示；
3. **390px 窄屏写作栏发言人胶囊守护（Chromium 回归捕获）**：将快捷模板入口从 `.st-quick-row` 移入可展开的 `.st-inspiration .st-row`（同时保留悬浮书签耳与顶栏菜单直达），彻底避免挤压 390px 窄屏下 `.ub-speaker-strip` 发言人胶囊；
4. **首轮视觉审丑 4 项精修**：修复暗房 `.ub-hand` 内主角 3D 卡六维雷达文字对比度、消除 390px 顶栏 `+ 人物工作室` 双行折行、收紧 `.cb-tpl-mode-row .ub-seg` 宽度，并在第 1 幕有 `GreetingSwitcher` 时隐藏底部重复 `< N / M >` 翻页栏。

### 三、四层诚实验证证据

| 验证层 | 实测结果 | 实测细节与边界 |
| --- | --- | --- |
| **1. 本地自动化验证** | **全部退出码 0** | • 静态审计：全站 CSS `color-mix()=0`、`100dvh=0`、`accent-color=0`，`src/core/` 跨层违规 `=0`，`d:\ai项目\YueJing` 零修改<br>• `npm run typecheck`：退出码 0<br>• `npm run test:unit`：**42 文件 / 368 用例全绿**（新增 [stage7bCardBookAndChoices.test.ts](../tests/unit/stage7bCardBookAndChoices.test.ts) 9 项单测，覆盖配角羁绊 6 阶无感刻度与分叉隔离、行动模板草稿保前缀、Persona 单默认热切、`<options>` 提取与防误伤、AI 人物审阅过滤地点/保护外貌锁/真名升级）<br>• `npm run build`：247 模块生产构建通过<br>• Playwright（Chromium）：[stage7b-cardbook-choices.spec.ts](../tests/e2e/stage7b-cardbook-choices.spec.ts)、`stage4-settings`（5/5）、`stage2-theater`、`stage6c-theater-sanctuary`、`stage7a-character-wizard` 全部通过；WebKit 上 `stage7b-cardbook-choices.spec.ts` 通过<br>• 11 张 `390×844` 与 `1280×800`（柔雾 + 墨夜）实拍图归档于 `artifacts/stage7b/screenshots/` 并逐张 `read_file` 目视通过。 |
| **2. Android 12 模拟器真原生实测** | **33/33 全绿，退出码 0** | `scripts/test-android-emu.ps1` 在 WHPX + 宿主 GPU（`unbound_api31`，API 31，WebView `91.0.4472.114`）安装终版 Debug APK 全量跑通 **33/33**，含新增 **Case 32（Stage 7B）**：`greetings=3, optionsBubbles=3, templates+persona=OK, aiCastReview(filtered前门+林素衣信任)=OK, deckProtag+Bond=OK`（且验证 `cardHeight >= 400` 防 WebView 91 坍塌）与更新后的 Case 20（`telemetry.castReviewHits >= 1`）；Case 33 WebView 91 未捕获 JS 异常 **0**，`logcat` 零致命报错。终版 3 张真原生实拍图 `32a-stage7b-stage-greetings-options.png`、`32b-stage7b-cardbook-back-bonds.png`、`32c-stage7b-deck-bond.png` 归档于 `artifacts/stage7b/android12/` 并逐张 `read_file` 目视审查通过。 |
| **3. 本地出包与 iOS 同步** | **Android APK 出包成功；iOS 同步成功** | • `npm run build:android:local` 与 `npm run cap:sync:ios`（4 个原生插件同步完好）均退出码 0<br>• Debug APK：`android/app/build/outputs/apk/debug/app-debug.apk`（28,741,562 bytes，SHA-256 `C25B36B5C651B0474291CA56BF2ABC6646950D09DE450D5F1B4542417B5504F0`）<br>• Release 未签名 APK：`android/app/build/outputs/apk/release/app-release-unsigned.apk`（25,981,976 bytes，SHA-256 `8FBDB9D3C2D14BFC3FC4EA04BC4BDE718B790E29CEEBC0F2516AB1F0BC7D3D34`）<br>• **iOS 未签名 arm64 IPA**：按纪律未执行 `git push`，尚未触发云端 `macos-26` 打包。 |
| **4. 实体真机实测** | **尚未执行（诚实边界）** | 尚未在 OPPO A72 5G（Android 12）或 iPhone 13（iOS 16.6.1）实体机安装验收；本地验证、WebKit、Android 12 模拟器通过与出包成功均不冒充真机通过。 |

---

## 阶段七 · 切片 7C 封板实测台账（导演生图分层防换脸 + 16 套多画风与 6 模式定向重拍 + 正文 `[img: ...]` 标签消费 + 多角色群聊轮次 + 自定义 OpenAI 兼容语音 TTS API，2026-12-25）

按 [STAGE7_GAMEPLAY_AND_PLUGIN_SPEC.md](./STAGE7_GAMEPLAY_AND_PLUGIN_SPEC.md) 两拍研发工作流完成 **Stage 7 · 切片 7C** 全部交付项并完成封板。开工前只读核对了 `d:\ai项目\YueJing` 8 份导演生图防换脸、画风预设、定向重拍与群聊轮次源码（零写入 `YueJing`）；严守 `src/core/` 100% 纯 TypeScript、零 `color-mix()` / 零 `100dvh` / 零 `accent-color`、零人为业务上限、API Key 仅存原生安全库（KeyStore/Keychain）及未获批准严禁 `git push` 铁律。

### 一、落地清单

1. **纯 TS 领域引擎（`src/core/`，零 React/DOM/Capacitor）**：
   - 新增 [visualConsistency.ts](../src/core/theater/visualConsistency.ts)：`WorldVisualProfile`（8 大题材视觉基调 + 自定义世界锚点）、`CharacterVisualSheet`（核心辨识核 / 常驻服饰 / 随身武器三层分离 + `WeaponCarryMode`）、确定性 64 位身份指纹 `computeVisualIdentityFingerprint`、中英双语换装/乔装/日常非武装场景识别与 `applyLayeredVisualConsistency`（换装与茶楼休闲等场景仅锁核心五官与标志印记、自动让步旧衣旧械），以及同步注入叙事提示词的 `buildVisualConsistencyPromptGuidance`（纯酒馆模式零侵入）；
   - 新增 [imageStylePresets.ts](../src/core/theater/imageStylePresets.ts)：16 套内置中英双语画风预设（含国风水墨、电影写实、二次元赛璐璐、复古胶片、新艺术版画等）、自定义画风增删改查 `ImageStylePresetStore`，以及切换画风时无重复叠词的 `stripKnownStyleTokens` / `composeStyledImagePrompt`；
   - 新增 [imageTagParser.ts](../src/core/theater/imageTagParser.ts)：括号平衡解析 `[img: ...]` 指令标签、分离出正文中嵌入的分镜指令并在跑酒馆正则脚本前用 `shieldImageTags` 护罩保护，同步升级 [stageActions.ts](../src/core/theater/stageActions.ts) 使纯朗读/复制文本自动剥离 `[img: ...]`；
   - 新增 [groupRound.ts](../src/core/theater/groupRound.ts)：多角色群聊轮次调度器（`sequential` 顺序 / `random` 随机 / `directed` 定向点名、步进或自动连播、单次消耗玩家输入不重复造用户幕、分支/切换会话或手动打断即暂停并防过期写回）；
   - 新增 [speechApi.ts](../src/core/ai/speechApi.ts)：自定义 OpenAI 兼容 `/v1/audio/speech` 语音合成接口（13 种内置音色 + 任意自定义声线 ID、语速/格式/语气指令、按角色名独立声线绑定、纯 TS Base64 解码与 WAV/MP3/OGG/FLAC/AAC MIME 识别、`TtsSettingsStore`），并扩展 [modelProfiles.ts](../src/core/ai/modelProfiles.ts) 新增 `'tts'` 路由用途，在 [cinemaDirector.ts](../src/core/theater/cinemaDirector.ts) 升级 6 模式定向重拍（`CinemaRetakeAction` + `buildDirectedRetakePrompt`）并排除 `'tts'` 路线误入生图。
2. **原生双端桥接升级（二进制音频流无损透传）**：
   - 在 [ports/index.ts](../src/core/ports/index.ts)、[unboundBridgeAdapter.ts](../src/adapters/bridge/unboundBridgeAdapter.ts)、[UnboundBridgePlugin.java](../native-plugins/unbound-bridge/android/src/main/java/app/unbound/bridge/UnboundBridgePlugin.java)、[UnboundBridgePlugin.swift](../native-plugins/unbound-bridge/ios/Sources/UnboundBridgePlugin/UnboundBridgePlugin.swift) 与 [web.ts](../native-plugins/unbound-bridge/src/web.ts) 新增可选 `responseEncoding?: 'utf8' | 'base64'`，采用 3 字节对齐分块 Base64 编码，确保 Android / iOS 原生 HTTP 通道拉取 `/v1/audio/speech` 二进制 WAV/MP3 音频时零 UTF-8 乱码损坏，且原生鉴权密钥仍仅经 KeyStore / Keychain 注入；
   - 同步在 [sessionStore.ts](../src/core/theater/sessionStore.ts) 与 [branchGraph.ts](../src/core/theater/branchGraph.ts) 持久化并深拷贝分叉隔离 `visualSheets` 与 `worldVisualProfile`。
3. **精雕舞台与设置 UI（`src/ui/theater/` & `src/ui/settings/`）**：
   - 新增 [VisualAnchorSheet.tsx](../src/ui/theater/VisualAnchorSheet.tsx)（双页签：世界观与 16+ 自定义画风 / 分层防换脸角色锚点 + 实时场景试测）、[CinemaRetakeSheet.tsx](../src/ui/theater/CinemaRetakeSheet.tsx)（6 模式定向重拍 + 无重复换画风胶囊）、[GroupRoundSheet.tsx](../src/ui/theater/GroupRoundSheet.tsx)（群聊轮次排班与排序）及 [cinema7c.css](../src/ui/theater/cinema7c.css)；
   - 升级 [StageText.tsx](../src/ui/theater/StageText.tsx) / [StageTranscript.tsx](../src/ui/theater/StageTranscript.tsx)（正文 `[img: ...]` 转为可直出分镜的纸墨指令卡 + 单幕自定义 TTS 播报与停播状态条）、[CinemaStudio.tsx](../src/ui/theater/CinemaStudio.tsx)（接入直出 `[img: ...]` 目标、画风切换条、防换脸状态徽章与 6 模式定向重拍）、[StageComposer.tsx](../src/ui/theater/StageComposer.tsx) & [TheaterFloatingBookmarkOrb.tsx](../src/ui/theater/TheaterFloatingBookmarkOrb.tsx)（群聊轮次与视觉锚点快捷入口）、[TheaterView.tsx](../src/ui/theater/TheaterView.tsx)（群聊轮次横幅与自定义 TTS 播报/系统朗读可选降级）、[ModelRoutes.tsx](../src/ui/settings/ModelRoutes.tsx) & [RouteEditor.tsx](../src/ui/settings/RouteEditor.tsx)（四分栏 `文字 / 生图 / 语音 / 向量` + TTS 音色芯片/角色声线绑定/试听）。

### 二、审丑与回归捕获的真实教训

1. **首轮 390×844 视觉审丑 4 项精修**：`.pref-segments` 原硬编码 3 列导致第 4 项「向量」换行（改为 `display: flex; flex: 1 1 0`）；`.prefs button` 重置样式吃掉了 `.ub-tts-voice-chip` 边框内边距（显式补强）；`.ub-7c-stack > .ub-cin-actions` 吸底条底部留缝（贴齐 `.st-sheet-body` 底部内边距消除漏缝）；下拉项「中文精炼提示词」390px 截断（精简为「中文提示词 / English」）；
2. **Headless WebKit 音频解码兼容**：无头 WebKit `HTMLAudioElement` 缺少 WAV 解码器会在合成成功后触发 `onerror`，在 `ModelRoutes.tsx` 试听回执中保留 `试听已合成（… KB）` 真实网络与解码成功态，避免误报接口失败；
3. **Android 12 回归桩精确边界**：回归测试中模拟服务端对 `本轮指定主讲角色：沈青` 的子串匹配误拦截了用例 11 的「沈青崖」，以及新卡入戏后菜单按钮需等待 SQLite 草稿就绪（`!disabled`），均已在 [run-android-emu-e2e.mjs](../tests/android-emu/run-android-emu-e2e.mjs) 改为精确边界匹配与等待启用点击，确保 34 项全套回归零互相干扰。

### 三、四层诚实验证证据

| 验证层 | 实测结果 | 实测细节与边界 |
| --- | --- | --- |
| **1. 本地自动化验证** | **全部退出码 0** | • 静态审计：全站 CSS `color-mix()=0`、`100dvh=0`、`accent-color=0`，`src/core/` 跨层违规 `=0`，`d:\ai项目\YueJing` 零改动<br>• `npm run typecheck`：退出码 0<br>• `npm run test:unit`：**43 文件 / 377 用例全绿**（新增 [stage7cDirectorGroupTts.test.ts](../tests/unit/stage7cDirectorGroupTts.test.ts) 9 项单测，覆盖分层防换脸换装让步、16 套画风与无重复替换、`[img: ...]` 括号平衡解析与正则护罩、群聊顺序/随机/定向调度、自定义 OpenAI TTS 路由/角色声线/Base64 音频解码）<br>• `npm run build`：256 模块生产构建通过（含 `unbound-bridge` 重编）<br>• Playwright（Chromium & WebKit）：[stage7c-director-group-tts.spec.ts](../tests/e2e/stage7c-director-group-tts.spec.ts) 在 **Chromium（13.7s）与 WebKit（16.0s）双引擎全绿**；`stage4-settings.spec.ts` 5/5 全绿<br>• 10 张 `390×844` 与 `1280×800`（柔雾 + 墨夜）实拍图归档于 `artifacts/stage7c/screenshots/` 并逐张 `read_file` 目视通过。 |
| **2. Android 12 模拟器真原生实测** | **34/34 全绿，退出码 0** | `npm run test:android:emu` 在 WHPX + 宿主 GPU（`unbound_api31`，API 31，WebView `91.0.4472.114`）安装终版 Debug APK 全量跑通 **34/34**（6m25s），含新增 **Case 33（Stage 7C）**：`ttsBase64+KeyStore(nova+shimmer)=OK, layeredAntiFaceSwap=OK, imgTagShoot+6ModeRetake(v2)=OK, groupRound(4turns/2calls)=OK`；Case 34 WebView 91 未捕获 JS 异常 **0**，`logcat` 零致命报错。3 张真原生实拍图 `33a-stage7c-tts-route.png`、`33b-stage7c-visual-anchors.png`、`33c-stage7c-stage-imgtag-shot-tts.png` 归档于 `artifacts/stage7c/android12/` 并逐张 `read_file` 目视审查通过。 |
| **3. 本地出包与 iOS 同步** | **Android APK 出包成功；iOS 同步成功** | • `npm run build:android:local` 与 `npm run cap:sync:ios`（4 个原生插件含 `unbound-bridge@0.1.0` 同步完好）均退出码 0<br>• Debug APK：`android/app/build/outputs/apk/debug/app-debug.apk`（28,754,632 bytes，SHA-256 `FB4BE1616ADA0320147471C418252DE78DE10DBFBE614DBEAA910E1D7A7E3AD5`）<br>• Release 未签名 APK：`android/app/build/outputs/apk/release/app-release-unsigned.apk`（26,012,781 bytes，SHA-256 `D88968D366C44C4DC457E2A14C7B098958BA314122997AD8D9CF43B0CD0F2F61`）<br>• **iOS 未签名 arm64 IPA**：按纪律未执行 `git push`，尚未触发云端 `macos-26` 打包。 |
| **4. 实体真机实测** | **尚未执行（诚实边界）** | 尚未在 OPPO A72 5G（Android 12）或 iPhone 13（iOS 16.6.1）实体机安装验收；本地验证、WebKit、Android 12 模拟器通过与出包成功均不冒充真机通过。 |

---

## 阶段七 · 切片 7D 封板实测台账（连续性账本冲突检测 + 原著时间线沙盒 + 思考与内心想法流式精修，2026-12-25）

承接已封板的 Stage 7 · 切片 7C 与已建好的 3 个纯 TS 内核（[continuityLedger.ts](../src/core/theater/continuityLedger.ts)、[canonTimeline.ts](../src/core/theater/canonTimeline.ts)、[thoughtPanelParser.ts](../src/core/theater/thoughtPanelParser.ts)），并只读核对 `d:\ai项目\YueJing` 的 `StoryCanonTimelineEditor.swift` 与 `StoryPresetThoughtPanel.swift`（零写入 `YueJing`），完成 **Stage 7 · 切片 7D** 全部会话/分支/Prompt/流式接线、UI 面板与第二拍重封板。严守 `src/core/` 100% 纯 TypeScript、零 `color-mix()` / 零 `100dvh` / 零 `accent-color`、零人为业务上限与严禁自动 `git push` 铁律。

### 一、落地清单

1. **会话、分支、Prompt 与流式管线接线（`src/core/` & `useNarration.ts`）**：
   - [sessionStore.ts](../src/core/theater/sessionStore.ts)：扩展 `TheaterSession` 新增分支隔离字段 `continuityLedger?: ContinuityLedgerState` 与 `canonDivergence?: CanonDivergenceProfile`；
   - [branchGraph.ts](../src/core/theater/branchGraph.ts)：`forkSessionAtTurn` 按分叉幕次无损切片 `sliceContinuityLedgerForFork`（回溯历史修订并清空新分支冲突列表）与深拷贝 `cloneDivergenceProfile`，确保兄弟分支与原书 100% 隔离；
   - [promptAssembler.ts](../src/core/theater/promptAssembler.ts)：接入连续性账本防吃书红线（`buildContinuityPromptBlock`）、原著时间线偏离与场外暗线（`buildCanonTimelinePromptBlock`）、活世界「剥壳留核」风向窗（`buildCanonHorizonPromptBlock`）及沙盒坐标卡（`canonMapCard`），并遵守 `references.scope === 'openingOnly'` 与 `excerptCount` 检索边界；`pureTavernMode === true` 时 100% 旁路零侵入；同步升级历史消息清洗使用 `extractThoughtAndProse` 剥离全部 9 类思考标签；
   - [stageActions.ts](../src/core/theater/stageActions.ts)：`visibleText` 统一剥离全部 9 类思考块并解包行内 `<thought>`/`<inner>`（朗读与复制正文保留可读内心词、零裸标签）；
   - [thoughtPanelParser.ts](../src/core/theater/thoughtPanelParser.ts)：补强 `extractPresetThoughtPanels` 兼容酒馆预设常见的独立 HTML 片段模板（`<div>`/`<details>`/`<style>`），同时严格限定仅来源于思考块、绝不误提普通正文；
   - [useNarration.ts](../src/ui/theater/useNarration.ts)：SSE 流式逐帧改走 `combineTurnThoughtView` + `stripStreamingProtocolTail`，拦截全部 9 类思考标签、未闭合思考块与尾部残缺开标签（如 `<thought_pr`），避免裸标签闪烁或跳底；正文落盘后以故障隔离方式将核实事实并入 `ContinuityLedger`（触发锁定/因果/不可逆冲突拦截并温和提示）并独立推进 `canonDivergence.horizon`（不与记忆开关耦合）。
2. **精雕 UI 面板与舞台思考流精修（`src/ui/theater/`）**：
   - 新增 [ContinuityLedgerSheet.tsx](../src/ui/theater/ContinuityLedgerSheet.tsx)（双栏：事实与冲突纠偏仲裁卡 `保留原真相` / `采纳新事实并锁定` + 四类筛选 + 锁定开关 + Prompt 预览；场景状态锚点 `State Anchor` 编辑 + 人工修订字段保护与一键解除保护芯片 + 足迹索引）；
   - 新增 [CanonTimelineSheet.tsx](../src/ui/theater/CanonTimelineSheet.tsx)（双栏：演绎自主权 + 原著参考范围与片段上限 + 沙盒风向节奏/手步回退推进/暂停 + 改写因果/分歧度/禁演清单；四态原著事件锚点 `待发生/已发生/已改写/已失效` + 幕后场外暗线 + 实时提示词预览）；
   - 升级 [StageTranscript.tsx](../src/ui/theater/StageTranscript.tsx)、[StageText.tsx](../src/ui/theater/StageText.tsx) 与 [continuity7d.css](../src/ui/theater/continuity7d.css)：全新可折叠编辑纸墨思考卡 `TurnThoughtCard`（默认折叠防跳底、流式脉动呼吸点、预设面板二级按需折叠懒加载 `<SandboxedHtmlCard>`，未展开前 0 iframe 挂载）+ 行内 `<thought>`/`<inner>` 斜体柔洗排印；
   - 升级 [StageUI.tsx](../src/ui/theater/StageUI.tsx)、[TheaterFloatingBookmarkOrb.tsx](../src/ui/theater/TheaterFloatingBookmarkOrb.tsx)、[TheaterView.tsx](../src/ui/theater/TheaterView.tsx) 与 [theater.css](../src/ui/theater/theater.css)：在舞台菜单与磁吸书签耳接入「连续性账本（带实时冲突数徽标与脉动提示点）」与「原著时间线」，并为 `.st-orb-menu` 补充 `max-height` 纵向滚动保护。

### 二、审丑、全仓本地启发式体检与架构升级（2026-12-25 追修封板）

1. **彻底移除主 AI `<UB_MEMORY_V1>` 输出干扰，改由独立 `summary` 摘要模型后台场记**：
   - [promptAssembler.ts](../src/core/theater/promptAssembler.ts)：撤除 `INLINE_MEMORY_PROTOCOL_INSTRUCTION`，主 AI 100% 专心写正文、零 token 预算浪费且不与酒馆预设尾标冲突；
   - 新增纯 TS 内核 [storyChronicler.ts](../src/core/theater/storyChronicler.ts) 与后台运行器 [useStoryChronicler.ts](../src/ui/theater/useStoryChronicler.ts)：采用 **与 7B 人物审阅并行执行的 2 路专注型 `summary` 摘要调用**（而非 1 个臃肿大杂烩 JSON，显著提升小模型 JSON 准确度、单域容错隔离、总墙上耗时不变），通过精确 ID 引用核对 `existingFacts` / `pendingCanonEvents` / `offstageThreads`，自动维护状态锚点（100% 守住 `manuallyEditedFields` 人工保护）、语义级别名吃书冲突检测（如锁定的「青铜古镜」拦截「那面铜镜」）、改写因果、事件四态、场外暗线与语义风向信号（`horizonSignal: advance | hold`）；
   - 在 [modelProfiles.ts](../src/core/ai/modelProfiles.ts)（`AssistanceSettings.chronicle`）、[ModelRoutes.tsx](../src/ui/settings/ModelRoutes.tsx)、[ContinuityLedgerSheet.tsx](../src/ui/theater/ContinuityLedgerSheet.tsx) 与 [CanonTimelineSheet.tsx](../src/ui/theater/CanonTimelineSheet.tsx) 接入「自动场记开关 + 立即 AI 场记按钮 + 当前摘要路线提示」，请求日志新增 `'场记复盘'` 分类（[requestLog.ts](../src/core/theater/requestLog.ts)）。
2. **全仓本地启发式系统性升级（非针对性打补丁）**：
   - [visualConsistency.ts](../src/core/theater/visualConsistency.ts)：引入**多角色子句作用域切分**（防止角色 A 换装误伤角色 B）、**主动武装/战斗动作覆盖休闲场所词**（如「茶楼拔剑迎战」不再被「茶楼」吞掉佩剑）、**外部观测衣物排除**（如「盯着墙上挂着的血衣」不再误判本人换装）；
   - [visualConsistency.ts](../src/core/theater/visualConsistency.ts) & [storyVisualTheme.ts](../src/core/theater/storyVisualTheme.ts)：将题材/氛围推断由单次关键词优先瀑布流升级为**多信号加权评分**（标题权重 3、正文去重关键词权重 1、门槛 `>= 2`），根除仙侠文因正文偶现一字「鬼」被劫持为悬疑风的误判；
   - [canonTimeline.ts](../src/core/theater/canonTimeline.ts)：`isActiveExplorationAction` 增加否定前缀防护（如「不想出门打听」不再误触发探索风向）。
3. **预设 HTML 片段思考面板覆盖与 390px 审丑精修**：
   - 补强 `extractPresetThoughtPanels` 识别酒馆正则常见的独立 `<div>`/`<details>` 片段（严格限定仅来源于思考块）；
   - 390×844 审丑完成 3 项精修（虚线解除保护芯片、去长尾破折号零截断下拉、事件/暗线顶条对齐移除）并完成 Android 12 Case 34 本地助手自洁。

### 三、四层诚实验证证据

| 验证层 | 实测结果 | 实测细节与边界 |
| --- | --- | --- |
| **1. 本地自动化验证** | **全部退出码 0** | • 静态审计：全站 CSS `color-mix()=0`、`100dvh=0`、`accent-color=0`，`src/core/` 跨层违规 `=0`，`d:\ai项目\YueJing` 本任务零修改<br>• `npm run typecheck`：退出码 0<br>• `npm run test:unit`：**44 文件 / 385 用例全绿（1.17s）**（[stage7dContinuityTimelineThought.test.ts](../tests/unit/stage7dContinuityTimelineThought.test.ts) 8 项综合单测 + [stage4Routes.test.ts](../tests/unit/stage4Routes.test.ts) `chronicle` 独立 opt-in 持久化，覆盖主 AI 零 `<UB_MEMORY_V1>` 干扰、`StoryChronicler` 摘要复盘/语义别名冲突/人工锚点保护/时间线推进、以及多角色子句作用域/茶楼拔剑/观血衣/加权题材/否定探索等系统性启发式升级）<br>• `npm run build`：264 模块生产构建通过（365ms）<br>• Playwright（Chromium & WebKit）：[stage7d-continuity-timeline-thought.spec.ts](../tests/e2e/stage7d-continuity-timeline-thought.spec.ts) 验证双路线（主模型 + 独立摘要模型）在 **Chromium（11.9s）与 WebKit（12.8s）双引擎全绿**；`pre-release-audit.spec.ts` 3/3 全绿<br>• 9 张 `390×844` 与 `1280×800`（柔雾 + 墨夜）实拍图归档于 `artifacts/stage7d/screenshots/` 并逐张 `read_file` 目视通过。 |
| **2. Android 12 模拟器真原生实测** | **35/35 全绿，退出码 0** | `scripts/test-android-emu.ps1` 在 WHPX + 宿主 GPU（`unbound_api31`，API 31，WebView `91.0.4472.114`）安装终版 Debug APK 全量跑通 **35/35**（6m40s），含升级后的 **Case 34（Stage 7D）**：`mainZeroMemProtocol=OK, aiChronicler(hits=1,semanticAliasConflict+manualLockKept)=OK, thoughtLazyPanel(0->0->1)+inlineThought=OK`；Case 35 WebView 91 未捕获 JS 异常 **0**，`logcat` 零致命报错。3 张真原生实拍图归档至 `artifacts/stage7d/android12/` 并逐张 `read_file` 目视复核。 |
| **3. 本地出包与 iOS 同步** | **Android APK 出包成功；iOS 同步成功** | • `npm run build:android:local` 与 `npm run cap:sync:ios`（4 个原生插件含 `unbound-bridge@0.1.0` 同步完好）均退出码 0<br>• Debug APK：`android/app/build/outputs/apk/debug/app-debug.apk`（28,759,148 bytes，SHA-256 `7C2AC4AD4D8E33F31D1080A6C3436FBA2A517D519BB5388CC040C59EA9F1BEFD`）<br>• Release 未签名 APK：`android/app/build/outputs/apk/release/app-release-unsigned.apk`（26,038,285 bytes，SHA-256 `06BE4B3062080FD2FF2DB68F60EECD88045EB30C1B93C6D736C54FD65AFD16E2`）<br>• **iOS 未签名 arm64 IPA**：按纪律未执行 `git push`，尚未触发云端 `macos-26` 打包。 |
| **4. 实体真机实测** | **尚未执行（诚实边界）** | 尚未在 OPPO A72 5G（Android 12）或 iPhone 13（iOS 16.6.1）实体机安装验收；本地验证、WebKit、Android 12 模拟器通过与出包成功均不冒充真机通过。 |


---

## Wave 1 + 建卡向导器物交互重做与文档优化台账（2026-12-26）

依据用户审丑反馈（放弃独立星轨盒与扁平行政表单感，且明确去除已弃用的「防 OOC 情境 4 问」），完成 Wave 1 功能对齐与四步建卡向导全面器物化重做：

### 一、核心改动
1. **底层交互式 WebGL 水墨流光场 [InkFieldBackdrop.ts](../src/ui/sanctuary3d/InkFieldBackdrop.ts)**：移除原独立星轨盒，改用全屏底层 GLSL 宣纸水墨/墨夜暗金流光画布 + 84 颗圆形金箔光尘；随打字、切换、拖拽产生有机涟漪与粒子爆裂，随性情天平偏移流体方向，静止自动休眠（0% GPU 空耗），双模式均使用显式 `NormalBlending` / `AdditiveBlending`。
2. **纸墨器物表单与交互 [StoryLaunchWizard.tsx](../src/ui/theater/StoryLaunchWizard.tsx) & [storyWizard.css](../src/ui/theater/storyWizard.css)**：
   - 3D 指针倾斜、带折光扫面与盖章弹跳动画的漆面「主角命签卡」；
   - 去嵌套盒子的通透「世界卷宗」卡片（细虚线分隔，默认关闭自动联网拆书）；
   - 「书笺落墨线」输入框（聚焦中心向外展开玉绿/鎏金光丝）与温润宣纸稿笺多行区，全站 4 步统一；
   - 性别/年龄短签化、隐藏原生横向滚动条，仅点 `+ 自定义` 时按需滑出书写线；
   - 第 2 步以支持拖拽与磁吸弹跳的「双极性情天平拨轨」替代 5 圆点量表，并恢复「背景与入局目标（`entryHook`）」；
   - 第 4 步保持 `筋骨 / 特质 / 奇物 / 序幕` 4 分页锻造工作台、按难度独立暂存草稿、全息倾斜盲盒翻牌与流式第一幕序幕（含 `<dossier>` 小传润色与可选全局预设文风）。
3. **全站 60fps 克制微动效**：向导方向滑入与卡片错峰轻浮、舞台菜单四宫格错峰浮入、新幕正文落定、人物卡悬浮微抬与按压回弹（统一仅走 `transform`/`opacity`，尊重减少动态）。
4. **Wave 1 阅境对齐功能**：1.2 秒轻启幕布与「卷首 · 第一幕」报头、单回合「对 AI 隐藏此楼层」（`.jsonl` 往返保留 + 提示词/世界书过滤）与真实叙事幕次分叉提示、默认不限的显式上下文 Token 预算、人物工作室按幕「所闻 / 认知边界」分页、导演摄影棚场景地点档案库与手动确认待定妆人物队列。
5. **文档优化**：同步更新 [README.md](../README.md)（补齐核心特性、架构分层、文档索引与 `test:e2e:webkit` 命令）与 [STAGE6_3D_SANCTUARY_SPEC.md](./STAGE6_3D_SANCTUARY_SPEC.md)（沉淀「从独立 3D 摆件到交互式光影场与器物表单」准则）。

### 二、四层诚实验证状态（Beat 1）
1. **本地验证通过**：静态 CSS 检查 `0` 禁用规则、`typecheck` 退出码 `0`、`test:unit` **50/50 文件 438/438 用例通过**、`build` 退出码 `0`、Playwright Chromium（5/5）与 WebKit（2/2）全绿，并完成 `390×844` / `1280×800`（柔雾 + 墨夜）实拍审丑与 Step 3 落墨线统一精修。
2. **Android 12 模拟器实测**：本拍按约定未执行（待 Beat 2 统一跑通）。
3. **出包（APK / IPA）**：本拍按约定未构建，未执行 `git push`，`d:\ai项目\YueJing` 零修改。
4. **实体真机实测**：未执行。

---

## 原生密钥不透明引用（Secret-Never-Leaves-Native）与酒馆同进程兼容架构决策（2026-12-26）

针对 Chrome 159 DevTools 手机模拟模式（模拟 DPR ≠ Windows 系统缩放）下 `IsolateSandboxedIframes` 跨进程沙盒 iframe 触发的排版腰斩、绘制裁剪、点击丢失与触摸拖拽失效四重内核 Bug，经用户确认放弃持续修补 OOPIF 尺寸/点击补偿，升级为从根源对齐原版酒馆与 TauriTavern 的安全架构：

1. **API Key 永不进入 JS（原生 + Node 代理按域名绑定注入）**：
   - 新增纯 TS 辅助模块 [vaultRef.ts](../src/core/net/vaultRef.ts) 与 `SecretVaultPort.copySecret`，在 [UnboundBridgePlugin.java](../native-plugins/unbound-bridge/android/src/main/java/app/unbound/bridge/UnboundBridgePlugin.java)、[UnboundBridgePlugin.swift](../native-plugins/unbound-bridge/ios/Sources/UnboundBridgePlugin/UnboundBridgePlugin.swift) 及 [vite.config.ts](../vite.config.ts)（`/__dev_vault` + `/__dev_proxy`）中统一存储 `{ v: 1, s: secret, o: allowedOrigin }`；
   - `vaultGet` 永不返回明文，仅返回不透明引用 `__UB_VAULT_REF__<slot>__`；仅在真实发包层校对目标 URL origin 与 `allowedOrigin` 一致后才注入请求头，跨域名盗用直接拦截拒绝（HTTP 403 / `SecurityException` / `call.reject`）。
   - `ModelProfileStore` 复用密钥走原生 `copySecret`，全程零明文经过 JS。
2. **三处酒馆 iframe 宿主切为同进程 `sandbox="allow-scripts allow-same-origin"` 并撤除全部 OOPIF 尺寸/点击补丁**：
   - 删除 `src/core/tavern/sandboxViewportScale.ts`、`tests/unit/sandboxViewportScale.test.ts` 及 `LOCKED_WIDTH` / `LOCKED_MAX_HEIGHT` / `unbound:synth-click` 逻辑；
   - 保留并加固防误改隔离：无条件启用内存虚拟 `indexedDB`、虚拟 `localStorage`/`sessionStorage`、在卡片 `window` 遮蔽 `Capacitor`/`androidBridge`，以及 `rewriteCardParentAccess`。
3. **诚实安全边界**：API Key 明文泄露风险已在原生/Node 层归零；同源模式下第三方卡片与宿主共享 JS 信任域（与原版 SillyTavern 一致，默认信任用户自导卡片），依赖虚拟存储与桥接遮蔽避免误碰撞。

### 本轮全量审计与 Android 12 模拟器捕获并根治的 3 个真实缺陷

1. **Android 12 WebView 91（`91.0.4472.114`）渲染进程 `SIGSEGV` 闪退**：
   - **现象**：同进程 `SandboxedHtmlCard` 挂载后，在后续操作/GC 时触发 `CrRendererMain` `signal 11 (SIGSEGV)`（`libmonochrome_64.so`），导致整个应用崩溃退回桌面。
   - **根因**：`tavernHostRuntime.ts` 与 `stExtensionHostRuntime.ts` 通过 `Object.defineProperty(window, 'androidBridge', ...)` 覆写了 Chromium 原生 C++ `GinJavaBridgeObject`（引发 V8/Gin 包装器损坏），同时每张卡片无条件内联解析 ~435 KB 的 `FONTAWESOME_CSS_INLINE`。
   - **修复**：移除对 `window.androidBridge` 的覆写（保留 `window.Capacitor` 遮蔽，且 API Key 已在原生 Java/Swift/Node 层按域名绑定隔离）；在 `SandboxedHtmlCard.tsx` 改为仅当 HTML 含 FontAwesome 图标类时按需注入 `FONTAWESOME_CSS_INLINE`；并加固 `run-android-emu-e2e.mjs` CDP 客户端（`ws.onclose`/`ws.onerror` 快速失败 + 90s 单请求超时）。
2. **`App.tsx` 打开书籍时 React Hook 顺序崩溃**：
   - **现象**：打开任意 TXT/EPUB 书籍触发 `Rendered fewer hooks than expected`。
   - **修复**：将 `hideMobileDock` 及其 `useEffect` 移至 `if (readingBook) return (...)` 提前返回之前。
3. **390–412px 手机竖屏剧场底栏「阿宁」主讲名被裁切**：
   - **现象**：当 `⌄ 最新` 回看保护胶囊与 `group-speaker-strip` 同行出现时，`全员叙事` 占用过宽导致右侧 `阿宁` 被裁切一半（`13-stage2-paper-stage.png` 捕获）。
   - **修复**：在 [theater.css](../src/ui/theater/theater.css) `@media (max-width: 600px)` 内使用兼容 WebView 91 的相邻兄弟选择器（零 `:has()`）隐藏 `.st-ensemble-suffix`（「叙事」）并略收紧按钮内边距，确保 `全员 | ● 沈青崖 | 阿宁` 完整显示。


---

## 三端数据互通与 Windows 原生底座全量封板台账（Slices A–E，2026-12-27）

在零付费云后端、无 Apple \$99 / iCloud / CloudKit 约束下，完成 **Windows（Tauri v2 原生 EXE）+ Android APK + iOS IPA** 三端统一数据互通架构（`src/core/sync/` + 可插拔 `SyncTransport`），一次落地全部 4 条同步通道与可选端到端加密（E2EE）：

### 一、架构决策与核心模块

1. **Slice A — Tauri v2 Windows 原生桌面底座**：
   - 新增 `src-tauri/` 原生壳（`rusqlite` bundled WAL `%LOCALAPPDATA%\app.unbound.story\unbound_story.db`、`files.rs` 原子落盘、`vault.rs` Windows Credential Manager 主密钥 + AES-256-GCM `vault.enc` + 不透明 `__UB_VAULT_REF__<slot>__` 域名绑定、`http_stream.rs` `reqwest` rustls-tls 原生流式传输）及 [src/adapters/tauri/](../src/adapters/tauri/) 动态适配层；脱离浏览器 IndexedDB 易失性，三端共用同一份 `src/core/`。
2. **Slice B — 统一同步内核 + 删除墓碑 + 自动分叉 + `.unbound` 离线包**：
   - 新增纯 TS 内核 `src/core/sync/`（零 React/DOM/Capacitor/Tauri 依赖，零人为业务上限）：`sha256.ts`、`types.ts`、`registry.ts`（22 个同步集合 / 10 个 `settings` ID，`model_profiles` 专用脱敏保留 `baseUrl` 且永不同步 API Key）、`trackedStorage.ts`、`conflictMerge.ts`（剧场并发分叉自动生成 `session_syncfork_<hash>`，绝不静默覆盖正文；阅读时长单调合并）、`syncEngine.ts`、`archiveBundleTransport.ts`（`.unbound` 全量/增量 ZIP）。
3. **Slice C — 三端原生桥接升级 + 可选 E2EE + WebDAV + 自动调度器**：
   - Android `UnboundBridgePlugin.java` 升级为 **OkHttp 4.12.0**（支持 WebDAV 任意方法与 `requestEncoding: 'base64'`，`followRedirects(false)`，`ConnectionPool(4, 2, SECONDS)`，脱敏 `Log.w`）；同步升级 `UnboundBridgePlugin.swift` 与 `src-tauri/src/http_stream.rs`；
   - 新增 `e2ee.ts`（PBKDF2-SHA256 600k + 信封 DEK + 恢复密钥 + `UBE2` 分片 AES-256-GCM + AAD + HMAC-SHA256 盲化去重哈希）、`webdavTransport.ts`、`syncScheduler.ts`（单飞锁、8s 写防抖、30s 前台拉取节流）、`syncConfigStore.ts` 与 `SyncSettingsPanel.tsx`（内嵌于「密钥保险箱与开放归档」，不破坏 Stage 6E 四模块布局）。
4. **Slice D — 局域网直连（Windows Rust 宿主 + 一键配对码）**：
   - 新增 `src-tauri/src/lan_sync.rs`（`hyper` 1.x 监听 `0.0.0.0:47832`，64 位随机十六进制 Bearer Token 恒定时间比对，原子写盘，`unbound-lan://pair?...` 配对码）及共用 `httpSyncTransport.ts`（`BearerHttpSyncTransport`）。
5. **Slice E — Cloudflare R2 免费同步通道 + 零依赖 Worker 代理**：
   - 新增 [sync-workers/cloudflare-r2/](../sync-workers/cloudflare-r2/)（`worker.js` 零依赖 ES 模块、`worker.d.ts`、`wrangler.toml.example`、`README.md`），绑定 `UNBOUND_BUCKET` 与 `SYNC_TOKEN`（未配返回 `503`，恒定时间 Bearer 校验 `401`，路径与 64 位小写 hex 校验 `400`，`HEAD` 零流量去重，流式 `request.body` 写入无文件大小上限）；客户端零 AWS/SigV4 密钥；
   - 点亮 `SyncSettingsPanel.tsx` 的 **CF R2** 标签页，三通道共享 E2EE 与自动同步/范围开关。

### 二、实测捕获的真实缺陷与修复教训

1. **Android OkHttp 复用空闲 Keep-Alive 套接字导致间歇 `IOException`**：`retryOnConnectionFailure(false)` 下复用陈旧连接会直接抛错；通过显式设置 `ConnectionPool(4, 2, TimeUnit.SECONDS)` 与脱敏 `Log.w` 根治。
2. **切换至全新空远端通道漏传已同步记录**：原逻辑仅推送 `dirty` 记录，从 WebDAV 切换到全新空 LAN / R2 宿主时漏传既有干净记录；已在 `src/core/sync/syncEngine.ts` 增加 `seedEmptyRemote = !existingManifest && mode === 'push-pull'`，同时离线 `.unbound` 导出保留在线 `dirty` 标记（`markSynced = !fullSnapshot`）。
3. **跨通道隐私边界**：所有在线通道的密码/`SYNC_TOKEN`/配对令牌一律存系统密钥库并绑定 `allowedOrigin`，JS 层仅持有不透明引用 `__UB_VAULT_REF__<slot>__`；开启 E2EE 后远端仅存 `UBE2` 密文与空明文索引。

### 三、诚实验证口径（最终数据见本次交付报告）

- 覆盖层：1) `cargo test` + `typecheck` + `Vitest`（含 `syncCloudflareR2.test.ts`）+ `Vite build` + Playwright E2E；2) Android 12 模拟器 `--only-sync`（Cases 1, 36, 37, 38, 39）与真截图审查（注：旧 Case 11 `stage2-native.mjs:166` 为同步前既有无关漂移，保持未改）；3) 本地 Windows EXE 与 Android Debug / Release Unsigned APK 产物与 SHA-256；4) 实体真机（Windows / Android / iPhone）、真实坚果云与 Cloudflare R2 线上实例及云端 iOS 未签名 IPA 均待用户核验/授权推送后完成。
