# Fetches 24 sentences of each VCTK speaker for bench/my-voice.ts, about 0.25 GB on disk. Every
# speaker read in the same room into the same microphone, so only the voice tells them apart.
#   uv run --with pyarrow,fsspec,aiohttp,requests,soundfile,scipy python -I bench/my-voice/get-vctk.py <folder>
import collections, io, json, os, sys, threading, urllib.request
from concurrent.futures import ThreadPoolExecutor

import fsspec, numpy as np, pyarrow.parquet as pq, soundfile as sf
from scipy.signal import resample_poly

REPO = "https://huggingface.co/{}datasets/sanchit-gandhi/vctk/{}"
EACH = 24
out = sys.argv[1]
os.makedirs(f"{out}/wav", exist_ok=True)
tree = json.load(urllib.request.urlopen(REPO.format("api/", "tree/main?recursive=true")))
parts = [f["path"] for f in tree if f["path"].endswith(".parquet")]
lock, count, sex = threading.Lock(), collections.Counter(), {}


def fetch(part):
    https = fsspec.filesystem("https", block_size=2**20)
    table = pq.ParquetFile(https.open(REPO.format("", "resolve/main/" + part)))
    for g in range(table.num_row_groups):
        ids = table.read_row_group(g, columns=["speaker_id"]).to_pylist()
        with lock:
            if all(count[r["speaker_id"]] >= EACH for r in ids):
                continue
        for row in table.read_row_group(g).to_pylist():
            who = row["speaker_id"]
            if "mic2" in (row["audio"].get("path") or row["file"]):
                continue
            with lock:
                if count[who] >= EACH:
                    continue
                count[who] += 1
                n = count[who]
            sex[who] = row["gender"]
            x, rate = sf.read(io.BytesIO(row["audio"]["bytes"]), dtype="float32")
            x = np.clip(resample_poly(x, 16000, rate), -1, 1)
            sf.write(f"{out}/wav/{who}-{n:02d}.wav", x, 16000, subtype="PCM_16")


with ThreadPoolExecutor(14) as pool:
    list(pool.map(fetch, parts))
json.dump(sex, open(f"{out}/speakers.json", "w"))
print(f"{len(sex)} speakers, {sum(count.values())} sentences")
