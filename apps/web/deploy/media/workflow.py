"""Fixed local inference graphs. Never accept node types, paths or graphs from clients."""
import secrets
from pathlib import Path

IMAGE = "flux-2-klein-4b.safetensors"
IMAGE_ENCODER = "qwen_3_4b.safetensors"
IMAGE_VAE = "flux2-vae.safetensors"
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
    if not video:
        # Distilled Klein uses four Euler steps and no classifier-free guidance.
        return {
            "1": node("UNETLoader", unet_name=IMAGE, weight_dtype="default"),
            "2": node("CLIPLoader", clip_name=IMAGE_ENCODER, type="flux2", device="default"),
            "3": node("VAELoader", vae_name=IMAGE_VAE),
            "4": node("EmptyFlux2LatentImage", width=w, height=h, batch_size=1),
            "5": node("CLIPTextEncode", clip=["2", 0], text=prompt),
            "6": node("BasicGuider", model=["1", 0], conditioning=["5", 0]),
            "7": node("Flux2Scheduler", steps=4, width=w, height=h),
            "8": node("KSamplerSelect", sampler_name="euler"),
            "9": node("RandomNoise", noise_seed=secrets.randbits(48)),
            "10": node("SamplerCustomAdvanced", noise=["9", 0], guider=["6", 0], sampler=["8", 0],
                       sigmas=["7", 0], latent_image=["4", 0]),
            "11": node("VAEDecode", samples=["10", 0], vae=["3", 0]),
            "12": node("SaveImage", images=["11", 0], filename_prefix="wb_" + job["id"]),
        }

    negative = "blur, distorted, watermark, low quality, duplicate, deformed, bad anatomy"
    return {
        "1": node("UNETLoader", unet_name=VIDEO, weight_dtype="default"),
        "2": node("CLIPLoader", clip_name=ENCODER, type="wan", device="default"),
        "3": node("VAELoader", vae_name=VAE),
        "4": node("EmptyHunyuanLatentVideo", width=w, height=h, length=VIDEO_FRAMES, batch_size=1),
        "5": node("ModelSamplingSD3", model=["1", 0], shift=5.0),
        "6": node("CLIPTextEncode", clip=["2", 0], text=prompt),
        "7": node("CLIPTextEncode", clip=["2", 0], text=negative),
        "8": node("KSampler", model=["5", 0], positive=["6", 0], negative=["7", 0], latent_image=["4", 0],
                  steps=22, cfg=5.0, seed=secrets.randbits(48),
                  sampler_name="uni_pc", scheduler="simple", denoise=1.0),
        "9": node("VAEDecodeTiled", samples=["8", 0], vae=["3", 0], tile_size=512,
                  overlap=64, temporal_size=16, temporal_overlap=4),
        "10": node("SaveImage", images=["9", 0], filename_prefix="wb_" + job["id"]),
    }


def available(model_root: Path):
    image = all((model_root / area / name).is_file() for area, name in [
        ("diffusion_models", IMAGE), ("text_encoders", IMAGE_ENCODER), ("vae", IMAGE_VAE),
    ])
    video = all((model_root / area / name).is_file() for area, name in [
        ("diffusion_models", VIDEO), ("text_encoders", ENCODER), ("vae", VAE),
    ])
    return image, video
