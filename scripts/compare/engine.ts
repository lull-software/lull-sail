// Gives the parts of the engine that keep, show and hear the same inputs in TypeScript and in Fret, and compares what comes out.
//
//     node scripts/compare/engine.ts [KIND...] [--seed 0] [--show 5]
//
// The kinds are config, history, timers, notices, hearing and talking. The files are compared byte for byte, the notifications by what a
// stand-in for notify-send gets, and hearing and talking by every event, in order. Nobody is recorded: the speech is made of levels, and
// every model is a stand-in. It needs `npm ci`, and the Fret compiler that scripts/fret.sh finds.
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { Dice } from './inputs.ts';
import { ROUTINES, STORIES, story, type Story } from './stories.ts';
import { values } from './values.ts';

const { values: options, positionals } = parseArgs({
	options: {
		seed: { type: 'string', default: '0' },
		show: { type: 'string', default: '5' }
	},
	allowPositionals: true
});
const seed = Number(options.seed);
const root = path.join(import.meta.dirname, '../..');
const folder = fs.mkdtempSync(path.join(tmpdir(), 'sail-engine-'));
process.on('exit', () => fs.rmSync(folder, { recursive: true }));
const program = path.join(folder, 'engine');
execFileSync('scripts/fret.sh', ['build', 'scripts/compare/engine.fret', '-o', program], {
	cwd: root,
	stdio: 'inherit'
});
const fret = fs.realpathSync(
	execFileSync('sh', [
		'-c',
		'echo "${FRET:-$(command -v fret || echo "$HOME/.cache/fret/home/fret")}"'
	])
		.toString()
		.trim()
);

// From here on both sides only see stand-ins: a notify-send and a pw-play that write down what they get, and a Lull Music.
const bin = path.join(folder, 'bin');
fs.mkdirSync(bin);
for (const name of ['notify-send', 'pw-play']) {
	const script = `#!/bin/sh\nall="${name}"\nfor a; do all="$all\x1f$a"; done\nprintf '%s\\036' "$all" >> "$SHOWN/shown"\n`;
	fs.writeFileSync(path.join(bin, name), script, { mode: 0o755 });
}
fs.symlinkSync('/usr/bin/test', path.join(bin, 'test'));
fs.symlinkSync('/usr/bin/mkdir', path.join(bin, 'mkdir'));
const world = { ...process.env, PATH: bin, XDG_RUNTIME_DIR: folder, TMPDIR: folder, SHOWN: '' };
Object.assign(process.env, { PATH: bin, XDG_RUNTIME_DIR: folder });
// Plays until the stories with music in them are over.
const music = createServer((socket) => {
	socket.on('data', () => socket.end('{"text":"Playing \\"Tide\\"","error":false}'));
});
await new Promise<void>((ready) => music.listen(path.join(folder, 'lull-music.sock'), ready));

const { readConfig, writeConfig } = await import('../../src/engine/config-file.ts');
const { createHistory } = await import('../../src/engine/history.ts');
const { readTimers, saveTimers } = await import('../../src/engine/timer-file.ts');
const { createFeedback } = await import('../../src/engine/feedback.ts');
const { parseConfig } = await import('../../src/core/config.ts');
const { parseTimers } = await import('../../src/core/timers/timers.ts');

type Any = any;
let files = 0;
function newFile(before?: string): string {
	const file = path.join(folder, `ts-${files++}`, 'deep', 'file.json');
	if (before === undefined) return file;
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, before);
	return file;
}
const content = (file: string) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null);

function config({ file: before, patches }: Any) {
	const file = newFile(before);
	const all = (problems: string[]) =>
		problems.map((p) => (p.startsWith(`${file}: `) ? 'unreadable' : p));
	const first = readConfig(file);
	return {
		read: { config: first.config, written: first.raw, problems: all(first.problems) },
		patches: patches.map((patch: Any) => {
			let done: unknown;
			try {
				const written = writeConfig(patch, file);
				done = { config: written.config, problems: all(written.problems) };
			} catch (e) {
				done = (e as Error).message;
			}
			return { done, file: content(file) };
		})
	};
}
function history({ file: before, size, turns }: Any) {
	const file = newFile(before);
	const h = createHistory(file, () => size);
	const first = h.list();
	const steps = turns.map((turn: Any) => {
		h.add(turn);
		return content(file);
	});
	return {
		before: first,
		steps,
		list: h.list(3),
		again: createHistory(file, () => size).list(1000)
	};
}
function timers({ file: before, timers: some }: Any) {
	const file = newFile(before);
	const first = readTimers(file);
	saveTimers(file, parseTimers(some));
	return { before: first, file: content(file), again: readTimers(file) };
}
function notice(input: Any) {
	const settings = () => parseConfig(input.config).config;
	const f = createFeedback(`${process.env.SHOWN}/sounds`, settings, () => settings().speakers);
	if (input.do === 'notify') f.notify(input.turn);
	if (input.do === 'ask') f.ask(input.question);
	if (input.do === 'warn') f.warn(input.title, input.body);
	if (input.do === 'play') f.play(input.sound);
	if (input.do === 'timeUp') {
		const until = Date.now() - input.ago;
		f.timeUp({
			id: 't',
			name: input.name,
			seconds: input.seconds,
			until,
			left: null,
			ringing: null
		});
	}
	return null;
}

// ---- the inputs ----
const dice = new Dice(seed * 10 + 7);
const made = values({ share: 0.1, seed }) as Any[];
const ofKind = (kind: string) => made.filter((v) => v.kind === kind);
/** As people write one by hand: in their own order and layout, with settings Sail does not know. */
const BY_HAND = [
	undefined,
	'',
	'{',
	'[]',
	'null',
	'{"provider":"codex",}',
	'{ "sounds" : false,\n  "mine": { "a": [1, [], {}, null, "é\\u2028\\n\\t\\"\\\\/"], "b": 1.50, "c": 1e21, "d": -0.0000001 } }\n',
	'{"tools":{"servers":{"notes":{"command":"x","env":{"KEY":"old"}},"mail":{"command":"y"}},"later":true},"timing":{"followUpMs":1,"odd":{}}}',
	'{"speak":5,"timing":null,"tools":{"servers":[]},"routines":"none"}'
];
const PATCHES = [
	{},
	{ sounds: false },
	{ provider: 'gemini' },
	{ request: null, microphone: 'x' },
	{ request: { engine: 'whisper.cpp' } },
	{ speak: { speed: 1.25 }, timing: { followUpMs: 0 } },
	{ mine: { a: [], e: { f: {} } } },
	{ tools: { servers: { notes: { url: 'https://notes.example/mcp' }, mail: null, never: null } } },
	{ tools: { files: ['~/a.md', '/b "c".md'] }, routines: { work: null } },
	{ routines: ROUTINES },
	{ speakers: ['a', 'b'], welcome: { items: ['The weather in "Antwerp"', 'Één 🎵'] } }
];
const configs = [...Array(400).keys()].map(() => ({
	file: dice.chance(0.5)
		? dice.pick(BY_HAND)
		: JSON.stringify(dice.pick(ofKind('config')).written ?? null, null, dice.pick([0, 2, '\t'])),
	patches: [...Array(3).keys()].map(() => {
		const written = dice.pick(ofKind('config')).written;
		return dice.chance(0.5) && written && typeof written === 'object' && !Array.isArray(written)
			? written
			: dice.pick(PATCHES);
	})
}));
const turns = ofKind('turn').map(({ turn }, i) => ({ ...turn, id: `t${i}` }));
const some = (n: number) => [...Array(n).keys()].map(() => dice.pick(turns));
const lines = (all: unknown[]) => all.map((t) => `${JSON.stringify(t)}\n`).join('');
const histories = [...Array(150).keys()].map(() => ({
	file: dice.pick([
		undefined,
		'',
		`\n${lines(some(2))}\n`,
		`no json\n${lines(some(9))}`,
		lines(some(4))
	]),
	size: dice.pick([0, 1, 2, 5, 7.5, 10, 500]),
	turns: some(dice.below(16))
}));
const kept = [...Array(200).keys()].map(() => ({
	file: dice.pick([undefined, '{', '[]', JSON.stringify(dice.pick(ofKind('timers')).timers)]),
	timers: dice.chance(0.2) ? [] : dice.pick(ofKind('timers')).timers
}));
const MARKUP = [
	'<b>bold</b> & "so"',
	'a\nb\n\n- c',
	"it's $(id) `x` \\n %s",
	'5 < 6 > 4 &amp; é🎵',
	''
];
const notices = [...Array(300).keys()].map(() => ({
	config: {
		notifications: dice.chance(0.9),
		sounds: dice.chance(0.8),
		soundVolume: dice.pick([1, 50, 62.5, 100])
	},
	...dice.pick([
		() => ({ do: 'notify', turn: dice.pick(turns) }),
		() => ({
			do: 'notify',
			turn: { ...dice.pick(turns), status: 'done', reply: dice.pick(MARKUP) }
		}),
		() => ({ do: 'warn', title: dice.pick(MARKUP), body: dice.pick(MARKUP) }),
		() => ({ do: 'play', sound: dice.pick(['wake', 'done', 'cancel', 'error', 'ring']) }),
		() => ({
			do: 'timeUp',
			name: dice.pick([null, 'pasta', 'één <ei>']),
			seconds: dice.pick([1, 60, 90, 600, 5400]),
			ago: dice.pick([0, 50_000, 100_000, 200_000, 4_000_000])
		}),
		() => ({
			do: 'ask',
			question: {
				id: 'q',
				title: dice.pick(MARKUP),
				detail: dice.pick(MARKUP),
				askedAt: 5,
				...dice.pick([{}, { choices: MARKUP.slice(0, 3) }, { choices: [] }])
			}
		})
	])()
}));

// ---- comparing ----
/** With its fields in order, and without the ones that are null. */
function plain(v: unknown): unknown {
	if (Array.isArray(v)) return v.map((one) => plain(one) ?? null);
	// JSON has no number without an end either.
	if (v === Infinity) return undefined;
	if (!v || typeof v !== 'object') return v ?? undefined;
	const fields = Object.entries(v).map(([key, one]) => [key, plain(one)] as const);
	return Object.fromEntries(fields.filter(([, one]) => one !== undefined).sort());
}
const say = (v: unknown) => JSON.stringify(plain(v)) ?? 'null';
let wrong = 0;
function compare(name: string, inputs: unknown[], mine: unknown[], theirs: unknown[]) {
	const differ = inputs.map((_, i) => i).filter((i) => say(mine[i]) !== say(theirs[i]));
	wrong += differ.length + Math.abs(mine.length - theirs.length);
	console.log(`${name}: ${inputs.length} inputs, ${differ.length} with a difference`);
	for (const i of differ.slice(0, Number(options.show))) {
		const [a, b] = [say(mine[i]), say(theirs[i])];
		let at = 0;
		while (a[at] === b[at]) at++;
		const near = (t: string) => t.slice(Math.max(0, at - 150), at + 150);
		console.log(`  ${say(inputs[i]).slice(0, 600)}\n    ts   ${near(a)}\n    fret ${near(b)}`);
	}
}
const run = promisify(execFile);
async function inFret(kind: string, inputs: unknown[], shown = ''): Promise<unknown[]> {
	const [from, to] = [path.join(folder, `${kind}.in`), path.join(folder, `${kind}.out`)];
	fs.writeFileSync(from, inputs.map((one) => JSON.stringify(one)).join('\n'));
	await run(program, [kind, from, to], { env: { ...world, SHOWN: shown } });
	return fs
		.readFileSync(to, 'utf8')
		.split('\n')
		.map((line) => JSON.parse(line));
}
const wanted = (kind: string) => !positionals.length || positionals.includes(kind);

for (const [kind, inputs, answer] of [
	['config', configs, config],
	['history', histories, history],
	['timers', kept, timers]
] as [string, unknown[], (input: unknown) => unknown][]) {
	if (wanted(kind)) compare(kind, inputs, inputs.map(answer), await inFret(kind, inputs));
}
if (wanted('notices')) {
	const shown = (side: string) => {
		const at = path.join(folder, side);
		const all = content(path.join(at, 'shown')) ?? '';
		return all.replaceAll(at, '').split('\x1e').sort();
	};
	for (const side of ['ts', 'fret']) fs.mkdirSync(path.join(folder, side));
	process.env.SHOWN = path.join(folder, 'ts');
	notices.forEach(notice);
	await inFret('notices', notices, path.join(folder, 'fret'));
	await new Promise((r) => setTimeout(r, 1000));
	const mine = shown('ts');
	compare('notices', mine, mine, shown('fret'));
}
if (wanted('hearing')) {
	const stories: Story[] = [...STORIES, ...[...Array(250).keys()].map(() => story(dice))];
	const { hear } = await import('./hear.ts');
	const mine = new Map<Story, object[]>();
	const play = (some: Story[]) =>
		Promise.all(some.map(async (one) => mine.set(one, await hear(one))));
	await play(stories.filter((one) => one.music));
	music.close();
	await play(stories.filter((one) => !one.music));
	compare(
		'hearing',
		stories,
		stories.map((one) => mine.get(one)),
		await inFret('hearing', stories)
	);
}
if (wanted('talking')) {
	const { TALKS, talk } = await import('./talk.ts');
	const [from, to] = [path.join(folder, 'talks.in'), path.join(folder, 'talks.out')];
	fs.writeFileSync(from, JSON.stringify(TALKS));
	const mine = await Promise.all(TALKS.map((one) => talk(one, folder)));
	// Stand-ins for functions only exist in a test.
	await run(fret, ['test', 'scripts/compare/talk.fret'], {
		cwd: root,
		env: { ...process.env, PATH: `${bin}:/usr/bin`, TALKS: from, TOLD: to }
	}).catch((e) => console.log(e.stdout));
	const theirs = fs.existsSync(to) ? fs.readFileSync(to, 'utf8').split('\n') : [];
	compare(
		'talking',
		TALKS,
		mine,
		theirs.map((line) => JSON.parse(line))
	);
}
music.close();
process.exitCode = wrong ? 1 : 0;
