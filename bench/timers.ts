// How well Sail tells an order about a timer from everything else (src/core/timers/order.ts).
//   node bench/timers.ts [--show] [--model <folder of the intent model>]
//     [--spoken parakeet-v3|moonshine-tiny-en]
// With the intent model it also reads the ones the rules do not know (src/core/timers/heard.ts).
// bench/timers/ holds sentences with what should happen: `do`, "claude" for the provider, with the `seconds` and the
// `name` of the timer. The sentences of bench/quick count too: none that is about the music or for
// the provider may touch a timer, unless it is about a timer itself.
// --spoken has five of Sail's voices say the sentences of spoken.json, and reads what the speech model
// makes of them, on the daemon's own path. It takes about a minute and makes no sound.
// A wrong action is worse than a miss: the provider still carries out what this passes on.
// Never look at exam.json to change a rule. It is only scored, also with --show.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import type { SpeechConfig } from '../src/core/config.ts';
import { requestIn } from '../src/core/intent.ts';
import { withoutTheName } from '../src/core/orders/command.ts';
import { timerHeard } from '../src/core/timers/heard.ts';
import { timerOrder } from '../src/core/timers/order.ts';
import { wakeWords } from '../src/core/wake-name.ts';
import { loadIntentModel } from '../src/engine/intent-files.ts';

interface Item {
	text: string;
	do: string;
	lang: 'en' | 'nl';
	seconds?: number;
	name?: string;
}

const { values } = parseArgs({
	options: {
		show: { type: 'boolean', default: false },
		model: { type: 'string' },
		spoken: { type: 'string' }
	}
});
const { show, spoken } = values;
const wake = wakeWords(['sail']);
const model =
	values.model &&
	loadIntentModel(path.join(values.model, 'weights.bin'), path.join(values.model, 'vocab.txt'));
const orderIn = (text: string) =>
	timerOrder(text, wake) ??
	(model && requestIn(model.judge(withoutTheName(text, wake))) === 'timer'
		? timerHeard(text, wake)
		: null);
const read = (file: string) =>
	JSON.parse(fs.readFileSync(path.join(import.meta.dirname, file), 'utf8')) as Item[];

/** What Sail makes of a sentence: the order that is meant, with another name, another one, or none. */
function judge(item: Item, heard: string): 'right' | 'other name' | 'wrong' | 'none' {
	const got = orderIn(heard);
	// Nothing rings here, so "the alarm" is the one of the house.
	if (!got || (got.do !== 'set' && got.which.alarm && item.do === 'claude')) return 'none';
	const about = got.do === 'set' ? got : got.which;
	if (got.do !== item.do || about.seconds !== (item.seconds ?? null)) return 'wrong';
	if (about.name === (item.name ?? null)) return 'right';
	// A new timer with another name still rings in time.
	return got.do === 'set' ? 'other name' : 'wrong';
}

function score(file: string, items: Item[]) {
	const judged = items.map((item) => ({ item, did: judge(item, `Hey Sail, ${item.text}`) }));
	const orders = judged.filter(({ item }) => item.do !== 'claude');
	const wrong = judged.filter(({ did }) => did === 'wrong');
	const missed = orders.filter(({ did }) => did === 'none');
	console.log(
		JSON.stringify({
			file,
			orders: orders.length,
			right: orders.filter(({ did }) => did === 'right').length,
			missed: missed.length,
			others: items.length - orders.length,
			otherName: judged.filter(({ did }) => did === 'other name').length,
			wrongActions: wrong.length
		})
	);
	if (!show || file.includes('exam')) return;
	for (const { item, did } of judged)
		if (did !== 'right' && (did !== 'none' || item.do !== 'claude'))
			console.log(did, JSON.stringify(item));
}

async function listen(engine: string) {
	const { VOICES } = await import('../src/core/config.ts');
	const { createSpeechEngine } = await import('../src/engine/speech.ts');
	const { clip, segments } = await import('./spoken-clip.ts');
	const ear = await createSpeechEngine({ engine, threads: 2 } as SpeechConfig, []);
	const count = { right: 0, 'other name': 0, wrong: 0, none: 0 };
	for (const item of read('timers/spoken.json')) {
		if (engine !== 'parakeet-v3' && item.lang !== 'en') continue;
		for (const [sid, voice] of VOICES.entries()) {
			if (sid % 2) continue;
			const heard: string[] = [];
			for (const s of segments(await clip(item.text, item.lang, sid))) {
				heard.push(await ear.transcribe(s));
			}
			const did = judge(item, heard.join(' '));
			count[did]++;
			if (did !== 'right' && (show || did === 'wrong')) console.log(did, voice, item.text, heard);
		}
	}
	console.log(JSON.stringify({ engine: ear.label, ...count }));
	process.exit(0);
}

if (spoken) await listen(spoken);
for (const file of ['timers/practice.json', 'timers/exam.json']) score(file, read(file));
for (const file of ['practice', 'first', 'second']) {
	const items = read(`quick/${file}.json`).filter((i) => !/\btimers?\b/i.test(i.text));
	score(
		`quick/${file}.json`,
		items.map((i) => ({ text: i.text, lang: i.lang, do: 'claude' }))
	);
}
