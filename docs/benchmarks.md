# Benchmarks

Every number here comes from a script in `bench/` that you can run again. They were measured on one machine: a Ryzen 7 5800X (8 cores, 16 threads), 31 GB of memory, a Radeon RX 9070 XT through Vulkan, Arch Linux with Omarchy, and Node 25.9. Desktop apps were open during every run.

The test speech is synthetic: Piper voices reading invented sentences. That keeps real people's voices out of the repository, but synthetic speech is cleaner than a room. Expect more recognition errors, and so more missed requests, with a real microphone.

## Speech to text

`bench/stt/clips.py` speaks 46 phrases (22 background sentences, 20 requests, 4 Dutch) with four English voices and one Dutch voice: 172 clips. `bench/stt/run-stt-suite.sh` runs each engine over every clip, after one clip of warm-up, timing wall time and CPU time per clip and counting word errors. The suite ran the main candidates twice, alternating, and the two rounds agreed within about 2 ms.

| Engine                                          | Runs on | Threads | Wall per clip (median) | CPU per clip (median) | Word errors, English | Word errors, Dutch |
| ----------------------------------------------- | ------- | ------- | ---------------------- | --------------------- | -------------------- | ------------------ |
| Moonshine tiny                                  | CPU     | 1       | 42 ms                  | 42 ms                 | 8.8%                 |                    |
| Moonshine tiny                                  | CPU     | 2       | 31 ms                  | 92 ms                 |                      |                    |
| Moonshine base                                  | CPU     | 1       | 86 ms                  | 85 ms                 | 8.1%                 |                    |
| Whisper tiny.en, sherpa-onnx                    | CPU     | 2       | 148 ms                 | 327 ms                | 8.8%                 |                    |
| Whisper base.en, sherpa-onnx                    | CPU     | 2       | 300 ms                 | 625 ms                | 6.6%                 |                    |
| Whisper tiny.en, whisper.cpp                    | CPU     | 4       | 286 ms                 | about 1150 ms         | 7.6%                 |                    |
| Whisper base.en, whisper.cpp                    | CPU     | 4       | 641 ms                 | 2585 ms               | 6.1%                 |                    |
| Whisper base.en, whisper.cpp, audio context 512 | CPU     | 4       | 208 ms                 | 834 ms                | 6.8%                 |                    |
| Parakeet TDT 0.6B v3                            | CPU     | 2       | 206 ms                 | 464 ms                | 5.2%                 | 6.5%               |
| Parakeet TDT 0.6B v3                            | CPU     | 4       | 135 ms                 | 723 ms                |                      |                    |
| Whisper base.en, whisper.cpp                    | GPU     | 4       | 42 ms                  | 26 ms                 | 6.2%                 |                    |
| Whisper base, whisper.cpp                       | GPU     | 4       | 43 ms                  | 26 ms                 | 5.6%                 | 29%                |
| Whisper small, whisper.cpp                      | GPU     | 4       | 59 ms                  | 39 ms                 | 4.7%                 | 12.9%              |
| Whisper large-v3-turbo q5_0, whisper.cpp        | GPU     | 4       | 103 ms                 | 38 ms                 | 4.7%                 | 6.5%               |

What decided it:

- **Listening: Moonshine tiny on one thread.** It runs on every stretch of speech all day, so CPU per clip is what counts, and it needs no GPU. A second thread saves 11 ms but more than doubles the CPU, because ONNX Runtime's threads spin while they wait. It holds about 105 MB; Parakeet holds about 1 GB.
- **Requests: Whisper large-v3-turbo on the GPU, if whisper.cpp is installed.** It runs once per request, so 103 ms is fine, and it has the fewest errors in both languages. It is off by default because it needs `whisper-server` built for your GPU.

## The gate

`bench/gate.ts` runs the gate over what each speech model wrote for the 256 English clips: 64 sentences in four voices, 38 of them background talk. A false trigger is a background sentence the gate sent on. A miss is a request it dropped.

| Transcripts from | False triggers | Missed requests | Missed with the rules alone | Local model calls | Model time per call (median) |
| ---------------- | -------------- | --------------- | --------------------------- | ----------------- | ---------------------------- |
| Moonshine tiny   | 0 of 152       | 11 of 104       | 13 of 104                   | 21                | 242 ms                       |
| Parakeet v3      | 0 of 152       | 8 of 104        | 8 of 104                    | 19                | 243 ms                       |

One run each, with llama3.2:1b in Ollama on the GPU at temperature 0.

The name "Sail" sounds like "sale", and the speech models mostly write "Sale", or "sell", "cell", "syle" and "sailed". So none of these counts by itself. "Sail" and "sale" count after a greeting ("Hey sale, ..."), and all of them count in front of a word that starts a request ("Sale, how far is ..."). "Sale ends on Friday" and "So, sale prices ..." are dropped. The local model is not asked about these words: it took "Sale ends on Friday" and "Sales were up a lot" for requests in every voice.

8 background sentences with such words were there while the rule was written. 14 sentences came after it, 6 requests and 8 background ones. On those, the rule as it was first let 3 of 32 background clips through, all "Okay, sell it if you want to", and missed 3 of 24 requests on Moonshine and 1 of 24 on Parakeet. 14 Dutch ones gave 3 of 32, all "Oké, sell out noemen ze dat", and 3 of 24. The rule was then changed for "sell", so the table has no false triggers.

About 137 ms of each model call is Ollama's fixed overhead, whatever the prompt.

What this does not show: the corpus is small and was written by the same person who tuned the rules and the prompt, and one extra example in the prompt once cut recall by about 8 points. The numbers are optimistic for a real room.

## On the daemon's own path

`bench/stt/clips.py` puts 0.3 s of silence around each sentence, and the tables above were made that way. The daemon hears less: the voice detector cuts right at the first and last sound. `bench/heard.ts` takes each sentence through the loudness gate, the voice detector, the speech model and the fixed rules, as the daemon does, without the local model. Sail's ten voices say every sentence. `--clips` keeps the clips, so two versions are judged on the same ones.

```sh
node bench/heard.ts --clips clips/en
node bench/heard.ts --corpus bench/corpus-nl.json --clips clips/nl
node bench/heard.ts --engine moonshine-tiny-en --threads 1 --clips clips/en
```

Silence of 0.1 s on both sides of each clip makes Parakeet miss fewer requests, and Moonshine more:

| Speech model, sentences           | Silence | Clips with no words | Requests missed | Background sent on |
| --------------------------------- | ------- | ------------------- | --------------- | ------------------ |
| Parakeet v3, `corpus.json`        | none    | 8 of 680            | 33 of 280       | 0 of 400           |
|                                   | 0.1 s   | 0                   | 18 of 280       | 0 of 400           |
|                                   | 0.2 s   | 0                   | 25 of 280       | 0 of 400           |
|                                   | 0.3 s   | 1                   | 26 of 280       | 0 of 400           |
| Parakeet v3, `corpus-nl.json`     | none    | 3 of 580            | 59 of 260       | 0 of 320           |
|                                   | 0.1 s   | 0                   | 59 of 260       | 0 of 320           |
|                                   | 0.3 s   | 0                   | 54 of 260       | 0 of 320           |
| Moonshine tiny, English sentences | none    | 0 of 640            | 37 of 260       | 0 of 380           |
|                                   | 0.1 s   | 0                   | 50 of 260       | 0 of 380           |
|                                   | 0.3 s   | 0                   | 51 of 260       | 0 of 380           |

One run each. The same clips give the same words every time. 0.1 s was picked on these clips, so both sides ran once more on newly spoken ones: 38 of 280 missed without and 25 with in `corpus.json`, 55 and 49 of 260 in `corpus-nl.json`. The silence is more sound to transcribe. The median per clip went from 151 to 156 ms, and from 141 to 158 ms in Dutch, with desktop apps open.

What this does not show: the voices are synthetic and the room is quiet. Why Parakeet needs the silence is not known, only that its words come back with it.

### The name in the middle of talk

`bench/corpus-talk.json` holds 15 sentences, 7 that call Sail after other talk without a pause and 8 of background talk with "sale", "hey" or a question in them. `node bench/heard.ts --corpus bench/corpus-talk.json` on Parakeet, 10 voices:

|                                   | Requests missed | Background sent on |
| --------------------------------- | --------------- | ------------------ |
| The name counts only at the start | 69 of 70        | 0 of 80            |
| It counts after other talk too    | 5 of 70         | 0 of 80            |

One run each on the same clips. The 5 are Dutch, where Parakeet wrote "hé Sail" as "heestel" or "hey Seleel". It also writes "hezel" or "hecel", and that counts now: on the clips above, 17 of 280 requests are missed in `corpus.json` and 56 of 260 in `corpus-nl.json`. Their 720 background clips are still all dropped. The person who wrote the rule wrote the 15 sentences too, and people who talk at the same time are not in them.

### Waking without the name

`bench/wakeup/` holds three sets of sentences that other Claude models wrote: calls such as "Systems on, I'm at my desk", and talk between people that is close to them, such as "Wake up, sweetie, you'll be late for school". The first two were used while the gate was made. `final.json` was not read before the classifier was done. After that only two spellings of "wakker worden" were added, which did not change its numbers. `node bench/heard.ts --corpus bench/wakeup/final.json [--quiet]` speaks it in ten voices:

| `final.json`                      | Calls heard | Other sentences let through |
| --------------------------------- | ----------- | --------------------------- |
| As text, after a quiet while      | 45 of 60    | 3 of 120                    |
| Parakeet v3, after a quiet while  | 369 of 600  | 24 of 1200                  |
| Moonshine tiny, English, the same | 256 of 400  | 2 of 800                    |
| Parakeet v3, while people talk    | 20 of 600   | 0 of 1200                   |

One run each. While people talk, only sentences such as "wake up, daddy's home" are meant to count, and `final.json` has few. After a quiet while 8 of the 720 background clips of `corpus.json` and `corpus-nl.json` got through, and none while people talk. On 599,758 English and Dutch film lines (OPUS OpenSubtitles v1, as text) the gate let 24 in 10,000 through after a quiet while, and none while people talk.

`uv run --with scikit-learn --with scipy python -I bench/wakeup/train.py <folder>` trains the classifier on 5,721 made-up calls, about 10,000 other made-up sentences and about 87,000 everyday ones from [Tatoeba](https://tatoeba.org) (CC BY 2.0 FR), and prints how it does alone. Two runs gave the same weights. Without Tatoeba it fooled itself: it did as well on the look-alikes, and then fired on 81 of 10,000 English film lines, "Hi." and "Tell me." among them.

What this does not show: Claude wrote the calls and the tests, so they share a style, and nobody has said them in a real room. A household that calls "I'm home!" to each other after a quiet while will get an answer from Sail.

## Without the name

`node bench/intent/score.ts <model folder> <folder of evenings.json>` asks the intent model, in Sail's own engine and with Sail's own limits, about sentences it never trained on:

- `exam.json`: 160 requests and 200 sentences for someone else, written by other Claude models to be hard to tell apart.
- The evenings: what twenty dinner parties of [CHiME-6](https://openslr.org/150/) said in 49.4 hours, typed out by hand, with the silence before each of the 87,613 lines. Nobody there talks to an assistant, so every line that counts as a request is a false start. The limits were chosen on ten of the parties. The other ten were only counted.

| Nobody spoke for | Requests heard | Talk taken for one | False starts, parties used for the limits | False starts, the other parties |
| ---------------- | -------------- | ------------------ | ----------------------------------------- | ------------------------------- |
| 10 s or more     | 154 of 160     | 4 of 200           | 3 in 25.5 hours                           | 1 in 23.9 hours                 |
| 3 to 10 s        | 141 of 160     | 3 of 200           | 6 in 25.5 hours                           | 5 in 23.9 hours                 |

One run of `intent-3`, and the engine gives the same answer every time. `intent-1` heard 152 and 145, took 6 and 2 sentences of talk for a request, and had 18 false starts in all, where `intent-3` has 15. With the limits of the models before it, `intent-3` had 22, so the limit for 3 to 10 seconds went from 0.99 to 0.992. The parties in the third column chose that, after the exam had been scored once with the old limit (147 of 160). A decision takes a median of 3.6 ms on one core of a Ryzen 7 5800X, 99% within 6.3 ms (670 sentences, two runs), as with `intent-1`. The model adds 35 MB to the daemon.

The model was trained in three steps on one Radeon RX 9070-series card, in 17 minutes:

```sh
bench/intent/download.sh <data>
python -I bench/intent/data.py <data> <out>
python -I bench/intent/pairs.py <data> <out>
python bench/intent/train.py <out> big --base BAAI/bge-base-en-v1.5 --rate 4e-5
python bench/intent/train.py <out> small
python bench/intent/train.py <out> final --rate 2e-4 --epochs 3 --teachers big,small --tatoeba <data>/tatoeba \
	--pairs <out>/pairs.json
python bench/intent/pack.py <out>/final <out>/intent-3
```

The pairs are for [your own commands](#your-own-commands). `intent-1` was trained without them.

Two trainings with the same data differed by 7 or 8 of 160 on the requests heard, so a smaller difference than that says nothing.

What this does not show: about a dozen models were scored on the exam while this one and the ones before it were made, so its numbers may flatter a little. The exam and part of the training sentences were both written by Claude, so they share a style. The evenings are text typed by people, not what a speech model writes, and dinner guests do not watch television. Nobody has used it in a real room for a week.

### What a request is about

`intent-3` also says when a request is about the time, the weather, the to-do list, the email, the calendar or a timer, so Sail knows where to look. The same `score.ts`, with `--massive` and `--clinc`, counts how often it is sure enough of the right one (95%, `SURE_REQUEST`):

| Set                                     | Time     | Weather    | Tasks    | Email      | Calendar  | Timer    | Taken for another kind | Other sentences taken for one |
| --------------------------------------- | -------- | ---------- | -------- | ---------- | --------- | -------- | ---------------------- | ----------------------------- |
| `bench/asks/exam.json`, 300, never read | 28 of 35 | 37 of 45   | 21 of 45 | 21 of 35   | 20 of 35  | 32 of 35 | 0                      | 2 of 70                       |
| CLINC150, test part, 4,500              | 59 of 60 | 29 of 30   | 27 of 30 | none       | 57 of 60  | 29 of 30 | 1                      | 44 of 4,290                   |
| MASSIVE, English test part, 2,974       | 79 of 88 | 140 of 156 | 37 of 51 | 106 of 119 | 74 of 126 | none     | 5                      | 20 of 2,434                   |

One run. A request it is not sure of goes to the provider, as all of them did before.

What this does not show: Claude wrote the exam and part of the training sentences, so they share a style. The model trained on the other parts of the two public sets, which makes those easier.

## Your own commands

A phrase the user made up counts without the name when the sentence is exactly that phrase. `node bench/routines.ts <evenings.json>` counts how often that happens by accident, in the 49.4 hours of dinner parties above. It takes every sentence of one half as a phrase and looks for it in the other half. The number is how often one such phrase was said in 100 hours of talk:

| Words in the phrase | At any time | After 3 s of silence |
| ------------------- | ----------- | -------------------- |
| 1                   | 38.4        | 0.558                |
| 2                   | 3.9         | 0.067                |
| 3                   | 0.85        | 0.021                |
| 4                   | 0.20        | 0.004                |
| 5                   | 0.04        | 0                    |

So four words count at any time, three after 3 seconds of silence, and a shorter phrase needs the name. The count is high for a phrase someone thinks up, because the phrases here are things people say at dinner, such as "I don't think so". Of ten phrases a user may pick, with those rules, "here we go" would have started 2 times in the 49.4 hours and the other nine never.

`bench/routines.json` is a session of 11 sentences in synthetic voices: a phrase in one breath, the same phrase with 1.8 s of silence in the middle, a short phrase after the name, and near misses such as "I told him to wake up and let's get to work". In one replay with Moonshine tiny, the three phrases ran their steps and the other sentences did nothing:

```sh
uv run --with piper-tts --with numpy python -I bench/session.py <piper-voices> routines.wav bench/routines.json
```

What this does not show: dinner guests do not work out, and a household has sentences of its own that it says every day. A phrase that the speech model writes down differently than it is saved counts only when the model finds it alike (below).

### In other words

You save "start my workout" and later say "okay, let's do my workout". The model never saw the command, so it says how likely two sentences mean the same (`alike` in `src/engine/intent.ts`). A wrong match starts something nobody asked for, so it counts for more than a miss. `node bench/intent/score.ts <model folder> <folder of evenings.json> --plain <folder> --clinc <data>/clinc/data_full.json` scores it:

- `alike-exam.json`: 60 made-up commands, each with four other ways to say it and five near misses. They were written and committed before the first training. Not one of these sentences is in the training pairs.
- `alike-practice.json`: 40 other commands, made the same way. The limit comes from these and from ten of the dinner parties: the lowest one that lets through at most 4 of the 200 near misses, and one line in ten hours for someone with five commands. For `intent-3` that is 87% (`SAME_COMMAND`).
- The other ten dinner parties, 23.9 hours, against the 60 saved phrases of the exam. The count is for someone with five commands, one phrase each, and with no rule about silence.

Both baselines got their own limit in the same way. One compares words, without fillers such as "please" and "my". The other is all-MiniLM-L6-v2, where the training started, untrained: `python bench/intent/pack.py sentence-transformers/all-MiniLM-L6-v2 <folder>`.

| Judge            | Commands heard | Near misses taken for one | Wrong matches an hour of talk |
| ---------------- | -------------- | ------------------------- | ----------------------------- |
| Matching words   | 10 of 240      | 1 of 300                  | 0.01 (3 lines for 60)         |
| all-MiniLM-L6-v2 | 18 of 240      | 3 of 300                  | 0.00 (0 lines for 60)         |
| `intent-3`       | 148 of 240     | 4 of 300                  | 0.02 (7 lines for 60)         |

No sentence of the exam was taken for one of the other 59 commands. The baselines do so badly because "stop my yoga" shares more with "start my yoga" than "time for yoga" does: a limit that keeps the first out keeps the second out too. With a looser limit the untrained model hears 149 of 240, and takes 65 of the 300 near misses for a command.

The third test holds other people's words. In the test part of CLINC150, thirty people asked for each of 15 things in `alike-clinc.json`, such as flipping a coin. None of the 15 is in the training pairs. Of 2,175 pairs of sentences about the same thing, `intent-3` heard 1,145, matching words 56 and all-MiniLM-L6-v2 98. Of 335,250 pairs about different things it matched 620, matching words 1 and all-MiniLM-L6-v2 1. With the model before this one there were 577, most of them about something close: "my card is damaged" for a lost card, or raising a credit score for asking what it is.

One run each. `intent-3` was trained once. `intent-2`, which was made for this and never released, heard 157 of 240 with 5 near misses. Two trainings with the same data already differed by 7 or 8 of 160 [above](#without-the-name), so this may be chance.

What this does not show: Claude wrote the exam, the practice set and 165 of the training sets, so they share a style and often a pattern, such as "time for ...". The CLINC rows are the ones without that help. Over a third of the exam is still missed. Of the 36 ways to say it that share no word with the phrase, fillers aside, it heard 9. Tatoeba, which teaches the labels, may hold a common exam sentence, but without what it means the same as. The sentences are text, not what a speech model writes. Nobody has used it in a real room.

`node bench/other-words.ts <model folder> <evenings.json>` puts the same exam through all of Sail's rules, after ten quiet seconds, with one phrase saved for each command. A sentence without the name also needs four words, or three after 3 seconds of silence:

| `intent-3` with the rules | Commands started | Near misses that started one |
| ------------------------- | ---------------- | ---------------------------- |
| After "Hey Sail"          | 150 of 240       | 4 of 300                     |
| Without the name          | 112 of 240       | 4 of 300                     |

The words alone started none of either. In the 23.9 hours of dinner parties, no line started one of the 60 commands. One run.

`bench/other-words.json` is a session of 9 sentences in synthetic voices. In one replay with Moonshine tiny, the four ways to start a command did so, one of them with 1.8 s of silence in the middle, and the four sentences to someone else did nothing. Build it as in [Your own commands](#your-own-commands).

## Words in a workout

`node bench/steering.ts` has Sail's ten voices say every word that steers a workout, once. The daemon's own voice detector cuts each clip, and Sail writes it down and looks it up. The detector cuts the first sound off a short word and drops one under a quarter of a second, so while a workout runs the listener keeps the sound from just before it and takes shorter ones. `--sentences` listens without that:

| Model                       | In a workout | As at other times |
| --------------------------- | ------------ | ----------------- |
| Moonshine tiny, English     | 377 of 390   | 257 of 390        |
| Parakeet, English and Dutch | 568 of 620   | Not run           |

One run each, the first with 39 words and the second with 23 Dutch ones more. The Dutch "vorige" does worst, 2 of 10, so say "terug". "Pause" went from 2 to 10 of 10, "next" from 6 to 10 and "skip" from 0 to 9.

These words count without the name, but only as a whole sentence. In the 49.4 hours of dinner parties above, that happened 92 times, or about twice an hour, mostly "wait", "done" and "ready" (last line of `node bench/routines.ts`). Outside a workout they do nothing.

`bench/workout.json` is a workout in synthetic voices: 9 sentences to Sail and 2 to someone else, such as "The next one is always the hardest". In one replay with Moonshine tiny, Sail did what the 9 asked and nothing on the other 2. Build it as in [Your own commands](#your-own-commands). A woman's voice trains, because Piper's American man says "done" and "skip" so unclearly that both models miss them, also in the whole clip.

What this does not show: someone out of breath, loud music, a microphone across the room, or a workout with `myVoice.only` on, which has to tell the user from one short word.

## Quick orders

`bench/quick/` holds three sets of sentences that other Claude models wrote without seeing the rules: orders about the music ("Zet de muziek een beetje luider"), and an equal number of sentences close to them that must not run one ("Turn it down, the TV I mean"). `node bench/quick.ts` judges them as text:

| Set                        | Orders carried out | Wrong actions | When it was judged         |
| -------------------------- | ------------------ | ------------- | -------------------------- |
| `practice.json`, 240       | 120 of 120         | 0             | Used to write the rules    |
| `first.json`, 240, unseen  | 60 of 120          | 0             | Before anyone read it      |
| `first.json`, now          | 105 of 120         | 0             | After its misses were read |
| `second.json`, 320, unseen | 135 of 160         | 1             | Before anyone read it      |
| `second.json`, now         | 144 of 160         | 0             | After its misses were read |

The rows marked unseen are the ones to trust. They were run once, with the rules of that moment. A missed order goes to the provider, which carries it out later. The wrong action was half a sentence, "Ik wou nog zeggen, dat volgende", which skipped a song. The rules take 0.13 to 0.15 ms a sentence on one core and add about 10 MB to the daemon (3 runs).

These are the rules alone. An English sentence they do not know goes to the intent model. `node bench/intent/score.ts` (see [Without the name](#without-the-name)) scores both together, one run:

| Set                                                       | Rules, orders | With the model | Rules, wrong actions | With the model |
| --------------------------------------------------------- | ------------- | -------------- | -------------------- | -------------- |
| `exam-orders.json`, 240, free wording, unseen in training | 8 of 160      | 111 of 160     | 0                    | 5              |
| The three sets above, English part, 430                   | 183 of 200    | 199 of 200     | 0                    | 2              |

An order here counts when Sail knows which one it is. An app also has to be installed under that name. While music plays, an order to steer it counts without the name: in the 49.4 hours of dinner parties, 22 lines would have done something, such as "oh, turn it down". Nobody checked how many of those people did mean the music.

`node bench/quick.ts <file> --show` lists the orders it finds in plain text, one sentence a line.

## Looking things up

`bench/asks/` holds 600 sentences Claude wrote, each with what it asks for: the time, the weather, the tasks, something for the provider, or nothing at all. `node bench/asks.ts <model folder>` counts what Sail answers without the provider, and whether it read the moment, the town and the heading right. One run with `intent-3`:

| Set                                           | Time     | Weather  | Tasks    | Read wrong | Other requests answered | Talk answered |
| --------------------------------------------- | -------- | -------- | -------- | ---------- | ----------------------- | ------------- |
| `practice.json`, 300, used to write the rules | 28 of 35 | 35 of 45 | 27 of 45 | 0          | 0 of 145                | 0 of 30       |
| `exam.json`, 300, never read                  | 22 of 35 | 24 of 45 | 14 of 45 | 0          | 0 of 145                | 0 of 30       |

A question it does not answer goes to the provider, with what Sail could find. Tasks score low because most of those questions want a choice ("what should I be working on"), a date, or words that are in no heading.

What this does not show: whether the forecast is right, and how people ask in a real room. One model wrote both sets.

## Timers

`bench/timers/` holds 240 sentences another Claude model wrote without seeing the rules. It was asked to make every sentence different in structure, so many do not even say "timer": "Dumplings in, four minutes from now tell me". `node bench/timers.ts` judges them as text, one run:

| Set                                           | Orders carried out | Wrong actions |
| --------------------------------------------- | ------------------ | ------------- |
| `practice.json`, 120, used to write the rules | 54 of 85           | 0             |
| `exam.json`, 120, never read                  | 33 of 85           | 1             |
| `bench/quick/` without the word timer, 789    | none to carry out  | 0             |

The wrong one sets the right time under another name. A missed order goes to the provider, which carries it out with Claude and takes longer.

These are the rules alone. When they find nothing, the intent model may hear a new timer in other words, such as "noodles just went in, shout in eight minutes". `node bench/timers.ts --model <model folder>` scores both together, one run with `intent-3`:

| Set                                           | Orders carried out | Set under another name | Wrong actions |
| --------------------------------------------- | ------------------ | ---------------------- | ------------- |
| `practice.json`, 120, used to write the rules | 62 of 85           | 0                      | 0             |
| `exam.json`, 120, never read                  | 44 of 85           | 3                      | 3             |
| `bench/quick/` without the word timer, 789    | none to carry out  | 0                      | 0             |

So on the hard sentences of the exam the model also brings three wrong actions in 120, where the rules had none. A timer under another name still rings in time.

Plainer words do better. In the train part of CLINC150, people wrote 100 ways to ask for a timer. Sail carries out 62, and nearly all of the others give no time ("set a timer for me"), so Claude has to ask. In the test part, which was only counted, it is 17 of 30. Of the 19,370 other sentences in both parts, it took none for a timer.

`node bench/timers.ts --spoken <engine>` has five of Sail's voices say the 20 everyday orders in `bench/timers/spoken.json`, and reads what the speech model makes of them. One run:

| Speech model                          | Right     | Another timer | Not understood |
| ------------------------------------- | --------- | ------------- | -------------- |
| Parakeet v3, English and Dutch        | 93 of 100 | 0             | 7              |
| Moonshine tiny, the 14 English orders | 49 of 70  | 0             | 21             |

In nearly all of the last column the model misheard "Hey Sail" ("Pay sale, set a timer"). The word "timer" is spelled for the Dutch voices, which read it as "teemer" otherwise.

What this does not show: real voices, a noisy kitchen or a microphone across the room. One model wrote the first set.

What this does not show: Claude wrote the sentences and sorted them, so they are its idea of how people talk. They are text. A speech model that mishears "up" as "down" makes Sail do the wrong thing, as it would with a provider.

### Two things in one sentence

`bench/parts/` holds sentences Claude wrote with two or three things in them, and an equal number that look like it but are for the provider: one thing with "and" in it, a condition, or a part Sail cannot do. `node bench/parts.ts <model folder>` counts the ones Sail does by itself, every part right and in order. One run with `intent-3`:

| Set                                          | Done by itself | Done wrong | For the provider, but Sail did it |
| -------------------------------------------- | -------------- | ---------- | --------------------------------- |
| `practice.json`, 63, used to write the rules | 26 of 29       | 0          | 1 of 34                           |
| `exam.json`, 120, never read                 | 53 of 60       | 0          | 0 of 60                           |

The one in the practice set is "What's the weather and what should I wear?", which reads as the weather twice. The daemon sees that both answers are the same and leaves it to the provider, which this count does not know. The rest goes to the provider whole.

What this does not show: real voices. A pause between the two parts can end the sentence early.

### How soon an order happens

`node bench/reaction.ts` runs the daemon live and says eight short orders in two of Sail's own voices. A stand-in microphone plays them in real time, and a stand-in Lull Music notes when an order arrives. The time runs from the last sound of the order. Parakeet v3 listens on two threads.

|                                             | Median | Range          | Orders carried out |
| ------------------------------------------- | ------ | -------------- | ------------------ |
| "Hey Sail, ...", acting after 0.5 s silence | 800 ms | 671 to 1052 ms | 76 of 80           |
| "Hey Sail, ...", acting in the pause        | 437 ms | 311 to 671 ms  | 80 of 80           |
| Without the name, acting in the pause       | 420 ms | 284 to 620 ms  | 24 of 24           |

Five rounds of the first two, side by side, and three of the last. About 0.2 s goes to noticing the pause and most of the rest to Parakeet. The intent model takes under 4 ms of it. Listening for pauses costs processor time while people talk, because some speech is written down twice: the session under [End to end](#end-to-end) takes 7.1 s instead of 6.5 s with Parakeet, model loading included (medians of 5 runs each, alternating).

What this does not show: the voices are synthetic, and people breathe in the middle of an order. Sail then acts on the first half.

## Sail's own voice on speakers

`node bench/own-voice.ts` runs the daemon on a PipeWire of its own and lets it read answers aloud in a simulated room, so the voice comes back into the microphone through the echo canceller. An answer that starts again was paused by Sail's own voice. A request nobody made was Sail's own voice too. Parakeet v3 listens.

Each room got 6 answers that were left alone, 6 that another voice talked over with "And how heavy is a grown elephant compared to that?", and 6 with "Stop." or "Stop, stop, stop.", without the name.

| `--room` | Talked over, and Sail listened | Stopped on "stop" | Pauses for its own voice | Requests nobody made |
| -------- | ------------------------------ | ----------------- | ------------------------ | -------------------- |
| `far`    | 6 of 6                         | 5 of 6            | 0                        | 0                    |
| `desk`   | 6 of 6                         | 5 of 6            | 0                        | 0                    |
| `loud`   | 4 of 6                         | 3 of 6            | 1                        | 0                    |
| `hall`   | 6 of 6                         | 3 of 6            | 4                        | 0                    |

The last two columns are for the answers left alone. Sail was quiet a median of 0.4 s after the other voice started (24 answers). Before it paused for speech there, it talked on for 7.5 to 9.7 s in the 3 answers at `desk` that were talked over.

"Stop, stop, stop." worked in 12 of 12 answers. A single "Stop." is often lost in the canceller or misheard. With 24 more answers it worked in 13 of 18 at `far` and `desk`, and in 1 of 18 at `loud` and `hall`.

A pause for its own voice takes about a second and starts the sentence again, at most twice in an answer. All 5 were in the first answer after Sail started, when the canceller does not know the room yet. `hall` is the worst case: it echoes for 0.9 s, with a speaker that clips and is louder than the user. Without the rule that a voice has to be about as loud as the user's last request, the same answers had 1, 1, 6 and 12 pauses and 1 request nobody made.

Somebody who talks over Sail 6 dB softer than they asked (`--louder=-6`) was listened to in 5 of 6 answers at `far`, 5 of 6 at `desk` and 2 of 6 at `loud`.

What this does not show: a real room, real speakers or a real voice. The script says so when the computer was too busy to keep up, and such a run does not count.

## Names

`bench/corpus-names.json` holds 12 sentences for a user who added a name of their own. 8 are requests that call the assistant "mister AI" or "Jarvis" (6 English, 2 Dutch). 4 are background sentences with "mister" or "A.I." in them. `bench/stt/clips.py <S> bench/corpus-names.json` speaks the English ones with the four English voices and the Dutch ones with four Dutch voices, 48 clips in all. `node bench/gate.ts llama3.2:1b <stt-results.json> --corpus bench/corpus-names.json` judges each item with its name next to "lull".

| Transcripts from              | Background sent on | Requests missed before | Requests missed now | Local model calls |
| ----------------------------- | ------------------ | ---------------------- | ------------------- | ----------------- |
| Moonshine tiny, English clips | 0 of 16            | 18 of 24               | 1 of 24             | 8                 |
| Parakeet v3, 2 threads        | 0 of 16            | 21 of 32               | 1 of 32             | 4                 |

"Before" is the same transcripts judged by the version before that, which only matched a name of one word. One run each, with the local model at temperature 0. With the assistant renamed to Sail the prompt changed. On newly spoken clips of the same sentences, 0 of 16 background clips got through either way, Moonshine missed 4 of 24 requests where the prompt before missed 2, and Parakeet missed 2 of 32 both times. Moonshine wrote "mister A.I." as "Mr. AI", "Mr. Aye", "Mystery, I" or "Mr. Air", and "Jarvis" as "Javis" or "Jorvis". Parakeet wrote "Mr. AI" in most clips. The rules count "Mr." as "mister" and letters spoken one by one as one word, so "Mr. A. I." is "mister AI". A spelling close to a name, where one vowel may stand for another, goes to the local model instead of counting at once. The rules alone missed 8 of 24 on Moonshine and 5 of 32 on Parakeet.

These are 12 sentences in synthetic voices, and the person who wrote the matching also picked the names. A short or common name fires on everyday talk. With the name "AI", the rules take "AI is changing everything" as a request.

## Dutch

With "English and Dutch" chosen, Parakeet v3 listens instead of Moonshine tiny, and the gate knows Dutch phrases. `bench/corpus-nl.json` holds 44 Dutch sentences (12 questions, 8 ideas, 24 background) and 7 short replies such as "Ja, doe maar". `bench/stt/clips.py <S> bench/corpus-nl.json` speaks them with four Dutch voices, 204 clips in all.

| Speech model, threads | Clips                 | Wall per clip (median) | CPU per clip (median) | Memory loaded | Word errors |
| --------------------- | --------------------- | ---------------------- | --------------------- | ------------- | ----------- |
| Moonshine tiny, 1     | 168 English           | 40 ms                  | 40 ms                 | 105 MB        | 8.8%        |
| Parakeet v3, 1        | 172 English and Dutch | 343 ms                 | 342 ms                | 1001 MB       | 5.2%        |
| Parakeet v3, 1        | 204 Dutch             | 369 ms                 | 368 ms                | 1018 MB       | 9.9%        |
| Parakeet v3, 2        | 204 Dutch             | 215 ms                 | 486 ms                | 986 MB        | 9.9%        |

One run each. A second thread saves about 150 ms per sentence for a third more CPU, and both write the same words, so Sail gives Parakeet two threads. The model only runs on what the voice detector passes, so the extra CPU comes only while someone talks. In `bench/first-word.ts` (below, `--threads 1` and `--threads 2`, 4 alternating rounds of 3 questions per side) Sail heard the question a median of 0.80 s after it ended instead of 0.92 s, and the first sound of each of the three answers came 117 to 137 ms sooner. The medians over all 12 questions are close, 2607 and 2615 ms, because 2 of the 12 questions on one thread got their first sound about 280 ms earlier than the same answer did the other times. The gate then judged what Parakeet wrote (`node bench/gate.ts llama3.2:1b <stt-results.json> --corpus bench/corpus-nl.json --dutch`), with 14 sentences more than in the table above, 232 clips.

| Background sent on | Requests missed | Missed with the rules alone | Short replies read right | Local model calls |
| ------------------ | --------------- | --------------------------- | ------------------------ | ----------------- |
| 0 of 128           | 5 of 104        | 9 of 104                    | 28 of 28                 | 24                |

One run. Dutch voices read "Sail" by Dutch spelling rules, so `clips.py` gives them "Seel", which is how a Dutch speaker says it. Parakeet wrote most of those as "Hey sale", and glued some to the greeting, as "Heesel". "Sale" is a Dutch word too, and "Sale begint morgen" and "Hé, sale is pas volgende week hoor" are dropped, like "Hé, zal ik je even helpen?". The local model gets Dutch rules and five Dutch examples only with Dutch on.

## Only the user's voice

```sh
uv run --with pyarrow,fsspec,aiohttp,requests,soundfile,scipy python -I bench/my-voice/get-vctk.py /tmp/vctk
node bench/my-voice.ts /tmp/vctk ~/.local/share/lull-sail/models/campplus-1/campplus.onnx
```

109 speakers of [VCTK](https://datashare.ed.ac.uk/handle/10283/3443), who all read in one room into one microphone. Each one taught Sail their voice with 8 sentences, and 8 others were tested. "Room" adds a simulated mild room, 0.4 s of reverb about 10 dB below the voice and noise 15 dB below it, to the lesson and the test alike. "The most alike" is the speaker of the same sex whose voiceprint is closest to the user's. One run, at the default `match` of 0.6, as the share that Sail took for the user:

| Speech in the room                | 1 second | 2 seconds | Whole sentence | Clips  |
| --------------------------------- | -------- | --------- | -------------- | ------ |
| The user                          | 70.0%    | 97.4%     | 97.5%          | 872    |
| Others of the same sex            | 0.1%     | 0.2%      | 0.5%           | 47,808 |
| The most alike                    | 1.1%     | 5.8%      | 11.8%          | 872    |
| The most alike, taught as `other` | 0.0%     | 0.0%      | 0.0%           | 872    |

- At a `match` of 0.5 the user gets through with 92.0%, 99.4% and 99.1%, others of the same sex with 1.1%, 2.7% and 3.9%, and the most alike, taught, with 0.3%, 0.0% and 0.0%.
- Teaching the other voice did not cost the user any of these at 0.6.
- A user who taught Sail close to the microphone and then talks from across the room gets through with 86.9% of whole sentences.
- When someone else talks for up to two seconds, 0.3 s after the user, 6.7% of those stretches still count as the user's, and then hold the other's words.
- It takes 26 ms for a sentence of 1.6 s, and the model takes 63 MB of memory.

This does not cover brothers and sisters, who can be more alike than any two people here, nor a real room, a cold, shouting or whispering, languages other than English, or recordings of the user.

## The voice

`bench/voice.ts` reads the 13 answers in `bench/corpus-spoken.json` (7 English, 6 Dutch, with prices, times and large numbers) as the daemon does: plain sentences, numbers rewritten, Supertonic 3 with 5 steps, the F1 voice, the model already loaded. It times each sentence and checks whether the next one is ready before the one before it has finished playing. Then Parakeet v3 writes down what the voice said, and that is compared with the answer. A number counts as the same in digits or in words. Nothing is played.

```sh
node bench/voice.ts --threads 2 --runs 3
```

| Threads | First words, median | First words, slowest | Real-time factor, median | CPU per second of speech | Word errors, English | Word errors, Dutch |
| ------- | ------------------- | -------------------- | ------------------------ | ------------------------ | -------------------- | ------------------ |
| 1       | 1085 ms             | 1866 ms              | 0.28                     | 0.29 s                   | 5.3%                 | 0.7%               |
| 2       | 636 ms              | 1074 ms              | 0.17                     | 0.36 s                   | 2.8%                 | 1.1%               |
| 4       | 544 ms              | 873 ms               | 0.15                     | 0.61 s                   | 3.9%                 | 2.8%               |

3 runs of the 13 answers per row, 357 English and 282 Dutch words. "First words" is the time to make the first sentence once the answer is in. Loading the model took 430 to 470 ms and added 188 MB of memory. Sail loads it when a spoken request starts, while the provider thinks, and drops it after ten idle minutes.

Sail uses two threads. They bring the first words 450 ms sooner than one thread, for a quarter more CPU. Four threads save another 90 ms for 70% more.

The thread count does not change the voice, but every take is new, so the word errors move from row to row. A second set of 3 runs on two threads gave 606 ms to the first words, 0.35 s of CPU per second, and 2.5% and 2.1% word errors. Most of what is left is "crews" heard as "cruise", "3 PM" written as "3 p.m." and "9:20" as "920".

Up to two sentences per run started late. With `--verbose`, all of them came after the one-word sentence "Canberra.", where the next sentence takes longer to make than "Canberra." takes to say. The pause there grew by at most 478 ms with two threads and 1073 ms with one.

With `--as-written`, numbers stay as the answer wrote them. Two threads, 3 runs: 6.7% word errors in English and 10.3% in Dutch, against 2.8% and 1.1% with the rewrite. The voice read "384.400" as "38400", "1250" as "twenty fifty", and "€12,50" and "1.250" as "1250" and "1 jam 52".

`--speed` sets how fast the voice talks. Each speed ran in two sets of 3 runs of the 13 answers, on two threads, the second set in reverse order. 0.7 ran after the others. Both sets are given:

| Speed | Time to say the 13 answers | First words, median | Word errors, English | Word errors, Dutch |
| ----- | -------------------------- | ------------------- | -------------------- | ------------------ |
| 0.7   | 117.9 and 118.1 s          | 828 and 816 ms      | 6.7% and 7.6%        | 11.0% and 11.3%    |
| 0.85  | 94.6 and 94.6 s            | 649 and 643 ms      | 3.9% and 3.6%        | 2.1% and 2.1%      |
| 1     | 79.6 and 79.5 s            | 607 and 599 ms      | 5.0% and 2.8%        | 2.5% and 2.1%      |
| 1.15  | 69.3 and 70.0 s            | 521 and 522 ms      | 3.1% and 2.5%        | 1.1% and 3.2%      |
| 1.3   | 63.7 and 63.2 s            | 487 and 485 ms      | 3.6% and 5.3%        | 3.2% and 6.4%      |
| 1.5   | 56.2 and 55.3 s            | 419 and 418 ms      | 20.4% and 21.0%      | 12.8% and 12.1%    |
| 1.7   | 44.4 and 43.0 s            | 386 and 378 ms      | 51.5% and 62.5%      | 42.6% and 55.3%    |

The time to say the answers includes the 0.6 s between sentences, which stays the same at every speed. From 0.85 to 1.15 the words come back as well as at 1. At 1.3 a few short words go missing, such as "you", "het" and once the one-word sentence "Canberra". At 1.5 two sentences a run came out without sound, and Parakeet missed a fifth of the English words. Slower is not clearer: at 0.7 Dutch had 11% word errors. So Sail takes 0.85 to 1.3, and Settings offers 0.85, 1, 1.15 and 1.3.

A faster voice makes its first sentence sooner, because there is less sound to make. CPU per second of speech stays between 0.30 and 0.36 s from 0.7 to 1.3, so a faster answer also costs less CPU.

What this does not show: the answers are short and were written for the bench, and Parakeet is not a person listening. Nothing here rates how the voice sounds, only whether its words come back. Sail hearing itself through speakers is not measured either.

## End to end

`bench/session.py` builds a 75-second recording: seven background sentences from two other voices at half volume, an idea in two parts ("Hey, I got an idea" and then the idea), a question with a follow-up, and a note to self, over quiet noise at about -60 dBFS.

```sh
lull-sail daemon --audio-file session.wav --fake-provider --exit-when-done --no-socket
```

- **With a fake provider, 3 runs:** identical every time. 11 utterances, 4 requests (the idea, the question, its follow-up, the note), 3 local model calls, and none of the 7 background sentences sent on. 1.04 to 1.07 s of CPU for the 75 seconds of audio, model loading included, in 1.76 to 1.81 s.
- **With Claude (Sonnet), 1 run:** the same 4 requests in 13 s. The idea came back as a note titled "Lamp that dims when kids sleep", the question as "Canberra", the follow-up "and what about New Zealand" as "Wellington" in the same session, and the note to self with a question whether "blue pie" was meant to be "blue pot".

Answer time through the Claude adapter, one run each: 2.1 s for a new question, 1.3 s for a follow-up.

## Picking the right server

`node bench/tools.ts 3` gives Claude (Sonnet) nine stand-in MCP servers and 36 requests, four per server, each in a new conversation. It counts how often the first tool Claude calls belongs to the right server, and stops there. Three of the servers have a name and tools that say little, such as `atlas` with `query` and `get_record`. Two are for email.

| What Claude knows                  | Right server first | Question to first tool, median |
| ---------------------------------- | ------------------ | ------------------------------ |
| The names and tools of the servers | 85 of 108          | 0.7 s                          |
| Also their `category` and `about`  | 108 of 108         | 0.7 s                          |

Without the two fields, "add milk to my shopping list" went to the calendar and "did my boss write to me today?" to the private mail. Three rounds, one after the other.

What this does not show: the servers, their words and the requests come from the same hand, so the words fit the requests well. Servers with clear names gain less.

## From question to first word

`bench/answer.ts` asks Claude five short questions the way the daemon does, with the MCP servers from the config: of a Claude Code started for the question, of one that started four seconds earlier, and then a follow-up of that one. It saves each answer's events with their times. `bench/first-word.ts` runs the daemon live with three stand-ins: a microphone that plays "Hey Sail, what is the capital of Australia" from the end-to-end recording, a Claude that replays the saved answers with their timing, and a player that notes when the first sound arrives and plays nothing. Parakeet v3 (two threads, or `--threads`), Silero VAD, the local gate model and the voice are real. The tables below were measured with one thread.

```sh
node bench/answer.ts --rounds 5 --record answers
node bench/first-word.ts --session session.wav --recordings answers --questions 3 [--cold]
```

Claude (Sonnet), in milliseconds after the question was sent. 5 answers per side, 0 errors:

|                      | Started for the question | Range        | Already running | Range        | Follow-up, same process | Range       |
| -------------------- | ------------------------ | ------------ | --------------- | ------------ | ----------------------- | ----------- |
| First words          | 1058                     | 1029 to 1208 | 462             | 383 to 521   | 449                     | 322 to 887  |
| First whole sentence | 1507                     | 1378 to 1562 | 777             | 765 to 870   | 727                     | 665 to 1215 |
| The answer is in     | 2071                     | 1883 to 2266 | 1377            | 1140 to 1569 | 1080                    | 991 to 1514 |

The MCP servers were Sail's own, with the T3 Code tools, and a Thunderbird mail server started with `uv`. Claude Code waits for them before it asks the model, so one that is already running answers 0.7 s sooner. Waiting, it holds 126 to 127 MB and uses 0.08 to 0.13% of a core, measured with `node bench/answer.ts --idle 60` (3 runs, PSS of Claude Code and its MCP servers over 60 s).

From the end of the question to the first sound, 5 rounds of 2 questions per side, in alternating order, with the same five recorded answers on both sides. Every question was answered and read:

|                                                  | Median  | Range           |
| ------------------------------------------------ | ------- | --------------- |
| Reading once Claude exited, an earlier version   | 6524 ms | 5890 to 6817 ms |
| Reading from the first whole sentence (`--cold`) | 5099 ms | 4926 to 5279 ms |
| The same, with a Claude Code that was already up | 4338 ms | 4242 to 4722 ms |

The first row comes from an earlier version of the bench, 6 rounds. The bench also prints when Sail heard the request, asked Claude and began to read. Over 20 more questions with Claude already up, the medians were 0.88 s to hear the request (voice detection and the transcript), 1.40 s of waiting in case it goes on (`timing.endSilenceMs`), 0.74 s to Claude's first whole sentence and 1.30 s from there to the first sound. The voice starts loading when Claude is asked, and the bench starts a new daemon for each question, so the first sentence comes from a model that has just loaded.

5 of about 300 questions run while the bench was being written got their first sound about 1.1 s sooner than the rest. All 5 had Claude already up, as most of the runs did. In those, both Claude's first sentence and the voice came early, and 108 runs with more logging did not show it again. Why is not known.

### Asking at the first pause

Sail now sends a question to Claude as soon as it is heard, and keeps the answer until the user has been quiet for 1.4 s. The whole sentences that come in meanwhile are made by the voice then. Three answers were recorded again for this, from a Claude Code that was already running (`bench/answer.ts`, three questions). Their first whole sentence came 829 to 1071 ms after the question. From the end of the question to the first sound, 4 rounds of 3 questions per side, in alternating order, every question answered and read:

|                              | Median  | Range           |
| ---------------------------- | ------- | --------------- |
| Asking once the user is done | 4041 ms | 3312 to 4479 ms |
| Asking at the first pause    | 2741 ms | 2485 to 3050 ms |

Claude was asked 0.88 s after the question ended, instead of 2.28 s. The wait was over at 2.35 s. "The sky is blue because of Rayleigh scattering." was made by then and played at 2.49 s. The answers whose first sentence had 17 and 19 words came at 2.74 and 3.04 s, while the voice still made them, so a shorter first sentence is what is left to win.

Each question now runs in a process of its own. Run one after another in one process, every daemon kept the models of the ones before, about 1 GB each. With the voice loading during the wait, the wait then ended about 30 ms later with every question.

What this does not cover: a user who goes on talking during the wait. Sail then interrupts Claude and asks again with the whole question in the same session, which keeps its Claude Code. That was tried once with real Claude Code on a private PipeWire, and not timed. Claude's own speed changes with the network and the load on Anthropic's side, and each replay plays answers recorded in one evening. The stand-in player leaves out PipeWire starting a stream. It is one question, said by one voice, in a quiet recording.

## Idle

Five runs of 60 seconds on the real microphone, after 10 seconds of warm-up, in a quiet room: no utterance was heard in any run. CPU time comes from `/proc/<pid>/stat`.

|                               | Median | Range         |
| ----------------------------- | ------ | ------------- |
| Daemon CPU, share of one core | 0.22%  | 0.15 to 0.33% |
| pw-record CPU                 | 0.05%  | 0.05 to 0.07% |
| Daemon memory                 | 213 MB | 211 to 214 MB |

The cost follows how much audio the loudness gate lets through to voice detection, which depends on the room: 11.6 to 39.2 seconds of the 70 per run. That works out at about 44 ms of CPU a minute for reading and framing the audio, plus about 4 ms for every second of audio that reaches Silero VAD.

## Not measured yet

- A real room, with other people, music and television at different distances from the microphone.
- Sail's own voice through real speakers into a real microphone. [A simulated room](#sails-own-voice-on-speakers) is.
- Codex and Antigravity answering a request. Both test accounts were out of quota, so only their error paths ran.
- Power on a laptop battery.
- Memory has not been tuned. Most of the 213 MB is ONNX Runtime and the two models.
