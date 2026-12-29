# AGENTS.md

Guide for coding agents (and people) working in this repository.

## What this is

Lull Sail is a voice assistant daemon for Linux, written in TypeScript and run by Node directly (type stripping, no build step). It listens all the time, transcribes locally and sends only requests to Claude Code, Codex or Antigravity, the CLIs the user is signed in to. Clients (the CLI, an Electron app, an Omarchy bar widget) talk to the daemon over a Unix socket. A phone the user paired reaches a part of it over the network, once the user turns that on.

## Rules

1. Ambient speech never leaves the daemon's memory. No audio and no transcript of speech the gate dropped goes to a file, a log, the socket or a provider. One exception, `tools.recall`, is off until the user turns it on. The machine then keeps the text of the last two minutes, and Claude can read it through `recent_speech` and the socket's `recent`, only while Sail works on a request. Never widen that: no audio, no longer, no other provider, nothing in a log or `status`. A sentence without the name that the intent model takes for a request is a request, so it goes to the provider. When the provider answers that it was not for Sail, no history, log or event keeps it. With `myVoice.only`, speech that is not the user's is dropped before it is transcribed, and when Sail cannot tell it drops everything. The voiceprint is numbers, never sound. It stays in its own file and never reaches the socket, a log or a provider. What someone says while they hold the button on a paired phone is a request, not ambient speech. `transcribe` takes that sound, at most 60 seconds, and keeps it in memory only until it is written down. Tests use synthetic voices (`bench/session.py`), never a recording of a person.
2. `src/core/` is pure: no I/O, no clocks, no processes. The state machine (`machine/`) takes events and returns effects; `src/engine/daemon.ts` carries the effects out. A new behaviour starts as a machine test.
3. Sail never handles provider credentials, nor the token of an MCP server the user signs in to: `claude mcp login` does that. It spawns the provider's own CLI with `childEnv()` and parses its stream. A new provider gets an adapter in `src/engine/providers/` with parser tests built from a real run, trimmed to the fields the parser reads and stripped of paths and account details.
4. A provider CLI runs with the smallest tool set that answers a question: Claude `--restricted` with only the configured tools, Codex in a read-only sandbox with approvals off, Antigravity sandboxed without auto-approval. Never pass a flag that lets a provider edit files or run commands. MCP tools reach Claude only through `tools` in the config, except Sail's own `set_welcome`, `allow_file` and `read_file`, and a tool outside a server's `allow` list goes through `mcp__lull__approve`, which asks the user, unless the user put it in `unasked`. Sail's own tools that change something, such as starting a T3 Code thread, run without asking only while the conversation has used no other tool: a web page or an email could hold instructions the user never gave. A tool in `unasked` follows the same rule, except that a `home` or `media` server's own answers, and a request without the name, do not make its tools ask. `set_welcome` always asks and shows the whole list, because the list is Claude's reading of what the user said. Lull Music's tools (`tools.music`) never ask, because they change nothing but the music. `read_file` reads only the files in `tools.files`, and only the user's yes to the whole path, or their own pick from the files that match or in the app's file dialog, puts one there. When more than one file matches, Sail lists them and never picks one itself.
5. A number in the README or `docs/benchmarks.md` comes from a run in `bench/` that anyone can repeat, with the run count and what it does not cover.
6. The socket is the only API. A new method goes in `src/core/protocol.ts` and `docs/protocol.md` together, and clients must ignore fields they do not know. The phone link (`src/engine/phones/`) carries only the methods in `PHONE_METHODS` (`src/core/phones.ts`), over TLS 1.3, to phones the user paired. It listens only while `phone.enabled` is on, which is off by default. Never add a method that changes settings, reads the config, signs in or gives out ambient speech. A phone's key and the PC's own stay in `phones.json`, never in the config, the status or a log.
7. Never test on the user's live desktop with synthetic input. Replay a WAV with `--audio-file`, and point `XDG_*` and `LULL_SAIL_SOCKET` at a scratch folder.
8. Every model download is pinned by SHA-256 in `src/engine/models.ts` and checked before it is moved into place.
9. Sail carries out the short orders that `shortOrder` in `src/core/orders/heard.ts` finds itself, without asking and without a provider: the music, the volume and opening one installed app, and nothing else. A new phrase in `src/core/orders/` must not add a wrong action in `node bench/quick.ts`. Score a new intent model with `node bench/intent/score.ts`, and never train on its exam sentences.

## Repo map

```
src/core/            pure logic: types, the state machine, the name, phrases and the gate rules, config, prompts, protocol
src/core/machine     the state machine: its state, taking down a request, questions, the reply, reading aloud
src/core/orders      short orders Sail carries out itself: the words, the rules, what the model hears, the plan
src/core/servers     MCP servers the user adds: how the config holds one, what was pasted, categories, what a check found
src/engine/          the daemon: daemon.ts wires the parts together. Audio in (input.ts), from sound to a verdict (hearing.ts),
                     listener (loudness gate + VAD), speech engines, reading aloud (talking.ts), gate model client,
                     providers, notes, history, sounds and notifications, the socket server, the welcome, Sail's MCP server and its tools
src/engine/phones    the phone link: the PC's certificate, the paired phones, the network, TLS and pairing
src/engine/providers claude.ts, codex.ts, antigravity.ts, fake.ts (tests and replays)
src/cli.ts           the lull-sail command: picks a command from src/cli/ and loads only that one
src/mcp-run.ts       starts an MCP server that was given a folder, and keeps it to that folder
src/client.ts        socket client for the CLI and the apps
bench/               gate benchmark, session builder, speech-to-text benchmark scripts;
                     quick/ holds the test sentences for src/core/orders/, wakeup/ trains the classifier in src/core/wakeup-weights.ts
                     my-voice/ fetches the public voices for my-voice.ts, which scores telling the user from others
                     intent/ trains the intent model, builds its engine src/engine/intent.wasm, scores both
test/                vitest: machine, gate, providers, notes, history, config
docs/                architecture, protocol, benchmarks
app/                 the Electron app: src/main holds the socket, src/renderer is Svelte 5 with the
                     lull-brand tokens (lib/settings/ has one component per page of the settings),
                     scripts/fake-daemon.mjs serves made-up data for the demo and screenshots
mobile/              the phone app: Capacitor with Svelte 5, one web view for both systems. src/lib/native.ts is what the native
                     half offers: the pinned connection (LinkPlugin), the microphone and the voice (VoicePlugin), in Java and in Swift.
                     scripts/fake-pc.ts is a PC to try it with, and the iOS workflow drives the app against it in a simulator
omarchy/             the Omarchy bar widget (QML), with its own AGENTS.md; manifest.json at the root
```

## Checks

```sh
npm test && npm run check && npm run lint
cd app && npm run check && npm run lint && npm run screenshots
cd mobile && npm run check && npm run lint
```

`npm run screenshots` runs Electron on Chromium's headless platform against the fake daemon. Look at every image after a change to the window.

An end-to-end check, with no network and no microphone:

```sh
uv run --with piper-tts --with numpy python -I bench/session.py <piper-voices> /tmp/session.wav
lull-sail daemon --audio-file /tmp/session.wav --fake-provider --exit-when-done --no-socket
```

It must print 11 utterances, 4 turns and no turn for the background sentences.
