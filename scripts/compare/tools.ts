// Gives Sail's own MCP server, and what the daemon does itself, the same input in TypeScript and in Fret, and compares the answers, the
// requests to the daemon and to Lull Music, the programs that were run, the addresses that were asked, and the files that were written.
//
//     node scripts/compare/tools.ts [NAME...] [--share 0.05] [--seed 0] [--show 5]
//
// A NAME is a part of the name of a run in tools-inputs.ts. It runs in scripts/boxed.sh, offline, on a made-up computer for each run.
// It needs `npm ci`, and the Fret compiler that scripts/fret.sh finds.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { VERSION } from '../../src/engine/version.ts';
import { runs, type Run } from './tools-inputs.ts';
import { build, CONFIG, daemon, logged, music } from './tools-world.ts';

const root = join(import.meta.dirname, '../..');
if (!process.env.SAIL_BOXED) {
	const { status } = spawnSync('scripts/boxed.sh', [process.execPath, ...process.argv.slice(1)], {
		cwd: root,
		stdio: 'inherit',
		env: { ...process.env, SAIL_BOXED: '1', TZ: 'Europe/Brussels' }
	});
	process.exit(status ?? 1);
}

const { values: options, positionals } = parseArgs({
	options: {
		share: { type: 'string', default: '0.05' },
		seed: { type: 'string', default: '0' },
		show: { type: 'string', default: '5' }
	},
	allowPositionals: true
});

const box = mkdtempSync(join(tmpdir(), 'w-'));
const program = join(box, 'tools');
execFileSync('scripts/fret.sh', ['build', 'scripts/compare/tools.fret', '-o', program], {
	cwd: root
});

const here = import.meta.dirname;
const TS = [process.execPath, '--import', join(here, 'tools-web.mjs')];
const SIDES = {
	ts: {
		mcp: [...TS, join(root, 'src/cli.ts'), 'mcp'],
		answers: [...TS, join(here, 'tools-answers.ts')]
	},
	fr: { mcp: [program, 'mcp'], answers: [program, 'answers'] }
};
type Side = keyof typeof SIDES;

interface Result {
	answers: string[];
	/** What went to the daemon and to Lull Music, and the programs and addresses, for each answer when they come one after the other. */
	asked: unknown[][];
	log: string[][];
	files: Record<string, string>;
	trouble: string;
}

/** Sends the lines and gives the answers. One after the other waits until there is an answer to the one before. */
function serve(
	words: string[],
	env: NodeJS.ProcessEnv,
	lines: string[],
	atOnce = false,
	answered = () => {}
) {
	return new Promise<{ answers: string[]; trouble: string }>((resolve) => {
		const child = spawn(words[0]!, words.slice(1), { env, cwd: env.HOME, timeout: 40_000 });
		const answers: string[] = [];
		let trouble = '';
		let next = 0;
		const send = () => {
			while (next < lines.length) {
				const line = lines[next++]!;
				child.stdin.write(`${line}\n`);
				if (!atOnce && 'id' in JSON.parse(line)) return;
			}
			child.stdin.end();
		};
		child.stderr.on('data', (d) => (trouble += d));
		createInterface({ input: child.stdout }).on('line', (line) => {
			answers.push(line);
			answered();
			if (!atOnce) send();
		});
		child.stdin.on('error', () => {});
		child.on('close', (code) =>
			resolve({ answers: atOnce ? answers.sort() : answers, trouble: `${code} ${trouble}` })
		);
		send();
	});
}

async function run(one: Run, side: Side, world: string): Promise<Result> {
	mkdirSync(world, { recursive: true });
	build(world, one.without, one.broken);
	const now: unknown[] = [];
	const settings = { ...CONFIG, tools: { ...CONFIG.tools, ...one.tools } };
	const doors = [
		...(one.noDaemon ? [] : [await daemon(world, settings, now)]),
		...(one.noMusic ? [] : [await music(world, now)])
	];
	const whole = (text: string) => text.replaceAll('$W', world);
	const { LULL_FILE: file, ...more } = one.env ?? {};
	if (file !== undefined) {
		for (const at of ['.config/lull', 'Notes/.lull'])
			mkdirSync(join(world, 'home', at), { recursive: true });
		writeFileSync(join(world, 'home/.config/lull/config.json'), whole(file));
	}
	const env = {
		...{
			HOME: join(world, 'home'),
			PATH: join(world, 'bin'),
			TMPDIR: box,
			TZ: 'Europe/Brussels',
			SAIL_WORLD: world
		},
		...{
			XDG_RUNTIME_DIR: join(world, 'run'),
			XDG_DATA_DIRS: `${world}/system:${world}/other:${world}/nowhere`
		},
		...{ LULL_SAIL_SOCKET: join(world, 'run/daemon.sock'), SAIL_VERSION: VERSION },
		...Object.fromEntries(Object.entries(more).map(([k, v]) => [k, whole(v)]))
	};
	const asked: unknown[][] = [];
	const log: string[][] = [];
	let ran = 0;
	const answered = () => {
		asked.push(now.splice(0));
		const all = logged(world);
		log.push(all.slice(ran));
		ran = all.length;
	};
	let result: { answers: string[]; trouble: string };
	if (one.lines)
		result = await serve(
			SIDES[side].mcp,
			env,
			one.lines,
			one.atOnce,
			one.atOnce ? undefined : answered
		);
	else {
		const [from, to] = [join(world, 'in'), join(world, 'out')];
		writeFileSync(from, one.inputs!.map((input) => whole(JSON.stringify(input))).join('\n'));
		const ended = await serve([...SIDES[side].answers, from, to], env, []);
		const out = ended.trouble.startsWith('0') ? readFileSync(to, 'utf8').split('\n') : [];
		result = { answers: out, trouble: ended.trouble };
	}
	answered();
	for (const one of doors) one.close();
	const files: Record<string, string> = {};
	for (const f of readdirSync(join(world, 'home'), { recursive: true, withFileTypes: true })) {
		const at = join(f.parentPath, f.name);
		if (f.isFile() && !at.endsWith('.sqlite')) files[at] = readFileSync(at, 'latin1');
	}
	// Some are asked next to each other: the parts of a sentence, and the projects of T3 Code.
	if (one.atOnce || /^(orders|the rest)/.test(one.name)) log[0]!.sort();
	return { ...result, asked, log, files };
}

/** What each version says in its own words about a file, a program or JSON that is wrong. */
const WORDS: [RegExp, string][] = [
	[
		/ENOENT: no such file or directory, (?:open|realpath|scandir) '[^']*'|there is no such file or folder \(open [^)]*\)/g,
		'<no file>'
	],
	[
		/EISDIR: illegal operation on a directory, read|(?<=")[^"]*[Ii]s a directory[^"]*/g,
		'<a folder>'
	],
	[/this is a folder \(read\)/g, '<a folder>'],
	[/Unexpected token[^]*? is not valid JSON|this is not JSON \(at \d+ of \d+\)/g, '<no JSON>'],
	// Half of an emoji at the end of a text that was cut. Fret leaves it out.
	[/\\+ud[89ab][0-9a-f]{2}/g, ''],
	[/spawn (\S+) ENOENT|there is no such file or folder \(start ([^)]*)\)/g, '<no program $1$2>'],
	[/Invalid time zone specified: |there is no time zone /g, '<no zone> ']
];
function plain(text: string, world: string): string {
	let out = text.replaceAll(world, '$W').replace(/It is \d\d:\d\d\.\\n/g, 'It is now.\\n');
	for (const [theirs, same] of WORDS) out = out.replace(theirs, same);
	return out;
}

const picked = runs({ share: Number(options.share), seed: Number(options.seed) }).filter(
	({ name }) => !positionals.length || positionals.some((p) => name.includes(p))
);
const counts = { answers: 0, asked: 0, log: 0, files: 0 };
const found: string[] = [];
async function compare(one: Run, n: number) {
	const worlds = { ts: join(box, `${n}ts`), fr: join(box, `${n}fr`) };
	const [ts, fr] = await Promise.all([run(one, 'ts', worlds.ts), run(one, 'fr', worlds.fr)]);
	const said = one.atOnce ? [] : (one.lines ?? one.inputs!.map((i) => JSON.stringify(i)));
	const mine: string[] = [];
	const differ = (what: string, a: unknown, b: unknown, about = '') => {
		const [x, y] = [
			plain(JSON.stringify(a) ?? 'none', worlds.ts),
			plain(JSON.stringify(b) ?? 'none', worlds.fr)
		];
		if (x === y) return;
		let at = 0;
		while (x[at] === y[at]) at++;
		const cut = (t: string) => t.slice(Math.max(0, at - 60), at + 200);
		mine.push(
			`${what}\n      ts   ${cut(x)}\n      fret ${cut(y)}${about && `\n      for  ${about.slice(0, 400)}`}`
		);
	};
	differ('how it ended', ts.trouble, fr.trouble);
	const asks = said.filter((line) => one.inputs || 'id' in JSON.parse(line));
	for (const what of ['answers', 'asked', 'log'] as const) {
		counts[what] += ts[what].flat().length;
		for (let i = 0; i < Math.max(ts[what].length, fr[what].length); i++) {
			const value = (v: unknown) =>
				what === 'answers' && typeof v === 'string' && v ? sorted(JSON.parse(v)) : v;
			differ(`${what} ${i}`, value(ts[what][i]), value(fr[what][i]), asks[i]);
		}
	}
	const files = (r: Result, world: string) =>
		Object.fromEntries(
			Object.entries(r.files).map(([f, t]) => [f.replace(world, '').replace('\ufffd', ''), t])
		);
	const [a, b] = [files(ts, worlds.ts), files(fr, worlds.fr)];
	for (const f of new Set([...Object.keys(a), ...Object.keys(b)])) {
		counts.files++;
		differ(`file ${f}`, a[f], b[f]);
	}
	if (mine.length)
		found.push(
			`${one.name}: ${mine.length} differences\n${mine
				.slice(0, Number(options.show))
				.map((m) => `    ${m}`)
				.join('\n')}`
		);
}
/** The order of fields means nothing, and a field that is null is the same as one that is not there. */
function sorted(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(sorted);
	if (!value || typeof value !== 'object') return value;
	const fields = Object.entries(value).filter(([, v]) => v !== null);
	return Object.fromEntries(
		fields.sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, sorted(v)])
	);
}

const queue = picked.map((one, n) => () => compare(one, n));
await Promise.all(
	Array.from({ length: Math.ceil(cpus().length / 3) }, async () => {
		for (let next; (next = queue.shift());) await next();
	})
);
console.log(
	`${picked.length} runs: ${counts.answers} answers, ${counts.asked} requests, ${counts.log} programs and addresses, ${counts.files} files`
);
console.log(found.length ? found.sort().join('\n') : 'no differences');
process.exitCode = found.length ? 1 : 0;
