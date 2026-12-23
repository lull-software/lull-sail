# Trains the intent model on a GPU, from data.py's train.json.
#   python train.py <folder of train.json> <name> [--base <model>] [--rate 1.5e-4] [--epochs 2]
#     [--teachers <name>,<name> --tatoeba <folder>]
# With teachers, models trained before in the same folder, it learns their answers instead of the
# labels, also on plain Tatoeba sentences nobody labelled. Then `pack.py` makes Sail's files.
import argparse, json, random, re, time, unicodedata

import torch
import torch.nn.functional as F
from transformers import AutoModelForSequenceClassification, AutoTokenizer

LABELS = "other claude volume_up volume_down volume_set pause resume next previous song open_app".split()
BATCH, MAX = 128, 40

args = argparse.ArgumentParser()
args.add_argument("folder")
args.add_argument("name")
args.add_argument("--base", default="sentence-transformers/all-MiniLM-L6-v2")
args.add_argument("--rate", type=float, default=1.5e-4)
args.add_argument("--epochs", type=int, default=2)
args.add_argument("--teachers", default="")
args.add_argument("--tatoeba")
args = args.parse_args()
random.seed(7)
torch.manual_seed(7)
torch.set_num_threads(4)

with open(f"{args.folder}/train.json") as f:
    data = json.load(f)
teachers = [t for t in args.teachers.split(",") if t]


def often(d):
    """The rare labels and the sentences written for Sail come by more often."""
    if d["y"] not in ("other", "claude", "sail"):
        return 6
    return 4 if d["s"] in ("hard", "orders", "near", "cut") else 1


items = [(d["t"], -1 if d["y"] == "sail" else LABELS.index(d["y"]), min(d["w"], 1)) for d in data for _ in range(often(d))]
if teachers:
    known = {d["t"] for d in data}
    for lang, share in (("eng", 0.2), ("nld", 0.25), ("fra", 0.02), ("deu", 0.02)):
        with open(f"{args.tatoeba}/{lang}.tsv", encoding="utf8") as f:
            for line in f:
                if random.random() < share:
                    t = unicodedata.normalize("NFD", line.rstrip("\n").split("\t")[2].replace("%", " percent"))
                    t = re.sub(r"[^a-z0-9' ]+", " ", re.sub(r"[\u0300-\u036f]", "", t).lower())
                    t = " ".join(t.replace("'", "").split())
                    if t and len(t.split()) <= 25 and t not in known:
                        known.add(t)
                        items.append((t, 0, 1))

tokenizer = AutoTokenizer.from_pretrained(args.base)
texts = list(dict.fromkeys(t for t, _, _ in items))
where = {t: i for i, t in enumerate(texts)}
tokens = tokenizer(texts, truncation=True, max_length=MAX)["input_ids"]
row = [where[t] for t, _, _ in items]
label = torch.tensor([y for _, y, _ in items])
weight = torch.tensor([w for _, _, w in items], dtype=torch.float)


def scores(model, batch):
    n = -(-max(map(len, batch)) // 8) * 8
    ids = torch.tensor([b + [0] * (n - len(b)) for b in batch]).cuda()
    mask = torch.tensor([[1] * len(b) + [0] * (n - len(b)) for b in batch]).cuda()
    with torch.autocast("cuda", dtype=torch.bfloat16):
        return model(input_ids=ids, attention_mask=mask).logits.float()


taught = torch.zeros(len(texts), len(LABELS))
by_length = sorted(range(len(texts)), key=lambda i: len(tokens[i]))
for t in teachers:
    model = AutoModelForSequenceClassification.from_pretrained(f"{args.folder}/{t}").cuda().eval()
    with torch.inference_mode():
        for a in range(0, len(texts), 1024):
            part = by_length[a : a + 1024]
            taught[part] += scores(model, [tokens[i] for i in part]).cpu() / len(teachers)
    del model


def label_loss(out, y):
    log = out.log_softmax(-1)
    known = F.cross_entropy(out, y.clamp(min=0), reduction="none", label_smoothing=0.02)
    # "sail": any label but "other".
    sail = -0.98 * log[:, 1:].logsumexp(-1) - 0.02 * log[:, 0]
    return torch.where(y < 0, sail, known)


def teacher_loss(out, goal):
    return F.kl_div((out / 2).log_softmax(-1), (goal / 2).softmax(-1), reduction="none").sum(-1) * 4


model = AutoModelForSequenceClassification.from_pretrained(args.base, num_labels=len(LABELS)).cuda().train()
steps = args.epochs * (len(items) // BATCH + 1)
optimizer = torch.optim.AdamW(model.parameters(), lr=args.rate, weight_decay=0.01)
schedule = torch.optim.lr_scheduler.LambdaLR(optimizer, lambda s: min(1, (s + 1) / 300) * max(0, 1 - s / steps))
start, step = time.time(), 0
for _ in range(args.epochs):
    order = random.sample(range(len(items)), len(items))
    chunks = [sorted(order[i : i + BATCH * 50], key=lambda k: len(tokens[row[k]])) for i in range(0, len(order), BATCH * 50)]
    batches = [c[i : i + BATCH] for c in chunks for i in range(0, len(c), BATCH)]
    random.shuffle(batches)
    for b in batches:
        out = scores(model, [tokens[row[k]] for k in b])
        loss = teacher_loss(out, taught[[row[k] for k in b]].cuda()) if teachers else label_loss(out, label[b].cuda())
        loss = (loss * weight[b].cuda()).mean()
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1)
        optimizer.step()
        schedule.step()
        optimizer.zero_grad()
        step += 1
        if step % 1000 == 0:
            print(step, "of", steps, round(loss.item(), 4), round(time.time() - start), "s", flush=True)
model.eval().save_pretrained(f"{args.folder}/{args.name}")
tokenizer.save_pretrained(f"{args.folder}/{args.name}")
print("trained in", round(time.time() - start), "s")
