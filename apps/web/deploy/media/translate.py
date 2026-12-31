"""Offline Chinese -> English for the SDXL text encoder. No calls to a chat gateway."""
import json
import re
from functools import lru_cache

import numpy as np
import onnxruntime as ort
import sentencepiece as spm


@lru_cache(maxsize=1)
def _engine(root):
    config = json.loads((root / "config.json").read_text())
    vocab = json.loads((root / "vocab.json").read_text())
    words = {index: word for word, index in vocab.items()}
    tokenizer = spm.SentencePieceProcessor(model_file=str(root / "source.spm"))
    options = ort.SessionOptions()
    options.intra_op_num_threads = 3
    options.inter_op_num_threads = 1

    def load(name):
        return ort.InferenceSession(str(root / (name + "_model_quantized.onnx")),
                                    options, providers=["CPUExecutionProvider"])

    return config, vocab, words, tokenizer, load("encoder"), load("decoder")


def for_image(text, root):
    if not re.search(r"[\u3400-\u9fff]", text):
        return text
    config, vocab, words, tokenizer, enc, dec = _engine(root)
    pieces = tokenizer.encode(text, out_type=str)[:480]
    eos = config["eos_token_id"]
    ids = np.array([[vocab.get(piece, vocab["<unk>"]) for piece in pieces] + [eos]], dtype=np.int64)
    mask = np.ones_like(ids)
    state = enc.run(["last_hidden_state"], {"input_ids": ids, "attention_mask": mask})[0]
    tokens = [config["decoder_start_token_id"]]
    for _ in range(min(112, len(pieces) * 3 + 12)):
        logits = dec.run(["logits"], {"encoder_attention_mask": mask, "encoder_hidden_states": state,
                                      "input_ids": np.array([tokens], dtype=np.int64)})[0]
        next_id = int(logits[0, -1].argmax())
        if next_id == eos or next_id == tokens[0]:
            break
        tokens.append(next_id)
    return "".join(words.get(t, "") for t in tokens[1:]).replace("▁", " ").strip() or text
