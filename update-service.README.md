# Mermaid Studio 更新源

## 部署拓扑

- 公网：`https://mermaid-studio-update.qll.dpdns.org`（Cloudflare 443）。
- 后端：独立 `mermaid-studio-update` 容器，连接已有 `server-net`。
- 本机端口：`127.0.0.1:6453 -> 80`；不暴露公网 HTTP。
- 服务目录：`/srv/mermaid-studio-update`，包含 compose.yml、backend.conf、public/latest.json、public/release/。
- Nginx：新增独立 vhost `/srv/docker/nginx/conf.d/mermaid-studio-update.conf`，先 `nginx -t` 再 reload。

## 发布

1. 发布机安全保存 updater 私钥，构建时将 `TAURI_SIGNING_PRIVATE_KEY` 指向密钥文件；不要输出或提交私钥。
2. 执行 `npm ci`、`npm run check`、`npm test`，然后 `npm run tauri -- build --bundles nsis`。
3. 当前 Tauri 2.13 生成 NSIS `.exe` 和对应 `.exe.sig`，无需再套 zip。清单签名为 .sig 中的完整文本。
4. 先上传安装包到唯一版本/哈希文件名，核对 SHA-256，再原子替换 `public/latest.json`。不要先发布清单。
5. 清单格式见 `update-service.latest.json.example`。`requireSignedVersion` 校验受签名保护的版本，禁止假版本配旧包。
6. 两端探测 `/health`、`/latest.json` 和下载 URL，并核对下载字节数和 SHA-256。

## 回滚

回滚服务：移走新增 vhost，测试 Nginx 后 reload，再停止独立容器。软件版本不自动降级；有问题时修复后提高版本号重新签名发布。保留已发布安装包供审计。

## 许可与安全

服务器只持有安装包、公钥配置及签名，不持有 updater 私钥。Tauri updater 签名不等同于 Windows Authenticode，仍可能触发 SmartScreen。