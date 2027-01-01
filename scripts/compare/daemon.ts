// Runs the daemon in TypeScript and the one in Fret side by side, and compares them.
//
//     node scripts/compare/daemon.ts [KIND...] [--session <session.wav>] [--models <folder>] [--show 5]
//                                     [--program <lull_sail.fret, built already>] [--write <folder for what came of each>]
//
// The kinds are replay, spoken and realtime, which give both the recording of bench/session.py, and the stories of scripts/compare/daemon-stories.ts: clients ask
// both daemons the same over the socket. Compared are every answer, every event in its order, what each other program is asked, the files they
// leave, what they log, and that no program is left behind. daemon-stand-in.cjs plays every other program and there is no network
// (scripts/boxed.sh), so nothing on the desktop is touched and no provider is asked anything.
//
// It needs `npm ci`, the Fret compiler that scripts/fret.sh finds, and the installed models: by default the ones of Sail itself, which are
// only read. Without a recording the stories in which somebody speaks are left out, and realtime, which takes as long as the recording, only
// runs when it is asked for.
import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { connect, type Client } from '../../src/client.ts';
import type { Status } from '../../src/core/protocol.ts';
import { STORIES, config, type Player } from './daemon-stories.ts';
import { differences } from './differences.ts';

const root = path.join(import.meta.dirname, '../..');
if (!process.env.SAIL_BOXED) {
	const models = path.join(
		process.env.XDG_DATA_HOME ?? path.join(homedir(), '.local/share'),
		'lull-sail/models'
	);
	const ran = spawnSync('scripts/boxed.sh', [process.execPath, ...process.argv.slice(1)], {
		cwd: root,
		stdio: 'inherit',
		env: { ...process.env, SAIL_BOXED: models }
	});
	process.exit(ran.status ?? 1);
}

const { values: options, positionals } = parseArgs({
	options: {
		session: { type: 'string' },
		models: { type: 'string', default: process.env.SAIL_BOXED },
		program: { type: 'string' },
		write: { type: 'string' },
		show: { type: 'string', default: '5' }
	},
	allowPositionals: true
});
const scratch = fs.mkdtempSync(path.join(tmpdir(), 'd-'));
const session = options.session && path.resolve(options.session);
const wanted = positionals.length ? positionals : ['replay', 'spoken', ...Object.keys(STORIES)];

// ---- the world both run in ----

const program = options.program ?? path.join(scratch, 'sail');
if (!options.program) {
	execFileSync('scripts/fret.sh', ['build', 'lull_sail.fret', '-o', program], {
		cwd: root,
		stdio: 'inherit'
	});
}
const models = path.join(scratch, 'models');
fs.mkdirSync(models);
for (const id of fs.readdirSync(options.models!)) {
	fs.symlinkSync(path.join(options.models!, id), path.join(models, id));
}
addLibrary();
const bin = path.join(scratch, 'bin');
fs.mkdirSync(bin);
const standIn = path.join(import.meta.dirname, 'daemon-stand-in.cjs');
for (const name of 'pw-record pw-play pw-dump notify-send claude codex agy'.split(' ')) {
	const script = `#!/bin/sh\nexec '${process.execPath}' '${standIn}' ${name} "$@"\n`;
	fs.writeFileSync(path.join(bin, name), script, { mode: 0o755 });
}
for (const name of 'sh setsid sleep kill mkdir chmod id uname test env rm'.split(' ')) {
	fs.symlinkSync(`/usr/bin/${name}`, path.join(bin, name));
}

/** In TypeScript sherpa-onnx comes with npm. The one in Fret keeps the same files among its models. */
function addLibrary() {
	const pins = fs.readFileSync(path.join(root, 'engine/models.fret'), 'utf8');
	const id = /let library_id = "(.*)"/.exec(pins)![1]!;
	if (fs.existsSync(path.join(models, id))) return;
	fs.mkdirSync(path.join(models, id));
	const from = path.join(root, `node_modules/sherpa-onnx-linux-${process.arch}`);
	for (const file of ['libsherpa-onnx-c-api.so', 'libonnxruntime.so']) {
		const sum = createHash('sha256')
			.update(fs.readFileSync(path.join(from, file)))
			.digest('hex');
		if (!pins.includes(sum)) throw new Error(`${file} in node_modules is not the one Sail pins.`);
		fs.symlinkSync(path.join(from, file), path.join(models, id, file));
	}
}

type Side = 'ts' | 'fr';
const PORTS = { ts: 47811, fr: 47812 };
interface World {
	side: Side;
	folder: string;
	env: Record<string, string>;
}
function world(story: string, side: Side, before: Record<string, unknown> = {}): World {
	const folder = path.join(scratch, `${wanted.indexOf(story)}`, side);
	const env: Record<string, string> = {
		PATH: bin,
		WORLD: folder,
		LANG: 'C.UTF-8',
		TZ: 'Europe/Brussels'
	};
	for (const name of ['HOME', 'TMPDIR', 'XDG_RUNTIME_DIR']) env[name] = path.join(folder, name[0]!);
	for (const name of ['CONFIG', 'DATA', 'CACHE', 'STATE']) {
		env[`XDG_${name}_HOME`] = path.join(folder, name.toLowerCase());
	}
	for (const made of Object.values(env).slice(4)) fs.mkdirSync(made, { recursive: true });
	env.LULL_SAIL_SOCKET = path.join(folder, 's/daemon.sock');
	fs.mkdirSync(path.join(folder, 'data/lull-sail'), { recursive: true });
	fs.symlinkSync(models, path.join(folder, 'data/lull-sail/models'));
	for (const [name, what] of Object.entries(before)) {
		fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
		fs.writeFileSync(
			path.join(folder, name),
			typeof what === 'string' ? what : JSON.stringify(what)
		);
	}
	return { side, folder, env };
}
const children: ChildProcess[] = [];
process.on('exit', () => children.forEach((child) => child.kill()));
function start({ side, env }: World, args: string[]): ChildProcess {
	const [command, ...first] =
		side === 'ts' ? [process.execPath, path.join(root, 'src/cli.ts')] : [program];
	const child = spawn(command!, [...first, 'daemon', ...args], {
		env,
		cwd: env.WORLD,
		stdio: ['ignore', 'pipe', 'pipe']
	});
	children.push(child);
	return child;
}
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

// ---- what came of it ----

/** Makes two runs the same where they may differ: where they ran, ids, and the moment. */
function plain({ side, folder }: World) {
	const ids: string[] = [];
	const text = (t: string): string =>
		t
			.replaceAll(folder, '<world>')
			.replaceAll(String(PORTS[side]), '<port>')
			.replace(/\b([0-9a-f]{32}|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})\b/g, (id) => {
				if (!ids.includes(id)) ids.push(id);
				return `<id ${ids.indexOf(id)}>`;
			})
			.replace(/\b\d{4}-\d\d-\d\d[T ][\d:.+]+/g, '<day>')
			.replace(/\bsession-\d+/g, '<session>')
			// What the system or a library says went wrong has other words in each language.
			.replace(
				/(?<=config\.json: )(this is not JSON.*|Expected .*|Unexpected .*|Bad .*)/,
				'<not JSON>'
			)
			.replace(
				/(?<=Phones cannot connect: |could not be saved: |survive a restart: |history: ).*/,
				'<why>'
			)
			.replace(/(?<=did not answer )\(.*\)/, '<why>');
	const value = (v: unknown, at = ''): unknown => {
		if (typeof v === 'string') return text(v);
		if (typeof v === 'number') {
			if (v === PORTS[side]) return '<port>';
			if (
				/^(startedAt|endedAt|askedAt|at|now|expiresAt|pid|rssMb|cpuSeconds|cpuPercent|audioSeconds|vadSeconds|speechSeconds)$/.test(
					at
				) &&
				(v > 1000 || at !== 'at')
			)
				return `<${at}>`;
			if (at === 'endsAt' || at === 'until') return `in ${Math.round((v - Date.now()) / 1000)} s`;
			return at === 'left' ? Math.round(v / 1000) : v;
		}
		if (Array.isArray(v)) return v.map((one) => value(one));
		if (v && typeof v === 'object') {
			return Object.fromEntries(
				Object.entries(v).map(([key, one]) => [text(key), value(one, key)])
			);
		}
		return v;
	};
	return value;
}
const lines = (t: string) => t.split('\n').filter((l) => l !== '');
const parsed = (line: string) => {
	try {
		return JSON.parse(line);
	} catch {
		return line;
	}
};
const read = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');

/** Every file it left, but for the ones of Claude Code's own settings, which scripts/compare/providers.ts compares. */
function filesOf({ folder }: World): Record<string, unknown> {
	const found: Record<string, unknown> = {};
	const look = (at: string) => {
		for (const entry of fs.readdirSync(path.join(folder, at), { withFileTypes: true })) {
			const name = path.join(at, entry.name);
			if (entry.isDirectory()) look(name);
			else if (
				entry.isFile() &&
				!/\.wav$|^calls$|claude-mcp|phones\.json|boot$|\.part$/.test(name)
			) {
				const text = read(path.join(folder, name));
				found[name] = /\.jsonl?$/.test(name) ? lines(text).map(parsed) : text;
			} else if (entry.isSocket()) found[name] = 'a socket';
		}
	};
	look('');
	return found;
}
/** The programs that were started in this world and still run. */
function leftIn({ folder }: World): string[] {
	return fs.readdirSync('/proc').flatMap((id) => {
		if (!/^\d+$/.test(id) || Number(id) === process.pid) return [];
		try {
			if (!fs.readFileSync(`/proc/${id}/environ`, 'utf8').includes(`WORLD=${folder}\0`)) return [];
			return [fs.readFileSync(`/proc/${id}/cmdline`, 'utf8').replaceAll('\0', ' ')];
		} catch {
			return [];
		}
	});
}

interface Ended {
	code: number | null;
	out: string;
	err: string;
}
function ended(child: ChildProcess): Promise<Ended> {
	let [out, err] = ['', ''];
	child.stdout!.on('data', (d) => (out += d));
	child.stderr!.on('data', (d) => (err += d));
	return new Promise((done) => child.on('close', (code) => done({ code, out, err })));
}
async function leftovers(w: World) {
	for (let i = 0; i < 40 && leftIn(w).length; i++) await wait(100);
	return leftIn(w);
}

// ---- a recording as the microphone ----

/** What the replay kinds add to the command. */
const REPLAYS: Record<string, string[]> = {
	replay: [],
	spoken: ['--speak-to', 'said.wav'],
	realtime: ['--realtime']
};
async function replay(w: World, args: string[]) {
	w.env.LULL_SAIL_TRACE = '1';
	const file = ['--audio-file', session!, '--fake-provider', '--exit-when-done', '--no-socket'];
	const { code, out, err } = await ended(start(w, [...file, ...args]));
	const value = plain(w);
	const json = (l: string) =>
		value(/^\{/.test(l) ? JSON.parse(l) : l.startsWith('turn ') ? JSON.parse(l.slice(5)) : l);
	return {
		code,
		turns: lines(out).map(json),
		// A status goes out 40 ms after something changed, and a fast replay is a second of that later or sooner.
		log: lines(err)
			.filter((l) => args.includes('--realtime') || !l.startsWith('status '))
			.map(json),
		files: value(filesOf(w)),
		// The voice is a little different each time.
		said: read(path.join(w.folder, 'said.wav')).length > 400000,
		left: await leftovers(w)
	};
}

// ---- a story over the socket ----

class Told implements Player {
	answers: unknown[] = [];
	events: unknown[] = [];
	status!: Status;
	private asks: Client;
	private world: World;
	private value: (v: unknown) => unknown;
	private open: Promise<unknown>[] = [];
	readonly port: number;
	constructor(w: World, asks: Client, hears: Client) {
		this.world = w;
		this.asks = asks;
		this.port = PORTS[w.side];
		this.value = plain(w);
		hears.onEvent((e) => {
			if (e.event === 'status') this.status = e.data;
			this.events.push(this.value(e));
		});
	}
	async call(method: string, params?: unknown): Promise<any> {
		const at = this.answers.push(null) - 1;
		const call = this.asks.call as (m: string, ...p: unknown[]) => Promise<unknown>;
		const [answer, raw] = await call(method, ...(params === undefined ? [] : [params])).then(
			(v) => [this.value(v), v],
			(e) => [{ error: e.code, message: this.value(e.message) }, null]
		);
		this.answers[at] = [method, answer];
		await wait(150);
		return raw;
	}
	later(method: string, params?: unknown) {
		this.open.push(this.call(method, params));
	}
	async until(what: string, holds: (s: Status) => boolean) {
		for (let i = 0; i < 600; i++) {
			if (holds(this.status)) return wait(150);
			await wait(25);
		}
		this.answers.push(`it was never ${what}`);
	}
	wait = wait;
	hear(from: number, to: number) {
		const sound = fs
			.readFileSync(session!)
			.subarray(44 + Math.round(from * 16000) * 2, 44 + Math.round(to * 16000) * 2);
		fs.writeFileSync(path.join(this.world.folder, 'speech.part'), sound);
		fs.renameSync(
			path.join(this.world.folder, 'speech.part'),
			path.join(this.world.folder, 'speech')
		);
	}
	write(name: string, what: string) {
		fs.writeFileSync(path.join(this.world.folder, name), what);
	}
	count(program: string) {
		this.answers.push(
			`${leftIn(this.world).filter((l) => l.includes(` ${program} `)).length} ${program}`
		);
	}
	all = () => Promise.all(this.open);
}
async function reach(at: string): Promise<Client> {
	for (let i = 0; i < 400; i++) {
		try {
			return await connect(at);
		} catch {
			await wait(25);
		}
	}
	throw new Error('The daemon did not open its socket.');
}
async function tell(w: World, run: (d: Player) => Promise<void>) {
	const child = start(w, []);
	const end = ended(child);
	let runs = true;
	void end.then(({ err }) => {
		if (runs) throw new Error(`The daemon ended in ${w.folder}: ${err}`);
	});
	const [asks, hears] = [
		await reach(w.env.LULL_SAIL_SOCKET!),
		await reach(w.env.LULL_SAIL_SOCKET!)
	];
	const told = new Told(w, asks, hears);
	told.status = await hears.call('subscribe');
	// The Claude Code that waits for a question has started by then.
	await wait(500);
	await run(told);
	runs = false;
	const before = filesOf(w);
	const asked = lines(read(path.join(w.folder, 'calls'))).map(parsed);
	child.kill('SIGTERM');
	const { code, out, err } = await end;
	await told.all();
	const value = plain(w);
	const calls: Record<string, unknown[]> = {};
	for (const [name, ...what] of asked) (calls[name] ??= []).push(value(what));
	return {
		code,
		answers: told.answers,
		events: told.events,
		calls,
		log: value(lines(out + err)),
		files: value(before),
		after: Object.keys(filesOf(w)),
		left: await leftovers(w)
	};
}

// ---- both, and what differs ----

type Case = [name: string, run: (side: Side) => Promise<unknown>];
const cases: Case[] = wanted.flatMap((kind): Case[] => {
	if (kind in REPLAYS) {
		return session ? [[kind, (side) => replay(world(kind, side), REPLAYS[kind]!)]] : [];
	}
	const story = STORIES[kind];
	if (!story) throw new Error(`There is no story called ${kind}.`);
	if (story.speaks && !session) return [];
	return [[kind, (side) => tell(world(kind, side, story.files ?? config()), story.run)]];
});
/** Two seconds are the time between an answer and its look at the clock, on a busy computer. */
const sameTime = (difference: string) => {
	const [, ts, fret] = /: "in (-?\d+) s" \| "in (-?\d+) s"$/.exec(difference) ?? [];
	return ts !== undefined && Math.abs(Number(ts) - Number(fret)) <= 2;
};
let wrong = 0;
const todo = [...cases];
await Promise.all(
	[1, 2, 3, 4, 5, 6].map(async () => {
		for (let next = todo.shift(); next; next = todo.shift()) {
			const [name, run] = next;
			const [ts, fret] = await Promise.all([run('ts'), run('fr')]);
			if (options.write) {
				fs.writeFileSync(
					path.join(options.write, `${name}.ts.json`),
					JSON.stringify(ts, null, '\t')
				);
				fs.writeFileSync(
					path.join(options.write, `${name}.fr.json`),
					JSON.stringify(fret, null, '\t')
				);
			}
			const found = differences(ts, fret).filter((one) => !sameTime(one));
			wrong += found.length;
			console.log(`${name}: ${found.length ? `${found.length} differences` : 'the same'}`);
			for (const one of found.slice(0, Number(options.show))) console.log(`  ${one.slice(0, 600)}`);
		}
	})
);
console.log(`${cases.length} cases, ${wrong} differences (TypeScript | Fret)`);
fs.rmSync(scratch, { recursive: true, force: true });
process.exit(wrong ? 1 : 0);
