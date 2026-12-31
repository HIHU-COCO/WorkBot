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

### Windows 公开版发布与回滚

主仓库每次更新 `main` 都会运行 [发布工作流](../../.github/workflows/workbot-web.yml)。也可在 Actions 中选择 `main` 手动运行。拉取请求只验证构建和测试，不发布。仓库应允许 Actions 写入 Releases、`gh-pages` 分支和 Pages，并将 Pages 来源保持为 `gh-pages` 根目录。

1. 发布前，按下方[桌面端邮箱登录](#桌面端邮箱登录)部署账号服务并设置仓库变量 `WORKBOT_PUBLIC_ACCOUNT_ORIGIN`。在只读任务中验证账号接口、测试网站和桌面端，构建 Windows x64 普通离线版并检查打包后的主进程。缺少地址或检查失败时停止发布，现有下载保持不变。安装包未签名，不含内网专用设置或团队密钥。此流程不会更新内网下载中心、桌面自动更新服务或 macOS 安装包。
2. 构建和测试都通过后，用提交号生成独立的 `win-<完整提交号>` 标签，在 GitHub Releases 上传 `WorkBot-Setup-x64.exe`。同一提交重跑时复用已发布文件。主分支如已有更新，旧任务不会再同步官网。
3. 匿名下载并核对文件后，把测试过的静态文件同步到 `gh-pages`，请求 Pages 构建并核对线上首页。官网和帮助页指向同一版本。安装包留在 Releases，网站不展示文件摘要。

本地预览下载入口时，把 `VITE_WORKBOT_WINDOWS_REVISION` 设为已发布版本对应的 40 位小写提交号，再运行 `npm run build:pages` 和 `npm run test:pages`。未设置时保留在线体验与入门指南。可对照[公开首页](docs/windows-download.png)和[更新日志](docs/changelog.png)检查移动端布局。

若发布成功但官网同步失败，请重跑失败的任务。需要回滚下载入口时，在 `gh-pages` 上用 `git revert` 撤销对应发布提交并推送，确认官网恢复旧版下载后再处理有问题的 Release。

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

## 桌面端邮箱登录

- 本机联调时先启动上面的 Node 服务，再启动桌面开发版。默认账号服务为 `http://127.0.0.1:4310`。邮箱注册和登录与本站共用账号，桌面与浏览器分别建立会话，退出互不影响。
- 公开发行前，在自己控制的域名部署本项目的账号服务，配置受信任的 HTTPS 证书和对应的 `WORKBOT_ORIGIN`。在仓库 Settings → Secrets and variables → Actions → Variables 创建 `WORKBOT_PUBLIC_ACCOUNT_ORIGIN`，填写同一个 HTTPS 源地址。仅填写协议、域名和可选端口，不能带路径、密钥或参数。GitHub Pages、PR 链接、内网 IP 和模型网关均不能作为公开账号服务。
- 在 Actions 中选择 **WorkBot web and Windows release**，针对 `main` 运行。发布预检会匿名读取 `/api/state`，向 `/api/login`、`/api/register` 和 `/api/logout` 发送空 JSON，确认无效表单被拒绝且能清除会话。预检不创建用户，会占用两次认证限流额度。运行拉取请求检查时只用模拟数据验证预检逻辑。
- 公开版在构建时把账号地址写入 Electron 主进程。用户安装后可在客户端用邮箱登录或注册，无需设置环境变量。修改仓库变量不会改变已下载的程序。已有发布文件的提交重跑时会复用原文件，变更地址需从新提交发布并重新安装。
- 没有内置地址的私有安装版可在启动前设置 `WORKBOT_ACCOUNT_ORIGIN`。本地调试可指定带端口的 `http://127.0.0.1` 地址。未配置时显示提示，不收集邮箱密码。管理员完成配置后需重启客户端。
- 客户端将会话交给系统加密后保存，重启时向同一服务核验。未启用安全存储时不能登录。密码、会话和账号数据不得写入部署脚本或提交到仓库。
- 个人版统一在 WorkBot 主窗口用邮箱登录和注册。侧栏、反馈和桌面助手等入口都请求同一个登录面板。服务异常时可重试，不会打开第三方授权页。个人版也不再用旧浏览器令牌恢复登录或接收登录回调。企业托管版按企业配置登录。
- 原有账号和 WorkBot 邮箱账号是独立身份，原有订阅不会自动转入。没有 WorkBot 账号的用户需注册。若运营方启用了[桌面端共享 DeepSeek](#桌面端共享-deepseek)，支持该功能的客户端登录后即可使用，无需个人模型密钥。未启用时仍可自行配置模型。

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

## 桌面端共享 DeepSeek

WorkBot 邮箱用户登录后，桌面主进程会向账号服务请求 `GET /api/state`。仅当会话有效且服务端已配置共享中继时，响应才包含 `sharedDeepseek: true`。客户端据此提供 `deepseek-v4.1-flash`，保留已有的个人模型选择。退出后共享模型不可用。企业托管版继续按企业配置运行。

账号服务与共享中继必须使用**同一个 HTTPS 源**，即协议、域名和端口一致。客户端固定请求该源的 `POST /api/workbot/v1/chat/completions`，不接受服务端另行指定的模型地址。仅用 HTTP 回环地址联调时可验证邮箱登录，无法验证桌面共享模型。GitHub Pages 只能托管静态页面。

| 客户端 | 中继如何验证身份 |
|---|---|
| WorkBot 邮箱登录 | 主进程单独发送 `X-WorkBot-Session`，值为当前会话的 43 字符随机串。中继每次从本站会话表核验所属用户和有效期，无需联系原有登录服务 |
| 兼容旧版个人登录 | 旧客户端发送 `Authorization: Bearer …`，中继通过原有正式登录服务核验个人身份。旧版构建参数 `WORKBOT_SHARED_API_ORIGIN` 只用于这条路径，邮箱登录无需设置该参数 |

中继只接受一种身份凭据。缺少凭据、重复请求头、两种凭据同时出现或会话失效时返回 401。浏览器 Cookie 不能授权模型请求。上游模型供应商只收到模型请求和运营方配置的模型密钥，不会收到上述身份凭据。桌面共享调用不扣网页任务积分，启用前应设置独立预算并向用户说明请求内容的去向。

### 服务端读取已有配置

在已经配置好 DeepSeek 的 Windows 电脑上，以配置该模型的 Windows 用户运行服务。从仓库根目录执行以下命令。示例域名仅作占位，发布前请换成你管理的 WorkBot 服务域名。

```powershell
cd apps/web
npm ci
npm run build
$env:WORKBOT_ORIGIN = "https://workbot.example.com"
$env:WORKBOT_SHARED_DEEPSEEK_SOURCE = "desktop"
npm start
```

服务启动时以只读方式打开 `%APPDATA%\LobsterAI\lobsterai.sqlite`，只取已启用的 DeepSeek 配置中的 `baseUrl` 和 `apiKey`。服务不会上传数据库。若更换密钥，重启服务即可，新旧客户端都无需重新安装。清除 `WORKBOT_SHARED_DEEPSEEK_SOURCE` 后重启可关闭接口。

如单独部署到服务器，将来源设为 `environment`，并通过服务端密钥管理配置 `WORKBOT_SHARED_DEEPSEEK_BASE_URL` 和 `WORKBOT_SHARED_DEEPSEEK_KEY`。不要把密钥放进 Git、前端变量或安装包。桌面共享配置与网页任务的 `WORKBOT_MODEL_*` 配置互相独立。

默认要求上游使用 HTTPS。旧网关只提供 HTTP 时，优先通过可信加密隧道接入。仅在确认上游网络可信后，管理员可以在服务进程中设置 `WORKBOT_SHARED_ALLOW_HTTP_UPSTREAM=1`。HTTP 会明文传输模型密钥和请求内容。此开关不影响桌面端到服务端的 HTTPS 要求。

### 发布普通桌面版

1. 先部署包含邮箱会话校验及共享模型发现功能的 Node 服务，设置 `WORKBOT_ORIGIN` 和共享模型来源并重启。保留原有 `WORKBOT_DATA`。按[正式环境的反向代理要求](deploy/README.md#账号服务与桌面共享中继)配置账号及模型路径。
2. 按[桌面端邮箱登录](#桌面端邮箱登录)设置同源的 `WORKBOT_PUBLIC_ACCOUNT_ORIGIN`，发布支持邮箱共享模型的客户端。公开版预检只验证匿名账号接口，无法确认共享模型可用。只更新静态官网或只安装旧版客户端都无法启用这条登录路径。
3. 用测试账号登录，确认模型列表中有共享 DeepSeek，实际发送一条短消息并检查流式回复、工具调用和退出登录。若仍提示配置模型，先查登录后的 `/api/state` 是否有 `sharedDeepseek: true`，再查中继路径是否返回 404 或 401。检查时只需记录状态码及字段是否存在，不要复制请求头或会话内容。
4. 每个服务进程最多同时处理 32 个请求，每分钟最多 300 次。每个账号的多个会话共享并发和速率额度，最多同时 2 个请求、每分钟 30 次，每次最多输出 8192 个 token。多实例部署需在网关另设总额度。

## 接口与验证

公开读取接口有 `GET /api/state`、`GET /api/releases` 和 `GET /api/download/{id}`。账户数据按 HttpOnly 会话 Cookie 识别。管理接口 `GET /api/admin` 必须拥有管理权限。网页写请求只接受同源 POST、JSON 和 `X-WorkBot: 1`。网页接口路径见 contract.ts。桌面共享接口单独验证登录令牌。

```powershell
npm.cmd test
npm.cmd run build
npm.cmd run check:browser
```

浏览器测试使用 Playwright Core。若默认 Chromium 不可用，将 WB_BROWSER 指向本机 Chrome 或 Chromium 可执行文件。测试使用临时数据库和模拟安装包，不影响实际账户。截图输出在 `.local/browser`。
