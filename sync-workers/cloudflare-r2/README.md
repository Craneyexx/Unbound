# 未完（Unbound）Cloudflare R2 免费同步 Worker（5 分钟部署）

利用 Cloudflare R2 免费额度（10 GB 存储、零下行流量费、每月 100 万次 A 类与 1000 万次 B 类操作）搭建属于你自己的私人三端同步通道。客户端**无需保存 R2 S3 / SigV4 密钥**，仅使用一个可随时轮换的 `SYNC_TOKEN`（存入设备系统安全密钥库）。

## 一、网页后台一键部署（无需装命令行）

1. 登录 [Cloudflare Dashboard](https://dash.cloudflare.com/) → 左侧 **R2 Object Storage** → 创建一个私有存储桶（例如 `unbound-sync`）。
2. 左侧 **Workers & Pages** → **Create Worker** → 部署默认模板后点击 **Edit code**，将本目录下的 [worker.js](./worker.js) 完整粘贴替换并点击 **Deploy**。
3. 进入该 Worker 的 **Settings → Bindings**：
   - 添加 **R2 bucket binding**：Variable name 填 `UNBOUND_BUCKET`，选择刚才创建的 `unbound-sync`。
4. 进入 **Settings → Variables and Secrets**：
   - 添加 **Secret**：Variable name 填 `SYNC_TOKEN`，Value 填入一串高强度随机密码（例如 32 位以上随机字符）。
5. 复制该 Worker 的访问地址（如 `https://unbound-sync.<你的子域>.workers.dev`，也可绑定自己的自定义域名）。

## 二、命令行部署（可选）

```bash
cp wrangler.toml.example wrangler.toml
# 编辑 wrangler.toml 确认 bucket_name 与你的 R2 存储桶一致
npx wrangler secret put SYNC_TOKEN
npx wrangler deploy
```

## 三、在未完（Unbound）中连接

1. 打开 **设置 → 密钥保险箱与开放归档 → 三端云同步 → CF R2**。
2. 填入 Worker 地址与 `SYNC_TOKEN`，点击 **测试连接**。
3. 建议同步开启 **可选端到端加密（E2EE · AES-256-GCM）**，开启后 R2 存储桶中仅保存分片密文与盲化哈希，即使存储桶或令牌泄露也无法还原正文。
4. 点击 **立即同步** 即可在 Windows、Android 与 iOS 三端间实时互通（大文件默认按需拉取，省流量与请求数）。

## 四、协议端点

- `GET /health`：握手检测（`{"ok":true,"app":"unbound-sync","version":2,"mode":"r2"}`）
- `GET /manifest.json` / `PUT /manifest.json`：同步清单读写
- `GET /batches/<batchId>.json` / `PUT /batches/<batchId>.json`：增量变更批次
- `HEAD /blobs/<64hex>`：零流量去重探测
- `GET /blobs/<64hex>` / `PUT /blobs/<64hex>`：内容寻址二进制资源流式读写
