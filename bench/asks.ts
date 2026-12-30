// How often Sail answers a question about the time, the weather or the to-do list by itself, and
// whether it read the question right.
//   node bench/asks.ts <folder of the intent model> [--show]
// The intent model says what a question is about, and src/core/lookup reads the moment, the town and
// the heading in it. bench/asks/ holds the sentences with what should come out. A wrong answer is
// worse than none: the provider answers what Sail passes on.
// Never look at exam.json to change a rule. It is only counted, also with --show.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { requestIn, isForSail } from '../src/core/intent.ts';
import { tasksAsk } from '../src/core/lookup/tasks.ts';
import { timeAsk } from '../src/core/lookup/time.ts';
import { weatherAsk } from '../src/core/lookup/weather.ts';
import { DAYS } from '../src/core/lookup/words.ts';
import { normalize } from '../src/core/text.ts';
import { loadIntentModel } from '../src/engine/intent-files.ts';

interface Item {
	text: string;
	ask: string;
	what?: 'time' | 'date' | 'day';
	when?: string;
	place?: string | null;
	about?: string | null;
}

const { positionals, values } = parseArgs({
	allowPositionals: true,
	options: { show: { type: 'boolean', default: false } }
});
const [folder] = positionals;
if (!folder) throw new Error('Give the folder with weights.bin and vocab.txt.');
const model = loadIntentModel(path.join(folder, 'weights.bin'), path.join(folder, 'vocab.txt'));
const ANSWERED = ['time', 'weather', 'tasks'];

/** What Sail reads in a question it answers itself, in the words of the test set. Null: passed on. */
function read({ text }: Item, headings: string[]): Partial<Item> | null {
	const ask = requestIn(model.judge(text));
	if (ask === 'time') {
		const a = timeAsk(text);
		return a && { ask, what: a.what, place: a.place };
	}
	if (ask === 'weather') {
		const a = weatherAsk(text);
		const when = typeof a?.when === 'number' ? DAYS[a.when]! : a?.when;
		return a && { ask, when, place: a.place };
	}
	if (ask === 'tasks') {
		const a = tasksAsk(text, headings);
		// Without dates in the file, the provider gets what is due.
		return a && !a.dated ? { ask, about: a.about?.[0] ?? null } : null;
	}
	return null;
}

const plain = (s: string | null | undefined) =>
	normalize(s ?? '').replace(/^(?:the|my|our|a) /, '');

function isRight(item: Item, got: Partial<Item>): boolean {
	if (got.ask !== item.ask) return false;
	if (item.ask === 'time') return got.what === (item.what === 'time' ? 'time' : 'date');
	if (item.ask === 'weather')
		return got.when === item.when && plain(got.place) === plain(item.place);
	return plain(got.about) === plain(item.about);
}

for (const file of ['practice', 'exam']) {
	const items = JSON.parse(
		fs.readFileSync(path.join(import.meta.dirname, `asks/${file}.json`), 'utf8')
	) as Item[];
	const headings = items.flatMap((i) => (i.about ? [i.about] : []));
	const judged = items.map((item) => {
		const got = read(item, headings);
		return { item, got, did: got ? (isRight(item, got) ? 'right' : 'wrong') : 'passed on' };
	});
	for (const kind of [...ANSWERED, 'email', 'calendar', 'timer', 'claude']) {
		const mine = judged.filter(({ item }) => item.ask === kind);
		const count = (did: string) => mine.filter((j) => j.did === did).length;
		console.log(
			`${file}, ${kind}: ${ANSWERED.includes(kind) ? `${count('right')} answered right, ` : ''}` +
				`${count('wrong')} wrong, ${count('passed on')} passed on, of ${mine.length}`
		);
	}
	// Said to someone else, after ten quiet seconds and without the name.
	const talk = judged.filter(({ item }) => item.ask === 'other');
	const taken = talk.filter(({ item, got }) => got && isForSail(model.judge(item.text), 10_000));
	console.log(`${file}, said to someone else: ${taken.length} of ${talk.length} answered`);
	if (!values.show || file === 'exam') continue;
	for (const { item, got, did } of judged)
		if (did === 'wrong' || (did === 'passed on' && ANSWERED.includes(item.ask)))
			console.log(`  ${did}: ${item.text} ${JSON.stringify(got)}`);
}
