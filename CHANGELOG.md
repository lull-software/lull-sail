# Changelog

## 0.1.0 (unreleased)

- Pair a phone: `lull-sail phone`, or Settings, Phone, shows a QR code. A paired phone reaches a part of the socket's API over your Wi-Fi or Tailscale, encrypted with TLS 1.3. It is off until you turn it on.
- The socket can write down sound for a client that cannot (`transcribe`).
- Take over a tool you already set up in Claude Code, Claude, Gemini CLI or Antigravity, with its key: **Look in your other apps**, under Add a tool.
- Remove a tool with one click in the list. Undo brings it back for five minutes, with its key and its sign-in.
- Adding a tool takes fewer steps: Notion, Todoist and Linear with one click and a sign-in, and GitHub, Home Assistant and a folder from the same list. What you paste is checked and added at once. A new tool looks things up on its own and asks before it changes something, and Change next to it lets it do more.
- Removing a tool in Sail no longer signs you out of the same tool in your own Claude Code. Sail keeps a sign-in of its own now, so a tool you signed in to before asks once more.
- A tool that works in a folder, such as the official MCP file server, now sees the folder you gave it. It saw an empty one.
- Add your own tools in the app: paste the link, the command or the JSON of any MCP server under Settings, Tools. Sail starts it, shows what it can do, picks a category and asks what it may do on its own. Settings also says which of your tools do not work now, and why.
- The socket can check an MCP server (`checkServers`), sign in to one in the browser through Claude Code (`signIn`, `signOut`) and remove one: `configure` with `null`.
- Tools that act at once: `unasked` in `tools.servers` names the tools that change something and need no yes, such as turning off a lamp. They wait until you are done talking, and ask after all when Claude has read a web page or an email in that conversation.
- MCP servers on the web: a server in `tools.servers` can have a `url` and `headers` instead of a `command`.
- Say what an MCP server is for, with a `category` such as `email` or `home` and with `about` in your own words. Claude reads both with every question: over nine stand-in servers it went to the right one first 108 of 108 times, and 85 without them. Sail guesses the category of the servers you already have.
- An MCP server that hangs holds Claude up for at most 10 seconds. It was 30.
- Short orders happen sooner: a median of 0.44 s after your last word instead of 0.8 s. Sail acts in the pause after the order and no longer waits half a second to be sure you are done.
- Quick orders in your own words: in English, "my ears hurt, bring it down a touch" turns the music down at once, without Claude. The same goes for opening an app ("get Steam up") and, while no music plays in Lull Music, for the volume of the computer. Both need `tools.desktop`. While music plays, an order that steers it needs no name.
- No name needed: in English, "what's the weather tomorrow?" is enough when nobody has spoken for a few seconds. A small model of Sail's own decides, on the CPU, in about 4 ms and 35 MB of memory. In the middle of a conversation, the name is still needed. `withoutName: false`, or the switch in Settings under Listening, turns it off.
- The local model in Ollama is off by default. `"gate": { "model": "llama3.2:1b" }` turns it on again.
- "Wake up, daddy's home" wakes Sail without its name, and it answers in the same spirit. When nobody has spoken for five minutes, "I'm back" or "are you there?" is enough. `wakeUp: false`, or the switch in Settings under Listening, turns it off.
- What was just said: with `tools.recall`, "Hey Sail, do this", "write that down" and "what did we just decide?" work right after you talked about something. Sail keeps the words of the last two minutes in memory, and Claude looks them up when a request points back at them. It is off until you turn it on, and works with Claude only.
- Short requests count: "Hey Sail, play music", "Sail, next song" and "Sail, pause" are sent. Before, Sail waited seven seconds for more words and then dropped them.
- Sail hears its name in the middle of talk: "... to the market first, and hey Sail, how far is it?". Only the words from the name on are sent. Before, the name counted only at the start, so talk without a pause hid it.
- Parakeet misses fewer requests. Sail puts a tenth of a second of silence around each stretch of speech, because Parakeet wrote nothing for some and lost the first word of others.
- Quieter chimes, with a volume slider in Settings: `soundVolume`, 1 to 100. The new default, 50, has a tenth of the amplitude they had, and 100 is as loud as before.
- Music: with `tools.music`, Sail plays your music in Lull Music through its MCP server: "put on my Focus vibe", "pause the music", "next song", "what is playing?". It replaces the `media` tool, which worked any player through MPRIS.
- Files: Claude can read the Markdown and text files you said yes to, such as a task list. "What is on my todo list?" finds the file, shows its path and asks once. The files are in `tools.files`.
- A welcome when the computer starts: Sail greets you and tells you what you chose, such as the weather and the emails that need an answer. "Hey Sail, set up my welcome" chooses it, by talking or typing, the app asks for it on Home the first time, and `lull-sail welcome` says it now. Sail's own MCP server now always runs next to Claude Code, for about 55 MB each.
- Apps and sound: with `tools.desktop`, "open Spotify" and "set the volume to 30" happen at once, with a chime. Apps start the way the launcher starts them and the volume goes through `wpctl`. After a web page or an email in the same conversation, it asks first.
- The project is called Lull Sail now: the repository, the command `lull-sail`, the service, the bar widget `software.lull.sail` and the folders. Settings, history and models stay when you stop the old daemon with `lull-assistent service uninstall` and rename `lull-assistent` to `lull-sail` in `~/.config`, `~/.local/share` and `~/.local/state`.
- Parakeet runs on two threads, so Sail hears a request about 0.13 s sooner, for a third more processor time per sentence. A config without `threads` gets two, and "English and Dutch" in Settings picks two.
- Faster answers: Sail asks Claude as soon as it hears a question and keeps the answer until you are done, so the first word comes about 1.3 s sooner, 2.7 s after you stop instead of 4.0 s (measured with replayed answers). If you go on talking, it asks again with all you said.
- T3 Code orders run at once: "have an agent in app add a dark mode" starts the thread without a yes-or-no question. Once Claude has read a web page or used another tool, such as your email, in that conversation, it asks again.
- Quiet when it just did what you asked: a clear order that Claude carried out with a tool gets a soft chime and its text on screen, and a saved idea gets the chime only. Questions, problems and unclear orders are still spoken.
- Talk over Sail: it goes quiet as soon as you speak. "Mhm" or a cough lets it go on from the sentence it stopped in, and anything else is your next request in the same conversation. On speakers Sail removes its own voice from the microphone with PipeWire's echo canceller, and a request over it takes the name, because what is left of its voice sounds like other words. Without the canceller, only "stop" counts there, as before. `speak.talkOver: false` turns it off.
- Claude answers sooner: Sail keeps a Claude Code started for the next question, and a conversation keeps its own, so its first words come about 0.6 s sooner. Cancel interrupts Claude instead of ending it, and the conversation goes on. It takes about 130 MB of memory while it waits. `providers.claude.ready: false` turns it off.
- The assistant is called Sail: "Hey Sail, ...". Speech models write "sale", which counts after a greeting or in front of a request. The first name in `wakeWords` is the one the app and the bar show. "Stop", "yes", "no" and "thanks" now also work with a name of your own ("Jarvis, stop").
- Tools: Claude can use MCP servers from `tools.servers`. Tools in `allow` run at once, and every other tool waits for a spoken "yes", the app, the bar card or `lull-sail allow`.
- Dutch: pick "English and Dutch" in Settings, and the daemon downloads Parakeet and switches to it when it is ready. Dutch replies ("ja, doe maar", "nee", "dank je"), greetings ("hallo", "zeg", "oké") and gate examples.
- Names of your own, also of more than one word, such as "mister AI". "Mr." counts as "mister", letters spoken one by one as one word, and a name that comes out a little wrong goes to the local model. The app and the bar say "Hey" with your name.
- Speakers: Sail talks and chimes on the system's default output or on the devices picked in Settings or with `lull-sail speakers`, all at once. A picked device that is switched off is skipped, and with none connected Sail uses the default output.
- T3 Code: with `tools.t3`, Claude can read T3 Code projects and threads, and start a thread or send it a message after you say yes.

- The daemon: loudness gate, Silero VAD, Moonshine tiny, a three-tier gate with a local model in Ollama, and a state machine for requests, ideas, follow-ups and cancelling.
- Providers: Claude Code, Codex and Antigravity, through their CLIs, with resumed sessions for follow-ups.
- Ideas are saved as Markdown notes with frontmatter, also when the provider fails.
- Optional Whisper on the GPU for the request.
- A Unix-socket JSON API and the `lull-sail` CLI: `daemon`, `status`, `watch`, `mute`, `say`, `history`, `setup`, `doctor`, `service`.
