import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { connect } from '../src/client.ts';
import { EXAMPLES } from '../src/core/routines/examples.ts';
import {
	SAMPLE_SPEAKERS,
	SAMPLE_WELCOME,
	sampleCheck,
	sampleHistory,
	sampleStatus,
	sampleTurn,
	startFakeDaemon
} from '../app/scripts/fake-daemon.mjs';

// Works the window the way app/scripts/screenshots.mjs works the Electron one. window-shots.sh starts it in a home of its own.

const out = process.argv[2];
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'shots-'));
const socket = path.join(scratch, 'run/daemon.sock');
const SIZES = { desktop: [1100, 760], phone: [390, 844], narrow: [360, 760] };
const [WIDE, HIGH] = SIZES.desktop;

const [, , , program, story] = process.argv;
// A daemon that takes its time and then does not start.
const bin = path.join(scratch, 'bin');
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, 'lull-sail'), '#!/bin/sh\nexec sleep 3\n', { mode: 0o755 });

let page;
/** `picks` is the file or the folder that somebody chooses in this window. */
function open(picks) {
	const child = spawn(program, [], {
		env: {
			...process.env,
			PATH: `${bin}:${process.env.PATH}`,
			LULL_SAIL_SOCKET: socket,
			FRET_STAGE: `${WIDE}x${HIGH}@2`,
			...(picks && { FRET_CHOOSE: picks })
		},
		stdio: ['pipe', 'pipe', 'inherit']
	});
	const ended = new Promise((r) => child.once('exit', (code, signal) => r(signal ?? code)));
	const lines = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
	/** Says one line to the window and gives its answer. */
	const say = async (line) => {
		child.stdin.write(line + '\n');
		while (true) {
			const { value, done } = await lines.next();
			if (done) throw new Error(`the window ended with ${await ended} at: ${line}`);
			if (value.startsWith('> ')) return value.slice(2);
			console.log(value);
		}
	};
	page = { child, ended, say, all: async (what) => JSON.parse(await say(`all ${what}`)) };
}
async function reload(picks) {
	await page.say('wait 50');
	page.child.stdin.write('quit\n');
	await page.ended;
	open(picks);
}

/** Looks again until it gives something. */
async function until(what, look) {
	for (let i = 0; i < 160; i++) {
		const found = await look();
		if (found) return found;
		await page.say('wait 50');
	}
	await page.say(`shot ${path.join(out, `wrong-${story}.png`)}`);
	throw new Error(`waited for ${what}; the window is in wrong-${story}.png`);
}
const reads = async (words) =>
	(await page.all('body'))[0].text.replace(/\s+/g, ' ').includes(words);
const text = (words) => until(words, () => reads(words));
const gone = (words) => until(`no ${words}`, async () => !(await reads(words)));
const nameOf = (e) => e.attrs['aria-label'] ?? e.attrs.title ?? e.text.trim();
const fits = (e, name) => (name instanceof RegExp ? name.test(nameOf(e)) : nameOf(e) === name);

async function press(name, what = 'button') {
	const find = async () => {
		const e = (await page.all(what)).find((e) => fits(e, name));
		// Fret tells where the composer would be without its stay at the bottom.
		const kept = what.replace(/(^|, )/g, '$1.composer ');
		if (e && (await page.all(kept)).some((k) => fits(k, name))) {
			const [bar] = await page.all('.composer');
			e.y -= Math.max(0, bar.y + bar.h - HIGH);
		}
		return e;
	};
	let e = await until(name, find);
	for (let i = 0; i < 40 && (e.y < 80 || e.y + e.h > HIGH); i++) {
		await page.say(`move ${WIDE / 2} ${HIGH / 2}`);
		await page.say(`wheel 0 ${e.y < 80 ? e.y - 100 : e.y + e.h - HIGH + 20}`);
		await page.say('wait 50');
		e = await find();
	}
	await page.say(`click ${e.x + e.w / 2} ${e.y + e.h / 2}`);
}
async function fill(name, words) {
	await press(name, 'input, textarea, label');
	await page.say('whole');
	await page.say(words.includes('\n') ? 'key Backspace 0' : `paste ${words}`);
	if (!words.includes('\n')) return;
	for (const [i, line] of words.split('\n').entries()) {
		if (i) await page.say('key Enter 1');
		await page.say(`type ${line}`);
	}
}

/** All three sizes. fullPage also catches what is below the fold. */
async function shot(name, { fullPage = false, scrollY } = {}) {
	for (const [kind, [w, h]] of Object.entries(SIZES)) {
		await page.say(`size ${w} ${h}`);
		await page.say(`move ${w / 2} ${h / 2}`);
		if (fullPage) {
			await page.say('wheel 0 -100000');
			await page.say('wait 50');
			await page.say(`size ${w} ${Math.ceil((await page.all('.app'))[0].h)}`);
		}
		if (scrollY !== undefined) {
			await page.say('wheel 0 -100000');
			await page.say(`wheel 0 ${scrollY}`);
		}
		await page.say('move 0 0');
		await page.say('wait 450');
		assert.equal(await page.say(`shot ${path.join(out, `${name}-${kind}.png`)}`), 'ok');
	}
	await page.say(`size ${WIDE} ${HIGH}`);
	if (scrollY !== undefined) {
		await page.say(`move ${WIDE / 2} ${HIGH / 2}`);
		await page.say('wheel 0 -100000');
	}
	console.log(name);
}

/** What another client asks of the daemon. */
async function call(...what) {
	const client = await connect(socket);
	await client.call(...what);
	client.close();
}
/** What a method of the daemon answers. */
async function answer(...what) {
	const client = await connect(socket);
	const found = await client.call(...what);
	client.close();
	return found;
}
/** Opens a page of the settings. */
async function settings(name) {
	if (!(await page.all('.settings')).length) await press('Settings');
	await press(name, '.settings .way');
}
/** Made-up settings of another AI app, in the home of this story. */
function otherApp(file, mcpServers) {
	const at = path.join(process.env.HOME, file);
	fs.mkdirSync(path.dirname(at), { recursive: true });
	fs.writeFileSync(at, JSON.stringify({ mcpServers }));
}
let fake = null;
const moon = sampleTurn('moon', 0, {
	request: 'How far away is the moon?',
	heard: 'hey sail how far away is the moon',
	status: 'thinking',
	reply: 'On average about 384,400 kilometres. Light covers that in'
});
const answered = {
	...moon,
	status: 'done',
	endedAt: Date.now(),
	reply:
		'On average about 384,400 kilometres. Light covers that in a little over a second, and the Apollo crews took about three days.'
};
/** A few days in, with one more question that was answered just now. */
async function later() {
	fake = await startFakeDaemon(socket, {
		history: sampleHistory(),
		status: { ...sampleStatus(), turn: answered }
	});
	fake.finish(answered);
	await text('three days');
}

const full = { fullPage: true };
async function inSettings() {
	await later();
	fake.set({ phase: 'listening', route: null, turn: null });
	await press('Settings');
	await text('Answers come from');
}
const downloadFailed = (code, message) =>
	fake.set({ download: null, problems: [{ code, message }] });

// Each story has a window and a daemon of its own, so that they can be told at the same time.
const stories = {
	async starting() {
		await text('Start it to listen');
		await shot('not-running');
		await press('Start Lull Sail');
		await text('Loading the speech models');
		await shot('starting');
		await text('did not start');
		await shot('did-not-start');

		// A first run: no history yet.
		const first = sampleStatus();
		first.stats = {
			...first.stats,
			utterances: 0,
			speechSeconds: 0,
			gated: 0,
			modelCalls: 0,
			turns: 0
		};
		fake = await startFakeDaemon(socket, { status: first, threads: [], welcome: [] });
		await text('No thread changed this week');
		await shot('first-run');
	},
	async welcome() {
		const first = sampleStatus();
		fake = await startFakeDaemon(socket, { status: first, threads: [], welcome: [] });
		// Setting up the welcome, by talking and by typing.
		await press('Talk about it');
		await text('the tasks in a file.');
		await text('Anything else?');
		await shot('welcome-talking', { fullPage: true });
		fake.set({
			phase: 'thinking',
			turn: sampleTurn('setup', 0, {
				request: 'The weather in Antwerp, emails that need an answer, and my todo file',
				status: 'thinking'
			}),
			question: {
				id: 'q0',
				title: 'Read one of these files',
				detail: 'From now on, when you ask for it and for your welcome.',
				choices: [
					'~/Notes/todo.md',
					'~/Work/Client projects/2026/Website/todo website.md',
					'~/todo.md'
				],
				askedAt: Date.now()
			}
		});
		await text('Which one?');
		await shot('welcome-asking', { fullPage: true });
		await press('Chat');
		await text('None of these');
		await shot('welcome-asking-chat');
		await press('Home');
		await press(/todo website.md/);
		await text('Asking Claude');
		assert.deepEqual(fake.answer, { allow: true, choice: 2, question: 'q0' });
		fake.set({
			question: {
				id: 'q0b',
				title: 'Save this as your welcome',
				detail: SAMPLE_WELCOME.map((item, i) => `${i + 1}. ${item}`).join('\n'),
				askedAt: Date.now()
			}
		});
		await text('Save this as your welcome');
		await shot('welcome-approve', { fullPage: true });
		fake.set({ phase: 'listening', question: null, turn: null });
		await reload();
		await fill(
			'What Sail tells you',
			'The weather in Antwerp, emails that need an answer, and my todo file'
		);
		await press('Set it up');
		await text('When your computer starts, Sail tells you');
		await shot('welcome-set', { fullPage: true });
		await press('Say it now');
		await text('return the ladder');
		await press('Done');
		await shot('welcome-said', { fullPage: true });
		await press('Change your welcome');
		await text('When your computer starts');
		await press('Settings');
		await fake.close();
		fake = await startFakeDaemon(socket, {
			status: { ...first, muted: true },
			threads: [],
			welcome: []
		});
		await text('Unmute the microphone to talk about it');
		await shot('welcome-muted', { fullPage: true });
		fake.set({ muted: false, provider: 'codex' });
		await gone('Talk about it');
		await shot('welcome-codex', { fullPage: true });
		await press('Not now');
		await gone('What should Sail tell you');

		await press('Chat');
		await text('Nothing yet today');
		await shot('first-run-chat');
		await press('History');
		await text('Nothing yet');
		await shot('first-run-history');
		await press('Home');
	},
	async talking() {
		// A few days in. A new connection loads the history.
		const history = sampleHistory();
		fake = await startFakeDaemon(socket, {
			history,
			status: { ...sampleStatus(), turn: history.at(-1) }
		});
		await text('Saved to your ideas');
		await text('Waiting for you');
		await shot('listening', { fullPage: true });

		// The list says why it is empty.
		fake.failNext('threads', 'failed', 'The t3 command is not installed.');
		await reload();
		await text('The t3 command is not installed');
		await shot('threads-failed');
		await press('Chat');
		await press('Home');
		await text('Waiting for you');

		fake.set({
			phase: 'capturing',
			route: 'ask',
			speaking: true,
			draft: { route: 'ask', text: 'how far away is the moon' }
		});
		await text('Go on');
		await shot('capturing');

		fake.set({ phase: 'thinking', speaking: false, draft: null, turn: moon });
		await text('Asking Claude');
		await shot('thinking');

		const waits = (id, request, heard, title, detail) =>
			fake.set({
				turn: sampleTurn(id, 0, { request, heard, status: 'thinking' }),
				question: { id, title, detail, askedAt: Date.now() }
			});
		waits(
			'invite',
			'Put the dentist on Friday at ten in my calendar',
			'hey sail put the dentist on friday at ten in my calendar',
			'Use create_event from calendar',
			'title: Dentist\nstart: Friday 10:00\nlength: 30 minutes'
		);
		await text('Say yes or no');
		await shot('asking');
		await press('Chat');
		await text('Claude wants to');
		await shot('asking-chat');
		await press('Home');
		waits(
			'task',
			'Have an agent add a dark mode to the app',
			'hey sail have an agent add a dark mode to the app',
			'Start a T3 Code thread in app',
			'Add a dark mode to the app. Follow the system setting by default, add a switch in Settings, and keep the current colours as the light theme.'
		);
		await text('Start a T3 Code thread in app');
		await shot('asking-t3');
		fake.set({ question: null, turn: moon });

		// A draft to send sits in its own box with a Copy button.
		const email = sampleTurn('email', 0, {
			request: 'Write a short email to Sam that I will be ten minutes late for the standup',
			heard: 'hey sail write a short email to sam that i will be ten minutes late for the standup',
			reply:
				"Here's a short email for Sam.\n\n```\nHi Sam,\n\nI'll be about ten minutes late for the standup. Start without me, and I'll catch up on the notes.\n\nThanks,\nAlex\n```"
		});
		fake.set({ phase: 'followup', turn: email });
		await text('Hi Sam,');
		await shot('draft');
		await press('Copy');
		await text('Copied');

		fake.set({
			phase: 'talking',
			turn: { ...moon, reply: 'On average about 384,400 kilometres. Light covers that in a' }
		});
		await text('Reading the answer');
		await shot('talking-streaming');

		fake.finish({ ...answered, note: null });
		fake.set({ phase: 'talking', turn: answered });
		await text('three days');
		await shot('talking');
		fake.set({ phase: 'followup' });
		await text('Anything else?');
		await shot('follow-up');
	},
	async chat() {
		await later();
		fake.set({ phase: 'followup' });
		// Typed at the moment a spoken request went out: the daemon refuses it.
		await press('Chat');
		await shot('chat', { fullPage: true });
		await press('Choose the model');
		await press(/^Opus/, '[role="radio"]');
		await press('High');
		await until('Opus High', async () =>
			(await page.all('button')).some((e) => /^Opus\s+High$/.test(e.text.trim()))
		);
		await shot('chat-model', { scrollY: 0 });
		await page.say('key Escape 0');
		await fill('Question', 'What is the time in Tokyo?\nAnd in New York?');
		await shot('chat-typing', { scrollY: 0 });
		fake.failNext('say', 'busy', 'Sail is still answering. Cancel it first.');
		await fill('Question', 'What is the time in Tokyo?');
		await press('Send');
		await text('still answering');
		await shot('busy', { scrollY: 0 });
	},
	async problems() {
		await later();
		fake.set({ phase: 'listening', route: null, muted: true });
		await text('The microphone is closed');
		await shot('muted');

		const failed = sampleTurn('japanese', 0, {
			request: 'Translate good morning into Japanese',
			status: 'failed',
			error: { code: 'limit', message: 'usage limit reached' }
		});
		fake.finish(failed);
		fake.set({
			muted: false,
			turn: failed,
			problems: [
				{ code: 'mic', message: 'pw-record stopped (1): no microphone found' },
				{
					code: 'intent',
					message:
						'The intent-1 model did not download (fetch failed). Sail hears requests only with its name and tries again when it restarts.'
				}
			]
		});
		await text('Needs attention');
		await shot('needs-attention');

		fake.set({ problems: [], turn: answered });
		await press('History');
		await shot('history', { fullPage: true });
		await shot('history-scrolled', { scrollY: 400 });
		await press(/book club/);
		await text('Show less');
		await shot('history-open', { fullPage: true });

		await press('Settings');
		await press('Status');
		await text('Running');
		await shot('settings-status', { fullPage: true });
		await press(/^History$/, '.settings button');
		await press('Clear history');
		await text('This cannot be undone');
		await shot('settings-clear', { fullPage: true });
		// The lit gear goes back to the tab the settings were opened from.
		await press('Settings');
		await gone('This cannot be undone');
		await press('Home');
	},
	async answers() {
		await inSettings();
		await press(/^Opus/, '[role="radio"]');
		await press('High');
		await until('High', async () =>
			(await page.all('[aria-checked="true"]')).some((e) => e.text.trim() === 'High')
		);
		await shot('settings-answers', full);
		fake.failNext('models', 'failed', 'Codex is not installed.');
		await press(/^Codex/);
		await text('Codex is not installed');
		await shot('settings-models-failed', full);
		await press(/^Claude/);
		await text('For hard questions');
		await settings('Welcome');
		await shot('settings-welcome', full);
		await press('Edit The open tasks in ~/Notes/todo.md');
		await fill('What Sail tells you', 'The open tasks in ~/Notes/home.md');
		await shot('settings-welcome-editing', full);
		await press('Save');
		await press('Delete The open tasks in ~/Notes/home.md');
		await gone('home.md');

		await settings('Listening');
		await shot('settings-listening', full);
		await fill(/^Name to call it/, 'mister AI, Sail');
		await settings('Listening');
		await text('needs no "Hey mister AI"');
		await shot('settings-name', full);
		await press(/^English and Dutch/);
		fake.set({ download: { model: 'parakeet-v3', done: 196e6, total: 487e6 } });
		await text('Downloading the speech model for Dutch');
		await shot('settings-downloading', full);
		fake.set({ download: { model: 'parakeet-v3', done: 487e6, total: 487e6 } });
		await text('Unpacking the speech model for Dutch');
		await shot('settings-unpacking', full);
		downloadFailed('download', 'The parakeet-v3 speech model did not download (fetch failed).');
		await text('could not set up the speech model for Dutch');
		await shot('settings-download-failed', full);
		fake.set({ problems: [], engines: { ...fake.status.engines, listen: 'parakeet-v3' } });
		await text('Sail answers in the language you speak');
		await shot('settings-dutch', full);
	},
	async sound() {
		await inSettings();
		const picked = (name) =>
			until(name, async () =>
				(await page.all('button')).some((e) => fits(e, name) && e.attrs['aria-checked'] === 'true')
			);
		await settings('Voice');
		await shot('settings-voice', full);
		await press('Warm');
		await picked('Warm');
		await shot('settings-voice-picked', full);
		await press('Faster');
		await picked('Faster');
		await shot('settings-speed', full);
		await settings('Sound');
		await text('Kitchen speaker');
		await shot('settings-sound', full);
		await press('Chime volume', 'input');
		await page.say('key Home 0');
		for (let i = 0; i < 3; i++) await page.say('key ArrowRight 0');
		await text('20%');
		await shot('settings-chimes', full);
		await press('Chimes when Sail listens and answers');
		await gone('Let go of the slider');
		await shot('settings-chimes-off', full);
		await press('Chimes when Sail listens and answers');
		await settings('Voice');
		fake.set({
			phase: 'listening',
			engines: { ...fake.status.engines, voice: null },
			download: { model: 'supertonic-3', done: 52e6, total: 128_774_318 }
		});
		await text('Downloading the voice');
		await shot('settings-voice-downloading', full);
		downloadFailed(
			'voice',
			'The supertonic-3 voice did not download (fetch failed). Sail shows answers without reading them and tries again when it restarts.'
		);
		await text('without reading them');
		await shot('settings-voice-failed', full);
		fake.set({ problems: [], engines: { ...fake.status.engines, voice: 'supertonic-3 M5' } });

		await settings('Sound');
		await press('Kitchen speaker');
		await press('USB Headset Analog Stereo');
		await text('Test the voice');
		await shot('settings-speakers', full);
		// This talk lasts until Stop.
		fake.set({ phase: 'talking', route: null });
		await text('Stop');
		await shot('settings-speakers-testing', full);
		await press('Stop');
		await text('Test the voice');
		fake.setSpeakers(
			SAMPLE_SPEAKERS.map((s) =>
				s.description === 'Kitchen speaker' ? { ...s, connected: false } : s
			)
		);
		await text('Not connected');
		await shot('settings-speakers-missing', full);
		fake.setSpeakers(null);
		await text('could not list the speakers');
		await shot('settings-speakers-failed', full);
	},
	async workout() {
		await later();
		// A workout on the first page, by the daemon's own state machine.
		const steer = (how) => call('steerRoutine', { do: how });
		await call('configure', { patch: { routines: { Workout: EXAMPLES.Workout } } });
		await call('runRoutine', { name: 'Workout' });
		await steer('next');
		await text('12 reps');
		await shot('workout-set');
		await press('Done');
		await text('Then Squats, set 2 of 3');
		await shot('workout-rest');
		await press('Pause');
		await text('Paused');
		await shot('workout-paused');
		await press('Go on');
		await call('mute');
		await text('The microphone is closed, so use the buttons.');
		await shot('workout-muted');
		await call('unmute');
		while (!fake.status.routine.set?.each.includes('seconds')) await steer('next');
		await text('0:42');
		await shot('workout-timed');
		await press('Stop');
		await text('Sail is listening');
		await call('configure', { patch: { routines: { Workout: null } } });
	},
	async timers() {
		await later();
		// Timers: starting one, one that runs next to one on hold, and one whose time is up.
		await press('Set a timer');
		await fill('Minutes', '8');
		await fill('What for, if you like', 'pasta');
		await shot('timer-new');
		await press('Start');
		await text('Pasta');
		await call('setTimer', { seconds: 5400 });
		await text('1 hour and 30 minutes');
		await call('steerTimer', {
			do: 'pause',
			id: fake.status.timers.find((t) => t.seconds === 5400).id
		});
		await text('Paused');
		await shot('timers');
		await call('setTimer', { seconds: 1, name: 'eggs' });
		await text('Say "stop", or stop it below.');
		await shot('timer-up');
		await call('steerTimer', { do: 'stop' });
		await gone('Pasta');

		await call('configure', { patch: { wakeWords: ['mister AI'] } });
		await text('"Hey mister AI"');
		await shot('listening-name');
		fake.set({ phase: 'talking', route: null });
		await text('Trying the voice');
		await shot('trying-voice');
		fake.set({
			phase: 'listening',
			problems: [
				{
					code: 'download',
					message:
						'The parakeet-v3 speech model did not download (fetch failed). Sail listens with moonshine-tiny-en and tries again when it restarts.'
				}
			]
		});
		await text('Needs attention');
		await shot('download-failed');
	},
	async commands() {
		await later();
		const routines = async () => (await answer('config')).config.routines;
		const whole = { fullPage: true };
		await settings('Commands');
		await shot('commands', whole);
		await press("Do Let's get to work now");
		await text('Step 1 of 4');
		await shot('commands-running', whole);
		await press('Stop');
		await gone('Step 1 of 4');

		await press("Change Let's get to work");
		await shot('command-change', whole);
		await fill('Name', 'Office');
		await press('Move step 2 up');
		await press('Remove step 3');
		await press('Save');
		await press('Change Office');
		const { Office, ...left } = await routines();
		assert.deepEqual(
			Office.steps.map((s) => s.do),
			['music', 'open', 'ask']
		);
		assert.deepEqual(Object.keys(left), ['Take a break']);
		await press('Remove');
		await text('Remove Office?');
		await shot('command-remove', whole);
		await press('Remove');
		await gone('Office');

		await press(/^Workout/);
		await shot('command-example', whole);
		await press('Save');
		await until('Change Workout', async () => (await routines()).Workout);
		assert.deepEqual((await routines()).Workout, EXAMPLES.Workout);

		await press('Make a command');
		await shot('command-new', whole);
		await press('Save');
		await text('Give it a name.');
		await fill('Name', 'Every step');
		await fill('Sentence 1', 'stop');
		for (const kind of ['Say', 'Open app', 'Music', 'Volume', 'Ask', 'Wait', 'Exercise'])
			await press(kind);
		await press('Save');
		await text('Sail needs "stop" itself');
		await fill('Sentence 1', 'every step');
		await press('Save');
		await text('Step 1: write what Sail says.');
		await shot('command-every-step', whole);
		await press('Cancel');

		await call('configure', { patch: { routines: { Workout: null, 'Take a break': null } } });
		await reload();
		await settings('Commands');
		await text('Examples to start from');
		await shot('commands-none', whole);
	},
	async tools() {
		await later();
		const whole = { fullPage: true };
		const tools = async () => (await answer('config')).config.tools;
		const picked = path.join(scratch, 'All tasks.md');
		fs.writeFileSync(picked, '- [ ] Call the plumber\n');
		await reload(picked);
		await settings('Tools');
		await shot('settings-tools', whole);

		// Where Sail looks something up: a town, a file, a server or a page.
		await shot('places-none');
		await press('Set town, Weather');
		await fill('Your town', 'Nowhere');
		await press('Find');
		await text('No town is called that');
		await fill('Your town', 'Antwerp');
		await press('Find');
		await text('Antwerp, Ohio, United States');
		await shot('places-town');
		await press('Antwerp, Flanders, Belgium');
		await press('Add, Tasks');
		await press('Pick a file');
		await shot('places-tasks');
		await press('Save');
		await press('Add, Anything else');
		await fill('What you find there', 'the opening hours of my gym');
		await fill('Address of a web page', 'https://gym.example/hours');
		await shot('places-other');
		await press('Save');
		await until('the gym', async () => (await tools()).sources.length === 3);
		assert.deepEqual(
			(await tools()).sources.map((s) => s.for),
			['weather', 'tasks', 'other']
		);
		await shot('places', whole);

		await press(/^mail/, '[role="checkbox"]');
		await until('mail is off', async () => !(await tools()).servers.mail.enabled);
		fake.setCheck('mail', { state: 'signIn' });
		fake.setCheck('home-assistant', {
			state: 'failed',
			reason: 'Nothing answers at homeassistant.local:8123.'
		});
		await press(/^mail/, '[role="checkbox"]');
		await text('Does not work now');
		await text('Wants you to sign in');
		await shot('settings-tools-broken', whole);

		// Adding a known tool: one click, and a sign-in in the browser.
		await press('Add a tool');
		await shot('add-tool', whole);
		fake.setCheck('notion', { state: 'signIn' });
		const release = fake.holdChecks();
		await press(/^Notion/);
		await text('Connecting to mcp.notion.com');
		await shot('add-tool-connecting', whole);
		release();
		await text('Sign in in your browser, and Sail adds it');
		await shot('add-tool-signing-in', whole);
		fake.finishSignIn();
		await text('Added. It looks things up without asking, and asks');
		await shot('add-tool-added', whole);
		assert.deepEqual((await tools()).servers.notion, {
			type: 'http',
			url: 'https://mcp.notion.com/mcp',
			headers: {},
			enabled: true,
			allow: ['search_pages', 'read_page'],
			unasked: [],
			category: 'notes',
			about: ''
		});

		// Known tools that want a key, an address or a folder.
		await press('Add a tool');
		await press(/^GitHub/);
		await shot('add-tool-github', whole);
		await fill('Key', 'made-up');
		fake.setCheck('github', { state: 'failed', reason: 'It did not accept the key.' });
		await press('Add');
		await text('It did not accept the key');
		await shot('add-tool-key-refused', whole);
		await press('Cancel');
		await press('Remove home-assistant');
		await text('Removed home-assistant');
		await press('Add a tool');
		await press(/^Home Assistant/);
		await shot('add-tool-home-assistant', whole);
		fake.setCheck('home-assistant', sampleCheck('home-assistant'));
		await fill('Key', 'made-up');
		await press('Add');
		await gone('Removed home-assistant');
		await reload('/home/you/Recipes');
		await settings('Tools');
		await press('Add a tool');
		await press(/^A folder/);
		await until('recipes', async () => (await tools()).servers.recipes);
		const { recipes } = (await tools()).servers;
		assert.equal(recipes.args.at(-1), '/home/you/Recipes');
		assert.equal(recipes.about, 'the files in /home/you/Recipes');

		// Taking over a tool from another app, with its key.
		await press('Add a tool');
		await press('Look in your other apps');
		await text('Found no tools in Claude Code');
		await shot('add-tool-no-others', whole);
		await press('Cancel');
		const notionThere = { type: 'http', url: 'https://mcp.notion.com/mcp' };
		otherApp('.claude.json', {
			notion: notionThere,
			sentry: {
				type: 'http',
				url: 'https://mcp.sentry.dev/mcp',
				headers: { Authorization: 'Bearer ${SENTRY_TOKEN}' }
			},
			books: {
				command: 'uvx',
				args: ['book-shelf-mcp', '--library', '/home/you/Books'],
				env: { SHELF_KEY: 'made-up' }
			}
		});
		otherApp('.gemini/settings.json', { notion: notionThere });
		await press('Add a tool');
		await press('Look in your other apps');
		await text('Tools in your other apps');
		assert.ok(!(await reads('made-up')));
		await shot('add-tool-others', whole);
		await press('Add sentry from Claude Code');
		await text('Key');
		await shot('add-tool-other-key', whole);
		await press('Cancel');
		await press('Add a tool');
		await press('Look in your other apps');
		await press('Add books from Claude Code');
		await until('books', async () => (await tools()).servers.books);
		assert.deepEqual((await tools()).servers.books.env, { SHELF_KEY: 'made-up' });
		await press('Remove books');
		await text('Removed books');

		// Pasting what the page of another tool says.
		const paste = 'Or paste what the page of another tool says';
		await press('Add a tool');
		await fill(paste, '{ "mcpServers": { "weather": {');
		await text('Sail cannot read this');
		await shot('add-tool-unreadable', whole);
		const weather = {
			command: 'npx',
			args: ['-y', 'weather-mcp'],
			env: { WEATHER_API_KEY: '<your key>' }
		};
		await fill(paste, JSON.stringify({ mcpServers: { weather } }, null, 2));
		await text('WEATHER_API_KEY');
		await shot('add-tool-pasted', whole);
		fake.setCheck('weather', {
			state: 'failed',
			reason: 'It stopped right away: WEATHER_API_KEY is not set'
		});
		await press('Add');
		await text('It stopped right away');
		await shot('add-tool-failed', whole);
		await fill(paste, 'https://mcp.example.com/mcp');
		fake.setCheck('example', { state: 'wantsKey' });
		await press('Add');
		await text('It wants a key.');
		await shot('add-tool-wants-key', whole);
		await press('Cancel');

		fake.setCheck('home-assistant', {
			state: 'failed',
			reason: 'Nothing answers at homeassistant.local:8123.'
		});
		await press('Change home-assistant');
		await text('Nothing answers at');
		fake.setCheck('home-assistant', sampleCheck('home-assistant'));
		await press('Check it again');
		await text('set_temperature');
		await shot('change-tool', whole);
		await press('Choose for each one');
		await press('set_temperature', '[role="checkbox"]');
		await text('It still asks after Claude read a web page');
		await shot('change-tool-each', whole);
		await press('Cancel');

		// Removing takes one click, and Undo brings back the key.
		const before = (await tools()).servers['home-assistant'];
		await press('Remove home-assistant');
		await text('Removed home-assistant');
		assert.equal(JSON.parse(await page.say('active')).text.trim(), 'Undo');
		await shot('remove-tool', whole);
		await page.say('key Enter 0');
		await gone('Removed home-assistant');
		assert.deepEqual((await tools()).servers['home-assistant'], before);
		assert.equal(before.headers.Authorization, 'Bearer made-up');
	},
	async phone() {
		await later();
		const whole = { fullPage: true };
		await settings('Phone');
		await shot('settings-phone-off');
		await press(/^Let your phone/, '[role="checkbox"]');
		await press('Pair a phone');
		await text('Scan this with Lull Sail');
		await shot('settings-phone-pairing', whole);
		const added = Date.now() - 86_400_000;
		fake.setPhones([
			{ id: 'a', name: 'Pixel 9 Pro', addedAt: added, connected: true },
			{ id: 'b', name: 'Old phone', addedAt: added, connected: false }
		]);
		await text('Paired phones');
		await gone('Scan this with Lull Sail');
		await press('Remove Old phone');
		await text('Remove Old phone?');
		await shot('settings-phone-paired', whole);
		await press('Remove');
		await gone('Old phone');
		fake.set({
			problems: [
				{
					code: 'phones',
					message:
						'Phones cannot connect: another program uses port 47800. Pick another in phone.port.'
				}
			]
		});
		await text('another program uses port');
		await shot('settings-phone-problem', whole);
	}
};

if (story) {
	open();
	try {
		await stories[story]();
	} finally {
		page.child.kill();
		await fake?.close();
		fs.rmSync(scratch, { recursive: true, force: true });
	}
} else {
	const built = path.join(scratch, 'lull-sail-window');
	execFileSync('scripts/fret.sh', ['build', '--stage', 'sail_window.fret', '-o', built], {
		stdio: ['ignore', 'ignore', 'inherit']
	});
	const told = Object.keys(stories).map(
		(name) =>
			new Promise((r) =>
				spawn(process.execPath, [process.argv[1], out, built, name], { stdio: 'inherit' }).once(
					'exit',
					r
				)
			)
	);
	const wrong = (await Promise.all(told)).filter((code) => code !== 0).length;
	fs.rmSync(scratch, { recursive: true, force: true });
	if (wrong) process.exit(1);
	console.log(`Saved in ${out}`);
}
