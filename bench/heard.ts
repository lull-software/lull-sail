// Measures what Sail makes of speech on the daemon's own path: the loudness gate and voice
// detector cut the clip, the speech model writes it down, and the fixed rules judge it. Usage:
//   node bench/heard.ts [--engine parakeet-v3] [--threads 2] [--corpus <file>] [--clips <folder>] [--quiet] [--verbose]
// Sail's ten voices each say every sentence, the English ones only for a Moonshine model. The
// clips in bench/stt have silence around them, which the voice detector takes away here. The voices
// differ a little each time, so --clips keeps the clips to judge two versions on the same ones.
// --quiet judges each sentence as the first one after a quiet while (src/core/wakeup.ts).
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import sherpa from 'sherpa-onnx-node';
import { VOICES, type SpeechConfig } from '../src/core/config.ts';
import { ruleGate } from '../src/core/gate.ts';
import { wakeWords } from '../src/core/wake-name.ts';
import { FRAME, SAMPLE_RATE, encodeWav } from '../src/engine/audio.ts';
import { createListener } from '../src/engine/listener.ts';
import { modelFile } from '../src/engine/models.ts';
import { createSpeechEngine } from '../src/engine/speech.ts';
import { STEPS, loadVoice } from '../src/engine/voice.ts';

interface Item {
	id: string;
	route: string;
	text: string;
	lang: 'en' | 'nl';
	name?: string;
}

const { values } = parseArgs({
	options: {
		engine: { type: 'string', default: 'parakeet-v3' },
		threads: { type: 'string', default: '2' },
		corpus: { type: 'string' },
		clips: { type: 'string' },
		quiet: { type: 'boolean', default: false },
		verbose: { type: 'boolean', default: false }
	}
});
const dutch = values.engine === 'parakeet-v3';
const file = values.corpus ?? new URL('./corpus.json', import.meta.url);
const data = JSON.parse(fs.readFileSync(file, 'utf8')) as Item[] | { items: Item[] };
const items = (Array.isArray(data) ? data : data.items).filter(
	(i) => i.route !== 'short' && (dutch || i.lang === 'en')
);
let tts: ReturnType<typeof loadVoice> | null = null;
if (values.clips) fs.mkdirSync(values.clips, { recursive: true });
const ear = await createSpeechEngine(
	{ engine: values.engine, threads: Number(values.threads) } as SpeechConfig,
	[]
);

/** A fixed seed, so every run hears the same room. */
let seed = 1;
const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 6e-4;

/** The sentence at 16 kHz with a second of quiet room before and after it. */
async function clip(text: string, lang: string, sid: number): Promise<Float32Array> {
	const generationConfig = { sid, speed: 1, numSteps: STEPS, extra: { lang } };
	// Dutch voices read "Sail" by Dutch spelling rules, as in bench/stt/clips.py.
	const spoken = lang === 'nl' ? text.replaceAll('Sail', 'Seel') : text;
	const said = await (
		await (tts ??= loadVoice(4))
	).generateAsync({ text: spoken, sid, speed: 1, generationConfig });
	const step = said.sampleRate / SAMPLE_RATE;
	const length = Math.floor(said.samples.length / step);
	const out = new Float32Array(length + 2 * SAMPLE_RATE).map(noise);
	for (let i = 0; i < length; i++) {
		const at = Math.floor(i * step);
		const part = i * step - at;
		const sample = said.samples[at]! * (1 - part) + (said.samples[at + 1] ?? 0) * part;
		out[SAMPLE_RATE + i]! += sample * 0.4;
	}
	return out;
}

async function clipOf(item: Item, sid: number): Promise<Float32Array> {
	if (!values.clips) return clip(item.text, item.lang, sid);
	const wav = path.join(values.clips, `${item.id}-${VOICES[sid]}.wav`);
	if (!fs.existsSync(wav)) {
		fs.writeFileSync(wav, encodeWav(await clip(item.text, item.lang, sid)));
	}
	return sherpa.readWave(wav).samples;
}

function segments(samples: Float32Array): Float32Array[] {
	const found: Float32Array[] = [];
	const listener = createListener({
		vadModel: modelFile('silero-vad', 'silero_vad.onnx'),
		onSpeechStart: () => {},
		onSegment: (s) => found.push(s)
	});
	for (let i = 0; i + FRAME <= samples.length; i += FRAME) {
		listener.push(samples.slice(i, i + FRAME));
	}
	listener.flush();
	return found;
}

let utterances = 0;
let empty = 0;
let requests = 0;
let missed = 0;
let background = 0;
let sentOn = 0;
const wall: number[] = [];
for (const item of items) {
	const wake = wakeWords(item.name ? ['sail', item.name] : ['sail']);
	for (const [sid, voice] of VOICES.entries()) {
		const texts: string[] = [];
		for (const samples of segments(await clipOf(item, sid))) {
			const t0 = performance.now();
			texts.push(await ear.transcribe(samples));
			wall.push(performance.now() - t0);
		}
		utterances += texts.length;
		empty += texts.filter((t) => !t).length;
		const verdicts = texts.map((t) =>
			ruleGate(t, wake, false, { quiet: values.quiet, before: '' })
		);
		const heard = verdicts.some((v) => v !== 'model' && v.route !== 'none');
		const wanted = item.route !== 'none';
		if (wanted) requests++;
		else background++;
		if (wanted && !heard) missed++;
		if (!wanted && heard) sentOn++;
		if (values.verbose && wanted !== heard) console.log(voice, item.text, '->', texts);
	}
}
wall.sort((a, b) => a - b);
console.log({
	engine: ear.label,
	sentences: items.length,
	utterances,
	empty,
	requestsMissed: `${missed} of ${requests}`,
	backgroundSentOn: `${sentOn} of ${background}`,
	medianMs: Math.round(wall[Math.floor(wall.length / 2)]!)
});
process.exit(0);
