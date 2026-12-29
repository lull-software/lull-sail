// Scores a packed intent model with Sail's own engine and rules, and times it.
//   node bench/intent/score.ts <folder with weights.bin and vocab.txt> [<folder with evenings.json>]
//     [--plain <all-MiniLM-L6-v2, packed the same way>] [--clinc <CLINC's data_full.json>]
//     [--massive <MASSIVE's en-US.jsonl>] [--show]
// exam.json and exam-orders.json are sentences the model never trained on. evenings.json, from
// data.py, holds what twenty dinner parties said, with the silence before each line: every one
// that counts as a request is a false start. With the evenings it also scores the user's own
// commands (alike.ts), next to matching words and, with --plain, the vectors of an untrained model.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { INTENTS, isForSail, SAME_COMMAND } from '../../src/core/intent.ts';
import { shortOrder, steersMusic } from '../../src/core/orders/heard.ts';
import { wakeWords } from '../../src/core/wake-name.ts';
import { loadIntentModel } from '../../src/engine/intent-files.ts';
import { reportKinds } from './kinds.ts';
import { EXAM, limitFor, PRACTICE, report, reportClinc, words, type Alike } from './alike.ts';

const { positionals, values } = parseArgs({
	allowPositionals: true,
	options: {
		plain: { type: 'string' },
		clinc: { type: 'string' },
		massive: { type: 'string' },
		show: { type: 'boolean', default: false }
	}
});
const [folder, evenings] = positionals;
if (!folder) throw new Error('Give the folder with weights.bin and vocab.txt.');
const read = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'));
const own = (file: string) => read(path.join(import.meta.dirname, file));
const load = (from: string) =>
	loadIntentModel(path.join(from, 'weights.bin'), path.join(from, 'vocab.txt'));
const model = load(folder);
const judges: Record<string, Alike> = { words, trained: model.alike };
if (values.plain) judges['untrained vectors'] = load(values.plain).alike;

interface Talk {
	/** Lines that steer the music, if it plays. */
	steer: number;
	/** For each judge, the chance of each line with each saved phrase, when it is not tiny. */
	matches: Record<string, number[]>;
}

// The evenings hold 87,613 lines, so eight copies of this script share them.
if (!isMainThread) {
	const { lines, phrases } = workerData as { lines: string[]; phrases: string[] };
	const names = Object.keys(judges);
	const talk: Talk = { steer: 0, matches: Object.fromEntries(names.map((name) => [name, []])) };
	for (const line of lines) {
		if (steersMusic(model.judge(line), line)) talk.steer++;
		for (const name of names)
			talk.matches[name]!.push(...judges[name]!(line, phrases).filter((c) => c >= 0.3));
	}
	parentPort!.postMessage(talk);
	process.exit();
}
const HELPERS = 8;
const listen = async (lines: string[], phrases: string[]): Promise<Talk> => {
	const parts = await Promise.all(
		Array.from(
			{ length: HELPERS },
			(_, n) =>
				new Promise<Talk>((resolve, reject) =>
					new Worker(new URL(import.meta.url), {
						argv: process.argv.slice(2),
						workerData: { lines: lines.filter((_, i) => i % HELPERS === n), phrases }
					})
						.on('message', resolve)
						.on('error', reject)
				)
		)
	);
	return {
		steer: parts.reduce((sum, p) => sum + p.steer, 0),
		matches: Object.fromEntries(
			Object.keys(judges).map((name) => [name, parts.flatMap((p) => p.matches[name]!)])
		)
	};
};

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

reportKinds(model.judge, values, values.show);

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
	const halves: Record<
		'tune' | 'test',
		{ hours: number; lines: { text: string; silence: number }[] }
	> = read(path.join(evenings, 'evenings.json'));
	const talk = {} as Record<string, Talk>;
	for (const [half, { hours, lines }] of Object.entries(halves)) {
		const starts = lines.filter(
			(l) => l.silence >= 3 && isForSail(model.judge(l.text), l.silence * 1000)
		);
		const quiet = starts.filter((l) => l.silence >= 10).length;
		console.log(
			`evenings, ${half} half: ${starts.length} false starts in ${hours.toFixed(1)} hours, ` +
				`${quiet} of them after ten quiet seconds`
		);
		talk[half] = await listen(
			lines.map((l) => l.text),
			(half === 'tune' ? PRACTICE : EXAM).map((c) => c.saved)
		);
		console.log(`evenings, ${half} half: ${talk[half].steer} lines steer the music, if it plays`);
	}
	const { tune, test } = halves;
	for (const [name, alike] of Object.entries(judges)) {
		const limit = limitFor(alike, talk.tune!.matches[name]!, tune.hours);
		report(name, alike, limit, talk.test!.matches[name]!, test.hours);
		if (values.clinc) reportClinc(name, alike, limit, values.clinc);
	}
	report(
		'trained, as Sail uses it',
		model.alike,
		SAME_COMMAND,
		talk.test!.matches.trained!,
		test.hours
	);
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
