# Builds the intent model's training set, and the real evenings it is tested on.
#   python -I data.py <download folder> <out folder>
# Writes train.json, [{"t": text, "y": label, "w": weight, "s": source}], and evenings.json. The
# label "sail" means: for Sail, but maybe a quick order, so it only teaches that it is not "other".
# What people say to each other is "other". The exams, the tests in bench/quick and the test part of
# MASSIVE are left out. So is every language but English, except as "other": this model must not
# act on a language it cannot read. A sentence that asks to look something up in a place Sail knows
# has a label of its own, such as "weather". Adding, changing and sending is "claude".
import csv, glob, gzip, json, os, random, re, sys, unicodedata
import xml.etree.ElementTree as ET
from collections import Counter

import pyarrow.parquet as pq

DATA, OUT = sys.argv[1:]
HERE = os.path.dirname(os.path.abspath(__file__))
BENCH = os.path.dirname(HERE)
random.seed(7)


def read(path):
    with open(path, encoding="utf8") as f:
        return json.load(f)


def lines(path):
    with open(path, encoding="utf8") as f:
        return [l.strip() for l in f if l.strip()]


# As modelText in src/core/intent.ts.
def norm(t):
    t = re.sub(r"[\u0300-\u036f]", "", unicodedata.normalize("NFD", t.replace("%", " percent"))).lower()
    return " ".join(re.sub(r"[^a-z0-9' ]+", " ", t).replace("'", "").split())


def unnamed(t):
    return re.sub(r"^(?:hey |ok |okay )?(?:olly|alexa|siri|google|pda)\s+", "", norm(t))


massive = [json.loads(l) for l in lines(glob.glob(f"{DATA}/massive/**/en-US.jsonl", recursive=True)[0])]
dutch = read(f"{BENCH}/corpus-nl.json")
held = {unnamed(x["utt"]) for x in massive if x["partition"] == "test"}
held |= {norm(i["text"]) for f in ("exam", "exam-orders") for i in read(f"{HERE}/sentences/{f}.json")}
held |= {
    norm(t)
    for f in ("alike-exam", "alike-practice")
    for i in read(f"{HERE}/sentences/{f}.json")
    for t in (i["saved"], *i["same"], *i["not"])
}
held |= {norm(i["text"]) for f in ("practice", "first", "second") for i in read(f"{BENCH}/quick/{f}.json")}
held |= {
    norm(i["text"])
    for f in ("asks/practice", "asks/exam", "timers/practice", "timers/exam", "timers/spoken")
    for i in read(f"{BENCH}/{f}.json")
}
held |= {norm(i["text"]) for i in (dutch if isinstance(dutch, list) else dutch["items"])}

rows = {}


def add(text, label, weight, source):
    """The first source of a sentence decides."""
    n = unnamed(text)
    if n and len(n.split()) <= 40 and n not in held:
        rows.setdefault(n, (label, weight, source))


# Written for Sail: orders and what comes close to them.
for i in read(f"{HERE}/sentences/orders.json"):
    add(i["text"], i["do"], 4, "orders")
orders = [(t, y) for t, (y, _, _) in rows.items()]

DEVICES = (
    "heating,oven,fan,lamp,lights,tv,telly,television,radio in the kitchen,brightness,ringer,microphone,mic,bass,"
    "thermostat,font size,screen brightness,phone volume,alarm volume,zoom volume,call volume,treble,keyboard backlight"
).split(",")
RUNNING = (
    "washing machine,dryer,dish washer,robot vacuum,vacuum,timer,recording,screen recording,download,upload,backup,"
    "updates,podcast,audio book,film,movie,episode,stream,meeting recording,video,youtube video,notifications,"
    "my workout,build,lesson,game,subscription,printer"
).split(",")
SKIPPED = (
    "breakfast,the gym,this meeting,that question,the first part,the intro,the ad,this step,that email,"
    "to the last chapter,to the end,ahead ten seconds,thirty seconds,the next two songs,three songs,a few tracks,"
    "to the chorus"
).split(",")
ASIDE = (
    "whats the next song,whats up next,what song comes after this,what was the last song,"
    "what was that song before this one,what song was playing this morning,how loud is it,what is the volume at,"
    "is the music paused,why did the music stop,who wrote this song,what album is this from,whats the next meeting,"
    "whats next on my list,next i need,next question,next week,next slide,previous version,go back to what you said,"
    "go back to the last answer,go back a page,stop,stop talking,stop listening,carry on with the explanation,"
    "continue your story,louder i mean your voice,speak up a bit,talk quieter,talk louder,your voice is too loud,"
    "you are too quiet"
).split(",")
LATER = (
    "in ten minutes,at nine,when im on a call,after this song,if someone calls,when the song ends,tonight,"
    "every evening,for the rest of the week,and open firefox,and tell me the weather,no wait leave it,actually dont"
).split(",")
ORDERS = (
    "turn it up,turn it down,pause it,skip this one,volume to 30,resume the music,play the next one"
).split(",")


def near_misses():
    for d in DEVICES:
        yield from (f"turn up the {d}", f"turn the {d} down", f"{d} up a bit", f"lower the {d}")
        yield from (f"set the {d} to {random.choice([10, 20, 40, 50, 80])}", f"the {d} is too low turn it up")
    for r in RUNNING:
        yield from (f"{v} the {r}" for v in ("pause", "stop", "resume", "continue"))
        yield from (f"start the {r} again", f"go back to the last {r}")
    for s in SKIPPED:
        yield from (f"skip {s}", f"can we skip {s}", f"lets skip {s}")
    yield from ASIDE
    for o in ORDERS:
        yield from (f"{o} {l}" for l in LATER)
        yield from (f"{q} {o}" for q in ("dont", "did you", "why did you", "how do i", "who told you to"))


for t in near_misses():
    add(t, "claude", 2, "near")

# An order cut off in the middle is no order yet.
OPEN_END = set("the a my to of and for with some can could lets".split())
for t, y in orders:
    w = t.split()
    for k in range(1, len(w)):
        if y != "claude" and w[k - 1] in OPEN_END and random.random() < 0.5:
            add(" ".join(w[:k]), "claude", 2, "cut")

BEFORE = "can you,could you,please,uh,um,okay,hey,right,yeah,so,well,oh,and,quickly,would you,just".split(",")
AFTER = "please,for me,thanks,now,will you,would you,for a second,mate,real quick,okay".split(",")
for t, y in orders:
    for _ in range(3):
        v = f"{random.choice(BEFORE)} {t}" if random.random() < 0.6 else t
        add(f"{v} {random.choice(AFTER)}" if random.random() < 0.4 else v, y, 2, "orders-around")

# What to look something up in: the clock, the weather, the to-do list, the mail, the calendar. And
# timers, which the rules in src/core/timers miss when nobody says "timer".
asks = [(i["text"], i["do"]) for i in read(f"{HERE}/sentences/asks.json")]
for t, y in asks:
    add(t, y, 4, "asks")
    if y != "other":
        v = f"{random.choice(BEFORE)} {t}" if random.random() < 0.6 else t
        add(f"{v} {random.choice(AFTER)}", y, 2, "asks")
# Two things at once are neither of them. src/core/orders takes such a sentence apart.
alone = [(norm(t), y) for t, y in asks if y not in ("other", "claude") and len(t.split()) <= 9]
alone += [(t, y) for t, y in orders if y != "claude"]
for _ in range(700):
    (a, one), (b, two) = random.sample(alone, 2)
    if one != two:
        add(f"{a} {random.choice(('and', 'and', 'and then', 'then', 'and also', 'oh and'))} {b}", "claude", 2, "asks")

for t in lines(f"{HERE}/sentences/for-sail.txt"):
    add(t, "sail", 4, "hard")
for t in lines(f"{HERE}/sentences/for-someone-else.txt"):
    add(t, "other", 4, "hard")

# Said to an assistant.
OTHER_DEVICE = re.compile(
    r"\b(alarm|tv|phone|radio|ringer|speakers?|notification|in|at|when|after|and|podcast|audiobook|mute|not|dont)\b|\d"
)
MAYBE_ORDER = re.compile(r"\b(volume|louder|quieter|song|track|music|open|launch|start|resume|pause|skip)\b")
CHATTER = ("audio_volume_mute", "audio_volume_other")
KINDS = {
    "weather_query": "weather",
    "datetime_query": "time",
    "email_query": "email",
    "calendar_query": "calendar",
}
LISTS = re.compile(r"\b(lists?|to ?dos?|tasks?)\b")


def assistant(text, intent, source):
    n = unnamed(text)
    chatter = intent.startswith("general_") and intent not in ("general_quirky", "general_joke")
    if chatter or intent in CHATTER or n in ("stop", "quiet", "pause", "resume", "next", "skip"):
        return
    if intent in ("audio_volume_up", "audio_volume_down"):
        if not OTHER_DEVICE.search(n):
            add(text, intent.replace("audio_", ""), 1, source)
        return
    if intent in KINDS:
        add(text, KINDS[intent], 1, source)
        return
    if intent == "lists_query":
        add(text, "tasks" if LISTS.search(n) else "sail", 1, source)
        return
    if intent == "alarm_set" and re.search(r"\b(minutes?|hours?|seconds?)\b", n):
        add(text, "sail", 1, source)
        return
    order = "music" in intent or "audio" in intent or MAYBE_ORDER.search(n)
    add(text, "sail" if order else "claude", 1, source)


for x in massive:
    if x["partition"] != "test":
        assistant(x["utt"], x["intent"], "massive")
with open(f"{DATA}/hwu/all.csv", encoding="utf8") as f:
    for x in csv.DictReader(f, delimiter=";"):
        assistant(x["answer_normalised"] or "", f"{x['scenario']}_{x['intent']}", "hwu")
SMALL_TALK = set(
    "yes no maybe thank_you greeting goodbye cancel repeat change_volume change_speed whisper_mode".split()
)
CLINC_KINDS = {
    "weather": "weather",
    "time": "time",
    "date": "time",
    "timer": "timer",
    "todo_list": "tasks",
    "calendar": "calendar",
    "meeting_schedule": "calendar",
}
clinc = read(f"{DATA}/clinc/data_full.json")
for part in ("train", "val", "oos_train", "oos_val"):
    for t, intent in clinc[part]:
        if intent == "what_song":
            add(t, "song", 1, "clinc")
        elif intent == "next_song":
            if not re.search(r"\b(two|three|\d)\b", t):
                add(t, "next", 1, "clinc")
        elif intent in CLINC_KINDS:
            add(t, CLINC_KINDS[intent], 1, "clinc")
        elif intent in ("reminder", "shopping_list", "alarm"):
            add(t, "tasks" if intent != "alarm" and LISTS.search(norm(t)) else "sail", 1, "clinc")
        elif intent not in SMALL_TALK:
            add(t, "sail" if intent == "play_music" or MAYBE_ORDER.search(norm(t)) else "claude", 1, "clinc")
snips = pq.read_table(f"{DATA}/snips/train.parquet").to_pydict()
for t, intent in random.sample(list(zip(snips["text"], snips["category"])), 2500):
    add(t, "weather" if intent == "GetWeather" else "sail", 0.5, "snips")
with gzip.open(f"{DATA}/oasst/ready.jsonl.gz", "rt", encoding="utf8") as f:
    for x in map(json.loads, f):
        t = x["text"]
        if x["role"] == "prompter" and x["lang"] == "en" and "\n" not in t and 2 <= len(t.split()) <= 25:
            add(t, "claude", 1, "oasst")

# Said to each other.
for part in ("valid", "test"):
    table = pq.read_table(f"{DATA}/soda/{part}.parquet", columns=["dialogue"])
    for dialogue in table.column("dialogue").to_pylist()[:16000]:
        for turn in dialogue:
            said = [s for s in re.split(r"(?<=[.!?])\s+", turn) if s]
            while said:
                k = random.choice((1, 1, 2))
                t, said = " ".join(said[:k]), said[k:]
                if random.random() < 0.22 and not re.search(r"siri|alexa|assistant|computer,", t, re.I):
                    add(t, "other", 0.8, "soda")
NITE = "{http://nite.sourceforge.net/}"
for segments in sorted(glob.glob(f"{DATA}/ami/segments/*.xml")):
    words = list(ET.parse(segments.replace("segments", "words")).getroot())
    place = {w.get(NITE + "id"): i for i, w in enumerate(words)}
    for child in (c for segment in ET.parse(segments).getroot() for c in segment):
        ids = re.findall(r"id\(([^)]+)\)", child.get("href"))
        first, last = place.get(ids[0]), place.get(ids[-1])
        if first is None or last is None:
            continue
        said = " ".join(w.text for w in words[first : last + 1] if w.tag == "w" and w.text).split()
        while said:
            k = random.randint(6, 25)
            add(" ".join(said[:k]), "other", 1, "ami")
            said = said[k:]
DUTCH = re.compile(
    r"\b(de|het|een|ik|je|niet|van|dat|wij|zijn|voor|met|naar|jij|en|ook|nog|maar|uw|wat|goeiemorgen|wakker|dag)\b"
)
for t in lines(f"{BENCH}/wakeup/background.txt"):
    add(t, "other", 1.5, "foreign" if DUTCH.search(norm(t)) else "film")


def tatoeba(lang, count):
    return [l.split("\t")[2] for l in random.sample(lines(f"{DATA}/tatoeba/{lang}.tsv"), count)]


TOLD = re.compile(
    r"^(i|he|she|we|they|its|im|hes|shes|theyre|ive|tom|mary|that|this|there|my|his|her|you|our|but|and|so|because|if)\b"
)
for t in [t for t in tatoeba("eng", 60000) if TOLD.match(norm(t))][:15000]:
    add(t, "other", 0.7, "tatoeba")
for lang, count in (("nld", 26000), ("fra", 4000), ("deu", 4000), ("spa", 3000)):
    for t in tatoeba(lang, count):
        add(t, "other", 0.8, "foreign")

os.makedirs(OUT, exist_ok=True)
data = [{"t": t, "y": y, "w": w, "s": s} for t, (y, w, s) in rows.items()]
random.shuffle(data)
with open(f"{OUT}/train.json", "w") as f:
    json.dump(data, f)
print(len(data), Counter(d["y"] for d in data), Counter(d["s"] for d in data))


# Twenty real dinner parties of four friends (CHiME-6): what must not wake Sail. One half sets how
# sure the model must be, the other tests it.
def seconds(clock):
    h, m, s = clock.split(":")
    return int(h) * 3600 + int(m) * 60 + float(s)


TEST = ("S03", "S07", "S13", "S17", "S20", "S24")
evenings = {"tune": {"hours": 0, "lines": []}, "test": {"hours": 0, "lines": []}}
for path in sorted(glob.glob(f"{DATA}/chime6/**/S*.json", recursive=True)):
    said = sorted(read(path), key=lambda x: seconds(x["start_time"]))
    half = evenings["test" if "/train/" not in path or os.path.basename(path)[:3] in TEST else "tune"]
    ends = [seconds(x["end_time"]) for x in said]
    half["hours"] += (max(ends) - seconds(said[0]["start_time"])) / 3600
    last = -99
    for x, end in zip(said, ends):
        t = norm(re.sub(r"\[[^\]]*\]", "", x["words"]))
        if t:
            half["lines"].append({"text": t, "silence": round(seconds(x["start_time"]) - last, 2)})
        last = max(last, end)
with open(f"{OUT}/evenings.json", "w") as f:
    json.dump(evenings, f)
print({k: (round(v["hours"], 1), len(v["lines"])) for k, v in evenings.items()})
