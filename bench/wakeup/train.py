# Trains the classifier behind "wake up, daddy's home" and writes src/core/wakeup-weights.ts.
#   uv run --with scikit-learn --with scipy python -I bench/wakeup/train.py <folder>
# calls.txt and background.txt were made up by Claude. The folder holds two public collections,
# downloaded when missing: everyday sentences from Tatoeba (CC BY 2.0 FR) to train on, and film
# lines from OPUS OpenSubtitles v1 to set the threshold. first.json, second.json and final.json
# are tests that other Claude models wrote. They are never trained on, and final.json was not
# looked at before the classifier was done.
import base64, bz2, io, json, random, re, sys, unicodedata, urllib.request, zipfile
from pathlib import Path

import numpy as np
from scipy.sparse import csr_matrix
from sklearn.linear_model import LogisticRegression

HERE = Path(__file__).parent
OUT = HERE / '../../src/core/wakeup-weights.ts'
BITS = 15
# The threshold lets this share of film lines through.
FALSE_ALARMS = 20 / 10_000
TATOEBA = 'https://downloads.tatoeba.org/exports/per_language/{0}/{0}_sentences.tsv.bz2'
FILMS = 'https://object.pouta.csc.fi/OPUS-OpenSubtitles/v1/moses/en-nl.txt.zip'
# What people say to each other when they meet or pick up the phone.
GREETINGS = 'hi|hey|hello|hello there|hi there|hey there|hallo|hoi|dag|komaan|goeiendag|' \
            'good morning|good evening|good afternoon|goeiemorgen|goeienavond|goedemorgen'


def normalize(text):
    """The same as normalize() in src/core/phrases.ts."""
    t = re.sub(r'[\u0300-\u036f]', '', unicodedata.normalize('NFD', text)).lower()
    return ' '.join(re.sub(r"[^a-z0-9' ]+", ' ', t).replace("'", '').split())


def buckets(n):
    """The same as buckets() in src/core/wakeup.ts."""
    w = n.split(' ')
    marked = ['<', *w, '>']
    found = {f'n{min(len(w), 14)}'}
    for k in (1, 2, 3):
        found |= {'w' + ' '.join(marked[i:i + k]) for i in range(len(marked) - k + 1)}
    for x in w:
        p = f' {x} '
        for k in (3, 4):
            found |= {'c' + p[i:i + k] for i in range(len(p) - k + 1)}
    out = set()
    for f in found:
        h = 2166136261
        for c in f.encode():
            h = ((h ^ c) * 16777619) & 0xFFFFFFFF
        out.add(h % (1 << BITS))
    return out


def matrix(texts):
    rows, cols, vals = [], [], []
    for i, t in enumerate(texts):
        b = buckets(t)
        rows += [i] * len(b)
        cols += b
        vals += [len(b) ** -0.5] * len(b)
    return csr_matrix((vals, (rows, cols)), shape=(len(texts), 1 << BITS))


def fetch(folder, name, url):
    file = folder / name
    if not file.exists():
        urllib.request.urlretrieve(url, file)
    return file


def lines(file):
    return {n for l in file.read_text().splitlines() if (n := normalize(l))}


def main():
    folder = Path(sys.argv[1])
    folder.mkdir(parents=True, exist_ok=True)
    random.seed(7)
    tests = {n: json.loads((HERE / f'{n}.json').read_text()) for n in ('first', 'second', 'final')}
    unseen = {normalize(i['text']) for items in tests.values() for i in items}
    calls = lines(HERE / 'calls.txt') - unseen
    background = (lines(HERE / 'background.txt') | set(GREETINGS.split('|'))) - unseen - calls

    everyday = set()
    for lang, count in (('eng', 30_000), ('nld', 15_000)):
        raw = bz2.decompress(fetch(folder, f'{lang}.bz2', TATOEBA.format(lang)).read_bytes()).decode()
        all_ = sorted({normalize(l.split('\t')[2]) for l in raw.splitlines()} - {''})
        short = [t for t in all_ if len(t.split()) <= 4]
        everyday |= set(random.sample(all_, count)) | set(random.sample(short, count))
    # "I'm home" and "wake up" are in there too.
    cue = re.compile(r'\b(wake|awake|wakker|home|thuis|back|terug|get up|you there|anybody|anyone|iemand)\b')
    everyday = {t for t in everyday if not (cue.search(t) and len(t.split()) <= 6)} - unseen - calls

    films = []
    with zipfile.ZipFile(fetch(folder, 'films.zip', FILMS)) as z:
        for lang in ('en', 'nl'):
            text = io.TextIOWrapper(z.open(f'OpenSubtitles.en-nl.{lang}'), 'utf8', errors='ignore').read()
            said = [normalize(re.sub(r'<[^>]+>', '', l)) for l in text.splitlines()]
            films += random.sample([t for t in said if t and len(t) <= 140], 60_000)

    yes, no = sorted(calls), sorted(background | everyday)
    y = np.r_[np.ones(len(yes)), np.zeros(len(no))]
    model = LogisticRegression(C=20, max_iter=3000)
    model.fit(matrix(yes + no), y, sample_weight=np.where(y == 1, 5, 1))
    weights = model.coef_[0]
    scale = np.abs(weights).max() / 127
    small = np.round(weights / scale).astype(np.int8)
    score = lambda texts: matrix(texts) @ (small * scale) + model.intercept_[0]

    heard = score(films)
    threshold = np.quantile(heard, 1 - FALSE_ALARMS)
    print(f'{len(yes)} calls, {len(no)} other sentences, {int((heard >= threshold).sum())} of {len(films)} film lines let through')
    for name, items in tests.items():
        for route, what in (('ask', 'calls heard'), ('none', 'others let through')):
            texts = [normalize(i['text']) for i in items if i['route'] == route]
            print(f'{name}: {int((score(texts) >= threshold).sum())} of {len(texts)} {what}')

    OUT.write_text(
        '// Made by bench/wakeup/train.py. Trained in part on sentences from Tatoeba (CC BY 2.0 FR).\n'
        f'export const SCALE = {scale:.6g};\n'
        f'export const BIAS = {model.intercept_[0] - threshold:.6g};\n'
        f"export const WEIGHTS =\n\t'{base64.b64encode(small.tobytes()).decode()}';\n"
    )


main()
