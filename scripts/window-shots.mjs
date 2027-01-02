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
	sampleHistory,
	sampleStatus,
	sampleTurn,
	startFakeDaemon
} from '../app/scripts/fake-daemon.mjs';

// Works the window the way app/scripts/screenshots.mjs works the Electron one. window-shots.sh starts it in a home of its own.

const out = process.argv[2];
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'window-shots-'));
const socket = path.join(scratch, 'run/daemon.sock');
const SIZES = { desktop: [1100, 760], phone: [390, 844], narrow: [360, 760] };
const [WIDE, HIGH] = SIZES.desktop;

const [, , , program, story] = process.argv;
// A daemon that takes its time and then does not start.
const bin = path.join(scratch, 'bin');
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, 'lull-sail'), '#!/bin/sh\nexec sleep 3\n', { mode: 0o755 });

let page;
function open() {
	const child = spawn(program, [], {
		env: {
			...process.env,
			PATH: `${bin}:${process.env.PATH}`,
			LULL_SAIL_SOCKET: socket,
			FRET_STAGE: `${WIDE}x${HIGH}@2`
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
async function reload() {
	await page.say('wait 50');
	page.child.stdin.write('quit\n');
	await page.ended;
	open();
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
const settings = (name) => press(name, '.settings .way');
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
