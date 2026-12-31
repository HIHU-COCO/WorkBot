# Local image and video generation

WorkBot email users ask for an image or a short video in the normal chat
composer. **+ → 图片/视频生成** selects or disables models for each account.
The default models are SDXL for images and Wan 2.1 for short silent videos.
The desktop saves finished files in the conversation workspace and returns
the local file link to chat. **+ → 生成记录** shows recent jobs and lets
the user cancel, preview or save another copy.

The configured chat provider interprets the message and calls the desktop
tool. The image and video models run on the local GPU host. The main process
authorizes the request using the existing account origin. The web service
authenticates it and proxies only the four job operations. Never expose the
inference API or give clients the worker token. The user does not need a
separate media subscription or model key.

## Single GPU host

Use a dedicated Linux host with an NVIDIA GPU. The smoke test used Python
3.10, a 10 GB RTX 3080 and 64 GB system memory. Reserve space for the models,
two environments, scratch frames and seven days of outputs. Use a private
network and trusted HTTPS on the account service.

1. Install the three Python modules and `model_paths.yaml` from this directory
   under `/opt/workbot-media`. Create two unprivileged system users and groups
   named `workbot-media` and `workbot-jobs`. Set their home directories to
   `/var/lib/workbot-media` (0750) and `/var/lib/workbot-jobs` (0700).
   Make each home owned by its respective user and group. Under the first
   home create `user`, `input`, `scratch` and `frames` owned by the renderer.
   Set `frames` to 2770 so the queue can read and remove its output. Both
   services need read and traverse access to code and their respective venvs.
2. In `/opt/workbot-media`, install [ComfyUI v0.50.0](https://github.com/Comfy-Org/ComfyUI/releases/tag/v0.50.0)
   in `inference/` and create the two environments. These example commands
   target CUDA 12.6. Match PyTorch to the host driver. Use the built-in nodes
   only and do not install custom nodes or a model manager.

   ```sh
   python3 -m venv runtime
   runtime/bin/pip install --index-url https://download.pytorch.org/whl/cu126 torch==2.8.0 torchvision==0.23.0 torchaudio==2.8.0
   runtime/bin/pip install -r inference/requirements.txt 'transformers>=4.57,<5' 'huggingface-hub<1' 'tokenizers==0.22.2'
   python3 -m venv stage/runner-env
   stage/runner-env/bin/pip install -r requirements.txt
   stage/runner-env/bin/python -B -m unittest test_worker
   ```

3. Review the model licenses. Download the files below to `models/`,
   preserving the indicated subdirectories. Check the file digests against
   the repository metadata. Use [SDXL base](https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0)
   for the checkpoint and [Wan 2.1](https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged/tree/main/split_files)
   for the other three files.

   ```text
   checkpoints/sd_xl_base_1.0.safetensors
   diffusion_models/wan2.1_t2v_1.3B_fp16.safetensors
   text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors
   vae/wan_2.1_vae.safetensors
   ```

   Put `config.json`, `source.spm`, `vocab.json` and the two files
   `onnx/{encoder,decoder}_model_quantized.onnx` from
   [opus-mt-zh-en](https://huggingface.co/Xenova/opus-mt-zh-en/tree/39d480d52a9ea3065a1f117adfe4dbc55de10e6f)
   directly in `models/translate/`. SDXL uses this offline translator for
   Chinese descriptions. Use concise prompts as the translator and text
   encoders have finite context. Wan receives the original text.
4. As root create `/etc/workbot-media.env` once, mode 0600. Put
   `WORKBOT_MEDIA_TOKEN=` followed by 32 random bytes in lowercase hex
   on one line. Use the same EnvironmentFile in the WorkBot web unit and
   the queue unit only. Install the two supplied units in
   `/etc/systemd/system/`, reload systemd, enable and start
   `workbot-render` and `workbot-jobs`. Restart the web service after
   deploying its updated server files and setting the variable.
5. Keep ports 14321 and 14322 on loopback. The engine is unauthenticated
   and must run on a host without untrusted local users. At the account
   HTTPS proxy, forward only GET and POST on `/api/workbot/media/jobs`,
   GET on `…/<uuid>/file` and POST on `…/<uuid>/cancel` to the WorkBot
   web service. Preserve `X-WorkBot-Session`, discard cookies and client
   authorization headers. Disable caching, request logging and buffering
   on these paths. No changes to the public static site are required.

## Operations and verification

Anonymous list must return 401. Sign in with a test email account and
ask for an image and then a video in the same conversation without opening
the model menu. Confirm the links point to new local files in the workspace.
Verify that PNG and silent H.264 MP4 files preview and save from history and
another account cannot read the same file. Check that switching models
keeps the draft intact. Run a real render after model or driver changes.
Availability flags check engine reachability and model files only.

One consumer serves at most 12 outstanding jobs with two per user. One
job runs at a time. A cancelled or interrupted job is never replayed.
Queued jobs survive restarts. The list retains up to 12 entries, prioritizing
active work. Prompts and files reside in the queue home. Completed jobs
are removed after seven days from submission, with a five-minute sweep.
Saved desktop files remain with the user. The service rejects new work
below 4 GiB free and limits each result to 24 MiB. Monitor free space
and restrict database and backup access.

To disable this feature, remove the proxy routes and unset the web
service variable, then restart the web service. Drain the queue before
stopping the queue and renderer. Keep its data directory for rollback.
