# 未完（Unbound）v0.4.0 封版前全量审计与加固清单（P0 + P1 + P2）

> 生成日期：2026-12-23
> 审计范围：阶段 1（壳/主题/藏书阁/沉浸阅读器）、阶段 2（文学剧场/人物工作室/手牌/导演摄影棚/沙盒卡片）、阶段 3（酒馆工坊）、阶段 4（设置中心/向量召回/自动人物建议/大书压测）、原生双端桥（iOS Swift + Android Java）与 CI/发布配置。
> 使用方式：新窗口执行本清单时，按 **批次 A（P0 + 原生桥）→ 批次 B（P1 核心稳定性与双端体验）→ 批次 C（P2 旗舰质感补丁与发包卫生）** 逐项修复并勾选 `[x]`，每项均须补齐或更新对应单测 / E2E / 模拟器回归护栏。

---

## 批次 A：🔴 P0 必修真机硬伤（最优先）

- [x] **A1. 修复空白剧场首次发送永久锁死输入栏与顶栏**
  - 位置：`src/ui/theater/useNarration.ts:32-71, 246-295`、`src/ui/theater/TheaterView.tsx:551-555`
  - 根因：`s === null` 时 `useStageDraft` 绑定 `key = '@opening'`；`send()` 传入的 `clearSubmitted` 捕获了旧 `key`，在 `onSelectSession(initial.id)` + `await readDocs()` 后把 `value` 回写为 `{ id: '@opening', text: '' }`，导致 `ready`（`value?.id === key`）永久变为 `false`。
  - 修复：按实际提交的 `sessionId` 清理草稿并保护 `setValue` 只更新匹配当前 `key` 的状态，新增空白舞台首发的 Playwright 回归测试。

- [x] **A2. 修复 EPUB 翻页模式第 2 页起触控区全部错位 + 自定义字体失效**
  - 位置：`src/ui/reader/BookReaderView.tsx:576-586, 940-947, 1029-1033, 1081-1085, 1177-1190`
  - 根因：`foliate-paginator` 将 iframe 水平撑宽为 `pageCount * pageWidth`，iframe 内 `e.clientX` 在第 2 页起 `>= pageWidth`，导致 `relX = e.clientX - hostRect.left > width * 0.74` 恒成立（左/中点击全变下一页）；且分页 `foliate-view` iframe 隔离的 `doc.fonts` 从未注入用户自定义 `FontFace`。
  - 修复：用当前页相对可视宽度（如 `e.clientX - (iframeWin.scrollX ?? 0)` 或取模/换算宿主视口坐标 `iframe.getBoundingClientRect().left + e.clientX - hostRect.left`）精准判定左/中/右三区；分页 iframe `load` 与 `activeFontSpec` 变化时同步调用 `doc.fonts.add(face)` 注入自定义字体。

- [x] **A3. 统一酒馆工坊与剧场导出走原生 `exportFile()`（解决手机真机导出静默无反应）**
  - 位置：`src/ui/tavern/Workshop.tsx:758-771`（`ExportAction`）、`src/ui/theater/StageUI.tsx:263-272`（`saveText`）、`src/ui/theater/StageRecords.tsx:309, 790`
  - 修复：全部改走 `@ui/components/exportFile.ts`（`UnboundBridge.exportCopy()`），清理文件名非法字符（如 `:`、`/`），并展示导出结果状态提示。

- [x] **A4. 双端原生桥 `abortStream` 防挂死 + Android 导出防崩与 SSE 防 gzip 缓冲 + iOS Swift 并发/锁死加固**
  - **提前中止流防挂死**：
    - `native-plugins/unbound-bridge/ios/Sources/UnboundBridgePlugin/UnboundBridgePlugin.swift:21-24`
    - `native-plugins/unbound-bridge/android/src/main/java/app/unbound/bridge/UnboundBridgePlugin.java:141, 169-172`
    - `src/adapters/bridge/unboundBridgeAdapter.ts:99-105`
    - 修复：任务入队未执行即被取消时原生侧仍须发出 `streamDone`；TS 适配器 `abort()` 同步兜底 settle 并清理 `pending` 条目。
  - **iOS Swift（`macos-26` Xcode 16/26 兼容 & 防永久锁死）**：
    - `UnboundBridgePlugin.swift:70-126, 187-192, 214-254, 277`
    - 修复：隔离 `UIDocumentPickerDelegate` + `UIAdaptivePresentationControllerDelegate`（`presentationControllerDidDismiss` 释放 `exportCall` 与临时目录，防下拉关闭后永久报 `"Document picker unavailable"`）；校验 `presenter.view.window != nil`；解决 `@MainActor` / `@Sendable` 捕获非 `Sendable` 的 Swift 5.9/6 警告与错误；`GET`/`HEAD` 不附带 `httpBody`；报错保留 `domain` + `code` + 简要说明以便排查 ATS/局域网权限/超时；评估或优化大非换行响应的分块读取（替代逐字节 `for try await byte`）；核对 `hardwareBacked` 描述口径一致。
  - **Android Java 桥稳定性**：
    - `UnboundBridgePlugin.java:53-54, 63-89, 136-139, 186-204, 344, 366, 416`
    - 修复：`exportCopy` 校验文件名、用 `try/catch (Exception)` 包裹 `startActivityForResult` 防 `ActivityNotFoundException` 闪退、`openOutputStream` 先试 `"wt"` 失败回落 `"w"`；SSE 默认加 `Accept-Encoding: identity` 防反代 gzip 缓冲；覆写 `handleOnDestroy()` 取消活动流并关闭线程池；KeyStore 写 `SharedPreferences` 用 `commit()` 替代异步 `apply()`；用 `KeyInfo` 真实判断 `hardwareBacked`；统一重复 `streamId` 行为（与 Swift 一致）。

- [x] **A5. 加固第三方沙盒 HTML 卡片 CSP 防外联泄密 & 高度稳定性**
  - 位置：`src/ui/sandbox/SandboxedHtmlCard.tsx:59-74, 81-161`
  - 修复：在 `srcDoc` 注入严格 CSP（`default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:;`）并给 `<iframe>` 加 `referrerPolicy="no-referrer"`，物理阻断恶意卡片通过 `fetch` / 外部 `<img>` 外泄 `getVars()`；高度测量改用包裹容器 `getBoundingClientRect().height`（允许缩小、防 `height: 100%` 死循环）并设合理渲染安全上限（防千万像素 OOM）；对 `unbound:setvar` 合并节流；切主题时通过 `MessageChannel` 推送 CSS 变量而非重建整张 iframe 丢失卡片交互态。

---

## 批次 B：🟠 P1 核心数据安全、稳定性与双端体验修复

### B-I. 设置中心 & 向量召回
- [x] **B1. 修复 `RouteEditor` 误删旧 API Key 与切换协议清空自定义网址**
  - 位置：`src/ui/settings/RouteEditor.tsx:59-67, 174-185`
  - 修复：仅当目标端点真正改变保存时才解绑旧密钥（误输入后改回原地址自动恢复保留状态，或在界面显式提示）；切换协议时仅当当前值为官方默认网址或空时才替换默认值，绝不覆盖用户手填的局域网/反代地址。
- [x] **B2. 修复 `OpenArchive` 在本地存在损坏记录时拦死备份恢复**
  - 位置：`src/ui/settings/OpenArchive.tsx:47-63, 106-120, 154`
  - 修复：冲突检测只读取可用索引/ID，不因个别损坏文件阻止用户导入备份来恢复数据。
- [x] **B3. `semanticRecall` 向量请求支持分批（batch）与按内容哈希本地缓存**
  - 位置：`src/core/theater/semanticRecall.ts:38-45, 89-93`、`src/core/theater/dataBankAndRecap.ts:181-189`
  - 修复：按安全批次大小（如每批 ≤ 24 条）分批调用 `/v1/embeddings`，并对已计算的文本分块按 `(endpoint+model+contentHash)` 做内存/会话级缓存，避免大书每轮重算或超批报错 400/超时；同时修复 `useNarration.ts:353-359` 在 `{ resume: true }` 时漏掉向量召回的问题。
- [x] **B4. 修复 `ModelRoutes.tsx:53-54` 吞掉明确校验报错 & `peopleSuggestions.ts:97-100` 未闭合引号吞掉后续正文**
  - 修复：在 `ModelRoutes` 透出具体 `err.message`（如 `'请先编辑并确认明文地址。'`）；`peopleSuggestions.ts` 按配对引号（中文成对 `“...”`/`「...」`/`『...』` 与英文成对 `"..."`）分别剥离，未闭合引号不再吞掉整段剩余正文。

### B-II. 藏书阁与沉浸阅读器
- [x] **B5. 升级书签、书内搜索跳转与「回到搜索前」精度**
  - 位置：`src/ui/reader/BookReaderView.tsx:1440-1528, 1636-1656, 2025`、`src/core/books/readerSearchBookmarks.ts:150-152`
  - 修复：加书签时按当前实际可视位置/段首提取真实 `quoteAnchor`（允许同章不同位置加多条书签）并保存章内 `chapterRatio` / `cfi`；点击书签与搜索命中后滚动并定位到实际匹配段落/偏移处（高亮提示）；「回到搜索前」改为记录 `{ chapterIndex, chapterRatio, cfi }` 并在 iframe 测量就绪后精准还原。
- [x] **B6. 修复 EPUB 切模式位置丢失、`cfi` 未使用、iframe 高度只涨不缩 & `readAnchor` 停在段间距被清空**
  - 位置：`src/ui/reader/BookReaderView.tsx:206-217, 1056-1065, 2467`、`src/ui/reader/readAnchor.ts:149-157`
  - 修复：持久化 `epubMode`；`paginated → scrolled` 时重新按 `activeIndex` 载入 `epubSections`；分页重开优先 `view.goTo(cfi)`；`measureHeight` 用内层内容包装盒高度使缩小字号时正常回缩；`readAnchor` 采样落在段间距时向最近文本节点探测或保留上次有效 `readAnchor`，绝不写 `null` 抹掉已有水位。
- [x] **B7. 连续滚动内存/性能优化、切后台暂停计时 & 移动端硬件/安全区细节**
  - 位置：`src/ui/reader/BookReaderView.tsx:303, 729-751, 818-905, 950-954, 1300-1438, 1576-1620, 1709-1722, 1797-1840, 2117-2289`、`src/core/books/readingTimeLedger.ts:40-48, 77-90`、`src/core/books/txtParser.ts:20-62, 92, 180-181`、`src/ui/bookshelf/BookshelfView.tsx:162-178`、`src/core/books/bookStore.ts:183-192`
  - 修复：
    - 节流 `handleReceiptScroll`（rAF 合并，仅在章节/百分比变化时更新状态）；
    - EPUB 替换/远离视野章节释放 `sec.unload()` 与 Blob URL；清理 `bindPaginatedGestures` 的 `window` 监听与 `pointercancel`，清理 unmount 定时器，给 EPUB 全书搜索加取消守卫与 `unload()`；
    - `loadPreviousChapter` 前置插章时补偿 `scrollTop` 防跳屏；
    - 读书计时监听 `visibilitychange`/`blur` 锁屏停计、串行化读写防竞态、按本地日历日算连续天数（防夏令时偏移）；
    - 横屏正文左右边距叠加 `env(safe-area-inset-left/right)`；修复悬浮胶囊双倍底部安全区；修复 UTF-16 BOM 重开残留与补入 `utf-16be`；删除书籍时同步清理 `book_bookmarks` 与 `book_font_prefs`；书架封面缓存按 `book.id + coverPath` 增量加载不整表闪烁；持久化书架 `layoutMode`/`sortBy`；`handleStartTheaterFromBook` 与 `onBack` 同步刷新书架进度；`BookshelfView` / `ReaderTypographySheet` 文件选择器放宽 MIME 兼容 iOS 16；接入 `@capacitor/app`（若已装或原生事件）或在文档/后续补齐 Android 返回键关闭浮层/退出阅读器；同步 `<meta name="theme-color">` 与 `capacitor.config.ts` 默认启动底色。
    - `BookReaderView` 听书改进：修复 iOS 16 `cancel()` 后立刻 `speak()` 误触发 `onerror` 与 `utt` 被 GC 回收问题、支持多章续读并同步推进进度、不硬编码死 `zh-CN`（按正文语种自适应）。

### B-III. 剧场舞台、手牌与导演摄影棚
- [x] **B8. 修复导演付费生图被无关 `updatedAt` 改动静默丢弃 & 删会话孤儿文件泄漏**
  - 位置：`src/ui/theater/CinemaStudio.tsx:694-697, 751, 794-796`、`src/ui/theater/TheaterView.tsx:166-170, 880-885`、`src/app/App.tsx:233-239`
  - 修复：生图回调改为校验目标 `session.id`（及对应 `turnId`/`castId`）仍存在即落盘保存，不再因无关 `updatedAt` 变化丢弃付费图片；删除会话时同步清理 `cinema_shots` 私有目录、会话级 DataBank 文档及内存 `recoveries`，修复 `TheaterView` 删当前会话时关闭抽屉逻辑与 `refresh` 闭包捕获旧 `s` 问题；修复 `globalVars` 切会话漏存或延迟 `retry()` 覆盖问题，书架/剧场原著蒸馏仅局部刷新 `worldBooks`；用类型化错误替代 `e.message.includes('请求')`。
- [x] **B9. 流式思考模型实时反馈 + 切页签保护活跃流 + 移动端键盘/手牌/灯箱手感**
  - 位置：`src/ui/theater/useNarration.ts:389-403`、`src/app/App.tsx:528, 699`、`src/ui/theater/TheaterView.tsx:211-267, 387-410`、`src/ui/theater/StageComposer.tsx:16, 155-160`、`src/ui/theater/theater.css:613-624, 1291`、`src/ui/theater/CharacterDeckOverlay.tsx:200-208, 273-278`、`src/ui/theater/CinemaMedia.tsx:108, 276-309, 379-388, 448-456`、`src/ui/theater/StageRecords.tsx:295`
  - 修复：
    - 流式阶段展示实时 `"思考中（N 字）…"` 状态与可展开思考预览，不再干等 20 秒；
    - 活跃流式生成期间切换主导航页签时给出确认保护（或保留流状态防误点断流）；
    - 键盘弹出 `ResizeObserver` 先同步保持底部锚定不误切 `回看保护中`；`viewport.scale` 用容差 `Math.abs(scale - 1) < 0.02`；键盘打开时去掉输入栏/工作表冗余 `env(safe-area-inset-bottom)`；`StageComposer` 在旋转/视口变化时重算高度；
    - `CharacterDeckOverlay` 仅确认横向拖动（`|dx| > |dy|` 且不在 `.ub-hand-bio` 内）才调用 `setPointerCapture`（加 `try/catch`）；
    - `CinemaLightbox` 改用 `onClick` 区分点击背景关闭与缩放/拖动；改用可释放的 `URL.createObjectURL(blob)` 降低 4GB 手机堆内存占用；`copyImage` 不再往剪贴板塞多 MB base64 字符串（改用 ClipboardItem Blob 或引导原生导出）；
    - `.jsonl` 选择器放宽 `accept=".jsonl,text/plain,application/json"` 兼容 iOS 16 / Android 12；修复单幕朗读的停止按钮可见性与 iOS `utt` 引用保护。

---

## 批次 C：🟡 P2 旗舰质感补丁、代码清理与 v0.4.0 发包卫生

- [x] **C1. 补齐高频顺手小交互**
  - 角色工作室支持**删除角色**（带二次确认）；
  - 导演画廊与灯箱支持**删除单张分镜/定妆照**（接线已存在的 `cinemaStore.deleteShot`）以及**灯箱内左右切换同幕变体**；
  - 预设工作室支持**删除自定义提示词条**（`PresetStudio.tsx:442-485`）；
  - 舞台顶栏给**待确认新人物建议**与**待补记记忆**增加克制的小角标/计数提示；
  - 命运骰子补齐 **气运值（1–10）调节滑块/步进器** 与 **模式切换（hybrid / aiRealismOnly）**（`StagePreferences.tsx:322-354`）；
  - 单幕工具增加一键 **「复制正文」**；资料库支持在剧场侧选择「仅限本局 / 全局」作用域；
  - 阅读器 HUD 增加**上一章 / 下一章**或章节进度条；EPUB 目录高亮改按 `sectionIndex` 并自动滚到当前章，支持 `#fragment` 锚点跳转；书架封面墙显示阅读进度细条；放大书架页头主题圆点与时长入口触达区至 `>= 44px`；书架底行 `⋯` 菜单防裁切自动上翻；
  - 用优雅的内联确认替换剧场里 8 处生硬的原生 `window.confirm()`。

- [x] **C2. 代码与样式清理**
  - 合并重复的 `cosineSimilarity`（`canonRecall.ts` vs `dataBankAndRecap.ts`）、统一可见正文清洗管线（`stageActions.ts` / `assistanceText.ts` / `cinemaDirector.ts`）、统一 `DataBankDocument` 导入来源、清理 `styles.css` 与 `theater.css` 已确认无引用的死 CSS 与 `BookCoverArtwork` 未使用的 `author` prop。

- [x] **C3. v0.4.0（Build 4）版本对齐与 CI/仓库卫生（提交前核对，未获主人批准不 push）**
  - 修复 `src/core/archive/openArchive.ts:97, 273` 残留的默认 `'0.2.0'`；
  - 统一同步 `package.json`、`android/app/build.gradle`（`versionCode 4`, `versionName "0.4.0"`）、`ios/App/App.xcodeproj/project.pbxproj`（`MARKETING_VERSION = 0.4.0`, `CURRENT_PROJECT_VERSION = 4`，并顺手清理 Debug 残留的 `-D COCOAPODS`）、`native-plugins/unbound-bridge/UnboundBridge.podspec` 仓库地址；
  - 更新 `docs/altstore-source.json`（固定 `/releases/download/v0.4.0/Unbound-unsigned.ipa` 与 0.4.0 更新说明，发包后回填真实字节数）；
  - 加强 `.github/workflows/ci-build.yml`：校验 IPA `CFBundleShortVersionString`/`CFBundleVersion`、二进制 `UnboundBridgePlugin`/`exportCopy` 符号与输出 IPA 精确字节数，在 Release 说明明确标注 `Unbound-debug.apk` 可直接安装而 `release-unsigned` 需自签；
  - 整理根目录临时 `playwright.stage2/3/4.config.ts`（并入或归档整洁）。
