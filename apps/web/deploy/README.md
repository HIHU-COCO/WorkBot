# WorkBot 全栈服务的受限试运行

## 适用范围

适用于有独立域名、HTTPS 证书和 Nginx 的 Linux 主机。若在同一域名下使用 /workbot/ 子路径，此版本的页面资源和 API 仍指向网站根路径，需要先适配。无须开放 14310 公网端口。示例采用一个 Node 进程和本地 SQLite，不能把多个副本分别接到不同的本地库。

## 受限试运行

1. 将域名解析到获授权的服务器，准备可信证书。让 Nginx 与 WorkBot 位于同一主机及同一网络命名空间。确认端口 14310 未占用。
2. 使用独立系统用户和同名组 workbot-web。将运行文件放入 /opt/workbot-web，使该用户可读。检查 /usr/bin/node 的版本，测试使用 Node.js 24.24.0，最低 24.22.3。请先在 apps/web 运行 npm ci 和 npm run build。将 dist、server、contract.ts、package.json 放到运行目录，启动时不需要桌面客户端。
3. 将 deploy/workbot.env.example 复制成 /etc/workbot-web.env。把域名换成实际 HTTPS 域名，不加末尾斜杠。部署前核对目录与已有服务无冲突。使用全新数据目录，保持模型配置为空。
4. 将 deploy/workbot-web.service 复制到 /etc/systemd/system，确认 Node 路径。执行 systemctl daemon-reload 和 systemctl start workbot-web。systemd 创建独立状态目录 /var/lib/workbot-web。检查 systemctl status workbot-web 和 journalctl -u workbot-web。
5. 使用 htpasswd 为受邀测试人员设置独立的入口账号，文件路径 /etc/nginx/workbot-preview.htpasswd。仅首次新建文件时使用 -c，避免覆盖已有用户。Nginx 工作进程须能读取该文件。访问密码不同于站内账户密码。
6. 在 deploy/nginx.preview.conf 中替换所有 workbot.example.com、证书路径和实际端口。将配置作为独立站点加载到 Nginx 的 http 上下文。先执行 nginx -t，确认通过后再重载 Nginx。不要覆盖既有站点。此示例在入口层限制整个站点，并拒绝管理、安装包和模型请求。即使后台路径被拦截，也应保持试运行库无管理账号、无安装包、无模型密钥。
7. 未提供入口密码访问首页应为 401。通过入口认证后首页、/docs 和 /api/state 应为 200。用测试账号注册、退出并重新登录，确认 Secure 和 HttpOnly Cookie。检查 /admin 与 /api/admin 返回 404，重启后验证账户持久性。上述 Nginx 和 systemd 步骤尚需在目标机验证。
8. 回滚时先停用本站的 Nginx 配置并复核后重载，再停止 workbot-web 服务，保留数据目录。升级前停止服务并备份整个目录，包括 SQLite 辅助文件和 packages。

## 全面开放前

当前注册不验证邮箱，且赠送积分。应用的写请求限流按 TCP 对端计数，反向代理后会共用额度。正式开放注册前需要核实代理链、接入受信任的客户端地址、验证邮箱和完善账户恢复、隐私说明及预算控制。不要直接把来访者提供的 X-Forwarded-For 用作来源。若只公开产品介绍，应另外构建不提供登录、写入和下载的展示版。

HTTPS 验证在开发机使用临时证书、模拟反向代理及隔离数据库进行。没有在操作系统中安装根证书，没有修改公网 DNS、防火墙或代理。参考 [Nginx 代理头设置](https://nginx.org/en/docs/http/ngx_http_proxy_module.html#proxy_set_header)、[访问认证](https://nginx.org/en/docs/http/ngx_http_auth_basic_module.html) 和 [请求限速](https://nginx.org/en/docs/http/ngx_http_limit_req_module.html)。
