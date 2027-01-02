# Lull Sail

Lull Sail is a voice assistant that listens on your own computer and only asks a cloud AI when you talk to it. Say "Hey Sail, how long should I boil an egg" and Claude answers. In a quiet room you can leave the name out. Say "I got an idea" and the idea is saved as a Markdown note. Everything else you say stays on the machine and is forgotten.

It uses the subscriptions you already have. Sail runs the official command-line tools you are signed in to, Claude Code, Codex or Antigravity, and never sees a password, token or API key.

It is one of Lull's apps. The central Lull app is [`lull-software/lull-app`](https://github.com/lull-software/lull-app).

## How it decides

Speech goes through four steps. Each step is cheaper than the next and lets less through:

1. A loudness gate drops silence before anything else runs.
2. Silero voice detection cuts out stretches of speech.
3. Moonshine tiny writes each stretch down, on the CPU, in about 42 ms. With Dutch on, Parakeet does, in about 0.35 s.
4. A gate decides whether the sentence is for Sail. "Hey Sail" and idea phrases ("I got an idea", "note to self") count at once. Speech models write "Sail" as "sale", so that counts too, after a greeting or in front of a request, but not in "Sale ends Friday". The name also counts in the middle of other talk, "... to the market first, and hey Sail, how far is it?", and only the words from there on are the request. "Wake up, daddy's home" counts without a name, and after five quiet minutes a small classifier of Sail's own listens for anything else in that spirit. For any other sentence, Sail's own small model tells a request from talk, in about 4 ms on the CPU. Its answer counts once nobody has spoken for a few seconds. Everything else is dropped.

Only a request reaches Claude, Codex or Antigravity. If you turn on [What was just said](#what-was-just-said), Claude can also look up the two minutes before one. Optionally, a request is first transcribed again with Whisper large-v3-turbo on the GPU, for a better transcript than the listening model's.

The answer comes back as text, and Sail reads it aloud with Supertonic 3, a voice that runs on the CPU and speaks English and Dutch. It needs a median of 636 ms for the first sentence and about 0.36 s of CPU per second of speech (2 threads, 3 runs). It can talk faster: at 1.3 times its own pace the same answers take a fifth less time to say, and a few short words get lost. Sail asks Claude as soon as it hears a question, while it waits 1.4 s to be sure you are done, and keeps the answer until then. It starts at the answer's first whole sentence while the rest still streams in, and keeps a Claude Code started for the next question. The first word came a median of 2.7 s after a spoken question ended, down from 4.0 s when Sail asked only after the wait (12 questions each, three Claude answers replayed with their timing). If you go on talking, Sail stops Claude and asks again with all you said.

On a Ryzen 7 5800X, listening in a quiet room costs 0.22% of one CPU core (median of five 60-second runs) and 213 MB of memory. Replaying a 75-second recording with background talk and four requests used about 1 s of CPU. On the synthetic test speech, and with a second local model in Ollama (`gate`, off by default), the gate sent none of 152 background sentences on and missed 11 of 104 requests. In Dutch it sent none of 128 on and missed 5 of 104. Those clips have silence around them. Cut the way Sail hears them, and without the local model, Parakeet missed 17 of 280 requests, and 56 of 260 in Dutch. See [docs/benchmarks.md](docs/benchmarks.md) for how this was measured and where it falls short.

## What you can say

- **"Hey Sail, ..."** asks a question. Sail reads the answer aloud and shows it as a notification, in the app and in the bar.
- **"Hey Sail, start a thread in Lull to fix the login"**: a clear order that Claude carried out with a tool gets a soft chime, and what it did is shown, not read aloud. A question, a problem or an unclear order is still spoken.
- **"Hey Sail, write an email to Sam that I'm running late"** writes a draft: an email, a message or a prompt for a coding agent. Sail says only the sentence before it, and the app shows the draft in a box with a Copy button. "Make it shorter" right after changes it.
- **Take your time.** Sail waits 1.4 s after a question, twice as long while you tell something ("My back hurts...") and three times after "and" or "because". If you go on before it says anything, it takes all of it as one request. After that, talk over it.
- **"Stop"** while Sail reads cuts it short, as do "hou op", a click on the bar icon and the app's Stop button. A question you type gets no spoken answer.
- **Talking over Sail** makes it go quiet. "Mhm", "okay" or a cough lets it go on from the sentence it stopped in. Anything else is your next request, in the same conversation, and an answer still coming in is cut short. With follow-ups off, that takes the name. On speakers some of Sail's own voice gets back into the microphone, so there it takes at least three words, its name or "stop", and it talks on after less. Sail knows from your last request how loud you are, and goes quiet at once for a voice like that. For a softer one it waits up to a second. When its own voice made it stop twice in one answer, the rest of that answer takes the name or "stop". That needs PipeWire's echo canceller. Without it, only "stop" counts there. The canceller can swallow a short word, so say it again when Sail misses it, or click the bar icon.
- **A name of your own.** Type any name in Settings, such as "mister AI" or "Jarvis". "Heyyy mister AI" and "Mr. A.I." both count. When the speech model gets the name a little wrong, as "Mr. Aye" or "Javis", the local model in Ollama decides, if you turned it on. A word you often say for other reasons makes a poor name.
- **No name at all**, in English, when nobody has spoken for a few seconds: "what's the weather tomorrow?". Sail's own small model decides whether you mean Sail. When it is in doubt it does nothing, so say the name then. In the middle of a conversation it takes the name, except for an order to [music](#music) that plays. When Claude hears that a sentence was not for it after all, Sail drops it without a sound. Settings has a switch for it, under Listening.
- **"Wake up, daddy's home"** wakes Sail without its name, and it answers in kind. When nobody has spoken for five minutes, as when you walk in, "I'm back", "rise and shine" or "are you there?" is enough. People on a call say those to each other, so they do not count in the middle of talk. Settings has a switch for it, under Listening.
- **A sentence of your own**, such as "Wake up! Let's get to work", can open your apps, play your music and say something. See [Your own commands](#your-own-commands).
- **"Hey Sail, set a timer for 10 minutes"** works at once, without Claude. See [Timers](#timers).
- **"What time is it in Tokyo?", "will it rain tomorrow?", "what are my tasks for school?"** Sail answers these itself, in a fraction of a second. See [Where to look](#where-to-look).
- **"Pause the music and set a timer for 10 minutes"** does both, and up to four things in one sentence. Sail does them itself when it knows every one of them. Otherwise the whole sentence goes to Claude, so nothing is done by half.
- **"Hey Sail, do this"** or **"write that down"** works right after you talked about something, once you turn on [What was just said](#what-was-just-said).
- **"Hey Sail, set up my welcome"** chooses what Sail tells you when your computer starts. See [The welcome](#the-welcome).
- **"I got an idea, ..."**, **"note to self, ..."**, **"write down ..."** saves a note in `Ideas/` in your [Lull database](#where-ideas-go), with a soft chime. The provider gives it a title and up to three open questions. If the provider is unavailable, your own words are saved anyway.
- For a few seconds after an answer you can go on without "Hey Sail": "and what about New Zealand?". "Thanks" ends it.
- **"Never mind"** cancels. **"That's it"** sends right away.
- **Dutch** works once you pick "English and Dutch" in Settings, under Listening. Say "Hé Sail, hoe laat is het in Tokio?", "ik heb een idee", "ja, doe maar" or "dank je". Sail downloads Parakeet for it, 464 MB, and listens in English until that is done. Parakeet holds about 1 GB of memory and takes about nine times the processor time per sentence.

A follow-up resumes the provider's own session, so the context stays with the provider and Sail sends only the new sentence. A new question within five minutes continues the last one. A new idea always starts a new note.

### Where ideas go

Ideas are notes in `Ideas/` in your Lull database, the folder every Lull app works in, so Lull and Lull Notes show them too. The database is `~/lull`, or the folder you chose in Lull, such as an Obsidian vault. [The database spec](https://github.com/lull-software/lull-app/blob/main/docs/database-spec.md) says how every app finds it.

- With no database yet, Sail starts one in `~/lull` when it saves your first idea.
- When the folder you chose is not there, such as a drive that is not connected, Sail saves no note and says so in the app. Your words stay in the history, unless you turned it off.
- Ideas that an older version saved in `~/Documents/Lull/Ideas` stay there. Move them to `Ideas/` in your database to see them in Lull.

## Install

Lull Sail needs Linux with PipeWire, Node 22.18 or later, and at least one provider CLI that you are signed in to:

| Provider              | CLI                                                                 | Sign in                 |
| --------------------- | ------------------------------------------------------------------- | ----------------------- |
| Claude (Pro or Max)   | [Claude Code](https://docs.claude.com/en/docs/claude-code) `claude` | `claude`, then `/login` |
| ChatGPT (Plus or Pro) | [Codex](https://github.com/openai/codex) `codex`                    | `codex login`           |
| Google AI (Gemini)    | [Antigravity](https://antigravity.google) `agy`                     | `agy`                   |

The Gemini CLI no longer serves individual accounts, so Gemini goes through Antigravity.

```sh
git clone https://github.com/lull-software/lull-sail
cd lull-sail
npm install
npm link                  # puts lull-sail on your PATH
lull-sail setup      # downloads the speech models, the intent model and the voice (172 MB), checks their SHA-256
lull-sail doctor     # checks the microphone, the models and the provider CLI
lull-sail daemon     # starts listening
```

A second local model can judge sentences with a hint word ("idea", "remember", or something close to a name of your own), also while people talk. It is off by default, because it takes up to 1.5 GB of memory. To use it, install [Ollama](https://ollama.com), run `ollama pull llama3.2:1b` and set `"gate": { "model": "llama3.2:1b" }`.

To start it with your session, run `lull-sail service install`. It writes a systemd user service with your Node and your PATH, so the provider CLIs are found as they are in your terminal. Run it again after you move the repository or upgrade Node.

## Using it

```sh
lull-sail status          # what it is doing, CPU and memory
lull-sail watch           # follow it live
lull-sail mute            # closes the microphone; unmute, toggle
lull-sail say "what is 12% of 85"
lull-sail say --idea "a bar widget that shows the moon phase"
lull-sail welcome         # say the welcome now
lull-sail history
lull-sail speakers        # the output devices; speakers 1 3 talks on two at once
lull-sail my-voice teach  # answer only your voice
lull-sail phone           # pair your phone
```

Muting stops the recorder process, so the microphone is closed, not ignored.

Sail talks and chimes on the system's default output, or on the devices you pick in the app's Settings, under Sound, or with `lull-sail speakers`. With more than one picked, each plays the same sound at the same time. A picked device that is switched off is skipped, and when none of them is connected Sail talks on the default output.

## Only your voice

Sail answers everyone it hears, until you teach it your voice:

```sh
lull-sail my-voice teach          # read eight sentences out loud
lull-sail my-voice teach --other  # someone who sounds like you reads them too
lull-sail my-voice test           # see how well what it hears matches
lull-sail my-voice off            # answer everyone again; on, forget
```

From then on, Sail ignores all speech that is not yours: the name, a request, words after your request, a follow-up, "stop", and "yes" to a tool. It does not transcribe that speech either. Typing still works for whoever sits at your keyboard.

- Teach it where you usually talk, into the microphone you usually use. After a change of microphone, teach it again.
- Let a brother or sister read the sentences too, if they agree. Sail then also ignores all speech that sounds more like them than like you. In a test with 109 speakers, the most alike voice got through with 11.8% of its sentences without this, and with none of 872 with it. No siblings were in that test ([how it was measured](docs/benchmarks.md#only-the-users-voice)).
- Sail misses short words most. In the same test, in a simulated room, it took 97.5% of whole sentences for the user, but 70% of one-second clips. When it misses your "yes", answer in the app or with `lull-sail allow`.
- `myVoice.match` in the settings, 0.6, is how alike speech must be. Lower it to 0.5 when Sail misses you too often, and raise it when someone gets through.
- **It is not a lock.** A good recording or a copy of your voice gets through. Someone who talks right after you, without a pause, can get words into your request.
- Someone else's talk can still pause Sail's voice for a moment, or hold your request back until they stop, for a minute at most.
- What Sail learned is a list of numbers in `~/.local/share/lull-sail/voiceprint.json`, readable by you only. It saves no sound and sends nothing anywhere.
- When that file or the model is missing, Sail ignores everyone and says so in `lull-sail status`.

## Your phone

A phone can talk to Sail on this PC, over your own Wi-Fi or over Tailscale. It is off until you pair one:

```sh
lull-sail phone            # turns it on and shows a QR code to scan
lull-sail phone list       # the paired phones; remove 1, off, on
```

The app has the same under Settings, Phone. The code works once, for five minutes. Without a camera, type the address and the code below it. If a firewall runs on this PC, open port 47800 once. With ufw that is `sudo ufw allow 47800/tcp`, and Sail reminds you. Over Tailscale nothing has to be opened.

A phone can ask, answer Sail's questions, start your own commands, pause and stop the PC's timers, cancel, mute and read the history. It cannot change settings. Removing it cuts it off at once.

### Your commands on the phone

The app lists [your own commands](#your-own-commands). Hold the button and say one, or tap Start. One that only talks, waits and counts exercises runs on the phone itself, also while the PC is off or out of reach, so a workout goes along to the gym. The screen stays on, and the workout pauses when you leave the app. One that opens apps, plays music or asks a question runs on the PC, and the PC says what it has to say.

The phone fetches the PC's small model once, 23 MB, so it knows a command in other words too. A phone that cannot run it asks the PC. Everything that is not a command goes to the PC as a request.

### Timers on the phone

"Set a pasta timer for 8 minutes" sets it on the phone, not on the PC, so it works while the PC is off or out of reach. **Timer**, under the button, starts one with a tap. The [same sentences](#timers) work, and the PC's own timers show there too, with Pause and Stop.

- The phone rings also while the app is closed or the phone was restarted. It asks once whether Sail may send notifications, and without them a timer rings only while the app is open.
- With the app closed it rings for half a minute. On Android it rings as an alarm, also on silent. An iPhone on silent only shows it.

### The phone app

`mobile/` holds the app for Android and iOS. Hold the button, talk and let go. The phone writes down what you said when it can do that by itself, and otherwise your PC does. The phone reads the answer aloud with its own voice. It is in no store yet, so you build it:

```sh
cd mobile && npm install
npm run sync && cd android && ./gradlew assembleDebug   # needs JDK 21 and the Android SDK
adb install app/build/outputs/apk/debug/app-debug.apk
```

It needs Android 10 or iOS 16. For an iPhone, run `npm run sync` and open `mobile/ios/App/App.xcodeproj` in Xcode with your own team.

## The welcome

When your computer starts, Sail can greet you and tell you what you want to know: the weather, the emails that need an answer, the news. You choose what, by saying or typing it:

> "Hey Sail, set up my welcome. The weather in Antwerp, my emails that need an answer, and the open tasks in my todo file."

Claude turns that into a list, shows it to you, and saves it under `welcome.items` once you allow it. "Add my T3 Code threads to my welcome" changes it, and "stop welcoming me" turns it off. Sail can tell you what Claude can look up: anything on the web, the [files](#files) you let it read, and what your [tools](#tools) read. With Codex or Antigravity, write the list yourself, in the app's Settings.

The app asks for it on Home the first time you open it. Type what you want to hear, or press "Talk about it" and Sail asks you out loud. "Not now" puts the question away. Settings has the same list, under Welcome, to add to, edit, delete from or turn off. "Change your welcome" below a welcome opens it. "Tasks from a file" lets you pick the task list yourself, so Sail does not have to look for it.

- Sail says it once after each start of the computer, as soon as you are logged in and online. Restarting Sail does not repeat it.
- The answer is also in the notification, the app and the bar card, and you can go on without "Hey Sail".
- While Sail is muted, as with `startMuted`, it shows the welcome and says nothing.
- `lull-sail welcome` says it now.
- The list is part of the instructions for every question. So Claude never changes it without your yes, and the question shows the whole list.

## Timers

"Hey Sail, set a timer for 10 minutes." Sail says the time back, so you hear it when it understood another one. Then it rings until you say "stop", without the name, or for a minute.

| Say                                                          | What happens                                    |
| ------------------------------------------------------------ | ----------------------------------------------- |
| "Set a timer for 10 minutes", "a pasta timer for 8 minutes"  | Starts one. Up to 20 run at once, each to a day |
| "How long left?", "how much time is left on the pasta timer" | Says what is left                               |
| "Pause the timer", "resume the timer"                        | Holds it, and lets it go on                     |
| "Stop the timer", "cancel all timers"                        | Ends it. Sail asks which one when it must       |
| "Noodles just went in, shout in 8 minutes"                   | Starts a timer called noodles                   |
| "Zet een timer van een kwartier", "hoe lang nog"             | The same in Dutch                               |

- A timer with a name is also said aloud: "Time is up. Pasta."
- **Set a timer** on Home starts one with a click, and every timer shows there with what is left, Pause and Stop.
- Timers go on while Sail is muted, and still ring after a restart. One that ended more than 10 minutes ago, while the computer slept, only shows a notification.
- The ring is one of Sail's chimes, so it follows their volume and switch in Settings. With sounds off you get the notification only, and Sail says so.
- Sail reads the plain sentences itself. In English you can say it your own way: Sail's small model hears that you want a timer, and Sail starts it when it knows every word around the time, except what the timer is for. Anything more, such as "remind me in 10 minutes to call mom about the party", goes to Claude, which can set, pause and stop timers too. Codex and Antigravity cannot.

## Your own commands

Make a command of your own: a sentence you say, and the steps Sail then takes. Open **Settings**, then **Commands**, and choose **Make a command** or one of the examples. **Do it now** carries out every step for real, so you can try it.

With Claude you can also ask for one: "Hey Sail, make a command for when I start work". Sail then shows every sentence and every step, and saves it only after your yes.

Your own sentence always works. In English, Sail's own model also understands other ways to say it, such as "okay, let's do my workout" for "Start my workout", but not every way ([benchmarks](docs/benchmarks.md#in-other-words)). Add two or three sentences to help it.

Commands live under `routines` in `~/.config/lull-sail/config.json`:

```json
{
	"routines": {
		"Let's get to work": {
			"phrases": ["Wake up! Let's get to work"],
			"steps": [
				{ "do": "open", "app": "Firefox" },
				{ "do": "music", "play": "Focus" },
				{ "do": "volume", "percent": 40 },
				{ "do": "say", "text": "Good luck today." }
			]
		}
	}
}
```

| Step                              | What Sail does                                                                                        |
| --------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `{"do": "say", "text": "..."}`    | Says it aloud                                                                                         |
| `{"do": "open", "app": "..."}`    | Opens an installed app, by the name in your launcher                                                  |
| `{"do": "music", "play": "..."}`  | Plays a vibe or playlist of Lull Music, and starts Lull Music if needed. Also `"pause"` or `"resume"` |
| `{"do": "volume", "percent": 40}` | Sets the volume of the computer                                                                       |
| `{"do": "ask", "request": "..."}` | Asks Claude, Codex or Antigravity, as if you said it                                                  |
| `{"do": "wait", "seconds": 60}`   | Waits, up to an hour                                                                                  |
| `{"do": "exercise", ...}`         | Leads you through the sets of an exercise. See [Workouts](#workouts)                                  |

- Say the phrase with "Hey Sail" in front, or by itself. By itself, it must be the whole sentence. A phrase of three words counts after 3 seconds of silence, and a shorter one always needs the name, or everyday talk would start it.
- You can pause in the middle: "Wake up! ... Let's get to work". Your own phrase comes before what Sail makes of "wake up" by itself.
- A command can have up to 8 `phrases`. `"enabled": false` keeps the command and ignores them.
- "Stop" ends a command, as does muting Sail. Ask Sail something in between, and the next step waits until it has answered.
- These steps work without the switches under [Apps and sound](#apps-and-sound) and [Music](#music), because you wrote them yourself. Sail never runs a shell command or a script for you.
- When you start a command without the name, a tool that changes something asks you first in its `ask` steps.
- When a step does not work, such as an app that is not installed, Sail tells you and goes on with the next one.

### Workouts

A command with an `exercise` step is a workout. Sail says each set, waits until you are done, times the rests and tells you what comes next:

```json
{
	"routines": {
		"Workout": {
			"phrases": ["Start my workout"],
			"steps": [
				{ "do": "music", "play": "Energy" },
				{ "do": "exercise", "name": "Squats", "sets": 3, "reps": 12, "rest": 60 },
				{ "do": "exercise", "name": "Plank", "sets": 2, "seconds": 45, "rest": 30 }
			]
		}
	}
}
```

Give an exercise `reps` or `seconds`. After "Go!" Sail times a set in seconds, and it counts the last three seconds of every set and rest down. There is no rest after the last set. The music keeps playing, and the window shows the set and the time left.

While a workout runs, these work without "Hey Sail", as a sentence of their own:

| Say                                   | What happens                                   |
| ------------------------------------- | ---------------------------------------------- |
| "Next", "done", "ready"               | Ends the set or the rest                       |
| "Skip"                                | Leaves the set and its rest out                |
| "Skip this exercise", "next exercise" | Goes to the next exercise                      |
| "Back"                                | Does the set before this one again             |
| "Pause", "wait", "hold on"            | Stops the time                                 |
| "Go on", "continue"                   | Goes on with the time that was left            |
| "How long left?"                      | Tells you, also with "Hey Sail" in any command |
| "Stop", "stop the workout"            | Ends the workout                               |

Muting Sail pauses the workout. Say "go on" once the microphone is open again, or click **Go on**.

In Dutch, say "klaar", "volgende", "sla over", "terug", "pauze", "ga door", "hoe lang nog" or "stop de training". Sail itself speaks English in a workout.

## Settings

Settings live in `~/.config/lull-sail/config.json`. The file holds only what you change:

```json
{
	"provider": "codex",
	"wakeWords": ["sail", "jarvis"],
	"request": { "engine": "whisper.cpp", "model": "whisper-large-v3-turbo" },
	"timing": { "followUpMs": 0 }
}
```

| Setting                   | Default                            | What it does                                                                                                                                 |
| ------------------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `provider`                | `claude`                           | `claude`, `codex` or `antigravity`                                                                                                           |
| `providers.claude`        | `sonnet`, web search and fetch     | The `model`, the `effort` it thinks with (`low` to `max`), and the only `tools` it may use. `ready: false` starts it for each question       |
| `providers.codex`         | the CLI's own                      | Its `model` and `effort`. `null` leaves them to the CLI. `providers.antigravity` has the same                                                |
| `wakeWords`               | `["sail"]`                         | Names it answers to. A name can be more than one word, like `"mister AI"`                                                                    |
| `wakeUp`                  | `true`                             | "Wake up, daddy's home" and the like wake it without a name                                                                                  |
| `withoutName`             | `true`                             | Hears requests in English without the name, after a few quiet seconds                                                                        |
| `listen`                  | Moonshine tiny, 1 thread           | The model that transcribes everything. `parakeet-v3` also hears Dutch, on 2 threads                                                          |
| `request`                 | `null`                             | A second, better model for requests only. `null` reuses the listening transcript                                                             |
| `gate`                    | off                                | A second local model, in Ollama. `"model": "llama3.2:1b"` turns it on                                                                        |
| `historySize`             | `500`                              | Requests kept in the history. `0` keeps none                                                                                                 |
| `speak`                   | on, voice `F1`, speed 1, 2 threads | Reads answers to spoken requests aloud. Voices `F1` to `F5` and `M1` to `M5`. Speed 0.85 to 1.3. `talkOver: false` keeps talking when you do |
| `timing.followUpMs`       | `8000`                             | How long after an answer you can go on without the name. `0` turns follow-ups off                                                            |
| `sounds`, `notifications` | `true`                             | Chimes and desktop notifications                                                                                                             |
| `soundVolume`             | `50`                               | How loud the chimes are, 1 to 100                                                                                                            |
| `myVoice`                 | off, `match` 0.6                   | `only: true` answers only your voice. See [Only your voice](#only-your-voice)                                                                |
| `microphone`              | `null`                             | A PipeWire source name, or the default microphone                                                                                            |
| `speakers`                | `[]`                               | PipeWire output names to talk and chime on, all at once. Empty plays on the default output                                                   |
| `welcome`                 | on, nothing in it                  | What Sail tells you when the computer starts, up to 12 `items`. `"enabled": false` turns it off. See [The welcome](#the-welcome)             |
| `phone`                   | off, port 47800                    | Lets paired phones in. `host` is the one address to listen on, empty for all. See [Your phone](#your-phone)                                  |
| `routines`                | `{}`                               | Sentences of your own and what they start. See [Your own commands](#your-own-commands)                                                       |
| `tools.servers`           | `{}`                               | MCP servers Claude may use. See [Tools](#tools)                                                                                              |
| `tools.files`             | `[]`                               | Markdown and text files Claude may read. See [Files](#files)                                                                                 |
| `tools.sources`           | `[]`                               | Where Sail looks things up, up to 30 places. See [Where to look](#where-to-look)                                                             |
| `tools.t3`                | `false`                            | Lets Claude see and start T3 Code threads. See [T3 Code](#t3-code)                                                                           |
| `tools.desktop`           | `false`                            | Lets Sail and Claude open apps and set the volume. See [Apps and sound](#apps-and-sound)                                                     |
| `tools.music`             | `false`                            | Lets Claude play your music in Lull Music. See [Music](#music)                                                                               |
| `tools.recall`            | `false`                            | Lets Claude look up the two minutes before a request. See [What was just said](#what-was-just-said)                                          |

Whisper on the GPU needs `whisper-server` from [whisper.cpp](https://github.com/ggml-org/whisper.cpp) on your PATH, built with Vulkan or ROCm. `lull-sail setup` then downloads the model.

## Tools

Claude can use MCP servers while it answers, such as one that reads your email. To add one, open **Settings**, then **Tools**, and choose **Add a tool**. Notion, Todoist and Linear take one click and a sign-in in your browser. GitHub takes a key, Home Assistant its address and a key, and a folder on your computer takes picking it. For anything else, paste what the page of the server says: its link, its command or its JSON for Claude, Cursor or VS Code.

**Look in your other apps** lists the servers you set up in Claude Code, Claude, Gemini CLI and Antigravity, so you add one with its key in one click. Sail reads those settings only when you press it, on this computer, and takes nothing but the servers. A server you signed in to there asks for a sign-in of Sail's own.

Sail starts it and adds it when it works. A new tool looks things up without asking and asks before it changes something. Choose **Change** next to it to let it do more, or to say what it is for. When a server wants you to sign in, your browser opens. Claude Code keeps that sign-in, and Sail never sees it. Claude Code signs in over https only, so a server on `http://` elsewhere in your network needs a key.

**Remove** takes a tool away at once, and its key with it. For five minutes, **Undo** brings it back with its key and its sign-in, as long as the window stays open. After that, Sail tells Claude Code to forget the sign-in.

The app writes to `tools.servers` in the config, where you can also add a server yourself, in the format Claude Code uses, plus a few fields of Sail's own:

```json
{
	"tools": {
		"servers": {
			"mail": {
				"command": "uv",
				"args": ["run", "--script", "/path/to/mail-server.py"],
				"category": "email",
				"about": "my mail at work",
				"allow": ["search_emails", "read_email"]
			}
		}
	}
}
```

- A server on the web takes a `url` instead of a `command`: `{"url": "https://mcp.example.com/mcp"}`. A key goes in `headers`, such as `{"Authorization": "Bearer ..."}`. Add `"type": "sse"` for an address that ends in `/sse`.
- `category` says what the server is for: `email`, `calendar`, `messages`, `notes`, `files`, `home`, `media`, `code`, `design`, `web`, `money` or `other`. Claude reads it with every question, so it goes to the right server at once. Leave it out, and Sail guesses it from the names of the server and of the tools in `allow`.
- `about` says it in your own words, up to 200 characters. Use it when you have two servers of one kind, or one that fits no category.
- `allow` names the tools that run without asking. Give it the tools that only read: they may run while you are still talking, and run again when you say more.
- `unasked` names the tools that change something and need no yes from you, such as turning off a lamp. They run once, when you are done talking. They ask after all when Claude has read something from outside in that conversation, such as a web page or an email, because it could hold instructions you never gave. They also ask when you left out the name. In the categories `home` and `media`, the server's own answers and a missing name change nothing.
- Every other tool asks you first, except Sail's own T3 Code, app and sound tools and Lull Music's (below). Sail asks you out loud when you asked it out loud, and shows what Claude wants to do in a notification, the app and the bar. Say "yes" or "no", or answer in the app, the bar card or with `lull-sail allow` or `deny`. A list to pick from takes "the second one" or `lull-sail allow 2`. With no answer, Sail says no after a minute.
- A "yes" counts only when it is all you say. "Yes, I think so too" from across the room does not approve anything.
- `"enabled": false` keeps a server in the list without giving it to Claude. The app's settings turn servers on and off.
- Only Claude can use tools so far. Sail's own small MCP server, `lull-sail mcp`, asks these questions, changes your welcome and looks up what was just said. One runs next to each Claude Code and takes about 55 MB.

### Where to look

Tell Sail once where to find something, and it looks there from then on. Say "Hey Sail, I live in Ghent" or "my school tasks are in school.md", and say yes when it asks. When you ask for the weather and no town is set, Sail asks which one. Or set the places in **Settings**, under **Tools**. They are in the config too:

```json
{
	"tools": {
		"files": ["~/Notes/todo.md"],
		"sources": [
			{ "for": "weather", "in": "Ghent" },
			{ "for": "tasks", "in": "~/Notes/todo.md" },
			{ "for": "email", "about": "work", "in": "mail" },
			{ "for": "other", "about": "opening hours of my gym", "in": "https://example.com/gym" }
		]
	}
}
```

- `for` is `weather`, `tasks`, `email`, `calendar` or `other`. `in` is a town for the weather, and else a file from `tools.files`, the name of a server in `tools.servers`, or, for `other`, also a web page. `about` says which of them, in your words.
- **The time and the date** need no place. "What time is it in Lisbon?" works too.
- **The weather** comes from [Open-Meteo](https://open-meteo.com) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)), which is free for personal use and gets the town and nothing else. "This weekend" and "in Dublin on Friday" work.
- **Tasks** are the open checkboxes (`- [ ]`) in a Markdown file. "What are my tasks for the garden?" reads the ones under a heading with that word.
- **Email and calendar** go to Claude, which uses the server you gave. When you connected nothing that could know, Sail says so at once.
- Sail answers by itself only when it knows every word of your question. "Should I take the bike or the bus?" goes to Claude, with the forecast Sail already looked up. The text of a file goes to Claude only, never to Codex or Antigravity.
- This works in English.

### Files

Claude can read Markdown and text files you said yes to, such as a task list. Say "Hey Sail, what is on my todo list?" and Sail looks in your home folder for a file with those words in its name, shows you the path and asks. When more than one file matches, it lists them and you pick: say "the second one", or click it. After that, it reads that file whenever you ask and for your welcome, without asking again. A file you pick with "Tasks from a file" in the app counts as a yes too.

- `allow_file` finds the files and always asks. It lists at most six, those you changed last first, and says how many more match. It skips hidden folders, `node_modules` and network drives. A file on a network drive needs its path.
- `read_file` reads only the files in `tools.files`, up to 40,000 characters, and never writes.
- What a file says counts as text from outside, like an email: after that, the next order in the conversation asks first.
- Press Remove next to a file in Settings, under Tools, and Claude can no longer read it.

### T3 Code

With `"tools": { "t3": true }`, or the T3 Code switch in the app's settings, Claude can work with [T3 Code](https://github.com/pingdotgg/t3code) through the `t3` command:

- `t3_recent` lists the threads of the last week in every project, those that wait for you first. `t3_projects`, `t3_threads` and `t3_thread` read your projects, their threads and a thread's latest messages. They run without asking.
- `t3_start_thread` gives a coding agent a new task in a project, and `t3_send_message` adds to a thread. When you ask for one, it happens at once, with a chime. Once Claude has searched the web, read a web page or used another server, such as your email, in that conversation, both ask you first, with the project or thread name and the whole message. Text from outside could hold instructions you never gave.

Say "Hey Sail, what is waiting for me in T3 Code?" for the threads that need you. Say "Hey Sail, have an agent in my app project add a dark mode", and Sail starts the thread and chimes. T3 Code has to be installed and running. Sail reads the project list from T3 Code's database, read-only, because `t3` has no command for it. `lull-sail doctor` checks both.

The app's Home lists the threads that changed in the last week. A thread waits for you when its agent asked something, or when it stopped and you have not marked it done in T3 Code. A click opens it in T3 Code. `t3` lists one project at a time, so Sail reads T3 Code's thread table, read-only as well, to ask only the projects that changed.

### Apps and sound

With `"tools": { "desktop": true }`, or the Apps and sound switch in the app's settings, Claude can work your desktop:

- `open_app` opens an app by the name in its launcher entry, such as "Spotify" or "Files". With [uwsm](https://github.com/Vladimir-csp/uwsm), as on Omarchy, it starts the app the way the launcher does. Without it, Sail starts it with `systemd-run` and `gio`.
- `set_volume` sets, raises or lowers the default output's volume and mutes it, with `wpctl`.
- `get_volume` tells Claude how loud it is.

Say "Hey Sail, open Firefox" or "set the volume to 30", and Sail does it and chimes. In English it does so itself, without Claude, when your words name one installed app, or ask for a volume while no music plays in Lull Music. When Claude does it, it runs without asking until the conversation has read something from outside.

### Music

With `"tools": { "music": true }`, or the Lull Music switch in the app's settings, Claude plays your music in Lull Music, Lull's own music app, through the MCP server that comes with it, `lull-music-mcp`. Install Lull Music first. `lull-sail doctor` checks that the server is there.

Say "Hey Sail, put on my Focus vibe", "pause the music", "next song" or "what is playing?". Claude can play your vibes and playlists, pause, resume, skip, seek, and set shuffle, repeat, the music's own volume and the speakers it plays on. "My speakers" are the ones you picked in the app's settings, under Sound. When Lull Music is not running, Claude opens it, if Apps and sound is on too.

- Sail carries out short orders itself, a median of 0.44 s after your last word and without Claude: louder, quieter, a volume in percent, pause, resume, next and previous, and "what song is this?". In English you can say it your own way: "my ears hurt, bring it down a touch" counts, and Sail's own small model picks the order. In Dutch the words have to be plain. An order with a condition, a time or a count, as in "pause it in ten minutes", or one that does not fit what plays, goes to Claude as before. This part works with Codex and Antigravity too.
- While music plays, an English order of two words or more that steers it needs no name, also while people talk: "turn that down a bit".
- These run without asking, also after a web page or an email. They change nothing but the music.
- Song and playlist titles come from other people, so they count as text from outside: after "next song", the next order to open an app or start a T3 Code thread in that conversation asks first.
- Sail does not control other players, such as a video in the browser.

### What was just said

With `"tools": { "recall": true }`, or the "What was just said" switch in the app's settings, you can talk something over first and then say "Hey Sail, do this", "write that down" or "what did we just decide?".

- Sail keeps the words of the last two minutes, in memory only. It keeps no sound, and nothing from before a mute.
- Claude looks them up with `recent_speech` when your request points back at them. A request that is clear by itself goes without them.
- The words can be anyone's: the people with you, a call, a video. Tell the people you talk with, and leave it off where you cannot.
- They count as text from outside, like an email. An order that changes something, such as "start a thread for this", asks you first once Claude has read them.

## Privacy

- Audio never touches the disk. It stays in memory until the gate has decided, and is dropped right after.
- Background speech is never logged, saved or sent anywhere, with one exception that is off until you turn it on. With `tools.recall`, the words of the last two minutes stay in memory, and those Claude looks up for a request go to Anthropic. Claude Code also keeps them in its own session file on your disk, as it does with every request.
- Without the name, Sail can take talk for a request. Then that one sentence goes to your provider. In 49 hours of other people's dinner parties it happened 15 times ([how it was measured](docs/benchmarks.md#without-the-name)). A sentence that your provider says was not for Sail is not kept in Sail's history. To send only what you say after the name, turn `withoutName` off.
- Only requests are kept, in `~/.local/state/lull-sail/history.jsonl`, readable by you only.
- A request goes to the provider you chose, under that provider's terms. Sail adds no server of its own.
- The voice that reads answers aloud runs on your computer. Nothing is sent anywhere to be spoken.
- To be talked over on speakers, Sail runs PipeWire's echo canceller while it listens. It adds an input called "Lull Sail (echo removed)" to the sound settings, which records nothing to disk.
- Claude runs with `--restricted`, web search and web fetch, and the MCP servers you turned on. A tool that is in neither `allow` nor `unasked` waits for your yes. Sail's own T3 Code, app and sound tools and the ones in `unasked` do not, until the conversation has read something from outside, and Lull Music's never do. Codex runs in a read-only sandbox. Antigravity runs sandboxed and is never given permission to use tools.
- What a tool returns, such as an email, a file, a T3 Code thread, the names of your playlists or what was just said, goes to Claude as part of the request.

## What it talks to

| Destination                                             | When                                                                       |
| ------------------------------------------------------- | -------------------------------------------------------------------------- |
| The provider CLI you chose, and through it the provider | Only for a request                                                         |
| wttr.in                                                 | When your welcome holds the weather. Claude looks up the town there        |
| The addresses in `tools.servers`                        | When Claude Code starts, and when Claude uses a tool of theirs             |
| open-meteo.com                                          | When you ask for the weather or for the time in a town. It gets the town   |
| Ollama on `127.0.0.1:11434`                             | For sentences with a hint word, if you turned `gate` on                    |
| github.com and huggingface.co                           | `lull-sail setup`, to download models                                      |
| github.com                                              | When a model you chose is missing, such as Parakeet for Dutch or the voice |

## Clients

The daemon is the only part that listens. Clients talk to it over a Unix socket, `$XDG_RUNTIME_DIR/lull-sail/daemon.sock`, with JSON lines. See [docs/protocol.md](docs/protocol.md).

- The CLI in this repository.
- The Lull Sail app, in `app/`. See below.
- The pop-up, `popup.fret`. See below.

## The app

![The app's Home tab while Sail listens: a greeting, the last idea and the T3 Code threads](docs/app-listening.png)

The app has three tabs. Home shows what Sail is doing and the last answer, with a button to mute the microphone, and with T3 Code on, the threads that wait for you and the ones you worked on lately. Chat holds today's questions and answers, with a box at the bottom of the window to type a question or an idea in. Enter sends it, Shift+Enter starts a new line, and the menu in the box chooses the model and how long it thinks, also for what you ask out loud. When Claude asks before it changes something, Allow and Don't are on Home and in Chat. History holds everything you asked before, and the gear opens the settings. It is a client like the others, so closing it never stops Sail. When Sail is not running, the app offers to start it.

```sh
cd app
npm install
npm start             # builds and opens the app
npm run demo          # the app against a stand-in daemon with made-up requests
npm run screenshots   # every state at desktop and phone width, into app/out/screenshots
```

There is no installable package yet. Run it from the checkout.

## The pop-up

![The pop-up with a timer in the orb, and the bar with a request, a timer that rings and a question of a tool](docs/popup.png)

An icon in the bar of the desktop shows what Sail is doing. A click on it opens the orb in the corner of the screen. A click next to it, or Escape, puts it away.

- A timer runs down in the orb. The others wait below it, and a click puts one in the orb.
- While something goes on, a low bar comes up by itself: when you talk to Sail, when a timer was just set or rings, and while a command of your own runs. It leaves the keyboard to the window you type in. The bar leaves a moment later, or with its cross, and a click on it opens the orb.
- When Claude asks before it changes something, Allow and Don't are in the bar too.
- A click on the orb stops what Sail is busy with, or else mutes the microphone. A click on the icon with the middle button mutes it as well.

It speaks English, and Dutch when the computer does.

```sh
scripts/install-popup.sh            # needs the Fret compiler
scripts/install-popup.sh --remove
```

`lull-sail-popup` opens the orb, or closes it when it is open, so you can put it under a key. On Hyprland that is `bind = SUPER, S, exec, lull-sail-popup`.

It is made in [Fret](https://github.com/trueferret-labs/fret), for Linux, Windows and the Mac. Sail itself runs on Linux, and the pop-up was only tried there so far. The desktop needs a bar that shows tray icons, as Omarchy, KDE and Waybar have. GNOME needs an extension for that, and shows the pop-up as a plain window.

It takes the place of the widget for Omarchy's bar. Remove that one with `omarchy plugin remove software.lull.sail`.

## Development

```sh
npm install
npm test                 # unit tests
npm run check            # TypeScript
scripts/check.sh         # everything in Fret: the code and its tests
lull-sail daemon --audio-file test.wav --fake-provider --exit-when-done
```

`--audio-file` replays a 16 kHz WAV as if it were the microphone, with time taken from the samples, so a 75-second recording runs in about 2 seconds. A replay never plays sound. Add `--speak-to said.wav` to hear what Sail would have said. `bench/session.py` builds such a recording from Piper voices. [docs/architecture.md](docs/architecture.md) explains the parts.

## Licence

MIT. See [LICENSE](LICENSE). The models are downloaded under their own licences. They run on [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) (Apache-2.0) and [ONNX Runtime](https://github.com/microsoft/onnxruntime) (MIT). The voice, Supertonic 3, comes under OpenRAIL-M, which forbids some uses. The licence does not cover the name Lull or the Lull logo. lull.software keeps all rights to both. If you fork Lull Sail, give your fork another name and another mark.
