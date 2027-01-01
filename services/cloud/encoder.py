# SPDX-FileCopyrightText: 2026 Issa Hareb <https:#issahareb.me>
# SPDX-License-Identifier: AGPL-3.0-only

"""Local paraphrase-multilingual-MiniLM-L12-v2. One bounded batch per line, no persistence."""
import json
import sys
from pathlib import Path

import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

root = Path(__file__).parent
tokenizer = Tokenizer.from_file(str(root / "tokenizer.json"))
tokenizer.enable_truncation(max_length=128)
tokenizer.enable_padding(pad_id=tokenizer.token_to_id("<pad>") or 0)
options = ort.SessionOptions()
options.intra_op_num_threads = 1
options.inter_op_num_threads = 1
options.enable_cpu_mem_arena = False
model = ort.InferenceSession(str(root / "model.onnx"), sess_options=options,
                             providers=["CPUExecutionProvider"])


def encode(texts):
    rows = tokenizer.encode_batch(texts)
    mask = np.array([row.attention_mask for row in rows], dtype=np.int64)
    data = {"input_ids": np.array([row.ids for row in rows], dtype=np.int64),
            "attention_mask": mask, "token_type_ids": np.zeros_like(mask)}
    states = model.run(None, {item.name: data[item.name] for item in model.get_inputs()})[0]
    # Signs of mean-pooled coordinates. Dividing by positive length/norm leaves signs unchanged.
    vectors = (states * mask[:, :, None]).sum(axis=1)
    if vectors.shape != (len(rows), 384) or not np.isfinite(vectors).all():
        raise ValueError("invalid output")
    return ["".join("1" if x else "0" for x in vector) for vector in vectors >= 0]


for line in sys.stdin:
    batch = json.loads(line)
    print(json.dumps(encode(batch)), flush=True)
    del line, batch
