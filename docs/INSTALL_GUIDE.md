# 未完（Unbound）三端零成本安装、更新与同步指南

未完（`app.unbound.story`）是一款纯离线跨平台原生应用，与旧版阅境（`dev.yuejing.app`）完全隔离，可同机共存；所有书籍、存档、画廊图与 API Key 均保存在你的设备本地，不经过任何第三方云后端。

---

## 一、Windows 桌面版安装与更新（Tauri v2 原生 EXE）

1. **获取安装包 / 本地构建**：
   - 运行 `npm run build:windows:local`，产物位于 `src-tauri/target/release/unbound.exe`（Windows 10/11，需系统内置 WebView2 运行时）。
2. **数据与密钥存储（脱离浏览器 IndexedDB 易失性）**：
   - 书库与存档保存在 `%LOCALAPPDATA%\app.unbound.story\unbound_story.db`（原生 SQLite WAL 模式）；
   - 大文件、封面与画廊保存在同目录下私有数据文件夹；
   - API Key 与同步令牌采用 AES-256-GCM 加密存放在 `vault.enc`，主密钥托管于 **Windows 凭据管理器（Credential Manager）**，前端 JS 仅持有不透明引用。

---

## 二、Android 安装与更新（Android 10+ / API 29+）

1. **获取安装包**：
   - 在 GitHub Actions 最新构建记录中下载 `unbound-android-apk` 产物里的 **`Unbound-debug.apk`**（或 Release 页的 APK）；
   - 如在 Windows 本机自建，运行 `npm run build:android:local`，产物位于 `android/app/build/outputs/apk/debug/app-debug.apk`。
2. **安装与覆盖升级**：
   - 传至手机直接点击安装（首次需允许「安装未知应用」）；
   - 后续升级直接覆盖安装同签名 APK，**原生 SQLite 书库、阅读进度、存档与 AndroidKeyStore 密钥会自动保留**。
3. **连接电脑局域网反代（如本地 LLM / 公益反代）**：
   - 手机与电脑连在同一 Wi-Fi；
   - 在「设置 → 模型路线」填入 `http://<电脑局域网IP>:<端口>/v1`（例如 `http://192.168.1.8:8080/v1`），勾选明文局域网确认提示即可直连，原生 Java `UnboundBridge` 自动绕过 WebView CORS 并支持真正逐块 SSE 流式输出。

---

## 三、iOS 安装与更新（iOS 16.6+，重点兼容 iPhone 13 iOS 16.6.1）

无需购买 Apple \$99 开发者账号，推荐使用免费自签工具安装未签名 arm64 IPA：

### 方式 A：SideStore / AltStore 订阅源一键安装（推荐，可后续无电脑自动续签）
1. 在手机安装好 **SideStore**（推荐）或 **AltStore**；
2. 打开 `Sources（源）` → 右上角 `+` → 粘贴未完官方订阅源地址：
   ```text
   https://raw.githubusercontent.com/wan780839395-cyber/Unbound/main/docs/altstore-source.json
   ```
3. 添加后在列表点击 **「未完 Unbound」→ 免费安装**；
4. 首次打开前在 `系统设置 → 通用 → VPN 与设备管理` 中信任你的 Apple ID 证书即可。

### 方式 B：手动下载未签名 IPA（GitHub Actions / TrollStore / 巨魔 / 爱思）
1. 在 GitHub Actions 最新绿灯构建中下载 `unbound-ios-unsigned-ipa`，解压得到 **`Unbound-unsigned.ipa`**；
2. 若设备支持 **TrollStore（如 iOS 16.6.1）**，直接分享到 TrollStore 永久免签安装；否则导入 SideStore / AltStore / Sideloadly 自签安装。
3. **局域网明文 HTTP 权限**：
   - 首次连接局域网反代时，iOS 会弹出「未完想要查找并连接到本地网络上的设备」，请点击 **允许**（依赖 `NSAllowsLocalNetworking = true`）；
   - 请填写电脑的局域网 IP（如 `http://192.168.1.8:8080/v1`），不要填 `127.0.0.1`（在手机上指向手机自己）。

---

## 四、三端数据互通（4 通道统一同步 + 可选端到端加密）

打开任意端的 **「设置 → 密钥保险箱与开放归档」**，即可使用统一同步引擎在 Windows / Android / iOS 间互通（剧场并发分叉自动保留双方正文，大文件默认按需拉取，API Key 永不同步）：

### 1. 离线便携包（`.unbound` / 开放归档）
- 点 **「导出 .unbound 同步包」** 或 **「导出开放归档 (.json / .zip)」** 跨端传输；
- 导出包自动剥离所有 API Key 与同步凭据，也兼容导入阅境 1.0 的 `yuejing.production.v1` / `yuejing.world.v1` 开放包。

### 2. WebDAV（坚果云 / Alist / Nextcloud / 自建 NAS）
- 在 **三端云同步 → WebDAV** 填入目录地址、用户名与应用专用密码；
- 原生端经 `UnboundBridge`（OkHttp / `URLSession`）或 Windows `reqwest` 直连，无 CORS 限制；局域网 HTTP 需勾选明文确认。

### 3. 局域网直连（Windows 宿主 + 手机一键配对）
- 在 Windows 版 **三端云同步 → 局域网** 点击 **「开启局域网同步服务」** 并复制 `unbound-lan://pair?...` 配对码（首次如被防火墙拦截请允许专用网络访问）；
- 在手机端同一 Wi-Fi / Tailscale 下粘贴配对码并点击 **「解析填入 → 测试连接 → 立即同步」** 即可千兆直连。

### 4. Cloudflare R2（免费云存储 + 零依赖 Worker 代理）
- 按 [sync-workers/cloudflare-r2/README.md](../sync-workers/cloudflare-r2/README.md) 5 分钟部署免费 `worker.js`，绑定私有 R2 桶 `UNBOUND_BUCKET` 与密钥 `SYNC_TOKEN`；
- 在 **三端云同步 → CF R2** 填入 Worker 地址与 `SYNC_TOKEN`，客户端无需保存任何 AWS / SigV4 密钥。

### 5. 可选端到端加密（E2EE · AES-256-GCM）
- 在任意在线同步通道下方可一键开启同步口令加密，请务必离线保存生成的 **恢复密钥**；
- 开启后远端仅保存 `UBE2` 分片密文与 HMAC-SHA256 盲化去重哈希，忘记口令时只能通过恢复密钥找回。
