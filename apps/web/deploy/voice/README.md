# WorkBot 语音中继

中继把录音送到指定的语音识别服务，把朗读文本送到指定的语音合成服务。请在运行 WorkBot 账号服务的同一台 Linux 主机上部署，使用 Node.js 24 和支持 `LoadCredential` 的 systemd。账号校验始终通过本机 `127.0.0.1:14310/api/state`，中继只监听 `127.0.0.1:14312`。

1. 将 `relay.mjs` 放到 `/opt/workbot-voice/`，将 `workbot-voice.service` 放到 `/etc/systemd/system/`。确认 `/usr/bin/node` 是目标版本。
2. 在服务器上创建 `/etc/workbot-voice/`，将两个服务各自的密钥分别写入仅 root 可读的 `asr` 和 `tts` 文件，只写密钥本身。systemd 将按服务隔离这些凭据。不要把密钥、证书或实际配置放进仓库。
3. 在同一目录创建 `relay.env`，用实际的账号域名和可信的 HTTPS 完整接口地址替换以下示例。账号 Host 可包含端口，不能包含协议或路径。上游地址不能含凭据、查询参数或片段，服务不会跟随重定向。

   ```ini
   WORKBOT_VOICE_ACCOUNT_HOST=workbot.example.com
   WORKBOT_VOICE_ASR_URL=https://asr.example.com/api/v1/services/aigc/multimodal-generation/generation
   WORKBOT_VOICE_TTS_URL=https://tts.example.com/v1/audio/speech
   ```

   上游使用私有 CA 时，在 `relay.env` 中设置 `NODE_EXTRA_CA_CERTS`，指向服务可读的 PEM 文件。缺少必要配置或凭据时中继会拒绝启动。

4. 执行 `systemctl daemon-reload` 和 `systemctl enable --now workbot-voice`。把 `workbot-voice.nginx` 中的 location 加入账号域名的 HTTPS server 块，确认其优先于通用 API 路由。执行 `nginx -t`，通过后重载 Nginx。
5. 用空的 POST 请求检查 `/api/workbot/voice/asr`，未登录应返回 HTTP 401。确认中继可用后，在桌面端启动环境设置 `WORKBOT_VOICE_ENABLED=1` 并重启 WorkBot。默认关闭。

在仓库根目录运行 `npm --prefix apps/web ci` 安装依赖。运行 `npm --prefix apps/web test -- deploy/voice/relay.test.mjs` 可单独验证配置、会话校验、录音封装和朗读分段。测试只使用本地模拟服务，也会随 `npm --prefix apps/web test` 一起执行。
