# Trains the intent model on a GPU, from data.py's train.json.
#   python train.py <folder of train.json> <name> [--base <model>] [--rate 1.5e-4] [--epochs 2]
#     [--teachers <name>,<name> --tatoeba <folder>] [--pairs <pairs.json>]
# With teachers, models trained before in the same folder, it learns their answers instead of the
# labels, also on plain Tatoeba sentences nobody labelled. With pairs.py's pairs, the mean of its
# last layer also learns to be close for two sentences that ask for the same thing, and far for any
# other two. Then `pack.py` makes Sail's files.
import argparse, json, random, re, time, unicodedata

import torch
import torch.nn.functional as F
from transformers import AutoModel, AutoModelForSequenceClassification, AutoTokenizer

# As INTENTS in src/core/intent.ts.
LABELS = (
    "other claude volume_up volume_down volume_set pause resume next previous song open_app "
    "time weather tasks email calendar timer"
).split()
# There are plenty of sentences for these, so they need no help to be seen.
PLENTY = {"other", "claude", "sail", "time", "weather", "tasks", "email", "calendar"}
BATCH, MAX = 128, 40

args = argparse.ArgumentParser()
args.add_argument("folder")
args.add_argument("name")
args.add_argument("--base", default="sentence-transformers/all-MiniLM-L6-v2")
args.add_argument("--rate", type=float, default=1.5e-4)
args.add_argument("--epochs", type=int, default=2)
args.add_argument("--teachers", default="")
args.add_argument("--tatoeba")
args.add_argument("--pairs")
args = args.parse_args()
random.seed(7)
torch.manual_seed(7)
torch.set_num_threads(4)

with open(f"{args.folder}/train.json") as f:
    data = json.load(f)
teachers = [t for t in args.teachers.split(",") if t]


def often(d):
    """The rare labels and the sentences written for Sail come by more often."""
    if d["y"] not in PLENTY:
        return 6
    return 4 if d["s"] in ("hard", "orders", "near", "cut", "asks") else 1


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


def padded(batch):
    n = -(-max(map(len, batch)) // 8) * 8
    ids = torch.tensor([b + [0] * (n - len(b)) for b in batch]).cuda()
    return ids, torch.tensor([[1] * len(b) + [0] * (n - len(b)) for b in batch]).cuda()


def scores(model, batch):
    ids, mask = padded(batch)
    with torch.autocast("cuda", dtype=torch.bfloat16):
        return model(input_ids=ids, attention_mask=mask).logits.float()


def vectors(encoder, batch):
    ids, mask = padded(batch)
    with torch.autocast("cuda", dtype=torch.bfloat16):
        last = encoder(input_ids=ids, attention_mask=mask).last_hidden_state.float()
    mask = mask[..., None]
    return F.normalize((last * mask).sum(1) / mask.sum(1), dim=-1)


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
# The chance that two sentences mean the same is sigmoid(line[0] * cosine + line[1]).
line = torch.nn.Parameter(torch.tensor([20.0, -12.0], device="cuda"))

SETS, TALK = 48, 96  # in one step
BEFORE = "okay,hey,please,can you,um,right,so,sail,hey sail,well,now,could you,alright".split(",")
AFTER = "please,now,for me,then,sail,thanks,okay,right now".split(",")
if args.pairs:
    with open(args.pairs) as f:
        sets = json.load(f)
    small = [s for s in sets if s["s"] != "tapaco"]
    tapaco = [s for s in sets if s["s"] == "tapaco"]
    # Written by hand counts most: it holds the free wording.
    small_weight = [{"written": 6, "clinc": 3, "parts": 1}[s["s"]] for s in small]
    talk = [d["t"] for d in data if d["y"] == "other" and d["s"] != "foreign"]
    # Two sets may happen to mean the same. The model as it was before tells which look like it.
    plain = AutoModel.from_pretrained("sentence-transformers/all-MiniLM-L6-v2").cuda().eval()
    # What people say to each other that comes near a command, but not so near that it could be one.
    with torch.inference_mode():
        said = tokenizer(talk, truncation=True, max_length=MAX)["input_ids"]
        order = sorted(range(len(talk)), key=lambda i: len(said[i]))
        talked = torch.empty(len(talk), 384, device="cuda")
        for a in range(0, len(talk), 2048):
            talked[order[a : a + 2048]] = vectors(plain, [said[i] for i in order[a : a + 2048]])
        for s in small:
            meant = vectors(plain, tokenizer(s["same"], truncation=True, max_length=MAX)["input_ids"])
            close = (meant @ talked.T).amax(0)
            s["talk"] = [talk[i] for i in close.masked_fill(close > 0.7, 0).topk(60).indices.tolist()]
        del talked


def around(t):
    """What people say around a request changes nothing, on either side."""
    if random.random() < 0.2:
        t = f"{random.choice(BEFORE)} {t}"
    if random.random() < 0.15:
        t = f"{t} {random.choice(AFTER)}"
    if random.random() < 0.1:
        t = re.sub(r"\b(the|my|a) ", "", t, count=1)
    return t


def pairs_loss():
    # The heavier sets come first more often, and none comes twice in a step.
    drawn = sorted(range(len(small)), key=lambda i: random.random() ** (1 / small_weight[i]), reverse=True)
    chosen = [small[i] for i in drawn[: SETS * 2 // 3]] + random.sample(tapaco, SETS // 3)
    texts, of, right = [], [], []  # the sentence, its set, and whether it is in "same"
    for n, s in enumerate(chosen):
        same = random.sample(s["same"], min(4, len(s["same"])))
        other = random.sample(s["not"], min(5, len(s["not"]))) + random.sample(s.get("talk", []), 2 if "talk" in s else 0)
        texts += [around(t) for t in same + other]
        of += [n] * len(same + other)
        right += [True] * len(same) + [False] * len(other)
    texts += random.sample(talk, TALK)
    of += [-1] * TALK
    right += [False] * TALK
    ids = tokenizer(texts, truncation=True, max_length=MAX)["input_ids"]
    of, right = torch.tensor(of).cuda(), torch.tensor(right).cuda()
    v = vectors(model.bert, ids)
    with torch.inference_mode():
        before = vectors(plain, ids)
        before = before[right] @ before.T
    logit = line[0] * (v[right] @ v.T) + line[1]
    mine = of[right][:, None] == of[None]
    self = torch.eye(len(of), device="cuda", dtype=torch.bool)[right]
    yes, near = mine & right[None] & ~self, mine & ~right[None]
    far = ~mine & (before < 0.8)
    hardest = logit.masked_fill(~far, -1e4).topk(8, dim=1).values
    return (
        F.softplus(-logit[yes]).mean()
        + 2 * F.softplus(logit[near]).mean()
        + 2 * F.softplus(hardest).mean()
    )


steps = args.epochs * (len(items) // BATCH + 1)
optimizer = torch.optim.AdamW(
    [{"params": model.parameters()}, {"params": [line], "lr": args.rate * 20, "weight_decay": 0}],
    lr=args.rate, weight_decay=0.01,
)
schedule = torch.optim.lr_scheduler.LambdaLR(optimizer, lambda s: min(1, (s + 1) / 300) * max(0, 1 - s / steps))
start, step, pair = time.time(), 0, 0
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
        if args.pairs and step % 4 == 0:
            loss_of_pairs = pairs_loss()
            loss_of_pairs.backward()
            pair = round(loss_of_pairs.item(), 4)
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1)
        optimizer.step()
        schedule.step()
        optimizer.zero_grad()
        step += 1
        if step % 1000 == 0:
            print(step, "of", steps, round(loss.item(), 4), pair, round(time.time() - start), "s", flush=True)
model.eval().save_pretrained(f"{args.folder}/{args.name}")
tokenizer.save_pretrained(f"{args.folder}/{args.name}")
if args.pairs:
    with open(f"{args.folder}/{args.name}/line.json", "w") as f:
        json.dump(line.tolist(), f)
print("trained in", round(time.time() - start), "s")
