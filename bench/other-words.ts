// How often Sail starts a command of the user's own from other words than the saved ones, through
// all of its rules (src/core/routines/phrase.ts), and how often by accident.
//   node bench/other-words.ts <model folder> <evenings.json>
// The commands and the sentences are the exam of bench/intent/sentences/alike-exam.json. The
// evenings are the half that the limit was not picked on.
import fs from 'node:fs';
import path from 'node:path';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { heardPhrase } from '../src/core/routines/phrase.ts';
import type { Routines } from '../src/core/routines/routine.ts';
import { wakeWords } from '../src/core/wake-name.ts';
import { loadIntentModel } from '../src/engine/intent-files.ts';
import { EXAM } from './intent/alike.ts';

interface Line {
	text: string;
	silence: number;
}

const [folder, evenings] = process.argv.slice(2);
if (!folder || !evenings) {
	throw new Error('usage: node bench/other-words.ts <model folder> <evenings.json>');
}
const { alike } = loadIntentModel(path.join(folder, 'weights.bin'), path.join(folder, 'vocab.txt'));
const wake = wakeWords(['sail']);
const routine = (phrase: string) => ({
	enabled: true,
	phrases: [phrase],
	steps: [{ do: 'wait' as const, seconds: 1 }]
});
const all: Routines = Object.fromEntries(EXAM.map((c) => [c.saved, routine(c.saved)]));
const starts = (text: string, silence: number, routines: Routines, model = true) => {
	const said = { text, silenceMs: silence * 1000, before: null };
	const heard = heardPhrase(said, routines, wake, model ? alike : undefined);
	return heard && 'routine' in heard ? heard.routine : null;
};

const HELPERS = 8;
if (!isMainThread) {
	const lines = workerData as Line[];
	parentPort!.postMessage(lines.filter((l) => starts(l.text, l.silence, all)).length);
} else {
	for (const [how, name] of [
		['after the name', 'Hey Sail, '],
		['without the name', '']
	] as const) {
		for (const model of [false, true]) {
			const count = (kind: 'same' | 'not') =>
				EXAM.flatMap((c) =>
					c[kind].filter((t) => starts(name + t, 10, { [c.saved]: routine(c.saved) }, model))
				).length;
			const total = (kind: 'same' | 'not') => EXAM.flatMap((c) => c[kind]).length;
			console.log(
				`${how}, ${model ? 'words and model' : 'words alone'}: ` +
					`${count('same')} of ${total('same')} started it, ` +
					`${count('not')} of ${total('not')} near misses did`
			);
		}
	}
	const { hours, lines } = (
		JSON.parse(fs.readFileSync(evenings, 'utf8')) as Record<
			string,
			{ hours: number; lines: Line[] }
		>
	).test!;
	const counts = await Promise.all(
		Array.from(
			{ length: HELPERS },
			(_, n) =>
				new Promise<number>((resolve, reject) =>
					new Worker(new URL(import.meta.url), {
						argv: process.argv.slice(2),
						workerData: lines.filter((_, i) => i % HELPERS === n)
					})
						.on('message', resolve)
						.on('error', reject)
				)
		)
	);
	const wrong = counts.reduce((a, b) => a + b);
	console.log(
		`talk: ${wrong} lines in ${hours.toFixed(1)} hours start one of ${EXAM.length} commands`
	);
}
