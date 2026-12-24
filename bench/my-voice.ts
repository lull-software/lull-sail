// How well Sail tells one voice from another (src/core/voiceprint.ts, src/engine/speaker-model.ts).
//   uv run --with pyarrow,fsspec,aiohttp,requests,soundfile,scipy python -I bench/my-voice/get-vctk.py <folder>
//   node bench/my-voice.ts <folder> <speaker-model.onnx>
// The folder holds <speaker>-<number>.wav (16 kHz mono) and speakers.json: {"p225": "F", ...}.
// Each speaker enrols with 8 sentences and is tested with the others. "closest" is the other
// speaker of the same sex whose print is most like theirs, the nearest this data has to a sibling.
import { fork } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sherpa from 'sherpa-onnx-node';
import { average, ENROLL_SAMPLES, score } from '../src/core/voiceprint.ts';
import { loadSpeakerModel } from '../src/engine/speaker-model.ts';

const RATE = 16_000;
const TESTS = 8;
const ROOMS = ['close', 'room'] as const;
const KINDS = ['1 s', '2 s', 'sentence', 'then another'] as const;
type Vectors = number[][];
interface Voice {
	speaker: string;
	enrolled: Record<string, Vectors>;
	/** By room and kind. */
	tests: Record<string, Vectors[]>;
}

const [folder, model, share] = process.argv.slice(2);
if (!folder || !model) throw new Error('Usage: node bench/my-voice.ts <folder> <model.onnx>');
const clips: Record<string, string[]> = {};
for (const f of fs.readdirSync(path.join(folder, 'wav')).sort()) {
	(clips[f.split('-')[0]!] ??= []).push(path.join(folder, 'wav', f));
}
const speakers = Object.keys(clips);
const sex: Record<string, string> = JSON.parse(
	fs.readFileSync(path.join(folder, 'speakers.json'), 'utf8')
);

function random(seed: number) {
	return () => {
		seed = (seed * 1664525 + 1013904223) >>> 0;
		return seed / 2 ** 31 - 1;
	};
}

/** A mild room: 0.4 s of reverb about 10 dB below the voice, and noise 15 dB below it. */
function inRoom(x: Float32Array, seed: number): Float32Array {
	const next = random(seed);
	const taps = Array.from({ length: 160 }, () => {
		const at = Math.floor(((next() + 1) / 2) * 0.4 * RATE);
		return [at, 0.16 * next() * 10 ** ((-3 * at) / (0.4 * RATE))] as const;
	});
	const out = x.slice();
	for (const [at, gain] of taps) {
		for (let i = at; i < x.length; i++) out[i]! += gain * x[i - at]!;
	}
	const loud = Math.sqrt(out.reduce((s, v) => s + v * v, 0) / out.length);
	return out.map((v) => v + next() * loud * 0.31);
}

function read(file: string): Float32Array {
	const { samples } = sherpa.readWave(file, false);
	const peak = samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
	const loud = (v: number) => Math.abs(v) > peak * 0.08;
	return samples.slice(samples.findIndex(loud), samples.findLastIndex(loud));
}

const join = (...all: Float32Array[]) => Float32Array.from(all.flatMap((a) => Array.from(a)));

async function work(mine: string[]) {
	const vectors = loadSpeakerModel(model);
	for (const speaker of mine) {
		const voice: Voice = { speaker, enrolled: {}, tests: {} };
		const files = clips[speaker]!;
		const rivals = speakers.filter((s) => s !== speaker && sex[s] === sex[speaker]);
		for (const room of ROOMS) {
			const hear = async (x: Float32Array, seed: number) =>
				(await vectors(room === 'room' ? inRoom(x, seed) : x))!;
			voice.enrolled[room] = [];
			for (const [i, f] of files.slice(0, ENROLL_SAMPLES).entries()) {
				voice.enrolled[room].push(average(await hear(read(f), i + 1)));
			}
			for (const [i, f] of files.slice(ENROLL_SAMPLES, ENROLL_SAMPLES + TESTS).entries()) {
				const x = read(f);
				const rival = read(clips[rivals[i % rivals.length]!]!.at(-1)!);
				const cuts: Record<(typeof KINDS)[number], Float32Array> = {
					'1 s': x.slice(0, RATE),
					'2 s': x.slice(0, 2 * RATE),
					sentence: x,
					'then another': join(x, new Float32Array(0.3 * RATE), rival.slice(0, 2 * RATE))
				};
				for (const kind of KINDS) {
					(voice.tests[`${room}, ${kind}`] ??= []).push(await hear(cuts[kind], 100 + i));
				}
			}
		}
		await new Promise((sent) => process.send!(voice, sent));
	}
	process.disconnect!();
}

async function main() {
	const n = Math.max(1, Math.min(12, os.availableParallelism() - 4));
	const voices: Voice[] = [];
	await Promise.all(
		Array.from({ length: n }, (_, i) => {
			const child = fork(import.meta.filename, [folder!, model!, `${i}/${n}`]);
			child.on('message', (v: Voice) => voices.push(v));
			return new Promise<void>((resolve, reject) =>
				child.on('exit', (code) => (code ? reject(new Error(`worker exited ${code}`)) : resolve()))
			);
		})
	);
	const like = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i]!, 0);
	const share = (all: number[], t: number) =>
		`${((100 * all.filter((s) => s >= t).length) / all.length).toFixed(1)}%`.padStart(7);
	const thresholds = [0.4, 0.45, 0.5, 0.55, 0.6, 0.65];
	console.log(`${voices.length} speakers. Share of the sentences that Sail takes for the user:`);
	const table = (name: string, enrolledIn: string, testedIn: string) => {
		const prints = new Map(voices.map((v) => [v.speaker, average(v.enrolled[enrolledIn]!)]));
		for (const kind of KINDS) {
			const rows: Record<string, number[]> = {
				user: [],
				others: [],
				closest: [],
				'user, closest taught': [],
				'closest, taught': []
			};
			for (const v of voices) {
				const mine = prints.get(v.speaker)!;
				const rivals = voices.filter((o) => o !== v && sex[o.speaker] === sex[v.speaker]);
				const by = (o: Voice) => like(prints.get(o.speaker)!, mine);
				const closest = rivals.reduce((a, b) => (by(b) > by(a) ? b : a));
				const other = prints.get(closest.speaker)!;
				const scores = (o: Voice, taught: boolean) =>
					o.tests[`${testedIn}, ${kind}`]!.map((t) =>
						score(t, { mine, other: taught ? other : null })
					);
				rows.user!.push(...scores(v, false));
				rows['user, closest taught']!.push(...scores(v, true));
				if (kind === 'then another') continue;
				for (const o of rivals) rows.others!.push(...scores(o, false));
				rows.closest!.push(...scores(closest, false));
				rows['closest, taught']!.push(...scores(closest, true));
			}
			for (const [who, all] of Object.entries(rows)) {
				if (!all.length) continue;
				const cells = thresholds.map((t) => share(all, t)).join(' ');
				console.log(
					`${name.padEnd(22)} ${kind.padEnd(13)} ${who.padEnd(20)} ${cells}  n=${all.length}`
				);
			}
		}
	};
	console.log(' '.repeat(57) + thresholds.map((t) => String(t).padStart(7)).join(' '));
	table('close', 'close', 'close');
	table('room', 'room', 'room');
	table('taught close, in room', 'close', 'room');

	const before = process.memoryUsage.rss();
	const vectors = loadSpeakerModel(model!);
	const some = speakers.slice(0, 50).map((s) => read(clips[s]![0]!));
	await vectors(some[0]!);
	const start = performance.now();
	for (const x of some) await vectors(x);
	const ms = performance.now() - start;
	const seconds = some.reduce((sum, x) => sum + x.length / RATE, 0);
	console.log(
		`${some.length} sentences of ${(seconds / some.length).toFixed(1)} s: ${(ms / some.length).toFixed(0)} ms each, ` +
			`${Math.round((process.memoryUsage.rss() - before) / 1e6)} MB for the model`
	);
}

if (share) {
	const [i, n] = share.split('/').map(Number);
	await work(speakers.filter((_, at) => at % n! === i));
} else await main();
