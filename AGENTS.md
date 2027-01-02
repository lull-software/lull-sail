# AGENTS.md

Guide for coding agents (and people) working in this repository.

## What this is

Lull Sail is a voice assistant daemon for Linux, written in TypeScript and run by Node directly (type stripping, no build step). It listens all the time, transcribes locally and sends only requests to Claude Code, Codex or Antigravity, the CLIs the user is signed in to. Clients (the CLI, an Electron app, a pop-up in Fret) talk to the daemon over a Unix socket. A phone the user paired reaches a part of it over the network, once the user turns that on.

## Rules

1. Ambient speech never leaves the daemon's memory. No audio and no transcript of speech the gate dropped goes to a file, a log, the socket or a provider. One exception, `tools.recall`, is off until the user turns it on. The machine then keeps the text of the last two minutes, and Claude can read it through `recent_speech` and the socket's `recent`, only while Sail works on a request. Never widen that: no audio, no longer, no other provider, nothing in a log or `status`. A sentence without the name that the intent model takes for a request is a request, so it goes to the provider. When the provider answers that it was not for Sail, no history, log or event keeps it. With `myVoice.only`, speech that is not the user's is dropped before it is transcribed, and when Sail cannot tell it drops everything. The voiceprint is numbers, never sound. It stays in its own file and never reaches the socket, a log or a provider. What someone says while they hold the button on a paired phone is a request, not ambient speech. `transcribe` takes that sound, at most 60 seconds, and keeps it in memory only until it is written down. Tests use synthetic voices (`bench/session.py`), never a recording of a person.
2. `src/core/` is pure: no I/O, no clocks, no processes. The state machine (`machine/`) takes events and returns effects; `src/engine/daemon.ts` carries the effects out. A new behaviour starts as a machine test.
3. Sail never handles provider credentials, nor the token of an MCP server the user signs in to: `claude mcp login` does that. The app reads the MCP servers in the settings of other AI apps, keys included, only when the user presses the button for it. It takes nothing else from those files, and the socket has no method for it. Sail spawns the provider's own CLI with `childEnv()` and parses its stream. A new provider gets an adapter in `src/engine/providers/` with parser tests built from a real run, trimmed to the fields the parser reads and stripped of paths and account details.
4. A provider CLI runs with the smallest tool set that answers a question: Claude `--restricted` with only the configured tools, Codex in a read-only sandbox with approvals off, Antigravity sandboxed without auto-approval. Never pass a flag that lets a provider edit files or run commands. MCP tools reach Claude only through `tools` in the config, except Sail's own `set_welcome`, `set_command`, `list_commands`, `set_timer`, `change_timer`, `list_timers`, `allow_file` and `read_file`, and a tool outside a server's `allow` list goes through `mcp__lull__approve`, which asks the user, unless the user put it in `unasked`. Sail's own tools that change something, such as starting a T3 Code thread, run without asking only while the conversation has used no other tool: a web page or an email could hold instructions the user never gave. A tool in `unasked` follows the same rule, except that a `home` or `media` server's own answers, and a request without the name, do not make its tools ask. `set_welcome` always asks and shows the whole list, because the list is Claude's reading of what the user said. `set_source` always asks too, and takes only a file that is in `tools.files`. `set_command` does the same for a command of the user's own: the question shows every phrase and every step in full, and one that does not fit in the question is refused. Lull Music's tools (`tools.music`) never ask, because they change nothing but the music, and neither do the timers. `read_file` reads only the files in `tools.files`, and only the user's yes to the whole path, or their own pick from the files that match or in the app's file dialog, puts one there. When more than one file matches, Sail lists them and never picks one itself.
5. A number in the README or `docs/benchmarks.md` comes from a run in `bench/` that anyone can repeat, with the run count and what it does not cover.
6. The socket is the only API. A new method goes in `src/core/protocol.ts` and `docs/protocol.md` together, and clients must ignore fields they do not know. The phone link (`src/engine/phones/`) carries only the methods in `PHONE_METHODS` (`src/core/phones.ts`), over TLS 1.3, to phones the user paired. It listens only while `phone.enabled` is on, which is off by default. Never add a method that changes settings, reads the config, signs in or gives out ambient speech. `commands` gives a phone the user's own routines that are on, and nothing else of the config. A phone leads a routine of only `say`, `wait` and `exercise` steps itself, with the machine in `src/core/machine/`, so that stays free of anything a web view lacks. The same goes for its own timers and `src/core/timers/`. A phone's key and the PC's own stay in `phones.json`, never in the config, the status or a log.
7. Never test on the user's live desktop with synthetic input. Replay a WAV with `--audio-file`, and point `XDG_*` and `LULL_SAIL_SOCKET` at a scratch folder.
8. Every model download is pinned by SHA-256 in `src/engine/models.ts` and checked before it is moved into place.
9. Sail carries out the short orders that `shortOrder` in `src/core/orders/heard.ts` finds itself, without asking and without a provider: the music, the volume and opening one installed app. It also sets, pauses, resumes and stops the user's timers and tells what is left, when `timerOrder` in `src/core/timers/order.ts` knows every word of the sentence, or starts one when the intent model hears a timer and `timerHeard` in `heard.ts` knows every word but its name. Their lists must not add a wrong action in `node bench/timers.ts`, and nobody reads `bench/timers/exam.json` to change them. While a timer rings, "stop" counts without the name and ends only the ring. It also carries out the steps of a routine the user saved (`routines` in the config, "Your own commands" on screen), once its phrase was said or a client started it: saying a text, opening an installed app, playing music in Lull Music, which it may start for that, setting the volume, waiting, and leading through an exercise. An `ask` step goes to the provider like any request, and when the phrase came without the name, it follows the rule for a request without the name. Sail also answers plain questions about the time, the weather and the user's tasks (`src/core/lookup/`), only when it knows every word of the question. open-meteo.com gets the town and nothing else, and what a file says goes to Claude only. Score that with `node bench/asks.ts`, and nobody reads `bench/asks/exam.json` to change it. It does several of these from one sentence only when it knows every part, scored with `node bench/parts.ts`; nobody reads `bench/parts/exam.json` to change that. Sail does nothing else itself, and no step ever runs a shell command, a script or an MCP tool. A phrase counts without the name only when the sentence is that phrase and nothing else, or means the same by the intent model (`SAME_COMMAND`), and both are long enough by `bench/routines.ts`. Score that with `node bench/other-words.ts`. While a workout runs, the words in `src/core/routines/steering.ts` count without the name too, also only as a whole sentence, and they change nothing but that workout. Score them with `node bench/steering.ts`. A new phrase in `src/core/orders/` must not add a wrong action in `node bench/quick.ts`. Score a new intent model with `node bench/intent/score.ts`, and never train on its exam sentences.

## The move to Fret

Sail moves from TypeScript to Fret (https://github.com/trueferret-labs/fret), one part at a time. Until the last part is over, the TypeScript in `src/`, `app/` and `mobile/` is what runs, and it says how each part has to behave.

- The Fret code sits in folders at the root: `core/` is `src/core/`, `engine/` is `src/engine/`, `client/` is what a window needs of the daemon, and `parts/` and `screens/` are what people see. Each program is a `.fret` file at the root. `tests/` has its tests, and `static/` its pictures.
- `core/` stays pure: rule 2 above holds for it, and `scripts/check.sh` checks it. It is given the time and new ids.
- The config file, the history, the timers, `phones.json`, the voiceprint, the models and the socket protocol keep their format, so both versions read the same files and old clients keep working.
- A part is over when both versions give the same answer to the same input. The program that compares them comes with the part.
- `engine/` has the sound part: from the microphone or a WAV file to words (`input`, `audio`, `echo`, `listener`, `speech`), what the words mean and whose voice it is (`intent`, `speaker`, `my_voice`), and from text to the speakers (`voice`, `feedback`, `speakers`). Sound is `bytes` of 16-bit samples everywhere. What it needs of the core, it is given.
- sherpa-onnx and ONNX Runtime are a download in `engine/models.fret`, pinned by SHA-256 like the models, and `engine/sherpa` opens them while Sail runs. They are the files npm has, so that both versions run the same library. For another version, change `library_id`, the sums, `VERSION` in `engine/sherpa/src/lib.rs`, and make `abi.rs` again with `scripts/sherpa-abi.py`.
- `node scripts/sound.ts <file.wav>` gives the sound part of both versions the same input and ends with 1 when they differ. It says at its top what it needs.
- `node scripts/compare/compare.ts` compares the two versions of `core/`: sentences, values such as the config, and stories of events through the state machine. It needs `npm ci`. Run it after a change to either version, with `--share 1` for every sentence and `exams` for the exams, of which it prints only the number of differences.
- The tests of `core/` are ported to `tests/*.fret`, with what they share in `tests/common/`.
- `engine/server.fret` is the socket, `lines` what goes over it, `client` its client, and `phones/` the phone link. `phones/tls.rs` opens the system's OpenSSL once phones are on, and never touches the network itself.
- `engine/children.fret` starts the programs that answer for Sail. Start such a program only through it: it gives each a process group of its own, which ends when Sail stops or is killed, and takes out what a Claude Code session left in the environment.
- `engine/providers/` has the CLIs, `servers`, `sign_outs` and `other_apps` the user's MCP servers, and `gate_model` the local model.
- `engine/` also has `hearing` (from sound to a verdict), `talking`, `clock`, `cpu`, `config_file`, `history`, `timer_file`, and the notifications in `feedback`. What they need of other parts, they are given.
- `engine/own_tools` is `lull-sail mcp`: the server is `mcp`, and each group of tools has a file of its own. `lookups`, `orders`, `notes` and `routine_steps` are what the daemon does without a provider.
- Run a test only through `scripts/test.sh`, which takes the network away. A program is started by the real `PATH`, so a stand-in is only used when it is started by its whole path. Only `engine/disk.fret` declares `disk.rs`.
- `lull_sail.fret` is the `lull-sail` command and the one program to install. `cli/` has a file for each part of it, and `lull-sail mcp-run` is `src/mcp-run.ts`. Print only through `cli/terminal.fret`.
- Keep work out of a `let` at the top of a file: each one runs at the start of every command, and Claude waits for `lull-sail mcp`. That is why `core/pattern.fret` reads a pattern the first time it is used.
- `node scripts/compare/cli.ts [NAME...]` compares the commands on made-up computers, offline. With zbarimg it also reads the QR codes back.
- `engine/daemon.fret` wires the parts together, with `board` (problems, events, the status), `engines` (the models in use and the missing ones) and `turns` (a request on its way to the provider). `cli/daemon.fret` is the command.
- A job from `start` that nobody waits for has to catch its failure, or that ends the program.
- After a change to either daemon, run `node scripts/compare/daemon.ts --session <session.wav>`, and once with `realtime`. Run nothing else next to it. `bench/session.py` makes the recording.
- After a change to either version of these, run what compares them: `node scripts/socket.ts`, `node scripts/compare/providers.ts --turns 800`, `node scripts/compare/tools.ts` or `node scripts/compare/engine.ts`. Each ends with 1 when they differ, needs `npm ci`, and uses stand-ins for every other program. Run them one at a time: on a busy computer the TypeScript misses the last words of a CLI.
- `popup.fret` is the pop-up and `sail_window.fret` the desktop window. Both share `client/` (the connection), `parts/` and `screens/`. What only the window needs is in `window/`. Use no `@media` or `vh` there, but `up_to` in `window/width.fret`.
- After a change to what the pop-up shows, run `scripts/popup-shots.sh <folder>`, and for the window `scripts/window-shots.sh <folder>`. Look at every picture.
- After a change to a page of the settings in either version, run `node scripts/compare/settings.mjs` and `node scripts/compare/settings-tools.mjs`. They press the same things in both windows and compare what they ask of the daemon. They need `npm ci`, `npm --prefix app ci` and `npm --prefix app run build`.
- In `window/`, use no `type="number"` (see `window/settings/amount.fret`), no `repeat(auto-fill, …)` unless every grid around it has `minmax(0, 1fr)` columns (or see `columns` in `window/width.fret`), and no `max-height` on a `<textarea>`: Fret stops or cuts off the text.
- `scripts/check.sh` runs every check of the Fret code. `scripts/fret.sh` finds the compiler: `FRET`, the `PATH`, or the one a checkout of Fret builds.

## Repo map

```
src/core/            pure logic: types, the state machine, the name, phrases and the gate rules, config, prompts, protocol
src/core/machine     the state machine: its state, taking down a request, questions, the reply, reading aloud,
                     a routine under way
src/core/orders      short orders Sail carries out itself: the words, the rules, what the model hears, the plan
src/core/routines    the user's own commands: how the config holds one, matching its phrases, its steps cut into beats,
                     the words that steer a workout
src/core/timers      the user's timers and the countdown they share with routines: what is said about them, the plan
src/core/lookup      questions Sail answers itself or looks up first: where to look, the time, the weather, the tasks
src/core/servers     MCP servers the user adds: how the config holds one, the known ones, what was pasted, categories, what a check found
src/engine/          the daemon: daemon.ts wires the parts together. Audio in (input.ts), from sound to a verdict (hearing.ts),
                     listener (loudness gate + VAD), speech engines, reading aloud (talking.ts), gate model client,
                     providers, notes, history, sounds and notifications, the socket server, the welcome, Sail's MCP server and its tools
src/engine/phones    the phone link: the PC's certificate, the paired phones, the network, TLS and pairing
src/engine/providers claude.ts, codex.ts, antigravity.ts, fake.ts (tests and replays)
src/cli.ts           the lull-sail command: picks a command from src/cli/ and loads only that one
src/mcp-run.ts       starts an MCP server that was given a folder, and keeps it to that folder
src/client.ts        socket client for the CLI and the apps
bench/               gate benchmark, session builder, speech-to-text benchmark scripts;
                     routines.ts counts how often a phrase of the user's own is said by accident;
                     steering.ts counts how often Sail understands the words that steer a workout;
                     quick/ holds the test sentences for src/core/orders/, timers/ those for src/core/timers/, wakeup/ trains the classifier in src/core/wakeup-weights.ts
                     my-voice/ fetches the public voices for my-voice.ts, which scores telling the user from others
                     intent/ trains the intent model, builds its engine src/engine/intent.wasm, scores both
test/                vitest: machine, gate, providers, notes, history, config
docs/                architecture, protocol, benchmarks
app/                 the Electron app: src/main holds the socket, src/renderer is Svelte 5 with the
                     lull-brand tokens (lib/settings/ has one component per page of the settings),
                     scripts/fake-daemon.mjs serves made-up data for the demo and screenshots
mobile/              the phone app: Capacitor with Svelte 5, one web view for both systems. src/lib/native.ts is what the native
                     half offers: the pinned connection (LinkPlugin), the microphone and the voice (VoicePlugin)
                     and the ring of a timer (TimerPlugin), in Java and in Swift.
                     scripts/fake-pc.ts is a PC to try it with, and the iOS workflow drives the app against it in a simulator
popup.fret           the pop-up in the corner of the screen, with its icon in the bar. In Fret, as is what follows
client/              what a window needs of the daemon: its socket, and the status read from JSON
parts/, screens/     what the pop-up shows: the look, the icons and the words in English and Dutch, and its screens
demo/                made-up things for the tests and the pictures
```

## Checks

```sh
npm test && npm run check && npm run lint
cd app && npm run check && npm run lint && npm run screenshots
cd mobile && npm run check && npm run lint
```

`npm run screenshots` runs Electron on Chromium's headless platform against the fake daemon. Look at every image after a change to the window.

After a change to `src/core/servers/known.ts`, and before a release, `node bench/tools/known.ts` checks that every address in it still answers. Add only a server whose maker documents its address.

An end-to-end check, with no network and no microphone:

```sh
uv run --with piper-tts --with numpy python -I bench/session.py <piper-voices> /tmp/session.wav
lull-sail daemon --audio-file /tmp/session.wav --fake-provider --exit-when-done --no-socket
```

It must print 11 utterances, 4 turns and no turn for the background sentences.
