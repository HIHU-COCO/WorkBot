# Local image and video generation

WorkBot email users ask for an image or a short video in the normal chat
composer. **+ → 图片/视频生成** selects or disables models for each account.
The default models are FLUX.2 Klein 4B for images and Wan 2.1 for short videos.
Ask for a voice-over in chat, for example “生成一段纸船漂在湖上的视频，旁白说‘小船出发了’”,
or ask for a silent clip. The assistant can write a short line for a narrated
explainer. The queue adds a voice track only when the tool supplies a line.
The renderer itself produces pictures. There is no music or sound effects step.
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

1. Install `worker.py`, `workflow.py`, `narration.py` and `model_paths.yaml`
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
   the repository metadata. Use the distilled
   [FLUX.2 Klein 4B](https://huggingface.co/Comfy-Org/Flux-2-Klein-4B/tree/main/split_files)
   weights, Qwen3 encoder and FLUX.2 VAE for images. The four-step workflow
   requires the distilled variant. Use [Wan 2.1](https://huggingface.co/Comfy-Org/Wan_2.1_ComfyUI_repackaged/tree/main/split_files)
   for the other three files.

   ```text
   diffusion_models/flux-2-klein-4b.safetensors
   text_encoders/qwen_3_4b.safetensors
   vae/flux2-vae.safetensors
   diffusion_models/wan2.1_t2v_1.3B_fp16.safetensors
   text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors
   vae/wan_2.1_vae.safetensors
   ```

   Both workflows receive the original prompt, including Chinese. On an
   existing host, stage and verify all three image files before switching
   the queue. Wait for active jobs to finish and restart `workbot-jobs`
   after updating both Python files. Leave the previous weights in place
   until a new image succeeds. To roll back, restore the previous worker
   and workflow together and restart the queue.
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

## Optional video narration

Use a trusted HTTPS speech service supporting `POST /v1/audio/speech` with
MeloTTS (`melo-tts-zh-en`, `melo-zh`, MP3). Pass only the spoken line to this
service. Give the jobs unit access via a systemd drop-in, for example
`/etc/systemd/system/workbot-jobs.service.d/narration.conf`. Replace the
example IP with your service address, and use a root-owned credential file.

```ini
[Service]
Environment=WORKBOT_TTS_ORIGIN=https://192.0.2.1
LoadCredential=tts:/etc/workbot-voice/tts
IPAddressAllow=192.0.2.1/32
```

For a private CA also set `Environment=WORKBOT_TTS_CA=/path/to/ca.crt` in
the drop-in. Drain the queue, reload systemd and restart the jobs unit.
Upgrade the jobs unit and account service before enabling the updated desktop.
Old clients and requests without narration keep silent video and require no
speech credential. A requested narration that cannot be synthesized fails
the job. The worker never substitutes a silent file.

Keep the line short, about 8–12 Chinese characters for a three-second shot
(80 Unicode code points maximum, no control characters). The encoder pads
shorter speech with silence or slows down the frames for longer speech.
It rejects audio over 30 seconds. The spoken line is removed from the queue
when picked up or cancelled. As with the prompt, it may still appear in
the conversation, and the finished MP4 contains the audio.

## Operations and verification

Anonymous list must return 401. Sign in with a test email account and
ask for an image and then a video in the same conversation without opening
the model menu. Confirm the links point to new local files in the workspace.
Check an explicit narration request for an audible AAC track, then request
a silent clip and confirm it contains only H.264 video. Verify that files preview and save from history and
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
