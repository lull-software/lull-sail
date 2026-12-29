// How often Sail understands what the user says to a workout (src/core/routines/steering.ts), on the
// daemon's own path: the voice detector cuts the clip, the speech model writes it down, and the
// words are looked up. Usage:
//   node bench/steering.ts [--engine parakeet-v3] [--only pause,skip] [--sentences] [--verbose]
// Sail's ten voices each say every phrase once, the Dutch ones only for Parakeet. --only takes a
// part, to run parts side by side. --sentences listens as Sail does while no workout runs.
import { parseArgs } from 'node:util';
import { VOICES, type SpeechConfig } from '../src/core/config.ts';
import { guideWord, SAID, type Guide } from '../src/core/routines/steering.ts';
import { wakeWords } from '../src/core/wake-name.ts';
import { createSpeechEngine } from '../src/engine/speech.ts';
import { clip, segments } from './spoken-clip.ts';

const { values } = parseArgs({
	options: {
		engine: { type: 'string', default: 'moonshine-tiny-en' },
		only: { type: 'string' },
		sentences: { type: 'boolean', default: false },
		verbose: { type: 'boolean', default: false }
	}
});
const ear = await createSpeechEngine({ engine: values.engine, threads: 2 } as SpeechConfig, []);
const wake = wakeWords(['sail']);

const only = values.only?.split(',');
const langs = values.engine === 'parakeet-v3' ? (['en', 'nl'] as const) : (['en'] as const);
let all = 0;
let understood = 0;

for (const lang of langs) {
	for (const [guide, phrases] of Object.entries(SAID[lang]) as [Guide, string[]][]) {
		if (only && !only.includes(guide)) continue;
		for (const phrase of phrases) {
			const missed: string[] = [];
			for (const sid of VOICES.keys()) {
				const texts: string[] = [];
				for (const samples of segments(await clip(phrase, lang, sid), !values.sentences)) {
					texts.push(await ear.transcribe(samples));
				}
				const right = texts.some((t) => guideWord(t, wake)?.guide === guide);
				all++;
				if (right) understood++;
				else missed.push(texts.join(' | '));
			}
			const count = VOICES.length - missed.length;
			console.log(`${guide}: ${phrase}: ${count} of ${VOICES.length}`);
			if (values.verbose && missed.length) console.log('  ', missed);
		}
	}
}
console.log(JSON.stringify({ engine: ear.label, only: values.only, understood, all }));
process.exit(0);
