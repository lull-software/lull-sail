// Gives the sound part in Fret and the one in TypeScript the same input, and says where they differ.
//
// Usage: node scripts/sound.ts [--whisper <model>] [<file.wav>...]   compares. Ends with 1 when something differs.
//        node scripts/sound.ts --measure <runs> <file.wav>           processor time and memory of listening to a file
//
// A second session, in the voices of Supertonic, is made on the spot. Both sides read the installed models, and the one in Fret needs
// sherpa-onnx-2.0.4 among them. It is built first: scripts/fret.sh build scripts/sound.fret -o <program>, named in SOUND.
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { clip } from '../bench/spoken-clip.ts';
import { INTENT_MODEL, type SpeechConfig } from '../src/core/config.ts';
import { modelText } from '../src/core/intent.ts';
import { sentences, speakable } from '../src/core/spoken.ts';
import { average, score } from '../src/core/voiceprint.ts';
import { concat, encodeWav, wavFile } from '../src/engine/audio.ts';
import { RATE, samplesOf } from '../src/engine/feedback.ts';
import { loadIntentModel } from '../src/engine/intent-files.ts';
import { createListener } from '../src/engine/listener.ts';
import { modelFile, type ModelId } from '../src/engine/models.ts';
import { loadSpeakerModel } from '../src/engine/speaker-model.ts';
import { createSpeechEngine } from '../src/engine/speech.ts';
import { createVoice, loadVoice, STEPS } from '../src/engine/voice.ts';

interface Stretch {
	frame: number;
	samples: number;
	hash: string;
	words: Record<string, string>;
	vectors: number[][];
}
interface Heard {
	stretches: Stretch[];
	pauses: number[];
	vad_frames: number;
	noise_floor_db: number;
}
interface Facts {
	heard: Heard[];
	chances: number[][];
	alike: number[][];
	/** Samples in each text as the model made it, and as it was said: without the silence around a sentence. */
	made: number[];
	spoken: number[];
}

const CHIMES = ['wake', 'done', 'cancel', 'error', 'ring'] as const;
const VOLUMES = [1, 40, 100];
const PHRASES = ['make it louder', 'start my workout', 'what should I wear today'];
const SAY = [
	'Canberra is the capital of Australia.',
	'It rains until four. After that it stays dry, and the sun comes out around six.',
	'Your timer of 25 minutes is over. The pasta is ready!'
];
/** Another voice for each, so that the speaker scores have something to tell apart. */
const SESSION: [string, string, number][] = [
	['Hey Sail, what is the tallest mountain in Europe?', 'en', 0],
	['Did you remember to close the garage door this morning?', 'en', 5],
	['Turn it down a little.', 'en', 1],
	[
		'I think we should paint the kitchen yellow. Or maybe a very light green, like the one at the office.',
		'en',
		7
	],
	['Hey Sail, hoe laat vertrekt de laatste trein naar Gent?', 'nl', 2],
	['Stop.', 'en', 9]
];

const quantized = (samples: Float32Array) =>
	encodeWav(samples.map((s) => (s * 32768) / 32767)).subarray(44);
const hash = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');

async function listen(
	file: string,
	on: {
		segment: (samples: Float32Array, frame: number) => unknown;
		pause?: (frame: number) => void;
	}
) {
	const waiting: [Float32Array, number][] = [];
	const listener = createListener({
		vadModel: modelFile('silero-vad', 'silero_vad.onnx'),
		onSpeechStart: () => {},
		onSegment: (s) => waiting.push([s, listener.stats().frames]),
		onPause: () => on.pause?.(listener.stats().frames)
	});
	const drain = async () => {
		for (const [samples, frame] of waiting.splice(0)) await on.segment(samples, frame);
	};
	await new Promise<void>((resolve, reject) =>
		wavFile(file, false).start(
			async (frame) => {
				listener.push(frame);
				await drain();
			},
			(e) => (e ? reject(e) : resolve())
		)
	);
	listener.flush();
	await drain();
	return listener.stats();
}

async function facts(
	wavs: string[],
	ears: SpeechConfig[],
	texts: string[],
	into: string
): Promise<Facts> {
	const engines = await Promise.all(ears.map((e) => createSpeechEngine(e, ['sail'])));
	const speakers = loadSpeakerModel();
	const heard: Heard[] = [];
	for (const wav of wavs) {
		const stretches: Stretch[] = [];
		const pauses: number[] = [];
		const stats = await listen(wav, {
			pause: (frame) => pauses.push(frame),
			segment: async (samples, frame) => {
				const words: Record<string, string> = {};
				for (const e of engines) words[e.label] = await e.transcribe(samples);
				const vectors = (await speakers(samples)) ?? [];
				stretches.push({
					frame,
					samples: samples.length,
					hash: hash(quantized(samples)),
					words,
					vectors
				});
			}
		});
		heard.push({
			stretches,
			pauses,
			vad_frames: stats.vadFrames,
			noise_floor_db: stats.noiseFloorDb
		});
	}
	for (const e of engines) e.close();
	const intent = loadIntentModel(
		modelFile(INTENT_MODEL, 'weights.bin'),
		modelFile(INTENT_MODEL, 'vocab.txt')
	);
	const tts = await loadVoice(4);
	const made: number[] = [];
	for (const text of SAY) {
		let samples = 0;
		for (const s of sentences(text)) {
			const generationConfig = { sid: 0, speed: 1, numSteps: STEPS, extra: { lang: 'en' } };
			samples += (
				await tts.generateAsync({ text: speakable(s, 'en'), sid: 0, speed: 1, generationConfig })
			).samples.length;
		}
		made.push(samples);
	}
	const spoken: number[] = [];
	for (const [i, text] of SAY.entries()) {
		const file = path.join(into, `ts-${i}.wav`);
		const voice = createVoice(
			() => ({ enabled: true, voice: 'F1', speed: 1, threads: 4, speakers: [] }) as never,
			{ kind: 'file', file }
		);
		const { script, done } = voice.talk(new AbortController().signal);
		script.add(text, 'en');
		script.end();
		await done;
		voice.close();
		spoken.push((fs.statSync(file).size - 44) / 2);
	}
	return {
		heard,
		chances: texts.map((t) => intent.judge(t)),
		alike: texts.map((t) => intent.alike(t, PHRASES)),
		made,
		spoken
	};
}

const apart = (a: number[][], b: number[][]) =>
	Math.max(0, ...a.flatMap((row, i) => row.map((x, j) => Math.abs(x - (b[i]?.[j] ?? Infinity)))));

/** How alike each stretch is to the first one's voice, which stands for the user. */
function scores(stretches: Stretch[]): number[] {
	const mine = average(stretches[0]!.vectors);
	return stretches.map((s) => (s.vectors.length ? score(s.vectors, { mine, other: null }) : 0));
}

async function compare(wavs: string[], whisper: string | null) {
	const into = fs.mkdtempSync(path.join(os.tmpdir(), 'sail-sound-'));
	try {
		const made = path.join(into, 'voices.wav');
		const clips: Float32Array[] = [];
		for (const [text, lang, voice] of SESSION) clips.push(await clip(text, lang, voice));
		fs.writeFileSync(made, encodeWav(concat(clips)));
		wavs = [...wavs, made];

		const texts = (
			JSON.parse(fs.readFileSync('bench/corpus.json', 'utf8')) as { text: string }[]
		).map((s) => s.text);
		const inside = ['moonshine-tiny-en', 'parakeet-v3'] as const;
		const ears: SpeechConfig[] = inside.map((engine) => ({ engine, threads: 2 }));
		if (whisper)
			ears.push({
				engine: 'whisper.cpp',
				model: whisper as never,
				threads: 4,
				language: 'en',
				server: 'whisper-server'
			});
		const request = path.join(into, 'request.json');
		fs.writeFileSync(
			request,
			JSON.stringify({
				wavs,
				engines: inside,
				whisper,
				sentences: texts.map(modelText),
				phrases: PHRASES.map(modelText),
				chimes: CHIMES,
				volumes: VOLUMES,
				say: SAY.map((t) =>
					sentences(t)
						.map((s) => speakable(s, 'en'))
						.join('\n')
				),
				into
			})
		);
		const program = promisify(execFile)(process.env.SOUND!, ['facts', request], {
			maxBuffer: 1 << 28
		});
		const [ts, { stdout }] = await Promise.all([facts(wavs, ears, texts, into), program]);
		const fret = JSON.parse(stdout) as Facts;

		let wrong = 0;
		const say = (what: string, same: boolean, more = '') => {
			if (!same) wrong++;
			console.log(`${same ? 'same  ' : 'DIFFER'} ${what}${more && `: ${more}`}`);
		};
		const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
		for (const [i, a] of ts.heard.entries()) {
			const b = fret.heard[i]!;
			const name = path.basename(wavs[i]!);
			const of = <T>(h: Heard, f: (s: Stretch) => T) => h.stretches.map(f);
			say(
				`${name}: ${a.stretches.length} stretches of speech, start, end and every sample`,
				equal(
					of(a, (s) => [s.frame, s.samples, s.hash]),
					of(b, (s) => [s.frame, s.samples, s.hash])
				)
			);
			say(`${name}: ${a.pauses.length} pauses`, equal(a.pauses, b.pauses));
			say(`${name}: ${a.vad_frames} frames to the VAD`, a.vad_frames === b.vad_frames);
			say(
				`${name}: noise floor`,
				Math.abs(a.noise_floor_db - b.noise_floor_db) < 1e-9,
				`${a.noise_floor_db.toFixed(3)} dB`
			);
			for (const label of Object.keys(a.stretches[0]?.words ?? {})) {
				const pairs = a.stretches.map((s, n) => [s.words[label], b.stretches[n]?.words[label]]);
				const other = pairs.filter(([x, y]) => x !== y);
				say(
					`${name}: words of ${label}`,
					!other.length,
					other.map(([x, y]) => `"${x}" and "${y}"`).join('; ')
				);
			}
			const off = apart([scores(a.stretches)], [scores(b.stretches)]);
			say(
				`${name}: speaker scores`,
				off < 1e-5,
				`${scores(a.stretches)
					.map((s) => s.toFixed(2))
					.join(' ')}, at most ${off.toExponential(1)} apart`
			);
		}
		const chances = apart(ts.chances, fret.chances);
		say(
			`intent: ${texts.length} sentences, ${ts.chances[0]!.length} chances each`,
			chances < 1e-6,
			`at most ${chances.toExponential(1)} apart`
		);
		const alike = apart(ts.alike, fret.alike);
		say(
			`intent: as alike to ${PHRASES.length} phrases`,
			alike < 1e-6,
			`at most ${alike.toExponential(1)} apart`
		);
		let step = 0;
		for (const c of CHIMES) {
			for (const v of VOLUMES) {
				const [a, b] = [
					encodeWav(samplesOf(c, v), RATE),
					fs.readFileSync(path.join(into, `${c}-${v}.wav`))
				];
				if (a.length !== b.length) step = Infinity;
				else
					for (let i = 0; i < a.length; i += 2)
						step = Math.max(step, Math.abs(a.readInt16LE(i) - b.readInt16LE(i)));
			}
		}
		say(
			`chimes: ${CHIMES.length} at ${VOLUMES.length} volumes`,
			step <= 1,
			`at most ${step} of 32768 apart`
		);
		const lengths = (key: 'made' | 'spoken') =>
			ts[key].map((n, i) => `${n} and ${fret[key][i]}`).join(', ');
		say('speech: samples made', equal(ts.made, fret.made), lengths('made'));
		// Supertonic starts from random noise, so how much silence is cut off differs from run to run in either version.
		const near = ts.spoken.every((n, i) => Math.abs(n - fret.spoken[i]!) < 0.2 * n);
		say('speech: samples said, within 20%', near, lengths('spoken'));
		process.exitCode = wrong ? 1 : 0;
	} finally {
		fs.rmSync(into, { recursive: true });
	}
}

/** What `listen` prints at its end, in both versions: what Linux counted for the program. */
interface Used {
	stretches: number;
	stat: string;
	status: string;
}

async function listenOnce(file: string) {
	const ear = await createSpeechEngine({ engine: 'moonshine-tiny-en', threads: 2 }, []);
	const intent = loadIntentModel(
		modelFile(INTENT_MODEL, 'weights.bin'),
		modelFile(INTENT_MODEL, 'vocab.txt')
	);
	let stretches = 0;
	await listen(file, {
		segment: async (samples) => {
			intent.judge(await ear.transcribe(samples));
			stretches++;
		}
	});
	const of = (name: string) => fs.readFileSync(`/proc/self/${name}`, 'utf8');
	console.log(JSON.stringify({ stretches, stat: of('stat'), status: of('status') } satisfies Used));
}

function measure(runs: number, file: string) {
	const sides = {
		TypeScript: [process.execPath, import.meta.filename],
		Fret: [process.env.SOUND!]
	};
	const found = Object.keys(sides).map((name) => ({ name, rows: [] as number[][] }));
	for (let run = 0; run < runs; run++) {
		for (const side of found) {
			const [program, ...rest] = sides[side.name as keyof typeof sides];
			const since = performance.now();
			const out = JSON.parse(
				execFileSync(program!, [...rest, 'listen', file], { encoding: 'utf8' })
			) as Used;
			const wall = (performance.now() - since) / 1000;
			const ticks = out.stat.slice(out.stat.lastIndexOf(')') + 2).split(' ');
			const mb = (key: string) =>
				Number(new RegExp(`${key}:\\s+(\\d+)`).exec(out.status)![1]) / 1024;
			side.rows.push([
				out.stretches,
				(Number(ticks[11]) + Number(ticks[12])) / 100,
				wall,
				mb('VmHWM'),
				mb('VmRSS')
			]);
		}
	}
	const names = ['stretches', 'processor s', 'wall s', 'peak MB', 'MB at the end'];
	for (const { name, rows } of found) {
		const cells = names.map((what, i) => {
			const sorted = rows.map((r) => r[i]!).sort((a, b) => a - b);
			const show = (n: number) => n.toFixed(what.endsWith(' s') ? 2 : 0);
			return `${what} ${show(sorted[sorted.length >> 1]!)} (${show(sorted[0]!)} to ${show(sorted.at(-1)!)})`;
		});
		console.log(`${name}, ${runs} runs, median and range: ${cells.join(', ')}`);
	}
}

const args = process.argv.slice(2);
if (args[0] === 'listen') await listenOnce(args[1]!);
else if (args[0] === '--measure') measure(Number(args[1]), args[2]!);
else if (args[0] === '--whisper') await compare(args.slice(2), args[1]!);
else await compare(args, null);
