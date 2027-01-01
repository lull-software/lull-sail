// Types the same commands into `lull-sail` in TypeScript and in Fret, each on a made-up computer with the same stand-in daemon, and compares
// what they print, how they end, what they ask the daemon, which programs they run, and which files they leave.
//
//     node scripts/compare/cli.ts [NAME...] [--show 5]
//
// A NAME is a part of the name of a case in cli-cases.ts. It runs in scripts/boxed.sh, offline. It needs `npm ci`, and the Fret compiler that
// scripts/fret.sh finds. With zbarimg, it also reads the QR codes of the Fret version back.
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createServer as createWeb } from 'node:http';
import { createServer, type Socket } from 'node:net';
import { cpus, tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseArgs, stripVTControlCharacters } from 'node:util';
import { encode } from 'uqr';
import { MODELS, type ModelId } from '../../src/engine/models.ts';
import { cases, codes, inviteOf, type Case, type Daemon } from './cli-cases.ts';
import { differences } from './differences.ts';

const root = path.join(import.meta.dirname, '../..');
if (!process.env.SAIL_BOXED) {
	const { status } = spawnSync('scripts/boxed.sh', [process.execPath, ...process.argv.slice(1)], {
		cwd: root,
		stdio: 'inherit',
		env: { ...process.env, SAIL_BOXED: '1' }
	});
	process.exit(status ?? 1);
}
const { values: options, positionals } = parseArgs({
	options: { show: { type: 'string', default: '5' } },
	allowPositionals: true
});

const box = fs.mkdtempSync(path.join(tmpdir(), 'c-'));
const program = path.join(box, 'lull-sail');
execFileSync('scripts/fret.sh', ['build', 'lull_sail.fret', '-o', program], { cwd: root });
type Side = 'ts' | 'fret';
const LIBRARY = ['libonnxruntime.so', 'libsherpa-onnx-c-api.so'];

/** What the commands need of a computer, and nothing else that this one has. */
const tools = path.join(box, 'tools');
fs.mkdirSync(tools);
for (const name of [
	'sh',
	'cat',
	'echo',
	'id',
	'uname',
	'mkdir',
	'mktemp',
	'sha256sum',
	'tar',
	'sleep',
	'kill'
]) {
	fs.symlinkSync(
		execFileSync(
			'sh',
			['-c', `command -v ${name === 'kill' || name === 'echo' ? `/usr/bin/${name}` : name}`],
			{ encoding: 'utf8' }
		).trim(),
		path.join(tools, name)
	);
}
const LOG = `{ printf '%s' "\${0##*/}"; for a in "$@"; do printf '|%s' "$a"; done; echo; } >> "$LOG"`;

/** Stands in for Ollama. */
const web = createWeb((ask, answer) => {
	const where = ask.url!.split('/')[1]!;
	const say = (status: number, body: string, head = {}) => answer.writeHead(status, head).end(body);
	if (!ask.url!.endsWith('/api/tags')) return say(404, '{}');
	if (where === 'slow') return;
	if (where === 'broken') return say(200, '<html>');
	if (where === 'moved') return say(302, '', { location: '/has/api/tags' });
	const bodies: Record<string, string> = {
		null: 'null',
		empty: '{}',
		hasnot: '{"models":[{"name":"other"}]}'
	};
	say(
		where === 'lost' ? 500 : 200,
		bodies[where] ?? '{"models":[{"name":"qwen3:1.7b"},{},{"name":"gemma:latest"}]}'
	);
});
await new Promise<void>((done) => web.listen(0, '127.0.0.1', done));
const port = String((web.address() as { port: number }).port);

function listen(socket: string, daemon: Daemon, asked: unknown[]) {
	let count = 0;
	const turns: Record<string, number> = {};
	const talk = (line: Socket) => {
		const say = (...all: unknown[]) => {
			if (!line.destroyed) line.write(all.map((l) => `${JSON.stringify(l)}\n`).join(''));
		};
		let rest = '';
		line.on('error', () => {});
		line.setEncoding('utf8').on('data', (more) => {
			const lines = (rest + more).split('\n');
			rest = lines.pop()!;
			for (const text of lines) hear(JSON.parse(text));
		});
		const hear = ({
			id,
			method,
			params
		}: {
			id: number;
			method: string;
			params?: Record<string, unknown>;
		}) => {
			// The default, which the TypeScript leaves out.
			if (params?.aloud === false) delete params.aloud;
			asked.push({ method, params });
			if (daemon.noise) {
				line.write('no JSON\n\n{"id":99,"result":1}\n[1]\n');
				if (method === 'subscribe' && daemon.noise === 'events')
					line.write('{"event":"later","data":{"muted":true}}\n');
			}
			if (count++ === daemon.hangs) return void line.end(daemon.half ? `{"id":${id},"resu` : '');
			const why = daemon.refuses?.[method];
			let result = daemon.answers?.[method] as Record<string, unknown> & { turns: unknown[] };
			if (result?.turns)
				result = result.turns[(turns[method] = (turns[method] ?? -1) + 1)] as never;
			const answer = () => say(why ? { id, error: { code: 'x', message: why } } : { id, result });
			if (result?.later) setTimeout(() => say({ id, result: {} }), result.later as number);
			else if (!result?.never) answer();
			for (const [after, event] of (!why && daemon.then?.[method]) || [])
				setTimeout(() => say(event), 15 + after);
			const end = daemon.hangsAfter?.[method];
			if (end) setTimeout(() => line.end(), end + 30);
		};
	};
	const server = createServer(talk);
	return new Promise<() => void>((done) => server.listen(socket, () => done(() => server.close())));
}

/** Makes the computer of a case. */
function furnish(folder: string, it: Case) {
	const home = path.join(folder, 'home');
	const put = (file: string, text: string, mode?: number) => {
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(file, text);
		if (mode) fs.chmodSync(file, mode);
	};
	fs.mkdirSync(path.join(folder, 'bin'), { recursive: true });
	fs.mkdirSync(path.join(folder, 'run'));
	fs.mkdirSync(home);
	for (const [name, script] of Object.entries(it.programs ?? {})) {
		if (script !== 'NO')
			put(path.join(folder, 'bin', name), `#!/bin/sh\n${LOG}\n${script}\n`, 0o755);
	}
	for (const [name, text] of Object.entries(it.files ?? {}))
		put(path.join(home, name), text === 'PROJECTS' ? '' : text);
	if (it.files && Object.values(it.files).includes('PROJECTS')) {
		const db = new DatabaseSync(path.join(home, '.t3/userdata/statev2.sqlite'));
		db.exec(`create table projection_projects (project_id text, title text, workspace_root text, deleted_at text, archived_at text);
			insert into projection_projects values ('1', 'A', '/a', null, null), ('2', 'B', '/b', null, null), ('3', 'C', '/c', 'x', null)`);
		db.close();
	}
	if (it.config)
		put(
			path.join(home, '.config/lull-sail/config.json'),
			JSON.stringify(it.config).replaceAll('WEB', port)
		);
	const models = path.join(home, '.local/share/lull-sail/models');
	for (const id of it.models ?? []) {
		for (const file of MODELS[id as ModelId].files) put(path.join(models, id, file.name), '');
	}
	if (it.models) for (const name of LIBRARY) put(path.join(models, 'sherpa-onnx-2.0.4', name), '');
}

/** What is not the same on purpose, or differs each time. */
function plain(text: string, side: Side, folder: string, it: Case): string {
	// It waits for an answer that cannot come any more, and Node then gives up.
	if (text.startsWith('Warning: Detected unsettled top-level await'))
		return 'The daemon closed the connection.\n';
	const thrown = side === 'ts' && /\n\w*Error(?: \[\w+\])?: ([\s\S]*?)\n    at /.exec(text);
	let out = (thrown ? `${thrown[1]}\n` : text).replaceAll(folder, 'BOX');
	if (side === 'fret') {
		out = out
			.replace(
				/^.*(sherpa-onnx, which runs|mcp-run <command>|An MCP server that was given a folder).*\n/gm,
				''
			)
			.replace(
				'Run this again after you move the program.',
				'Run this again after you move the repository or upgrade Node.'
			)
			.replace(program, 'PROGRAM')
			.replace('fret: ', '');
	}
	if (it.args[0] === 'watch') out = out.replace(/^\d+:\d\d:\d\d [AP]M(?=  [A-Z])/gm, 'NOW');
	return out
		.replace(`${process.execPath} ${root}/src/cli.ts`, 'PROGRAM')
		.replace(/ s in \d+ s\)/, ' s in N s)')
		.replace(/(config\.json: |Could not install .*?\): |mcp-run|\/server: ).*/gm, '$1WHY')
		.replace(/^.*(ENOENT|No such file or directory).*$/gm, 'there is no such program');
}

interface Result {
	out: string;
	err: string;
	code: number | string | null;
	asked: unknown[];
	programs: string[];
	files: Record<string, string>;
}
async function run(side: Side, it: Case, folder: string): Promise<Result> {
	furnish(folder, it);
	const home = path.join(folder, 'home');
	const socket = path.join(folder, 'run/s');
	const asked: unknown[] = [];
	const close = it.daemon && (await listen(socket, it.daemon, asked));
	const env = {
		PATH: `${folder}/bin:${tools}`,
		HOME: home,
		XDG_DATA_DIRS: path.join(folder, 'none'),
		XDG_RUNTIME_DIR: path.join(folder, 'run'),
		LULL_SAIL_SOCKET: socket,
		LOG: path.join(folder, 'log'),
		LANG: 'en_US.UTF-8',
		TZ: 'Europe/Brussels',
		...(side === 'ts' && { NODE_COMPILE_CACHE: path.join(box, 'cache') }),
		...it.env
	};
	if (env.XDG_CONFIG_HOME) env.XDG_CONFIG_HOME = env.XDG_CONFIG_HOME.replace('HOME', home);
	const [command, ...args] = it.args;
	const words =
		side === 'fret'
			? [program, ...it.args]
			: command === 'mcp-run'
				? [process.execPath, path.join(root, 'src/mcp-run.ts'), ...args]
				: [process.execPath, path.join(root, 'src/cli.ts'), ...it.args];
	const child = spawn(words[0]!, words.slice(1), { env, cwd: folder });
	const said = { out: '', err: '' };
	let pressed = false;
	child.stdout.setEncoding('utf8').on('data', (more) => {
		said.out += more;
		if (!pressed && it.interrupt?.test(said.out)) pressed = child.kill('SIGINT');
	});
	child.stderr.setEncoding('utf8').on('data', (more) => (said.err += more));
	child.stdin.on('error', () => {});
	child.stdin.end((it.types ?? []).map((l) => `${l}\n`).join(''));
	const late = setTimeout(() => child.kill('SIGKILL'), 20_000);
	const code = await new Promise<number | string | null>((done) =>
		child.on('close', (n, signal) => done(n ?? signal))
	);
	clearTimeout(late);
	close?.();
	const log = path.join(folder, 'log');
	const programs = fs.existsSync(log)
		? fs.readFileSync(log, 'utf8').replaceAll(folder, 'BOX').split('\n')
		: [];
	const files: Record<string, string> = {};
	for (const file of fs.readdirSync(home, { recursive: true, encoding: 'utf8' })) {
		const at = path.join(home, file);
		files[file] = fs.statSync(at).isFile()
			? plain(fs.readFileSync(at, 'utf8'), side, folder, it)
			: 'folder';
	}
	fs.rmSync(folder, { recursive: true });
	return {
		out: plain(said.out, side, folder, it),
		err: plain(said.err, side, folder, it),
		code: code === 13 ? 1 : code,
		asked,
		programs:
			it.restarts && side === 'fret'
				? programs.filter((p) => p !== 'systemctl|--user|restart|lull-sail.service')
				: programs,
		files
	};
}

const wanted = (it: Case) => !positionals.length || positionals.some((p) => it.name.includes(p));
let wrong = 0;
/** What a case printed is long, so this starts just before the first difference. */
const shorter = (ts: string, fret: string) => {
	let same = 0;
	while (same < ts.length && ts[same] === fret[same]) same++;
	return [ts, fret]
		.map((t) => JSON.stringify(t.slice(Math.max(0, same - 40), same + 200)))
		.join(' | ');
};
const tell = (name: string, found: string[]) => {
	if (!found.length) return;
	if (++wrong > Number(options.show)) return;
	console.log(`${name} (TypeScript | Fret)`);
	for (const d of found) console.log(`  ${d.slice(0, 1500)}`);
};
/** Does this with each, a few at a time. */
async function each<T>(all: T[], does: (one: T, i: number) => Promise<void>) {
	let next = 0;
	const work = async () => {
		for (let i = next++; i < all.length; i = next++) await does(all[i]!, i);
	};
	await Promise.all(Array.from({ length: Math.max(2, cpus().length >> 1) }, work));
}

const all = cases().filter(wanted);
const counts: Record<string, number> = {};
await each(all, async (it, i) => {
	const folder = path.join(box, `w${i}`);
	const ts = await run('ts', it, folder);
	const fret = await run('fret', it, folder);
	counts[it.args[0] ?? ''] = (counts[it.args[0] ?? ''] ?? 0) + 1;
	const printed = (['out', 'err'] as const).filter((w) => ts[w] !== fret[w]);
	const rest = differences({ ...ts, out: '', err: '' }, { ...fret, out: '', err: '' });
	tell(it.name, [...printed.map((w) => `${w}: ${shorter(ts[w], fret[w])}`), ...rest]);
});
console.log(
	Object.entries(counts)
		.map(([name, n]) => `${name || 'nothing'} ${n}`)
		.join(', ')
);
console.log(`${all.length} cases, ${wrong} differ`);

// ---- the QR codes ----
/** The modules of a code, with its border, from the lines it is printed in. */
const modules = (lines: string[]) =>
	lines.flatMap((l) => [
		[...l].map((c) => c === ' ' || c === '▄'),
		[...l].map((c) => c === ' ' || c === '▀')
	]);
const before = wrong;
const reader = spawnSync('zbarimg', ['--version']).status === 0;
let read = 0;
const unread: number[] = [];
const qr = codes().filter(wanted);
await each(qr, async (it, i) => {
	const { out } = await run('fret', it, path.join(box, `q${i}`));
	const length = Number(/\d+/.exec(it.name)![0]);
	const { data, size } = encode(inviteOf(length));
	const found = modules(stripVTControlCharacters(out).split('\n\n')[0]!.split('\n')).slice(0, size);
	tell(
		it.name,
		differences(
			data.map((row) => row.map(Number).join('')),
			found.map((row) => row.map(Number).join(''))
		)
	);
	const rows = found.flatMap((row) =>
		Array(4).fill(`${row.flatMap((d) => Array(4).fill(Number(d))).join(' ')}`)
	);
	if (!reader) return;
	const picture = path.join(box, `${i}.pbm`);
	fs.writeFileSync(picture, `P1\n${size * 4} ${size * 4}\n${rows.join('\n')}\n`);
	const args = ['-q', '--raw', '-Sdisable', '-Sqrcode.enable', picture];
	const held = await new Promise<string>((done) =>
		execFile('zbarimg', args, (_, said) => done(said))
	);
	if (held.trimEnd() === inviteOf(length)) read++;
	else unread.push(length);
});
if (qr.length) {
	console.log(`${qr.length} QR codes, one of each length, ${wrong - before} differ`);
	console.log(
		reader
			? `zbarimg read ${read} back${unread.length ? `, and not those of ${unread} bytes` : ''}`
			: 'no zbarimg to read them'
	);
}

web.closeAllConnections();
web.close();
fs.rmSync(box, { recursive: true });
process.exitCode = wrong ? 1 : 0;
