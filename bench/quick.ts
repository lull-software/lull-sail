// How well Sail tells a short order about the music from everything else (src/core/orders/).
//   node bench/quick.ts [<file>...] [--show]
// A .json file is a test: sentences with what should happen (`do`, "claude" for the provider). For
// the volume it can hold an `amount` or a `percent`. Without a file, the three in bench/quick run.
// Any other file is plain talk, one sentence a line, and every order found in it is counted.
// A wrong action is worse than a miss: the provider still carries out what this passes on.
import fs from 'node:fs';
import path from 'node:path';
import { wakeWords } from '../src/core/wake-name.ts';
import { quickCommand } from '../src/core/orders/rules.ts';

interface Item {
	text: string;
	do: string;
	amount?: string;
	percent?: number;
}

const show = process.argv.includes('--show');
const files = process.argv.slice(2).filter((a) => a !== '--show');
if (!files.length) {
	const folder = path.join(import.meta.dirname, 'quick');
	for (const f of ['practice', 'first', 'second']) files.push(path.join(folder, `${f}.json`));
}
const wake = wakeWords(['sail']);
const run = (text: string) => quickCommand(`Hey Sail, ${text}`, wake);

function talk(file: string) {
	const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
	const found = lines.filter(run);
	console.log(
		JSON.stringify({ file: path.basename(file), lines: lines.length, orders: found.length })
	);
	if (show) for (const line of found) console.log(`${run(line)!.do}: ${line}`);
}

function exam(file: string) {
	const items = JSON.parse(fs.readFileSync(file, 'utf8')) as Item[];
	const wrong: string[] = [];
	const missed: string[] = [];
	const steps: string[] = [];
	for (const item of items) {
		const got = run(item.text);
		const line = `${item.text} -> ${got?.do ?? 'claude'}, not ${item.do}`;
		if (!got) {
			if (item.do !== 'claude') missed.push(line);
		} else if (got.do !== item.do || ('percent' in got && got.percent !== item.percent)) {
			wrong.push(line);
		} else if ('amount' in got && item.amount && got.amount !== item.amount) {
			steps.push(`${item.text} -> ${got.amount}, not ${item.amount}`);
		}
	}
	const ROUNDS = 20;
	const start = process.hrtime.bigint();
	for (let i = 0; i < ROUNDS; i++) for (const item of items) run(item.text);
	const us = Number(process.hrtime.bigint() - start) / 1000 / ROUNDS / items.length;
	const orders = items.filter((i) => i.do !== 'claude').length;
	console.log(
		JSON.stringify({
			file: path.basename(file),
			orders,
			missed: missed.length,
			others: items.length - orders,
			wrongActions: wrong.length,
			otherStep: steps.length,
			usPerSentence: Math.round(us)
		})
	);
	if (show)
		for (const l of [...wrong.map((w) => `WRONG ${w}`), ...missed, ...steps]) console.log(l);
}

for (const file of files) (file.endsWith('.json') ? exam : talk)(file);
