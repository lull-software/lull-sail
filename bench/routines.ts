// How often a phrase of the user's own (src/core/routines/) is said by accident.
//   node bench/routines.ts <evenings.json>
// The file holds what twenty dinner parties said, in two halves (docs/benchmarks.md, "Without the
// name"). Every sentence of one half is taken as a phrase and looked for in the other half, by how
// many words it has. Then some phrases people may pick go through Sail's own rules over all of it,
// and so do the words that steer a workout.
import fs from 'node:fs';
import { heardPhrase } from '../src/core/routines/phrase.ts';
import { plainPhrase } from '../src/core/routines/routine.ts';
import { guideWord } from '../src/core/routines/steering.ts';
import { wakeWords } from '../src/core/wake-name.ts';

interface Half {
	hours: number;
	lines: { text: string; silence: number; plain: string }[];
}

const PICKED = [
	"wake up let's get to work",
	"let's get to work",
	'time to start the day',
	'good night everyone',
	'start my workout',
	"let's do this",
	'here we go',
	'dinner is ready',
	'movie time',
	"let's go"
];

const file = process.argv[2];
if (!file) throw new Error('usage: node bench/routines.ts <evenings.json>');
const { tune, test } = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<'tune' | 'test', Half>;
for (const l of [...tune.lines, ...test.lines]) l.plain = plainPhrase(l.text);
const hours = tune.hours + test.hours;

for (const quiet of [-Infinity, 3]) {
	for (const words of [1, 2, 3, 4, 5, 6]) {
		let phrases = 0;
		let said = 0;
		for (const [from, to] of [
			[tune, test],
			[test, tune]
		] as const) {
			const picked = new Set(
				from.lines.map((l) => l.plain).filter((p) => p.split(' ').length === words)
			);
			phrases += picked.size;
			for (const l of to.lines) {
				if (l.silence >= quiet && picked.has(l.plain)) said++;
			}
		}
		console.log(
			JSON.stringify({
				words,
				after: quiet > 0 ? `${quiet} s of silence` : 'anything',
				phrases,
				// Each half was searched for the phrases of the other, so half of the hours per phrase.
				saidPer100Hours: Number(((said / phrases / (hours / 2)) * 100).toFixed(3))
			})
		);
	}
}

const routines = Object.fromEntries(
	PICKED.map((phrase) => [
		phrase,
		{ enabled: true, phrases: [phrase], steps: [{ do: 'wait' as const, seconds: 1 }] }
	])
);
const wake = wakeWords(['sail']);
const said = new Map<string, number>();
const started = new Map<string, number>();
const add = (counts: Map<string, number>, key: string) =>
	counts.set(key, (counts.get(key) ?? 0) + 1);
for (const { text, silence, plain } of [...tune.lines, ...test.lines]) {
	add(said, plain);
	const heard = heardPhrase({ text, silenceMs: silence * 1000, before: null }, routines, wake);
	if (heard && 'routine' in heard) add(started, heard.routine);
}
for (const phrase of PICKED) {
	const counts = { said: said.get(plainPhrase(phrase)) ?? 0, started: started.get(phrase) ?? 0 };
	console.log(JSON.stringify({ phrase, ...counts }));
}

const steered = new Map<string, number>();
for (const { text, plain } of [...tune.lines, ...test.lines]) {
	if (guideWord(text, wake)) add(steered, plain);
}
const times = [...steered.values()].reduce((a, b) => a + b, 0);
console.log(JSON.stringify({ steering: times, hours, ...Object.fromEntries(steered) }));
