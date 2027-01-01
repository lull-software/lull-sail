// Gives the core in TypeScript and the one in Fret the same inputs, and compares what they answer.
//
//     node scripts/compare/compare.ts [KIND...] [--share 0.15] [--seed 0] [--show 5]
//
// The kinds are sentences, values, machine and exams. `--share` is how many of the sentences of bench/ and test/ it takes, and another
// `--seed` makes other values and stories. It needs `npm ci`, and the Fret compiler that scripts/fret.sh finds.
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { sentences, type Choice } from './inputs.ts';
import { sentence } from './sentences.ts';
import { stories, story } from './machine.ts';
import { openSocket, value, values } from './values.ts';

// The clock of both sides, whatever the computer is set to.
process.env.TZ = 'Europe/Brussels';

interface Kind {
	name: string;
	/** The function in compare.fret. */
	with: string;
	inputs: (choice: Choice) => unknown[];
	answer: (input: never) => unknown;
	/** The inputs are from an exam, so nothing of them may be shown. */
	hidden?: boolean;
}

const KINDS: Kind[] = [
	{
		name: 'sentences',
		with: 'sentences',
		inputs: (choice) => sentences(false, choice),
		answer: sentence
	},
	{ name: 'values', with: 'values', inputs: values, answer: value },
	{ name: 'machine', with: 'machine', inputs: stories, answer: story },
	{
		name: 'exams',
		with: 'sentences',
		inputs: (choice) => sentences(true, choice),
		answer: sentence,
		hidden: true
	}
];

const run = promisify(execFile);
const root = join(import.meta.dirname, '../..');

const folder = mkdtempSync(join(tmpdir(), 'sail-compare-'));
process.on('exit', () => rmSync(folder, { recursive: true }));
const program = join(folder, 'compare');
await run('scripts/fret.sh', ['build', 'scripts/compare/compare.fret', '-o', program], {
	cwd: root
});

async function inFret(kind: string, inputs: unknown[]): Promise<unknown[]> {
	const many = Math.min(cpus().length, Math.ceil(inputs.length / 50));
	const size = Math.ceil(inputs.length / many);
	const parts = Array.from({ length: many }, (_, i) => inputs.slice(i * size, (i + 1) * size));
	const answers = await Promise.all(
		parts.map(async (part, i) => {
			const [from, to] = [join(folder, `${i}.in`), join(folder, `${i}.out`)];
			writeFileSync(from, part.map((one) => JSON.stringify(one)).join('\n'));
			await run(program, [kind, from, to]);
			const lines = readFileSync(to, 'utf8').split('\n');
			return lines.map((line) => JSON.parse(line));
		})
	);
	return answers.flat();
}

/** Where two answers differ. A field that is null is the same as one that is not there. */
function differences(ts: unknown, fret: unknown, at = ''): string[] {
	if ((ts ?? null) === null && (fret ?? null) === null) return [];
	if (typeof ts === 'number' && typeof fret === 'number') {
		// Sums of fractions may end in another digit. Whole numbers, such as times, have to be the same.
		const close = Number.isInteger(ts) ? 0 : 1e-12 * Math.max(1, Math.abs(ts));
		return Math.abs(ts - fret) <= close ? [] : [`${at}: ${ts} | ${fret}`];
	}
	if (Array.isArray(ts) && Array.isArray(fret) && ts.length === fret.length) {
		return ts.flatMap((one, i) => differences(one, fret[i], `${at}[${i}]`));
	}
	const plain = (v: unknown): v is Record<string, unknown> =>
		!!v && typeof v === 'object' && !Array.isArray(v);
	if (plain(ts) && plain(fret)) {
		return [...new Set([...Object.keys(ts), ...Object.keys(fret)])].flatMap((key) =>
			differences(ts[key], fret[key], at ? `${at}.${key}` : key)
		);
	}
	return ts === fret ? [] : [`${at}: ${JSON.stringify(ts)} | ${JSON.stringify(fret)}`];
}

const { values: options, positionals } = parseArgs({
	options: {
		share: { type: 'string', default: '0.15' },
		seed: { type: 'string', default: '0' },
		show: { type: 'string', default: '5' }
	},
	allowPositionals: true
});
const choice = { share: Number(options.share), seed: Number(options.seed) };
const closeSocket = await openSocket(folder);
let wrong = 0;
for (const kind of KINDS) {
	if (positionals.length && !positionals.includes(kind.name)) continue;
	const inputs = kind.inputs(choice);
	const mine: unknown[] = [];
	for (const one of inputs) {
		mine.push(JSON.parse(JSON.stringify((await kind.answer(one as never)) ?? null)));
	}
	const theirs = await inFret(kind.with, inputs);
	const differ = inputs
		.map((input, i) => ({ input, found: differences(mine[i], theirs[i]) }))
		.filter(({ found }) => found.length);
	wrong += differ.length;
	console.log(`${kind.name}: ${inputs.length} inputs, ${differ.length} with a difference`);
	if (kind.hidden) continue;
	const by = new Map<string, string[]>();
	for (const { input, found } of differ) {
		for (const one of found) {
			const field = one.slice(0, one.indexOf(': ')).replace(/\[\d+\]/g, '[]');
			const shown = `${one.slice(0, 500)}\n      for ${JSON.stringify(input).slice(0, 400)}`;
			by.set(field, [...(by.get(field) ?? []), shown]);
		}
	}
	for (const [field, all] of by) {
		console.log(`  ${field}: ${all.length}`);
		for (const one of all.slice(0, Number(options.show))) console.log(`    ${one}`);
	}
}
closeSocket();
process.exitCode = wrong ? 1 : 0;
