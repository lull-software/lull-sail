// Counts how often Sail interrupts itself when its voice comes out of speakers and back in through
// the microphone, and whether someone who talks over it is still heard. Usage:
//   node bench/own-voice.ts [--room far|desk|loud|hall] [--say <words over the answer>]
//     [--answers 3] [--from <which of the six answers first>] [--engine parakeet-v3]
//     [--sail <a built lull-sail>] [--louder=<dB, for who talks over it>]
// The daemon runs as it does live, on a PipeWire of its own, so nothing plays on the computer's
// speakers and its microphone stays closed. The room is made up: the voice is distorted as by a
// small speaker, delayed, echoed by the walls and mixed with noise. `--say` is said by another of
// Sail's voices two seconds into every answer. First that voice asks something, so Sail knows how
// loud the user is. The models are the installed ones. Without `--sail`
// it runs the TypeScript version.
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
	options: {
		room: { type: 'string', default: 'desk' },
		say: { type: 'string' },
		louder: { type: 'string', default: '0' },
		answers: { type: 'string', default: '3' },
		engine: { type: 'string', default: 'parakeet-v3' },
		from: { type: 'string', default: '0' },
		sail: { type: 'string' }
	}
});

/** Levels in dBFS at the microphone. `drive` is how hard the speaker distorts. */
const ROOMS = {
	far: { echoDb: -38, delayMs: 20, rt60: 0.3, drive: 0.1 },
	desk: { echoDb: -32, delayMs: 12, rt60: 0.4, drive: 0.2 },
	loud: { echoDb: -24, delayMs: 8, rt60: 0.5, drive: 0.4 },
	/** The worst case: a hard room, and speakers that clip and are louder than the user. */
	hall: { echoDb: -16, delayMs: 25, rt60: 0.9, drive: 8 }
} as const;
const room = ROOMS[values.room as keyof typeof ROOMS];
if (!room)
	throw new Error(`No room "${values.room}". Pick one of ${Object.keys(ROOMS).join(', ')}.`);
const USER_DB = -24;
const NOISE_DB = -62;
const RATE = 16_000;

const ANSWERS = [
	'The heart of a blue whale weighs about as much as a small car. It beats only eight times a minute while the whale dives. Its largest vessels are wide enough for a child to crawl through.',
	'Bread rises because yeast eats sugar and gives off gas. The gluten in the flour holds the bubbles in place. A cold kitchen makes the dough slow, so give it another hour.',
	'Your train leaves at twenty past seven from platform four. There is a delay of six minutes near Mechelen. You will still make the connection in Brussels.',
	'The first lighthouse was built in Alexandria over two thousand years ago. It stood more than a hundred metres tall. An earthquake brought it down in the fourteenth century.',
	'De winkel is vandaag open tot zes uur. Morgen blijft hij de hele dag dicht. Je kan er maandag vanaf negen uur weer terecht.',
	'I found three meetings for tomorrow. The first one is with Anna about the budget at ten. The other two are after lunch and overlap by fifteen minutes.'
];

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'own-voice-'));
const installed = path.join(
	process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'),
	'lull-sail',
	'models'
);
const children: ChildProcess[] = [];
process.on('exit', () => {
	for (const c of children) c.kill('SIGKILL');
	fs.rmSync(dir, { recursive: true, force: true });
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(130));

for (const xdg of ['config', 'data', 'state', 'cache']) {
	process.env[`XDG_${xdg.toUpperCase()}_HOME`] = path.join(dir, xdg);
	fs.mkdirSync(path.join(dir, xdg, 'lull-sail'), { recursive: true });
}
const models = path.join(dir, 'data', 'lull-sail', 'models');
fs.mkdirSync(models);
for (const model of fs.readdirSync(installed)) {
	fs.symlinkSync(path.join(installed, model), path.join(models, model));
}
process.env.XDG_RUNTIME_DIR = dir;
process.env.LULL_SAIL_SOCKET = path.join(dir, 'daemon.sock');
process.env.LULL_DATABASE = path.join(dir, 'lull');
process.env.DBUS_SESSION_BUS_ADDRESS = 'disabled:';
for (const name of ['PIPEWIRE_REMOTE', 'PIPEWIRE_RUNTIME_DIR', 'PULSE_SERVER'])
	delete process.env[name];
fs.mkdirSync(path.join(dir, 'lull', '.lull'), { recursive: true });
fs.writeFileSync(
	path.join(dir, 'config', 'lull-sail', 'config.json'),
	JSON.stringify({
		listen: { engine: values.engine, threads: 2 },
		sounds: false,
		notifications: false,
		welcome: { enabled: false }
	})
);

// A null sink as the speaker, and a microphone that gives what is played into `mic-in`.
fs.writeFileSync(
	path.join(dir, 'pipewire.conf'),
	`context.properties = { core.daemon = true core.name = pipewire-0 default.clock.rate = 48000 }
context.spa-libs = { audio.convert.* = audioconvert/libspa-audioconvert support.* = support/libspa-support }
context.modules = [
	{ name = libpipewire-module-protocol-native }
	{ name = libpipewire-module-metadata }
	{ name = libpipewire-module-spa-node-factory }
	{ name = libpipewire-module-client-node }
	{ name = libpipewire-module-access }
	{ name = libpipewire-module-adapter }
	{ name = libpipewire-module-link-factory }
	{ name = libpipewire-module-session-manager }
	{ name = libpipewire-module-loopback args = {
		audio.position = [ MONO ]
		capture.props = { media.class = Audio/Sink node.name = mic-in }
		playback.props = { media.class = Audio/Source node.name = mic priority.session = 2000 }
	} }
]
context.objects = [
	{ factory = spa-node-factory args = { factory.name = support.node.driver node.name = Dummy-Driver priority.driver = 20000 } }
	{ factory = adapter args = {
		factory.name = support.null-audio-sink node.name = room node.description = "Room"
		media.class = Audio/Sink audio.position = [ FL FR ] priority.session = 2000
	} }
]
`
);

function start(cmd: string, args: string[], stdin: 'pipe' | 'ignore' = 'ignore'): ChildProcess {
	const child = spawn(cmd, args, { stdio: [stdin, 'pipe', 'pipe'] });
	child.stderr!.on('data', (d: Buffer) => log(cmd, d));
	children.push(child);
	return child;
}
const logs = fs.createWriteStream(path.join(dir, 'log'));
const log = (cmd: string, d: Buffer) => logs.write(`${cmd}: ${d.toString()}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(what: string, check: () => Promise<boolean> | boolean, ms = 30_000) {
	const end = Date.now() + ms;
	while (!(await check())) {
		if (Date.now() > end) throw new Error(`Timed out: ${what}`);
		await sleep(100);
	}
}

// Notes each start of the player, so a pause shows as one more.
const starts = path.join(dir, 'starts');
fs.writeFileSync(starts, '');
const bin = path.join(dir, 'bin');
fs.mkdirSync(bin);
const real = process.env
	.PATH!.split(':')
	.map((p) => path.join(p, 'pw-play'))
	.find((p) => fs.existsSync(p))!;
fs.writeFileSync(
	path.join(bin, 'pw-play'),
	`#!/bin/sh\necho x >> "${starts}"\nexec "${real}" "$@"\n`,
	{ mode: 0o755 }
);
const played = () => fs.readFileSync(starts, 'utf8').length / 2;

start('pipewire', ['-c', path.join(dir, 'pipewire.conf')]);
await until('PipeWire', () => fs.existsSync(path.join(dir, 'pipewire-0')));
start('wireplumber', ['--profile', 'policy']);
await sleep(1500);

// ---- the room ----

const gain = (db: number) => 10 ** (db / 20);
/** The speech level of Sail's voice as it is written to the player, measured on its samples. */
const VOICE_DB = -20;

function walls(rt60: number, delayMs: number): Float32Array {
	const h = new Float32Array(Math.round(0.8 * rt60 * RATE));
	const at = Math.round((delayMs / 1000) * RATE);
	let seed = 7;
	const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 1073741824 - 1;
	for (let i = at; i < h.length; i++) h[i] = 0.12 * rand() * 10 ** ((-3 * (i - at)) / RATE / rt60);
	h[at] = 1;
	return h;
}

class Room {
	private h = walls(room.rt60, room.delayMs);
	private past = new Float32Array(this.h.length + RATE);
	private at = 0;
	user: Float32Array | null = null;
	private userAt = 0;
	next(x: number): number {
		const n = this.past.length;
		this.at = (this.at + 1) % n;
		// tanh clips, and the offset makes it uneven as a small speaker is.
		const k = room.drive;
		this.past[this.at] = (Math.tanh(k * x * 3 + 0.2) - Math.tanh(0.2)) / (3 * k);
		let y = 0;
		let j = this.at;
		const { h, past } = this;
		for (let i = 0; i < h.length; i++) {
			y += h[i]! * past[j]!;
			j = j === 0 ? n - 1 : j - 1;
		}
		y *= gain(room.echoDb - VOICE_DB);
		y += gain(NOISE_DB) * (Math.random() + Math.random() + Math.random() - 1.5) * 2;
		if (this.user) {
			y += this.user[this.userAt++]!;
			if (this.userAt >= this.user.length) this.user = null;
		}
		return Math.max(-1, Math.min(1, y));
	}
	say(samples: Float32Array) {
		this.userAt = 0;
		this.user = samples;
	}
}
const air = new Room();
const raw = [
	'--raw',
	'--rate',
	String(RATE),
	'--channels',
	'1',
	'--format',
	'f32',
	'--latency',
	'20ms'
];
const speaker = start('pw-record', [
	...raw,
	'--target',
	'room',
	'-P',
	'{ stream.capture.sink = true }',
	'-'
]);
const mic = spawn(real, [...raw, '--target', 'mic-in', '-'], { stdio: ['pipe', 'ignore', 'pipe'] });
children.push(mic);
/** Whether the microphone's player runs. What is written before that would wait in its pipe. */
let heardBack = false;
let clickAt = 0;
/** When the speaker last played something. */
let loudAt = 0;
const hears = { since: 0, samples: 0, behind: 0 };
let carry = Buffer.alloc(0);
speaker.stdout!.on('data', (d: Buffer) => {
	const data = Buffer.concat([carry, d]);
	const n = data.length >> 2;
	hears.since ||= Date.now();
	hears.samples += n;
	const late = Date.now() - hears.since - (1000 * hears.samples) / RATE;
	hears.behind = Math.max(hears.behind, late);
	const out = Buffer.alloc(n * 4);
	for (let i = 0; i < n; i++) out.writeFloatLE(air.next(data.readFloatLE(i * 4)), i * 4);
	carry = Buffer.from(data.subarray(n * 4));
	if (heardBack) mic.stdin!.write(out);
	for (let i = 0; i < n; i++) if (Math.abs(data.readFloatLE(i * 4)) > 0.02) loudAt = Date.now();
	if (!clickAt && out.some((_, i) => i % 4 === 0 && Math.abs(data.readFloatLE(i)) > 0.3))
		clickAt = Date.now();
});

// A click through the speaker shows how late the room reaches the microphone. More than a sound
// card takes would be the fault of this script, and the echo canceller would pay for it.
mic.stdin!.write(Buffer.alloc(RATE / 50));
await sleep(500);
heardBack = true;
let backAt = 0;
const ear = start('pw-record', [...raw, '--target', 'mic', '-']);
ear.stdout!.on('data', (d: Buffer) => {
	for (let i = 0; i + 4 <= d.length && !backAt; i += 4)
		if (clickAt && Math.abs(d.readFloatLE(i)) > 0.05) backAt = Date.now();
});
await sleep(1000);
const click = spawn(real, [...raw, '--target', 'room', '-'], {
	stdio: ['pipe', 'ignore', 'ignore']
});
const tick = Buffer.alloc(RATE * 4 * 0.5);
for (let i = 4000; i < 4400; i++) tick.writeFloatLE(i % 40 < 20 ? 0.9 : -0.9, i * 4);
click.stdin!.end(tick);
await until('the click', () => backAt > 0, 5000);
ear.kill('SIGKILL');
console.log(`the room reaches the microphone after ${backAt - clickAt} ms`);

// ---- Sail and the answers ----

const { loadVoice, trim, STEPS } = await import('../src/engine/voice.ts');
const { connect } = await import('../src/client.ts');

async function userSays(text: string, db = USER_DB): Promise<Float32Array> {
	const tts = await loadVoice(4);
	const sid = 8;
	const a = await tts.generateAsync({
		text,
		sid,
		speed: 1,
		generationConfig: { sid, speed: 1, numSteps: STEPS, extra: { lang: 'en' } }
	});
	const s = trim(new Float32Array(a.samples));
	const step = a.sampleRate / RATE;
	const out = new Float32Array(Math.floor(s.length / step));
	for (let i = 0; i < out.length; i++) {
		let sum = 0;
		const from = Math.floor(i * step);
		const to = Math.max(from + 1, Math.floor((i + 1) * step));
		for (let j = from; j < to; j++) sum += s[j]!;
		out[i] = sum / (to - from);
	}
	const rms = Math.sqrt(out.reduce((t, v) => t + v * v, 0) / out.length);
	return out.map((v) => (v * gain(db)) / rms);
}
const words = values.say ? await userSays(values.say, USER_DB + Number(values.louder)) : null;

const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
const [program, ...first] = values.sail
	? [path.resolve(values.sail)]
	: [process.execPath, 'src/cli.ts'];
const daemon = spawn(program!, [...first, 'daemon', '--fake-provider'], {
	cwd: path.resolve(import.meta.dirname, '..'),
	env,
	stdio: ['ignore', 'pipe', 'pipe']
});
children.push(daemon);
daemon.stdout!.on('data', (d: Buffer) => log('daemon', d));
daemon.stderr!.on('data', (d: Buffer) => log('daemon', d));
await until('the daemon', () => fs.existsSync(process.env.LULL_SAIL_SOCKET!));
const client = await connect(process.env.LULL_SAIL_SOCKET!);
const status = () => client.call('status');
await until('the microphone', async () => (await status()).stats.audioSeconds > 2);

const historyFile = path.join(dir, 'state', 'lull-sail', 'history.jsonl');
const history = () =>
	(fs.existsSync(historyFile) ? fs.readFileSync(historyFile, 'utf8') : '')
		.split('\n')
		.filter(Boolean)
		.map((l) => JSON.parse(l) as { heard: string; status: string; typed: boolean });

air.say(await userSays('Hey Sail, what is the capital of Australia?'));
await until('the request', () => history().length > 0);
await until('quiet', async () => (await status()).phase === 'listening');

let pauses = 0;
let cutOff = 0;
let own = 0;
for (let i = 0; i < Number(values.answers); i++) {
	const before = { starts: played(), turns: history().length };
	await client.call('say', {
		text: ANSWERS[(i + Number(values.from)) % ANSWERS.length]!,
		aloud: true
	});
	await until('the answer to start', () => played() > before.starts);
	let quiet: number | null = null;
	if (words) {
		await sleep(2000);
		const said = Date.now();
		air.say(words);
		// Sail pauses 0.6 s between its sentences.
		await until('quiet', () => Date.now() - Math.max(loudAt, said) > 900, 60_000);
		quiet = loudAt - said;
	}
	const began = Date.now();
	await until(
		'the answer to end',
		async () => (await status()).phase === 'listening',
		120_000
	).catch((e) => console.log(String(e)));
	const turns = history().slice(before.turns + 1);
	const extra = played() - before.starts - 1;
	const spoken = turns.filter((t) => !t.typed);
	pauses += Math.max(0, extra - spoken.length);
	if (spoken.length) cutOff++;
	own += spoken.length;
	console.log(
		`answer ${i + 1}: player started ${extra + 1}x, ${((Date.now() - began) / 1000).toFixed(1)} s` +
			(quiet === null ? '' : `, quiet ${quiet} ms after the user started`) +
			(spoken.length
				? `, then heard: ${spoken.map((t) => JSON.stringify(t.heard)).join(', ')}`
				: '')
	);
}
if (hears.behind > 100) console.log(`sound at most ${Math.round(hears.behind)} ms behind`);
console.log(
	`${values.room}: ${values.answers} answers, ${pauses} pauses, ${cutOff} answers followed by ${own} requests`
);
if (hears.behind > 250) {
	console.log(
		`The sound fell ${Math.round(hears.behind)} ms behind: too busy, this run does not count.`
	);
	process.exit(1);
}
process.exit(0);
