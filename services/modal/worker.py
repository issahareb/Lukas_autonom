# SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only

"""Private Modal Functions. Importing this module neither deploys nor invokes them."""

import asyncio
import json
from pathlib import Path
import sys

from fastapi import Request
from fastapi.responses import JSONResponse
import modal


app = modal.App("lukas-compute")
here = Path(__file__).parent
base = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("ca-certificates", "libgomp1")
    .pip_install("fastapi[standard]==0.116.1")
    .add_local_file(here / "inference.py", "/opt/inference.py", copy=True)
    .env({"OMP_NUM_THREADS": "1", "OPENBLAS_NUM_THREADS": "1",
          "TOKENIZERS_PARALLELISM": "false", "HF_HUB_DISABLE_TELEMETRY": "1"})
)

# The very same encoder, hashes and versions as services/cloud/Dockerfile. Never
# insert a different embedding space into the existing 384-bit index.
source = ("https://huggingface.co/Xenova/paraphrase-multilingual-MiniLM-L12-v2"
          "/resolve/2c4055b12046f11709e9df2c122e59ffbdc2f900")
recall = (
    base.apt_install("curl")
    .pip_install("numpy==1.26.4", "onnxruntime==1.20.1", "tokenizers==0.21.1")
    .add_local_file(here.parent / "cloud/encoder.py", "/opt/recall/encoder.py", copy=True)
    .run_commands(
        f"curl -fsSL {source}/onnx/model_quantized.onnx -o /opt/recall/model.onnx",
        "echo '66fc00f5f29afcaff34092e1bdd20008ca3918265a82fb9695a551e510cc4ebc  /opt/recall/model.onnx' | sha256sum -c -",
        f"curl -fsSL {source}/tokenizer.json -o /opt/recall/tokenizer.json",
        "echo 'b60b6b43406a48bf3638526314f3d232d97058bc93472ff2de930d43686fa441  /opt/recall/tokenizer.json' | sha256sum -c -",
    )
)


def weights(repository: str, revision: str, directory: str = "/opt/model") -> str:
    # Build time only. Exclude Python, pickle and duplicate model formats.
    return (
        'python -c "from huggingface_hub import snapshot_download; '
        f"snapshot_download('{repository}', revision='{revision}', "
        f"local_dir='{directory}', allow_patterns=['*.json','*.txt','model.safetensors'])\""
    )


gpu = base.pip_install("torch==2.8.0", "transformers==4.57.6",
                       "huggingface-hub==0.36.0", "numpy==1.26.4")
offline = {"HF_HUB_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1"}
language = gpu.run_commands(
    weights("Qwen/Qwen2.5-1.5B-Instruct", "989aa7980e4cf806f80c7fef2b1adb7bc71aa306"),
    weights("Qwen/Qwen2.5-0.5B-Instruct", "7ae557604adf67be50417f59c2c2f167def9a775",
            "/opt/comparison"),
).env(offline)
documents = (
    gpu.apt_install("libglib2.0-0")
    .pip_install("torchvision==0.23.0", "opencv-python-headless==4.11.0.86",
                 "easyocr==1.7.2", "pymupdf==1.26.7", "av==16.0.1",
                 "pillow==12.1.1", "numpy==1.26.4")
    .run_commands(
        weights("openai/whisper-small", "973afd24965f72e36ca33b3055d56a652f456b4d"),
        "python -c \"import easyocr; easyocr.Reader(['de','en','tr'], gpu=False, "
        "model_storage_directory='/opt/ocr', verbose=False)\"",
    )
    .env(offline)
)

# Keep resource ceilings in sync with the cloud reservation ledger. Modal proxy
# auth rejects unauthenticated traffic before scheduling a container. No customer
# secrets, volumes, background tasks or access to other Modal resources.
common = dict(region="eu", routing_region="eu-west", retries=0, min_containers=0,
              buffer_containers=0, max_containers=1, scaledown_window=2,
              block_network=True, restrict_modal_access=True)
accelerated = dict(**common, gpu="T4", cpu=(0.5, 2.0), memory=(2048, 8192),
                   startup_timeout=30, timeout=100)


async def execute(request: Request, allowed: set[str], deadline: int) -> JSONResponse:
    # Raw request handling prevents validation errors from echoing user input.
    # Each child dies with its data. Native decoder warnings and tracebacks must
    # never reach the provider's centralized application logs.
    failure = JSONResponse({"error": "unavailable"}, status_code=422)
    if request.headers.get("content-type", "").split(";")[0] != "application/json":
        return failure
    child = None
    try:
        body = bytearray()
        async for part in request.stream():
            if len(body) + len(part) > 1_950_000:
                return failure
            body.extend(part)
        obj = json.loads(body.decode("utf-8"))
        if (not isinstance(obj, dict) or set(obj) != {"operation", "input"}
                or obj["operation"] not in allowed or not isinstance(obj["input"], dict)):
            return failure
        child = await asyncio.create_subprocess_exec(
            sys.executable, "-I", "/opt/inference.py", stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
        )
        output, _ = await asyncio.wait_for(child.communicate(bytes(body)), deadline)
        if child.returncode != 0 or len(output) > 128_000:
            return failure
        return JSONResponse(json.loads(output), headers={"Cache-Control": "no-store"})
    except Exception:
        return failure
    finally:
        if child and child.returncode is None:
            try:
                child.kill()
            except ProcessLookupError:
                pass
            await child.wait()


@app.function(image=language, **accelerated)
@modal.fastapi_endpoint(method="POST", label="lukas-text", requires_proxy_auth=True)
async def text(request: Request):
    return await execute(request, {"background", "benchmark"}, 90)


@app.function(image=documents, **accelerated)
@modal.fastapi_endpoint(method="POST", label="lukas-media", requires_proxy_auth=True)
async def media(request: Request):
    return await execute(request, {"whisper", "ocr"}, 90)


@app.function(image=recall, **common, cpu=(0.25, 1.0), memory=(512, 2048),
              startup_timeout=15, timeout=15)
@modal.fastapi_endpoint(method="POST", label="lukas-embed", requires_proxy_auth=True)
async def embed(request: Request):
    return await execute(request, {"embed"}, 12)
