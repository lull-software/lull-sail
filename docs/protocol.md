# The daemon's socket API

The daemon listens on a Unix socket:

- `$LULL_SAIL_SOCKET`, if set,
- else `$XDG_RUNTIME_DIR/lull-sail/daemon.sock`,
- else `/tmp/lull-sail-<uid>/daemon.sock`.

The folder is mode 700 and the socket 600, so only the user who runs the daemon can connect. There is no authentication beyond that. One daemon runs per user: a second one finds the socket answering and exits.

Both sides send JSON objects, one per line, each line at most 256 KB. The types are in [`src/core/protocol.ts`](../src/core/protocol.ts), and [`src/client.ts`](../src/client.ts) is a small client.

## Requests and responses

```json
{"id": 1, "method": "status"}
{"id": 1, "result": {"phase": "listening", "muted": false, ...}}
```

`id` is any number or string, echoed in the response. An error looks like this:

```json
{ "id": 2, "error": { "code": "busy", "message": "Sail is still answering. Cancel it first." } }
```

| Method                     | Params                                               | Result                                                                           |
| -------------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------- |
| `status`                   |                                                      | `Status`                                                                         |
| `subscribe`                |                                                      | `Status`, then events on the same connection                                     |
| `mute`, `unmute`, `toggle` |                                                      | `Status`. Muting stops the recorder, so the microphone is closed                 |
| `cancel`                   |                                                      | `Status`. Drops a capture, stops a running request or stops Sail talking         |
| `say`                      | `{"text": "...", "route": "ask" \| "idea", "aloud"}` | `{"turnId": "..."}`. A typed request                                             |
| `welcome`                  |                                                      | `{"turnId": "..."}`. Says the welcome now                                        |
| `runRoutine`               | `{"name"}`                                           | `Status`. Starts one of the user's own commands, also one that is off            |
| `steerRoutine`             | `{"do"}`                                             | `Status`. `do` is `pause`, `resume`, `next`, `back` or `stop`                    |
| `setTimer`                 | `{"seconds", "name"?}`                               | `Status`. Starts a timer of 1 second to 24 hours. A name has up to 40 characters |
| `steerTimer`               | `{"do", "id"?}`                                      | `Status`. `do` is `pause`, `resume` or `stop`. Without `id`, for all timers      |
| `history`                  | `{"limit": 50}`                                      | `TurnRecord[]`, oldest first                                                     |
| `clearHistory`             |                                                      | `null`                                                                           |
| `config`                   |                                                      | `{"path", "config", "problems"}`                                                 |
| `configure`                | `{"patch": {...}}`                                   | Same as `config`. Merges the patch into the config file and applies it           |
| `reload`                   |                                                      | Same as `config`. Reads the config file again                                    |
| `ask`                      | `{"title", "detail", "tool", "choices"}`             | `{"allow", "reason", "choice"}` once the user answered, or after a minute        |
| `answer`                   | `{"allow": true \| false, "choice", "question"}`     | `Status`. Answers the question that waits                                        |
| `previewVoice`             |                                                      | `Status`. Says a sample sentence in the chosen voice                             |
| `previewSound`             |                                                      | `Status`. Plays the chime at `soundVolume`, if `sounds` is on                    |
| `teachVoice`               | `{"who": "me" \| "other"}`                           | `Status`, once Sail heard eight sentences. After `me` it answers only that voice |
| `forgetVoice`              |                                                      | `Status`. Deletes what Sail learned and answers everyone                         |
| `speakers`                 |                                                      | `Speaker[]`, the output devices. Fails without PipeWire                          |
| `models`                   |                                                      | `ProviderModel[]`, the models of the provider in use                             |
| `threads`                  |                                                      | `T3Thread[]`, the T3 Code threads of the last week. Needs `tools.t3`             |
| `checkServers`             | `{"servers": {...}}`                                 | `{"<name>": ServerCheck}`. Starts MCP servers and tells what they offer          |
| `signIn`                   | `{"name", "server"}`                                 | `null`, once the user signed in to the server in the browser                     |
| `signOut`                  | `{"name"}`                                           | `null`. Forgets that sign-in, or stops one under way                             |
| `transcribe`               | `{"audio", "more"}`                                  | `{"text"}`. Writes down sound, in parts                                          |
| `commands`                 |                                                      | `PhoneCommands`. What a phone needs to start the user's own commands             |
| `whichCommand`             | `{"text"}`                                           | `{"name"}`, the command a sentence means, or `null`                              |
| `modelFile`                | `{"model", "file", "from"}`                          | `{"size", "data"}`. A part of the intent model                                   |
| `phones`                   |                                                      | `Phone[]`, the paired phones                                                     |
| `pairPhone`                |                                                      | `PairingInvite`. Starts pairing one phone. Needs `phone.enabled`                 |
| `removePhone`              | `{"id"}`                                             | `null`. Cuts the phone off at once                                               |
| `recent`                   |                                                      | `RecentSpeech[]`, the talk before a request. Needs `tools.recall`                |

Error codes: `bad_request`, `unknown_method`, `busy`, `invalid_config`, `too_long`, `phones_off`, `no_network`, `failed`.

`ask` is for Sail's own MCP server: Claude Code calls it before a tool that is not allowed outright. `tool`, optional, is the tool's full name, such as `mcp__lull__t3_start_thread`. Sail's own tools that change something, except `set_welcome`, `set_command` and `allow_file`, are allowed at once, without a question, while the conversation has used no tool that brings in outside text: any tool but Sail's own, and `read_file`. The same goes for the tools in a server's `unasked`. Lull Music's tools that change something are always allowed at once. It is refused at once when no request is running or another question waits. A question also ends with no when the request is cancelled or ends.

`choices`, optional, is 2 to 6 texts to pick from. `answer` then needs `choice`, the number of the picked one counted from 1, and a yes without it changes nothing: the question keeps waiting. `answer` takes the `id` of the question as `question`, optional, and then changes nothing when another one waits by now. A phone must send it. `ask` returns the same `choice`.

Sail starts reading an answer aloud while it still streams in, and the phase is `talking` from then on. `cancel` then stops the voice and the answer still arrives. A second `cancel` stops the request.

`teachVoice` fails when Sail is muted or busy, when it hears no sentence of 1.5 seconds or longer for a minute, when the sentences did not all sound like one person, and on `cancel` or `mute`. Nothing is saved then. While it runs, Sail takes no requests by voice, and `myVoice.teaching` in the status counts the sentences. `other` teaches Sail a voice that it must never take for the user's.

A `Speaker` is `{"name", "description", "default", "connected"}`. `name` is what `speakers` in the config holds, `default` marks the system's default output now, and a picked device that is not there, such as a speaker that is switched off, comes with `"connected": false`. The list is sorted by `description`.

A `ProviderModel` is `{"id", "name", "about", "efforts"}`. `id` and one of `efforts` go in the config as `providers.<provider>.model` and `.effort`. Claude's list is fixed. Codex and Antigravity are asked for theirs, and `models` fails when that CLI does.

`configure` replaces a server in `tools.servers` as a whole, and `null` removes it. The servers the patch does not name stay. Five minutes after a server was removed, the daemon forgets the sign-in to it. A client that puts the same server back before that keeps the sign-in.

The user's own commands in `routines` are replaced and removed the same way: `{"patch": {"routines": {"Bedtime": {"phrases": ["good night everyone"], "steps": [{"do": "volume", "percent": 20}]}}}}` adds or replaces one, and `{"patch": {"routines": {"Bedtime": null}}}` removes it.

`setTimer` fails with `busy` when 20 timers run. `steerTimer` changes nothing for an `id` that is gone by now. `cancel` stops the timers that ring when nothing else goes on. Timers go on while Sail is muted and after it starts again.

`runRoutine` ends the command that is under way and starts the new one. It fails with `busy` while Sail takes down or works on a request, and with `bad_request` when no command has that name. It also works while Sail is muted: the command then says nothing. `next` ends the step that goes on, `back` goes to the one before it and never repeats a step that opened or asked something. `steerRoutine` changes nothing while no command runs. `cancel` stops a command too, but first a request the user made meanwhile, and so does `mute`. The steps are described in the [README](../README.md#your-own-commands).

`checkServers` takes servers in the format of `tools.servers`, or checks the ones that are on when `servers` is missing. It answers within 90 seconds, because `npx` and `uvx` download a server the first time. A `ServerCheck` is one of these:

- `{"state": "ready", "tools": [{"name", "reads"}]}`. `reads` is true for a tool that only looks things up: the server says so, or its name does when the server says nothing.
- `{"state": "signIn"}`: call `signIn` first. Claude Code opens the browser and keeps the token. Sail never sees it.
- `{"state": "wantsKey"}`: the server wants a key in `headers`. Also for a server that wants a sign-in on a plain `http://` address elsewhere in the network, because Claude Code signs in over https only.
- `{"state": "failed", "reason"}`, with a reason to show the user.

A `T3Thread` is `{"id", "title", "project", "status", "waitingForInput", "settled", "snoozed", "updatedAt", "link"}`, newest first. `status` is T3 Code's own word, such as `running`, `completed` or `failed`. `settled` means the user marked it done, `updatedAt` is in ms and `link` opens the thread in T3 Code. The daemon asks `t3` for the threads of each project that changed in the last week, 8 projects at a time, and keeps the answer for a minute.

A `RecentSpeech` is `{"secondsBefore", "text"}`, oldest first, for the two minutes before the request Sail works on. `recent` is for Sail's own MCP server, and fails with `bad_request` while Sail works on none.

`transcribe` is for a client that cannot write down speech itself, such as a phone without a recognizer of its own. `audio` is base64 of 16 kHz mono signed 16-bit little-endian sound. A line has a limit, so send a longer one in parts, in order, with `"more": true` on every part but the last. Those answer `{"text": null}`, and the last one the words. At most 60 seconds go together. The parts belong to the connection, and are dropped when it closes, after an error, or when the next part takes 30 seconds. The sound is dropped once it is written down, and neither the sound nor the words are kept, logged or sent on. To ask it, call `say`.

`PhoneCommands` is `{"routines", "names", "model", "now"}`: the routines that are on, as in the config, what Sail is called, the id of the intent model in use or `null`, and the PC's clock in ms, which `endsAt` of a running routine follows. A phone runs a routine of only `say`, `wait` and `exercise` steps itself, and asks for the others with `runRoutine`, which works on the PC, its voice included. To know a command in other words it runs the same model: `modelFile` gives `weights.bin` and `vocab.txt` in base64 parts of 384 KB, starting at the byte `from`, until `size` bytes are there. It fails with `bad_request` once the PC uses another model. `whichCommand` does it for a phone that cannot run the model.

A `Phone` is `{"id", "name", "addedAt", "connected"}`. A `PairingInvite` is `{"code", "qr", "hosts", "port", "expiresAt", "firewall"}`: `qr` is the text for the QR code, `code` and one of `hosts` are for typing by hand, and `firewall` is the command that opens the port when ufw is on without a rule for it, else `null`. The code pairs one phone, once, for five minutes. A new one replaces it.

With `"aloud": true`, optional, `say` starts a new conversation as if the request was spoken: Sail reads the answer aloud and listens for a follow-up, and the turn has `"typed": false`. `welcome` fails with `bad_request` while `welcome.items` in the config is empty. Once after each start of the computer the daemon makes that request itself.

`configure` merges objects key by key and replaces anything else, so `{"patch": {"timing": {"followUpMs": 0}}}` changes one setting. A patch that would not parse is refused and nothing is written.

## From a phone

With `phone.enabled`, the daemon also listens on TCP port `phone.port` (47800), for near addresses only: home networks, Tailscale and this computer. Inside TLS 1.3 it speaks the same JSON lines. The PC's certificate is self-signed. A phone must check that the SHA-256 of the public key in it (SubjectPublicKeyInfo) is the one it knows, during the handshake, and nothing else about it.

The QR code holds `lull-sail:<code>?p=<port>&h=<host>,<host>`. The code is 28 characters of Crockford's base32: 20 for the first 100 bits of that SHA-256, and 8 for the secret that proves the phone saw the code.

A connection starts with one of these, within 5 seconds and in at most 1 KB:

| Method  | Params             | Result                                                                                  |
| ------- | ------------------ | --------------------------------------------------------------------------------------- |
| `pair`  | `{"code", "name"}` | As `hello`, with `key`, which the phone keeps. `code` is the 8 characters of the secret |
| `hello` | `{"key"}`          | `{"pc", "protocol", "port", "hosts"}`: the PC's name and where it can be reached now    |

After that the phone may call `status`, `subscribe`, `say`, `cancel`, `mute`, `unmute`, `answer`, `history`, `transcribe`, `commands`, `whichCommand`, `modelFile`, `runRoutine`, `steerRoutine` and `steerTimer`. Anything else answers `not_allowed`. `say` ignores `aloud`, so an answer to a phone is not read aloud on the PC, and `history` gives at most 100 turns. A phone may send 10 requests a second, or 40 at once, and gets `too_fast` beyond that. One connection counts per phone, and a new one ends the last. A phone that says nothing for a minute is dropped, so ask for the `status` now and then.

Other error codes: `not_paired`, `wrong_code`, `no_pairing` (no code is waiting, or it is too old) and `too_many`. The daemon hangs up after each of these.

## Events

After `subscribe`, the daemon sends events without an `id`:

```json
{"event": "status", "data": { ...Status }}
{"event": "turn", "data": { ...TurnRecord }}
```

`status` comes whenever something a client shows changes: the phase, muting, someone starting or stopping talking, the live text of an answer, a problem. Bursts are merged, at most one every 40 ms. `turn` comes once per finished request: answered, failed or cancelled.

## Status

| Field      | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `phase`    | `listening`, `capturing` (taking down a request), `thinking` (waiting for the provider), `talking` (reading the answer or a voice sample aloud, also while the answer still streams in) or `followup` (a few seconds after an answer, when speech continues the conversation)                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `name`     | The first of the assistant's names, as typed, such as `mister AI`. `Sail` when there is none                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `muted`    | The microphone is closed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `speaking` | Someone is talking right now. It never says what                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `route`    | `ask` or `idea` while capturing, thinking, talking about an answer or in a follow-up, else `null`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `provider` | `claude`, `codex` or `antigravity`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `draft`    | While capturing: `{"route", "text"}`, the request as heard so far                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `turn`     | The request in progress, else the last one. `heard`, `request`, `reply` (grows while the answer streams), `status`, `error`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `question` | While thinking: `{"id", "title", "detail", "askedAt"}`, a tool call that waits for the user's yes or no, or with `choices` for their pick. Else `null`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `routine`  | `null`, or the command that is under way: `{"name", "step", "steps", "label", "endsAt", "left", "seconds", "paused", "waiting", "workout", "set", "next"}`. `step` counts from 1 to `steps` and `label` says it in a few words. `endsAt` is when its time is up, in ms, or `null` when it has none or is paused. `left` is how much of its time is left while it is paused, in ms, and `seconds` how long it takes in all. `waiting` means it goes on once the user says so, or on `next`. `workout` means it has an exercise in it, so the user can steer it without the name. `set` is `null` or the set of an exercise, `{"at", "of", "each"}`, with `each` such as "12 reps". `next` says what comes after it, or is `null` at the end |
| `timers`   | The timers of the user, the one that is up first at the top: `{"id", "name", "seconds", "endsAt", "left", "ringing"}`. `seconds` is what it was set to. `endsAt` is when its time is up, in ms, or `null` while it is paused, and `left` is what is left then, in ms. One whose time is up is `ringing` for a minute, or until it is stopped                                                                                                                                                                                                                                                                                                                                                                                               |
| `myVoice`  | `{"only", "taught", "other", "teaching", "last"}`. `teaching` is `{"who", "done", "total"}` while Sail learns a voice, else `null`. `last` is `{"score", "match", "at"}` for the last speech it compared: how alike it was, up to 1, and whether it counted as the user                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `phones`   | `{"paired", "connected"}`: how many phones. `paired` is 0 while phones are off                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `problems` | `[{"code", "message"}]`: things the user can fix, such as a missing model or a microphone that failed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `engines`  | `{"listen", "request", "gate", "voice"}`: the models in use. `voice` is `null` when answers are not read aloud                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `download` | `{"model", "done", "total"}` in bytes while the daemon downloads the intent model, or the listening model or voice you chose, else `null`. Sail listens and shows answers meanwhile                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `stats`    | Counts since the daemon started, and its CPU (`cpuPercent` over the last minute) and memory                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

Background speech never appears in a status or event. `draft` and `turn` only hold speech the gate sent on.

## Compatibility

`protocol` in the status is 1. Fields may be added without a new version, so clients must ignore fields they do not know. A change that breaks a client raises the version.
