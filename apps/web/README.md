# WorkBot 官网与用户中心

[公网首页](https://hihu-coco.github.io/WorkBot/) · [入门指南](https://hihu-coco.github.io/WorkBot/docs/)

这个工程有两种构建方式。请在 `apps/web` 目录中运行以下命令。

| 构建 | 输出 | 用途 |
|---|---|---|
| `npm run build:pages` | `dist-pages/` | 公开首页、交互演示、案例、文档和源码链接。浏览器只读取静态资源，任务输入留在当前页面 |
| `npm run build` | `dist/` | 结合 Node 服务使用的完整版本，包括登录、用户中心、管理后台和下载服务 |

## 公网官网

部署到 GitHub Pages 的 `/WorkBot/` 子路径，`docs/index.html` 支持直接刷新。桌面端可设置 `WORKBOT_WEBSITE_URL=https://hihu-coco.github.io/WorkBot/`，重新启动后可从悬浮球打开官网。此配置不改变客户端账户和更新地址。

在 Node.js 24.22.3 或更高版本下运行 `npm ci`、`npm run build:pages` 和 `npm run test:pages`。测试默认启动本地静态预览。可将环境变量 `WB_BROWSER` 指向 Chromium 或 Chrome，将 `WB_PUBLIC_URL` 设为 `https://hihu-coco.github.io/WorkBot/` 以检查线上版本。

### 发布与回滚

1. 在独立目录检出该仓库的 `gh-pages` 分支并快进到最新提交。GitHub Pages 的发布来源为该分支根目录。
2. 只同步 `dist-pages/` 的内容，包括 `.nojekyll`、`index.html`、`mark.svg`、`docs/index.html` 和构建生成的 `assets/`。检查文件列表，移除过时的带哈希资源。不要提交本机的 dist、.local、SQLite 数据、安装包、环境变量或密钥。
3. 提交并推送 `gh-pages`。确认 GitHub Pages 构建成功后运行线上检查。合并源码 PR 不会自动发布。
4. 回滚时在 `gh-pages` 上用 `git revert` 撤销对应发布提交，推送并复测。

独立部署后台的参考配置见 [deploy](deploy/README.md)。该配置要求独立域名和入口认证，不用于 GitHub Pages。

## 本机启动

Windows 可双击 `Start-WorkBot-Web.cmd`。保留控制台，访问 [官网](http://127.0.0.1:4310/)。控制台按 Ctrl+C 停止。已有进程时直接打开网页即可。

源码方式使用 Node.js 24.22.3 或更新版本和 npm。本站有自己的依赖锁文件，无需安装整个桌面工程。

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd start
```

修改前端后执行 `npm.cmd run build` 并刷新。开发时可单独运行 `npm.cmd run dev` 自动重建，勿与同端口服务同时启动。编译后的静态站和 API 仅依赖 Node 内置模块。迁移时保留 dist、server、contract.ts、package.json 和启动脚本。

## 使用流程

1. 在[工作台演示](http://127.0.0.1:4310/#demo)选择示例或输入任务，发送后可复制提示词。演示不执行本地操作。
2. 在[用户中心](http://127.0.0.1:4310/portal)用邮箱和独立密码注册。未启用邮箱验证，邮箱仅作为登录名。未登录时发起的任务在当前标签页暂存，进入「我的任务」后点保存。
3. 「套餐与积分」可领取一次 Pro 试用或兑换权益。「账户设置」支持改昵称和密码。改密后其余登录会话失效。
4. 本机管理员双击 `Grant-WorkBot-Admin.cmd`，输入刚注册的自有账户邮箱，再访问[管理后台](http://127.0.0.1:4310/admin)。普通账户无管理权限。没有默认密码或自动提权的首个用户。
5. 管理页可查看最近 200 位用户、生成一次性兑换码、上下架安装包。兑换码只显示一次。管理员无法通过此页面查看他人任务和密码。

## 运维命令

下列邮箱、路径和版本为示例。grant 与 revoke 立即生效。

```powershell
npm.cmd run admin -- grant owner@example.com
npm.cmd run admin -- revoke owner@example.com
npm.cmd run admin -- issue 100 7
npm.cmd run admin -- publish 1.0.0 win "C:\builds\WorkBot.exe" "首次发布" "First release"
```

发布命令会复制指定安装包，计算 SHA-256 并登记元数据。平台名为 win、arm 或 intel。Windows 使用 exe，macOS 使用 dmg。版本与平台组合不可重复。发布顺序决定各平台推荐版本，发布后刷新页面即可同步首页、下载中心和更新日志。下架会同时关闭下载接口。

本地开发时生成的 Windows 测试包可能未签名，沿用上游应用标识和部分上游服务。避免与已有 LobsterAI 混装。不要将测试包直接用于面向客户的分发。正式打包前应核对应用标识、安装升级路径、图标、服务地址和代码签名。仓库仅保存代码，安装包与账号数据不会提交到 Git。

## 数据与配置

默认目录 `.local/data` 下包含 SQLite 数据库和 packages 安装包文件，重启保留。备份时先停止服务，再复制整个数据目录。恢复时使用相同目录结构。不要将数据目录置于 dist 或 public 中。不要把数据库和密钥放进代码仓库。

| 环境变量 | 含义 |
|---|---|
| PORT | 本机端口，默认 4310 |
| WORKBOT_DATA | 数据目录，可指定绝对路径。CLI 和服务必须使用同一路径 |
| WORKBOT_ORIGIN | 反向代理使用的完整 HTTPS 站点源，无末尾斜杠。代理需透传 Host。启用后会话 Cookie 仅限 HTTPS |
| WORKBOT_MODEL_URL | 兼容 Chat Completions 的完整 HTTPS 地址，或本机 127.0.0.1 的 HTTP 地址 |
| WORKBOT_MODEL_KEY | 模型服务密钥，仅供服务器读取 |
| WORKBOT_MODEL | 模型名 |

可在启动服务的终端中设置环境变量。不会自动读取桌面工程的环境文件。三个模型变量同时提供时，「我的任务」才会显示在线提问。点击确认后仅发送任务文本，成功返回扣 1 积分，模型请求失败退回。服务不会将模型回复写入数据库。不提供网页远控、桌面单点登录或真实支付。

本地试用暂定注册赠送 20 分、Pro 试用 7 天赠送 100 分。个人版可保存 10 条，Pro 可保存 100 条，过期保留既有内容。当前兑换码只能由管理员签发。这些参数可在 contract.ts 和 server/actions.ts 修改。

公网部署前需要配置域名、HTTPS、访问控制、邮件验证和找回密码、反向代理限流、密钥管理、数据备份及隐私告知。接入计费模型前应限制注册滥用并设置服务商预算，正式收费还需支付回调验签、订单幂等和对账。当前模型计费适合单进程本地测试，进程在请求中断电可能留下未自动冲正的积分。

## 接口与验证

公开读取接口有 `GET /api/state`、`GET /api/releases` 和 `GET /api/download/{id}`。账户数据按 HttpOnly 会话 Cookie 识别。管理接口 `GET /api/admin` 必须拥有管理权限。写请求只接受同源 POST、JSON 和 `X-WorkBot: 1`。完整路径见 contract.ts。

```powershell
npm.cmd test
npm.cmd run build
npm.cmd run check:browser
```

浏览器测试使用 Playwright Core。若默认 Chromium 不可用，将 WB_BROWSER 指向本机 Chrome 或 Chromium 可执行文件。测试使用临时数据库和模拟安装包，不影响实际账户。截图输出在 `.local/browser`。
