# 未完（Unbound）

> 每本原著，在你手里都未完待续，不受既定命运束缚。

纯离线双端原生安装包（Android 10+ APK & iOS 16.6+ 未签名 arm64 IPA），应用标识 `app.unbound.story`（与老项目 `dev.yuejing.app` 完全隔离，可同机共存）。

## 核心特性概览

- **藏书阁与轻量阅读器**：本地 TXT（UTF-8 / BOM / UTF-16LE / GB18030）与 EPUB（`foliate-js` 保留原书作者排版 CSS），支持书内搜正文、去重文字锚点书签与任意阅读水位一键入戏。
- **未完文学剧场**：四步建卡穿书向导（底层交互式 WebGL 水墨流光场 + 活体 3D 倾斜主角命签卡 + 书笺落墨线 + 磁吸性情天平拨轨 + 4 分页整备工作台 + 全息盲盒翻牌 + 流式第一幕序幕与人物小传润色）、双重沉浸开场、原著防剧透双跳召回、分支隔离连续性记忆与冲突账本、原著时间线沙盒、单回合「对 AI 隐藏楼层」、显式上下文 Token 预算（默认不限）。
- **人物与导演系统**：角色卡册与动态羁绊、按幕「所闻 / 认知边界」防全知追踪、多角色群聊轮次、分层防换脸生图与 16 套画风预设、场景地点档案库、手动确认待定妆人物队列、自定义 OpenAI 兼容语音合成（TTS）。
- **完整酒馆生态兼容**：宽松解析 SillyTavern 预设 / 角色卡 V1–V3 / 世界书 / 正则 / 快捷回复 / `.jsonl` 记录与未知字段原样透传，支持纯酒馆模式、小猫神域 / 小白X / 酒馆助手 / 双马尾生态运行与沙盒隔离 `iframe` 卡片；API Key 仅存原生 Keychain / KeyStore。

## 架构分层

- `src/core/`：纯 TypeScript 领域引擎（零 React / DOM / Three.js / Capacitor 依赖，零人为业务上限）。
- `src/adapters/`：双端平台适配（`capacitor/` 原生 SQLite + Filesystem，`web/` Windows 本地预览 IndexedDB）。
- `src/ui/` & `src/app/`：React 展示与交互层，含共享 `SanctuaryViewport` 按需 WebGL 场景池（静止自动休眠 0% GPU）。
- `native-plugins/unbound-bridge/`：内部原生插件（Swift + Kotlin），负责真流式 HTTP/SSE、二进制音频透传与原生安全密钥库。

## 工程规范与设计文档

- 最高工程铁律：[AGENTS.md](AGENTS.md)
- 产品宪章：[docs/PRODUCT_CHARTER.md](docs/PRODUCT_CHARTER.md)
- 阶段五 · 出版级工艺规范：[docs/STAGE5_CRAFT_SPEC.md](docs/STAGE5_CRAFT_SPEC.md)
- 阶段六 · 3D 与交互式光影规范：[docs/STAGE6_3D_SANCTUARY_SPEC.md](docs/STAGE6_3D_SANCTUARY_SPEC.md)
- 阶段七 · 深度玩法与插件生态规范：[docs/STAGE7_GAMEPLAY_AND_PLUGIN_SPEC.md](docs/STAGE7_GAMEPLAY_AND_PLUGIN_SPEC.md)
- 架构决策与里程碑台账：[docs/DECISIONS.md](docs/DECISIONS.md)
- 双端免费安装指南（Android APK / iOS SideStore & AltStore）：[docs/INSTALL_GUIDE.md](docs/INSTALL_GUIDE.md)
- AltStore / SideStore 官方订阅源：[docs/altstore-source.json](docs/altstore-source.json)

## 常用本地命令

```bash
npm run dev                 # Windows 本地热重载（含同源流式 /__dev_proxy 与 /__dev_mock_sse）
npm run typecheck           # 编译 UnboundBridge 并执行全仓 TypeScript 检查
npm run test:unit           # 运行 Vitest 纯领域引擎单测
npm run build               # 生产构建
npm run test:e2e            # Playwright Chromium E2E
npm run test:e2e:webkit     # Playwright WebKit E2E（iOS Safari 引擎兼容性校验）
npm run icons:generate      # 重新生成 iOS / Android 原生图标资产
npm run cap:sync            # 同步前端产物与插件到 android/ 和 ios/
npm run build:android:local # Windows 本地一键构建 Android Debug & Release APK
npm run test:android:emu    # Android 12 模拟器真原生 E2E 回归（SQLite/KeyStore/WebView 91/Java UnboundBridge）
```

## 诚实验证口径

- **本地验证通过** ≠ **Android 12 模拟器通过** ≠ **出包成功** ≠ **真机实测通过**。
- 每次里程碑验收均明确区分四层证据，不夸大、不混同。
