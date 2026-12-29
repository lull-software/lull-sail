// How often Sail does two or three things from one sentence by itself.
//   node bench/parts.ts <folder of the intent model> [--show]
// bench/parts/ holds sentences with the things they want, in order. "claude" means that the whole
// sentence is for the provider: a part Sail cannot do, one thing with "and" in it, or a part that
// depends on another. It carries nothing out. A wrong action is worse than none: the provider does
// what Sail passes on. Never look at exam.json to change a rule. It is only counted, also with --show.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { requestIn } from '../src/core/intent.ts';
import { tasksAsk } from '../src/core/lookup/tasks.ts';
import { timeAsk } from '../src/core/lookup/time.ts';
import { weatherAsk } from '../src/core/lookup/weather.ts';
import { withoutTheName } from '../src/core/orders/command.ts';
import { shortOrder } from '../src/core/orders/heard.ts';
import { stepsOf } from '../src/core/orders/parts.ts';
import { quickCommand } from '../src/core/orders/rules.ts';
import { timerHeard } from '../src/core/timers/heard.ts';
import { timerOrder } from '../src/core/timers/order.ts';
import { wakeWords } from '../src/core/wake-name.ts';
import { loadIntentModel } from '../src/engine/intent-files.ts';

interface Item {
	text: string;
	wants: string[];
}

const { positionals, values } = parseArgs({
	allowPositionals: true,
	options: { show: { type: 'boolean', default: false } }
});
const [folder] = positionals;
if (!folder) throw new Error('Give the folder with weights.bin and vocab.txt.');
const model = loadIntentModel(path.join(folder, 'weights.bin'), path.join(folder, 'vocab.txt'));
const wake = wakeWords(['sail']);

const about = (text: string) => requestIn(model.judge(withoutTheName(text, wake)));
const timerIn = (text: string) =>
	timerOrder(text, wake) ?? (about(text) === 'timer' ? timerHeard(text, wake) : null);
const orderIn = (text: string) => shortOrder(text, wake, model.judge);

/** The kind of thing Sail does for a part, in the order the daemon tries them. */
function kindOf(text: string): string | null {
	if (timerIn(text)) return 'timer';
	const order = orderIn(text);
	if (order) return order === 'open_app' ? 'app' : 'music';
	const said = withoutTheName(text, wake);
	const subject = about(text);
	if (subject === 'time') return timeAsk(said) && subject;
	if (subject === 'weather') return weatherAsk(said) && subject;
	if (subject === 'tasks') return tasksAsk(said, []) && subject;
	return null;
}

for (const file of ['practice', 'exam']) {
	const items = JSON.parse(
		fs.readFileSync(path.join(import.meta.dirname, `parts/${file}.json`), 'utf8')
	) as Item[];
	const judged = await Promise.all(
		items.map(async (item) => {
			const { steps } = await stepsOf(
				item.text,
				async (text) => {
					const act = kindOf(text);
					return act ? { act } : null;
				},
				(text) => (timerOrder(text, wake) ?? quickCommand(text, wake)) !== null
			);
			const does = steps.map((s) => s.act);
			const right = does.join() === item.wants.join();
			return { ...item, does, did: right ? 'right' : does.length ? 'wrong' : 'passed on' };
		})
	);
	for (const own of [true, false]) {
		const mine = judged.filter((i) => (i.wants[0] !== 'claude') === own);
		const count = (did: string) => mine.filter((i) => i.did === did).length;
		console.log(
			own
				? `${file}: ${count('right')} of ${mine.length} done by itself, ${count('passed on')} passed on, ${count('wrong')} wrong`
				: `${file}, for the provider: ${count('wrong')} of ${mine.length} done by itself`
		);
	}
	if (!values.show || file === 'exam') continue;
	for (const { text, wants, does, did } of judged)
		if (did === 'wrong' || (did === 'passed on' && wants[0] !== 'claude'))
			console.log(`  ${did}: ${text} [${does.join()}]`);
}
