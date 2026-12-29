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
import { encodeWav } from '../src/engine/audio.ts';
import { createSpeechEngine } from '../src/engine/speech.ts';
import { clip, segments } from './spoken-clip.ts';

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
if (values.clips) fs.mkdirSync(values.clips, { recursive: true });
const ear = await createSpeechEngine(
	{ engine: values.engine, threads: Number(values.threads) } as SpeechConfig,
	[]
);

async function clipOf(item: Item, sid: number): Promise<Float32Array> {
	if (!values.clips) return clip(item.text, item.lang, sid);
	const wav = path.join(values.clips, `${item.id}-${VOICES[sid]}.wav`);
	if (!fs.existsSync(wav)) {
		fs.writeFileSync(wav, encodeWav(await clip(item.text, item.lang, sid)));
	}
	return sherpa.readWave(wav).samples;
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
