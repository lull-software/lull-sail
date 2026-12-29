# Writes a trained model as the two files Sail loads: weights in 8 bits, each row with its own
# scale, in the order intent.c reads them, and the vocabulary.
#   python pack.py <model folder> <out folder>
import json, os, sys
import numpy as np
from transformers import AutoModelForSequenceClassification, AutoTokenizer

MAX, LABELS = 40, 11  # as in intent.c

src, out = sys.argv[1:]
state = AutoModelForSequenceClassification.from_pretrained(src, num_labels=LABELS).float().state_dict()
parts = []


def floats(a):
    parts.append(a.astype("<f4").tobytes())


def rows(name):
    a = state[name].numpy()
    scale = np.abs(a).max(1) / 127 + 1e-12
    floats(scale)
    parts.append(np.round(a / scale[:, None]).astype(np.int8).tobytes())


def linear(name):
    rows(f"{name}.weight")
    floats(state[f"{name}.bias"].numpy())


def norm(name):
    floats(state[f"{name}.weight"].numpy())
    floats(state[f"{name}.bias"].numpy())


e = "bert.embeddings"
rows(f"{e}.word_embeddings.weight")
# One text at a time, so the first token type is part of every position.
floats((state[f"{e}.position_embeddings.weight"][:MAX] + state[f"{e}.token_type_embeddings.weight"][0]).numpy())
norm(f"{e}.LayerNorm")
layer = 0
while f"bert.encoder.layer.{layer}.output.dense.weight" in state:
    l = f"bert.encoder.layer.{layer}"
    for name in ("query", "key", "value"):
        linear(f"{l}.attention.self.{name}")
    linear(f"{l}.attention.output.dense")
    norm(f"{l}.attention.output.LayerNorm")
    linear(f"{l}.intermediate.dense")
    linear(f"{l}.output.dense")
    norm(f"{l}.output.LayerNorm")
    layer += 1
linear("bert.pooler.dense")
linear("classifier")
# How a cosine becomes the chance that two sentences mean the same. A model that never learned it,
# such as all-MiniLM-L6-v2 as a baseline, gets some line that rises.
line = [20, -12]
if os.path.exists(f"{src}/line.json"):
    with open(f"{src}/line.json") as f:
        line = json.load(f)
floats(np.array(line))

os.makedirs(out, exist_ok=True)
with open(os.path.join(out, "weights.bin"), "wb") as f:
    f.write(b"".join(parts))
vocab = AutoTokenizer.from_pretrained(src).get_vocab()
with open(os.path.join(out, "vocab.txt"), "w") as f:
    f.write("\n".join(sorted(vocab, key=vocab.get)) + "\n")
