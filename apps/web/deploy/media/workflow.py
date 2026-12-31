"""Fixed local inference graphs. Never accept node types, paths or graphs from clients."""
import secrets
from pathlib import Path

IMAGE = "sd_xl_base_1.0.safetensors"
VIDEO = "wan2.1_t2v_1.3B_fp16.safetensors"
ENCODER = "umt5_xxl_fp8_e4m3fn_scaled.safetensors"
VAE = "wan_2.1_vae.safetensors"
IMAGE_SIZES = {"square": (1024, 1024), "landscape": (1152, 768), "portrait": (768, 1152)}
VIDEO_SIZES = {"landscape": (640, 368), "portrait": (368, 640)}
VIDEO_FRAMES = 49
FPS = 16


def node(name, **inputs):
    return {"class_type": name, "inputs": inputs}


def graph(job, prompt):
    video = job["kind"] == "video"
    w, h = (VIDEO_SIZES if video else IMAGE_SIZES)[job["ratio"]]
    if video:
        result = {
            "1": node("UNETLoader", unet_name=VIDEO, weight_dtype="default"),
            "2": node("CLIPLoader", clip_name=ENCODER, type="wan", device="default"),
            "3": node("VAELoader", vae_name=VAE),
            "4": node("EmptyHunyuanLatentVideo", width=w, height=h, length=VIDEO_FRAMES, batch_size=1),
            "5": node("ModelSamplingSD3", model=["1", 0], shift=5.0),
        }
        model, clip, vae = ["5", 0], ["2", 0], ["3", 0]
    else:
        result = {
            "1": node("CheckpointLoaderSimple", ckpt_name=IMAGE),
            "4": node("EmptyLatentImage", width=w, height=h, batch_size=1),
        }
        model, clip, vae = ["1", 0], ["1", 1], ["1", 2]
    negative = "blur, distorted, watermark, low quality, duplicate, deformed, bad anatomy"
    result.update({
        "6": node("CLIPTextEncode", clip=clip, text=prompt),
        "7": node("CLIPTextEncode", clip=clip, text=negative),
        "8": node("KSampler", model=model, positive=["6", 0], negative=["7", 0], latent_image=["4", 0],
                  steps=22 if video else 24, cfg=5.0 if video else 6.5, seed=secrets.randbits(48),
                  sampler_name="uni_pc" if video else "dpmpp_2m",
                  scheduler="simple" if video else "karras", denoise=1.0),
        "9": node("VAEDecodeTiled", samples=["8", 0], vae=vae, tile_size=512,
                  overlap=64, temporal_size=16, temporal_overlap=4) if video
             else node("VAEDecode", samples=["8", 0], vae=vae),
        "10": node("SaveImage", images=["9", 0], filename_prefix="wb_" + job["id"]),
    })
    return result


def available(model_root: Path):
    image = (model_root / "checkpoints" / IMAGE).is_file() and all(
        (model_root / "translate" / name).is_file()
        for name in ("config.json", "vocab.json", "source.spm", "encoder_model_quantized.onnx",
                     "decoder_model_quantized.onnx")
    )
    video = all((model_root / area / name).is_file() for area, name in [
        ("diffusion_models", VIDEO), ("text_encoders", ENCODER), ("vae", VAE),
    ])
    return image, video
