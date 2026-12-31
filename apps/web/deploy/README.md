# WorkBot 全栈服务的受限试运行

## 适用范围

适用于有独立域名、HTTPS 证书和 Nginx 的 Linux 主机。若在同一域名下使用 /workbot/ 子路径，此版本的页面资源和 API 仍指向网站根路径，需要先适配。无须开放 14310 公网端口。示例采用一个 Node 进程和本地 SQLite，不能把多个副本分别接到不同的本地库。

## 受限试运行

1. 将域名解析到获授权的服务器，准备可信证书。让 Nginx 与 WorkBot 位于同一主机及同一网络命名空间。确认端口 14310 未占用。
2. 使用独立系统用户和同名组 workbot-web。将运行文件放入 /opt/workbot-web，使该用户可读。检查 /usr/bin/node 的版本，测试使用 Node.js 24.24.0，最低 24.22.3。请先在 apps/web 运行 npm ci 和 npm run build。将 dist、server、contract.ts、package.json 放到运行目录，启动时不需要桌面客户端。
3. 将 deploy/workbot.env.example 复制成 /etc/workbot-web.env。把域名换成实际 HTTPS 域名，不加末尾斜杠。部署前核对目录与已有服务无冲突。使用全新数据目录，保持模型配置为空。
4. 将 deploy/workbot-web.service 复制到 /etc/systemd/system，确认 Node 路径。执行 systemctl daemon-reload 和 systemctl start workbot-web。systemd 创建独立状态目录 /var/lib/workbot-web。检查 systemctl status workbot-web 和 journalctl -u workbot-web。
5. 使用 htpasswd 为受邀测试人员设置独立的入口账号，文件路径 /etc/nginx/workbot-preview.htpasswd。仅首次新建文件时使用 -c，避免覆盖已有用户。Nginx 工作进程须能读取该文件。访问密码不同于站内账户密码。
6. 在 deploy/nginx.preview.conf 中替换所有 workbot.example.com、证书路径和实际端口。将配置作为独立站点加载到 Nginx 的 http 上下文。先执行 nginx -t，确认通过后再重载 Nginx。不要覆盖既有站点。此示例在入口层限制整个站点，拒绝管理、安装包和网页任务请求，但不会单独拦截桌面共享中继。试运行时保持 `WORKBOT_SHARED_DEEPSEEK_SOURCE` 未设置，库中不放管理账号、安装包或模型密钥。
7. 未提供入口密码访问首页应为 401。通过入口认证后首页、/docs 和 /api/state 应为 200。用测试账号注册、退出并重新登录，确认 Secure 和 HttpOnly Cookie。检查 /admin 与 /api/admin 返回 404，重启后验证账户持久性。上述 Nginx 和 systemd 步骤尚需在目标机验证。
8. 回滚时先停用本站的 Nginx 配置并复核后重载，再停止 workbot-web 服务，保留数据目录。升级前停止服务并备份整个目录，包括 SQLite 辅助文件和 packages。

## 账号服务与桌面共享中继

公开版需要运营方控制的公网域名、受信任的 HTTPS 证书和可直接访问的账号 API。服务端 `WORKBOT_ORIGIN` 与发布仓库变量 `WORKBOT_PUBLIC_ACCOUNT_ORIGIN` 应填写相同的 HTTPS 源，不带路径或查询参数。请使用独立的正式站点。预览配置要求 Basic 认证并清空 `Authorization`，会拦截发布预检和桌面登录。

在同一个 Nginx 虚拟主机上，把下列路径原样代理到同一个 WorkBot Node 服务，保留外部 `Host` 及非默认端口。服务监听回环地址，端口与 `PORT` 一致。仅提供桌面登录和模型调用时，无需开放后台、网页任务或下载接口。

| 方法和路径 | 代理要求 |
|---|---|
| `GET /api/state` | 透传 `Cookie`，关闭缓存。匿名访问也应返回 JSON |
| `POST /api/register`、`/api/login`、`/api/logout` | 透传 `Origin`、`Content-Type`、`X-WorkBot` 和 `Cookie`，保留响应的 `Set-Cookie`，拒绝跨源写入 |
| `POST /api/workbot/v1/chat/completions` | 仅在启用共享模型时开放。透传 `Content-Type` 和客户端提交的单个身份头。邮箱客户端使用 `X-WorkBot-Session`，旧版使用 `Authorization`。该路径可清除 `Cookie` |

模型路径应精确匹配，不重写路径、不重定向。保持 Nginx 请求头转发开启，检查上层代理没有删掉 `X-WorkBot-Session`、自动添加 `Authorization` 或将两者相互转换。不要从浏览器 Cookie 构造会话头。中继会拒绝多个身份头，入口也应拒绝重复凭据。关闭缓存、响应缓冲和自动重试，允许 4 MiB 请求体，将读取超时设为至少 210 秒，以支持流式回答。代理、应用和监控系统均不得记录敏感请求头、请求体或响应体。

按[共享模型配置说明](../README.md#桌面端共享-deepseek)在服务端启用模型来源。服务器部署可用 `environment` 模式，通过密钥管理系统注入上游配置。更新账号服务时保留原数据目录并重启进程。发布前确认匿名访问不返回共享标记，测试账号登录后才返回 `sharedDeepseek: true`，退出后原会话不能再调用模型。公开构建的匿名预检不覆盖这一步。

## 全面开放前

当前注册不验证邮箱，且赠送积分。应用的写请求限流按 TCP 对端计数，反向代理后会共用额度。正式开放注册前需要核实代理链、接入受信任的客户端地址、验证邮箱和完善账户恢复、隐私说明及预算控制。不要直接把来访者提供的 X-Forwarded-For 用作来源。若只公开产品介绍，应另外构建不提供登录、写入和下载的展示版。

HTTPS 验证在开发机使用临时证书、模拟反向代理及隔离数据库进行。没有在操作系统中安装根证书，没有修改公网 DNS、防火墙或代理。参考 [Nginx 代理头设置](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_set_header)、[访问认证](https://nginx.org/en/docs/http/ngx_http_auth_basic_module.html) 和 [请求限速](https://nginx.org/en/docs/http/ngx_http_limit_req_module.html)。
