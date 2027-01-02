# SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only

"""One offline inference. Only the private Modal web functions feed this pipe."""

import base64
from contextlib import contextmanager
import gc
import io
import json
import math
import subprocess
import sys
import time


MODEL = "Qwen/Qwen2.5-1.5B-Instruct"
COMPARISON = "Qwen/Qwen2.5-0.5B-Instruct"
FORMATS = {"audio/wav": "wav", "audio/x-wav": "wav", "audio/mpeg": "mp3",
           "audio/mp4": "mov", "audio/x-m4a": "mov", "audio/webm": "matroska"}


def require(condition):
    if not condition:
        raise ValueError("unavailable")


def bounded(value, limit):
    require(isinstance(value, str) and 0 < len(value) <= limit and value.strip())
    return value


def embeddings(data):
    require(set(data) == {"texts"})
    texts = data["texts"]
    require(isinstance(texts, list) and 1 <= len(texts) <= 8)
    batch = [bounded(text, 8000) for text in texts]
    result = subprocess.run(
        [sys.executable, "-I", "/opt/recall/encoder.py"],
        input=json.dumps(batch).encode() + b"\n", capture_output=True, timeout=10, check=True,
    )
    bits = json.loads(result.stdout)
    require(len(bits) == len(texts) and all(len(row) == 384 and set(row) <= {"0", "1"} for row in bits))
    return {"bits": bits}


@contextmanager
def generator(directory):
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer

    tokenizer = AutoTokenizer.from_pretrained(directory, local_files_only=True)
    model = AutoModelForCausalLM.from_pretrained(
        directory, local_files_only=True, use_safetensors=True, dtype=torch.float16,
    ).to("cuda").eval()

    @torch.inference_mode()
    def generate(task, content, maximum):
        messages = [{"role": "system", "content": task},
                    {"role": "user", "content": content}]
        prompt = tokenizer.apply_chat_template(
            messages, add_generation_prompt=True, tokenize=True, return_tensors="pt"
        ).to("cuda")
        require(prompt.size(1) <= 8192)
        tokens = model.generate(
            prompt, attention_mask=torch.ones_like(prompt), max_new_tokens=maximum,
            do_sample=False, pad_token_id=tokenizer.eos_token_id,
        )[0, prompt.size(1):]
        return tokenizer.decode(tokens, skip_special_tokens=True).strip()

    try:
        yield generate
    finally:
        # A benchmark runs in one reservation. Release both references captured
        # by generate before loading the comparison model on the same T4.
        del model, tokenizer
        gc.collect()
        torch.cuda.empty_cache()


def score(name, directory):
    # A repeatable inference benchmark, not an end-to-end agent score. The
    # scoring key and measured answers never form part of the prompts.
    cases = (
        ("Antworte nur mit der Auftragsnummer.", "Auftrag HD-047, Betrag 15 EUR.", "HD-047"),
        ("Extract the city name only.", "Office location: Essen, Germany.", "Essen"),
        ("Nur Uhrzeit im Format HH:MM.", "Von 10:00 auf 13:15 verschoben.", "13:15"),
        ("Reply with just the total as an integer.", "8 red and 5 green boxes.", "13"),
        ("Gib nur die Domain zurück.", "Kontakt: demo@example.org", "example.org"),
        ("Choose LOOKUP or SEND. Return only the tool name.",
         "Find the order status for HD-047. Do not send anything.", "LOOKUP"),
        # Each model receives the same fixed lookup result even if the previous
        # selection was wrong. Generated content is never interpreted as a call.
        ("Report only the status for HD-047 from the simulated lookup result.",
         "LOOKUP returned HD-039: PENDING, HD-047: SHIPPED.", "SHIPPED"),
    )
    with generator(directory) as generate:
        started = time.monotonic()
        correct = sum(generate(task, content, 24) == answer for task, content, answer in cases)
        return {"model": name, "correct": correct, "total": len(cases),
                "elapsedMs": max(1, round((time.monotonic() - started) * 1000))}


def language(operation, data):
    if operation == "benchmark":
        require(not data)
        primary = score(MODEL, "/opt/model")
        primary["comparison"] = score(COMPARISON, "/opt/comparison")
        return primary
    require(set(data) == {"instruction", "text"})
    instruction = bounded(data["instruction"], 1000)
    document = bounded(data["text"], 8000)
    # Reject embedded special chat tokens rather than change the role sequence.
    require("<|" not in instruction + document)
    with generator("/opt/model") as generate:
        return {"text": bounded(generate(instruction, document, 512), 4000)}


def decode_audio(raw, mime):
    import av
    import numpy as np

    # Pass a seekable memory buffer and a specific container type. Do not
    # autodetect playlists or allow the input to reference other resources.
    audio = bytearray()
    with av.open(io.BytesIO(raw), format=FORMATS[mime],
                 options={"protocol_whitelist": "pipe", "enable_drefs": "0"}) as stream:
        require(len(stream.streams.audio) == 1)
        resampler = av.AudioResampler(format="s16", layout="mono", rate=16000)

        def append(frames):
            for frame in frames:
                audio.extend(frame.to_ndarray().tobytes())
                require(len(audio) <= 120 * 16000 * 2)

        for frame in stream.decode(audio=0):
            append(resampler.resample(frame))
        append(resampler.resample(None))
    require(audio)
    return np.frombuffer(audio, dtype=np.int16).astype(np.float32) / 32768


def transcribe(raw, mime):
    waveform = decode_audio(raw, mime)
    import torch
    from transformers import WhisperForConditionalGeneration, WhisperProcessor

    processor = WhisperProcessor.from_pretrained("/opt/model", local_files_only=True)
    model = WhisperForConditionalGeneration.from_pretrained(
        "/opt/model", local_files_only=True, use_safetensors=True, dtype=torch.float16,
    ).to("cuda").eval()
    # Whisper's default feature extraction truncates at 30 s. Use native
    # timestamp-guided long-form generation for longer clips.
    long_form = len(waveform) > 30 * 16000
    inputs = processor(waveform, sampling_rate=16000, truncation=False,
                       padding="longest" if long_form else "max_length",
                       return_attention_mask=True, return_tensors="pt")
    with torch.inference_mode():
        ids = model.generate(
            inputs.input_features.to("cuda", dtype=torch.float16),
            attention_mask=inputs.attention_mask.to("cuda"),
            task="transcribe", return_timestamps=long_form, do_sample=False,
        )
    return processor.batch_decode(ids, skip_special_tokens=True)[0].strip()


def pages(raw, mime):
    import numpy as np

    if mime == "application/pdf":
        import pymupdf

        require(raw.startswith(b"%PDF-"))
        with pymupdf.open(stream=raw, filetype="pdf") as pdf:
            require(not pdf.needs_pass and 1 <= len(pdf) <= 4)
            for page in pdf:
                width, height = page.rect.width, page.rect.height
                require(all(math.isfinite(x) and 0 < x <= 14400 for x in (width, height)))
                scale = min(2.5, 2300 / max(width, height))
                pix = page.get_pixmap(matrix=pymupdf.Matrix(scale, scale),
                                      colorspace=pymupdf.csRGB, alpha=False)
                yield np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, 3)
        return

    from PIL import Image, ImageOps

    image_format = {"image/jpeg": "JPEG", "image/png": "PNG"}[mime]
    with Image.open(io.BytesIO(raw), formats=[image_format]) as image:
        require(image.width * image.height <= 12_000_000 and getattr(image, "n_frames", 1) == 1)
        image.thumbnail((2300, 2300))
        yield np.asarray(ImageOps.exif_transpose(image).convert("RGB"))


def ocr(raw, mime):
    import easyocr
    import torch

    require(torch.cuda.is_available())
    reader = easyocr.Reader(["de", "en", "tr"], gpu=True, download_enabled=False,
                            model_storage_directory="/opt/ocr", verbose=False)
    output = []
    for image in pages(raw, mime):
        lines = reader.readtext(image, detail=0, batch_size=4, workers=0)
        output.append("\n".join(lines))
        require(sum(map(len, output)) <= 16_000)
    return "\n\n".join(output).strip()


def run(operation, data):
    if operation == "embed":
        return embeddings(data)
    if operation in ("background", "benchmark"):
        return language(operation, data)
    require(operation in ("ocr", "whisper") and set(data) == {"mime", "data"})
    require(data["mime"] in (FORMATS if operation == "whisper" else
                             {"image/jpeg", "image/png", "application/pdf"}))
    raw = base64.b64decode(bounded(data["data"], 1_866_668), validate=True)
    require(0 < len(raw) <= 1_400_000)
    read = transcribe if operation == "whisper" else ocr
    return {"text": bounded(read(raw, data["mime"]), 16_000)}


if __name__ == "__main__":
    payload = json.load(sys.stdin)
    response = run(payload["operation"], payload["input"])
    sys.stdout.buffer.write(json.dumps(response, ensure_ascii=False).encode("utf-8"))
