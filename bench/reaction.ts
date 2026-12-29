// Measures how long after the last sound of a short spoken order Sail carries it out, on the
// daemon as it runs live: microphone, voice detection, listening model, intent model, the call to
// Lull Music. Usage:
//   node bench/reaction.ts [--no-name] [--intent <folder with weights.bin and vocab.txt>] [--threads 2]
// Two of Sail's own voices say the orders below, with "Hey Sail" or, with --no-name, without it
// and after eleven quiet seconds. The microphone is a stand-in that plays them in real time. Lull
// Music is a stand-in that notes when an order arrives, so nothing on the computer changes. The
// models are the installed ones, except for an intent model given with --intent.
import fs from 'node:fs';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { INTENT_MODEL } from '../src/core/config.ts';

const { values } = parseArgs({
	options: {
		'no-name': { type: 'boolean', default: false },
		intent: { type: 'string' },
		threads: { type: 'string', default: '2' }
	}
});
const named = !values['no-name'];
const ORDERS: [text: string, tool: string][] = [
	['turn it up a bit.', 'set_volume'],
	['skip this song.', 'next_track'],
	['pause the music.', 'pause'],
	['turn the volume down, please.', 'set_volume'],
	['set the volume to thirty percent.', 'set_volume'],
	['a little quieter, please.', 'set_volume'],
	['play the previous song.', 'previous_track'],
	['make it a lot louder.', 'set_volume']
];
const RATE = 16_000;
const QUIET_S = named ? 3 : 11;
const CHUNK_MS = 20;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lull-reaction-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
const installed = path.join(
	process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'),
	'lull-sail',
	'models'
);
for (const xdg of ['config', 'data', 'state', 'cache']) {
	process.env[`XDG_${xdg.toUpperCase()}_HOME`] = path.join(dir, xdg);
	fs.mkdirSync(path.join(dir, xdg, 'lull-sail'), { recursive: true });
}
const models = path.join(dir, 'data', 'lull-sail', 'models');
fs.mkdirSync(models);
for (const model of fs.readdirSync(installed)) {
	fs.symlinkSync(path.join(installed, model), path.join(models, model));
}
if (values.intent) {
	fs.rmSync(path.join(models, INTENT_MODEL), { force: true });
	fs.symlinkSync(path.resolve(values.intent), path.join(models, INTENT_MODEL));
}
process.env.XDG_RUNTIME_DIR = dir;
process.env.LULL_SAIL_SOCKET = path.join(dir, 'daemon.sock');
process.env.LULL_DATABASE = path.join(dir, 'lull');
fs.mkdirSync(path.join(dir, 'lull', '.lull'), { recursive: true });
fs.writeFileSync(
	path.join(dir, 'config', 'lull-sail', 'config.json'),
	JSON.stringify({
		sounds: false,
		notifications: false,
		speak: { enabled: false },
		tools: { music: true, desktop: false },
		listen: { engine: 'parakeet-v3', threads: Number(values.threads) }
	})
);

// The recording, and when the last sound of each order ends in it.
const { loadVoice, STEPS } = await import('../src/engine/voice.ts');
const voice = await loadVoice(6);
const parts: Float32Array[] = [new Float32Array(RATE * 2)];
let length = RATE * 2;
const add = (part: Float32Array) => {
	parts.push(part);
	length += part.length;
};
const spoken: { text: string; tool: string; endsAt: number }[] = [];
for (const [i, [order, tool]] of ORDERS.entries()) {
	for (const sid of [0, 6]) {
		if (!named && sid !== (i % 2) * 6) continue;
		const text = named ? `Hey Sail, ${order}` : order[0]!.toUpperCase() + order.slice(1);
		const said = await voice.generateAsync({
			text,
			sid,
			speed: 1,
			generationConfig: { sid, speed: 1, numSteps: STEPS, extra: { lang: 'en' } }
		});
		const step = said.sampleRate / RATE;
		const clip = Float32Array.from(
			{ length: Math.floor(said.samples.length / step) },
			(_, n) => said.samples[Math.floor(n * step)]! * 0.4
		);
		let end = 0;
		for (let n = 0; n + 160 <= clip.length; n += 160) {
			const power = clip.subarray(n, n + 160).reduce((sum, s) => sum + s * s, 0) / 160;
			if (10 * Math.log10(power + 1e-12) > -50) end = n + 160;
		}
		spoken.push({ text, tool, endsAt: ((length + end) / RATE) * 1000 });
		add(clip);
		add(new Float32Array(RATE * QUIET_S));
	}
}
const recording = new Int16Array(length);
let seed = 1;
let at = 0;
for (const part of parts) {
	for (const sample of part) {
		seed = (seed * 16_807) % 2_147_483_647;
		const noise = (seed / 2_147_483_647 - 0.5) * 6e-4;
		recording[at++] = Math.max(-1, Math.min(1, sample + noise)) * 32_767;
	}
}

const bin = path.join(dir, 'bin');
fs.mkdirSync(bin);
fs.writeFileSync(path.join(dir, 'mic.raw'), Buffer.from(recording.buffer));
fs.writeFileSync(
	path.join(bin, 'pw-record'),
	`#!${process.execPath}
const fs = require('node:fs');
const data = fs.readFileSync(${JSON.stringify(path.join(dir, 'mic.raw'))});
const bytes = ${(CHUNK_MS * RATE * 2) / 1000};
const start = Date.now();
fs.writeFileSync(${JSON.stringify(path.join(dir, 'mic.start'))}, String(start));
let i = 0;
setInterval(() => {
	// A piece of sound is there once it was all said.
	for (; start + (i + 1) * ${CHUNK_MS} <= Date.now(); i++) {
		const piece = data.subarray(i * bytes, (i + 1) * bytes);
		process.stdout.write(piece.length ? piece : Buffer.alloc(bytes));
	}
}, 2);
`,
	{ mode: 0o755 }
);
process.env.PATH = `${bin}:${process.env.PATH}`;

const done: { tool: string; at: number }[] = [];
createServer((socket) =>
	socket.on('data', (line) => {
		const { tool } = JSON.parse(String(line)) as { tool: string };
		if (tool !== 'now_playing') done.push({ tool, at: Date.now() });
		const text = 'Playing "Song" by Band, on Files.\nAt 0:01 of 4:28.\nVolume 40 %, shuffle off.';
		socket.end(`${JSON.stringify({ text, error: false })}\n`);
	})
).listen(path.join(dir, 'lull-music.sock'));

const { startDaemon } = await import('../src/engine/daemon.ts');
const { fakeProvider } = await import('../src/engine/providers/fake.ts');
const daemon = await startDaemon({
	input: { kind: 'mic' },
	provider: fakeProvider(),
	log() {}
});
const before = process.cpuUsage();
await new Promise((r) => setTimeout(r, (length / RATE) * 1000));
const used = process.cpuUsage(before);
const start = Number(fs.readFileSync(path.join(dir, 'mic.start'), 'utf8'));
const waits: number[] = [];
for (const [i, { text, tool, endsAt }] of spoken.entries()) {
	const from = start + endsAt;
	const until = start + (spoken[i + 1]?.endsAt ?? Infinity);
	const first = done.find((d) => d.at > from - 500 && d.at < until - 500);
	if (first?.tool === tool) waits.push(first.at - from);
	const said = first ? `${first.tool} after ${Math.round(first.at - from)} ms` : 'nothing';
	console.log(`${text} -> ${said}`);
}
waits.sort((a, b) => a - b);
console.log(
	`${waits.length} of ${spoken.length} orders carried out, ` +
		`median ${Math.round(waits[waits.length >> 1] ?? NaN)} ms after the last sound, ` +
		`${Math.round(waits[0] ?? NaN)} to ${Math.round(waits.at(-1) ?? NaN)} ms. ` +
		`${((used.user + used.system) / 1e6).toFixed(1)} s of processor time for ${Math.round(length / RATE)} s of sound.`
);
await daemon.stop();
process.exit(0);
