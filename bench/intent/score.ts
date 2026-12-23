// Scores a packed intent model with Sail's own engine and rules, and times it.
//   node bench/intent/score.ts <folder with weights.bin and vocab.txt> [<folder with evenings.json>]
// exam.json and exam-orders.json are sentences the model never trained on. evenings.json, from
// data.py, holds what twenty dinner parties said, with the silence before each line: every one
// that counts as a request is a false start.
import fs from 'node:fs';
import path from 'node:path';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { INTENTS, isForSail } from '../../src/core/intent.ts';
import { shortOrder, steersMusic } from '../../src/core/orders/heard.ts';
import { wakeWords } from '../../src/core/wake-name.ts';
import { loadIntentModel } from '../../src/engine/intent.ts';

const [folder, evenings] = process.argv.slice(2);
if (!folder) throw new Error('Give the folder with weights.bin and vocab.txt.');
const read = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'));
const own = (file: string) => read(path.join(import.meta.dirname, file));
const model = loadIntentModel(path.join(folder, 'weights.bin'), path.join(folder, 'vocab.txt'));

// The evenings hold 87,613 lines, so eight copies of this script share them.
if (!isMainThread) {
	const lines = workerData as string[];
	parentPort!.postMessage(lines.filter((l) => steersMusic(model.judge(l), l)).length);
	process.exit();
}
const HELPERS = 8;
const steering = (lines: string[]): Promise<number> =>
	Promise.all(
		Array.from(
			{ length: HELPERS },
			(_, n) =>
				new Promise<number>((resolve, reject) =>
					new Worker(new URL(import.meta.url), {
						argv: [folder],
						workerData: lines.filter((_, i) => i % HELPERS === n)
					})
						.on('message', resolve)
						.on('error', reject)
				)
		)
	).then((counts) => counts.reduce((a, b) => a + b));

const exam: { text: string; to: 'sail' | 'other'; kind: string }[] = own('sentences/exam.json');
for (const [after, silence] of [
	['ten quiet seconds', 10_000],
	['three quiet seconds', 3_000]
] as const) {
	const yes = exam.filter((i) => isForSail(model.judge(i.text), silence));
	const count = (to: string) =>
		`${yes.filter((i) => i.to === to).length} of ${exam.filter((i) => i.to === to).length}`;
	console.log(
		`after ${after}: requests heard ${count('sail')}, talk taken for one ${count('other')}`
	);
}

const wake = wakeWords(['sail']);
const order = (text: string, judge?: (text: string) => number[]) => {
	const found = shortOrder(`Sail, ${text}`, wake, judge);
	return typeof found === 'string' ? found : (found?.do ?? null);
};
type Order = { text: string; do: string; lang?: string };
const sets: [string, Order[]][] = [
	['exam-orders', own('sentences/exam-orders.json')],
	[
		'bench/quick, English',
		['practice', 'first', 'second']
			.flatMap((f): Order[] => own(`../quick/${f}.json`))
			.filter((i) => i.lang === 'en')
	]
];
for (const [name, items] of sets) {
	const orders = items.filter((i) => i.do !== 'claude').length;
	for (const [who, answer] of [
		['rules', (t: string) => order(t)],
		['rules, then the model', (t: string) => order(t, model.judge)]
	] as const) {
		const said = items.map((i) => [i.do, answer(i.text)] as const);
		const right = said.filter(([want, got]) => got === want).length;
		const wrong = said.filter(([want, got]) => got && got !== want).length;
		console.log(`${name}, ${who}: ${right} of ${orders} orders, ${wrong} wrong in ${items.length}`);
	}
}

if (evenings) {
	const halves: Record<string, { hours: number; lines: { text: string; silence: number }[] }> =
		read(path.join(evenings, 'evenings.json'));
	for (const [half, { hours, lines }] of Object.entries(halves)) {
		const starts = lines.filter(
			(l) => l.silence >= 3 && isForSail(model.judge(l.text), l.silence * 1000)
		);
		const quiet = starts.filter((l) => l.silence >= 10).length;
		console.log(
			`evenings, ${half} half: ${starts.length} false starts in ${hours.toFixed(1)} hours, ` +
				`${quiet} of them after ten quiet seconds`
		);
		const steered = await steering(lines.map((l) => l.text));
		console.log(`evenings, ${half} half: ${steered} lines steer the music, if it plays`);
	}
}

const texts = sets.flatMap(([, items]) => items.map((i) => i.text));
for (const t of texts) model.judge(t);
const took = texts.map((t) => {
	const start = performance.now();
	model.judge(t);
	return performance.now() - start;
});
took.sort((a, b) => a - b);
const at = (share: number) => took[Math.floor(share * (took.length - 1))]!.toFixed(1);
console.log(
	`a decision: median ${at(0.5)} ms, 99% within ${at(0.99)} ms (${took.length} sentences)`
);
if (INTENTS.length !== model.judge('hello').length) throw new Error('The labels do not match.');
