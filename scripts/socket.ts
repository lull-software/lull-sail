// Gives the daemon's socket and the phone link of both versions the same clients, and says where they differ. Each has the same
// stand-in daemon behind it, that answers from one file and writes down what it was asked.
//
// Usage: node scripts/socket.ts        about a minute, as a silent phone has to be one for that long. Ends with 1 when they differ.
//
// It listens on 127.0.0.1 only. It needs `npm ci`, and builds scripts/socket.fret, or takes the program that SOCKET names.
import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { promisify } from 'node:util';
import {
	sampleCheck,
	sampleHistory,
	sampleStatus,
	sampleThreads,
	SAMPLE_ROUTINES,
	SAMPLE_SPEAKERS
} from '../app/scripts/fake-daemon.mjs';
import { connect } from '../src/client.ts';
import { parseConfig } from '../src/core/config.ts';
import { parseCode, PHONE_METHODS } from '../src/core/phones.ts';
import type { ServerEvent } from '../src/core/protocol.ts';
import { CLAUDE_MODELS } from '../src/core/provider-models.ts';
import { fingerprint } from '../src/engine/phones/certificate.ts';
import { createPhoneLink } from '../src/engine/phones/link.ts';
import { serve } from '../src/engine/server.ts';

type Any = any;
const run = promisify(execFile);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const root = path.join(import.meta.dirname, '..');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'sail-socket-'));
const program = process.env.SOCKET ?? path.join(scratch, 'socket');
if (!process.env.SOCKET)
	execFileSync('scripts/fret.sh', ['build', 'scripts/socket.fret', '-o', program], { cwd: root });

const NOW = 1_790_000_000_000;
const GIVEN = {
	phone: { enabled: false, port: 0 },
	status: {
		...sampleStatus(NOW),
		myVoice: { only: false, taught: false, other: false, teaching: null, last: null }
	},
	history: sampleHistory(NOW),
	threads: sampleThreads(NOW),
	speakers: SAMPLE_SPEAKERS,
	models: CLAUDE_MODELS,
	check: sampleCheck('mail'),
	config: {
		path: '/made/up/config.json',
		config: parseConfig({
			welcome: { items: ['The weather'] },
			routines: { ...SAMPLE_ROUTINES, busy: SAMPLE_ROUTINES['Take a break'] }
		}).config,
		problems: []
	}
};

// ---- the two versions ----

interface Side {
	name: string;
	folder: string;
	start(): Promise<() => Promise<void>>;
	/** Starts one more on the same socket, and says why that failed. */
	another(): Promise<string>;
}
function side(name: string, start: (folder: string) => Promise<() => Promise<void>>): Side {
	const folder = path.join(scratch, name);
	fs.mkdirSync(folder);
	fs.writeFileSync(path.join(folder, 'given.json'), JSON.stringify(GIVEN));
	return {
		name,
		folder,
		start: () => start(folder),
		another: () =>
			start(folder).then(
				() => 'it started',
				(e) => /already running|too long/.exec(String(e))?.[0] ?? String(e)
			)
	};
}

const TYPESCRIPT = side('typescript', async (folder) => {
	const given = structuredClone(GIVEN) as Any;
	let phone = { ...given.phone, host: '127.0.0.1' };
	let problem: string | null = null;
	const listeners = new Set<(event: ServerEvent) => void>();
	const link = createPhoneLink({
		settings: () => phone,
		file: path.join(folder, 'phones.json'),
		setProblem: (why) => (problem = why),
		changed: () => {}
	});
	const status = () => ({
		...given.status,
		phones: link.count(),
		problems: problem ? [{ code: 'phones', message: problem }] : []
	});
	const asked = (...all: unknown[]) =>
		fs.appendFileSync(
			path.join(folder, 'calls.txt'),
			JSON.stringify(all).replace(/\\ud83c(?!\\)/g, '\ufffd') + '\n'
		);
	const withStatus = (...all: unknown[]) => (asked(...all), status());
	const daemon: Any = {
		status,
		subscribe: (send: (event: ServerEvent) => void) => (
			listeners.add(send),
			() => listeners.delete(send)
		),
		dispatch: (method: string) => withStatus('dispatch', method),
		say(text: string, route: string, aloud: boolean) {
			asked('say', text, route, aloud);
			if (text === 'broken') throw new Error('it broke');
			if (text === 'events')
				for (const send of listeners) {
					send({ event: 'status', data: status() });
					send({ event: 'turn', data: given.history[0] });
				}
			return text === 'busy' ? null : 't1';
		},
		welcome: () => (asked('welcome'), 't2'),
		runRoutine: (name: string) => (asked('runRoutine', name), name === 'busy' ? null : status()),
		steerRoutine: (how: string) => withStatus('steerRoutine', how),
		setTimer: (seconds: number, name: string | null) => (
			asked('setTimer', seconds, name),
			seconds === 13 ? null : status()
		),
		steerTimer: (how: string, id: string) => withStatus('steerTimer', how, id),
		history: (limit: number) => (asked('history', limit), given.history.slice(-limit)),
		clearHistory: () => asked('clearHistory'),
		config: () => given.config,
		async configure(patch: Any) {
			asked('configure', patch);
			if (patch.bad) throw new Error('bad: no such setting');
			phone = { ...phone, ...patch.phone };
			await link.refresh();
			return given.config;
		},
		reload: () => (asked('reload'), given.config),
		async ask({ title, detail, tool, choices }: Any) {
			asked('ask', title, detail, tool, choices);
			await sleep(300);
			return { allow: true, reason: '', choice: 1 };
		},
		answer: (allow: boolean, choice: number, question: string) =>
			withStatus('answer', allow, choice, question),
		previewVoice: () => withStatus('previewVoice'),
		previewSound: () => withStatus('previewSound'),
		teachVoice: (who: string) => withStatus('teachVoice', who),
		forgetVoice: () => withStatus('forgetVoice'),
		speakers: () => given.speakers,
		towns: (name: string) => (asked('towns', name), ['Antwerp']),
		models: () => given.models,
		threads: () => given.threads,
		checkServers: (servers: unknown) => (asked('checkServers', servers), { mail: given.check }),
		signIn: (name: string, server: unknown) => asked('signIn', name, server),
		signOut: (name: string) => asked('signOut', name),
		recent: () => (asked('recent'), null),
		async transcribe(samples: Float32Array) {
			const sound = Buffer.from(Int16Array.from(samples, (s) => s * 32_768).buffer);
			asked(
				'transcribe',
				sound.length,
				sound.reduce((sum, b) => (sum * 31 + b) % 1_000_003, 0)
			);
			await sleep(200);
			return `${sound.length} bytes`;
		},
		commands: () => ({
			routines: given.config.config.routines,
			names: ['sail'],
			model: 'intent-3',
			now: 1_700_000_000_000
		}),
		whichCommand: (text: string) => (
			asked('whichCommand', text),
			text === 'work time' ? 'work' : null
		),
		modelPart(model: string, file: string, from: number) {
			asked('modelPart', typeof model === 'string' ? model : '', file, from);
			if (model !== 'intent-3') return null;
			const data = Buffer.alloc(Math.max(0, Math.min(393_216, 700_000 - from)));
			for (let i = 0; i < data.length; i++) data[i] = ((from + i) * 7) & 255;
			return { size: 700_000, data: data.toString('base64') };
		},
		phones: link
	};
	const server = await serve(daemon, path.join(folder, 's.sock'), () => {});
	return async () => {
		server.close();
		await link.stop();
	};
});

const FRET = side('fret', async (folder) => {
	const child = spawn(program, ['serve', folder]);
	started.add(child);
	let said = '';
	await new Promise<void>((resolve, reject) => {
		for (const out of [child.stdout, child.stderr])
			out.on('data', (d) => {
				said += d;
				if (said.split('\n').includes('ready')) resolve();
			});
		child.on('exit', () => reject(new Error(said)));
	});
	said = '';
	return async () => {
		if (said.trim()) console.log(`The one in Fret said: ${said}`);
		if (child.exitCode !== null) throw new Error(`the one in Fret ended with ${child.exitCode}`);
		child.kill('SIGKILL');
	};
});
const started = new Set<ChildProcess>();
process.on('exit', () => {
	for (const child of started) child.kill('SIGKILL');
	fs.rmSync(scratch, { recursive: true, force: true });
});

// ---- a client ----

/** What answers somebody who speaks no TLS is no JSON. */
function parsed(line: string): Any {
	try {
		return JSON.parse(line);
	} catch {
		return 'no JSON';
	}
}

function talk(conn: net.Socket) {
	const lines: Any[] = [];
	const waiting = new Set<() => void>();
	let closed = false;
	let got = '';
	const wake = () => waiting.forEach((w) => w());
	conn.setEncoding('utf8').on('data', (d: string) => {
		const all = (got + d).split('\n');
		got = all.pop()!;
		for (const line of all) lines.push(parsed(line));
		wake();
	});
	conn.on('error', () => {});
	conn.on('close', () => ((closed = true), wake()));
	const until = (so: () => boolean, ms = 4000) =>
		new Promise<boolean>((resolve) => {
			const end = (is: boolean) => (clearTimeout(late), waiting.delete(check), resolve(is));
			const check = () => void (so() && end(true));
			const late = setTimeout(() => end(false), ms);
			waiting.add(check);
			check();
		});
	let id = 0;
	return {
		conn,
		lines,
		until,
		isClosed: () => closed,
		closed: (ms?: number) => until(() => closed, ms),
		/** Sends these bytes, and gives so many lines that come back, or fewer when it closes. */
		async raw(bytes: string | Buffer, want = 1) {
			const from = lines.length;
			conn.write(bytes);
			await until(() => closed || lines.length >= from + want);
			return lines.slice(from);
		},
		async ask(method: string, params?: unknown): Promise<Any> {
			const mine = `q${++id}`;
			conn.write(JSON.stringify({ id: mine, method, params }) + '\n');
			await until(() => closed || lines.some((l) => l.id === mine));
			return lines.find((l) => l.id === mine) ?? (closed ? 'closed' : 'no answer');
		}
	};
}
type Talk = ReturnType<typeof talk>;
const open = async (folder: string) => {
	const conn = net.connect(path.join(folder, 's.sock'));
	await new Promise((resolve, reject) => conn.once('connect', resolve).once('error', reject));
	return talk(conn);
};
/** As a phone calls, also one on another computer: all of 127.0.0.0/8 is this one. */
async function dial(
	port: number,
	from = '127.0.0.1',
	more: tls.ConnectionOptions = {}
): Promise<Talk & { pin: string }> {
	const conn = tls.connect({
		port,
		host: '127.0.0.1',
		localAddress: from,
		rejectUnauthorized: false,
		...more
	} as tls.ConnectionOptions);
	await new Promise<void>((resolve, reject) => {
		conn.once('secureConnect', resolve);
		conn.once('error', () => reject(new Error('refused')));
		conn.once('close', () => reject(new Error('refused')));
	});
	const der = conn.getPeerCertificate(true).raw.toString('base64');
	return {
		...talk(conn),
		pin: fingerprint(`-----BEGIN CERTIFICATE-----\n${der}\n-----END CERTIFICATE-----`)
	};
}
const works = (t: Promise<Talk>) =>
	t.then(
		(c) => (c.conn.destroy(), 'let in'),
		(e) => String(e.message)
	);

// ---- what they are asked ----

const second = Buffer.alloc(32_000, 'sound');
/** Right and wrong, for both ways in. */
const REQUESTS: [string, unknown?][] = [
	['status'],
	['mute'],
	['unmute'],
	['toggle'],
	['cancel'],
	['say', { text: 'how far is the moon' }],
	['say', { text: ' é\u{1F319}\n"x" ', route: 'idea', aloud: true }],
	['say', { text: '' }],
	['say'],
	['say', { text: 'x', route: 'none' }],
	['say', { text: 'x'.repeat(8001) }],
	['say', { text: 'busy' }],
	['say', { text: 'broken' }],
	['welcome'],
	['runRoutine', { name: 'Take a break' }],
	['runRoutine', { name: 'none' }],
	['runRoutine', { name: 'toString' }],
	['runRoutine', { name: 'busy' }],
	['steerRoutine', { do: 'pause' }],
	['steerRoutine', { do: 'dance' }],
	['setTimer', { seconds: 60, name: ' the  pasta ' }],
	['setTimer', { seconds: 0 }],
	['setTimer', { seconds: 13 }],
	['steerTimer', { do: 'stop', id: 'a' }],
	['steerTimer', { do: 'stop', id: 4 }],
	['steerTimer', { do: 'pause' }],
	['history'],
	['history', { limit: 2 }],
	['history', { limit: 1e9 }],
	['history', { limit: -1 }],
	['clearHistory'],
	['config'],
	['configure', { patch: { sounds: false } }],
	['configure', { patch: [] }],
	['configure', { patch: { bad: true } }],
	['reload'],
	['ask', { title: 'Send it?', detail: 'to Nora', tool: 'send', choices: ['a', 'b'] }],
	['ask', { title: 'Send it?', choices: ['a'] }],
	['answer', { allow: true, choice: 1, question: 'q' }],
	['answer', { allow: false }],
	['answer', {}],
	['previewVoice'],
	['previewSound'],
	['teachVoice'],
	['teachVoice', { who: 'other' }],
	['teachVoice', { who: 'you' }],
	['forgetVoice'],
	['speakers'],
	['towns', { name: 'Ant' }],
	['towns', {}],
	['models'],
	['threads'],
	['checkServers', {}],
	['checkServers', { servers: { a: { command: 'x' } } }],
	['checkServers', { servers: { a: 4 } }],
	['signIn', { name: 'a', server: { url: 'https://example.com/mcp' } }],
	['signIn', { name: 'a', server: { command: 'x' } }],
	['signOut', { name: 'a' }],
	['signOut', { name: '../a' }],
	['recent'],
	['commands'],
	['whichCommand', { text: 'work time' }],
	['whichCommand', { text: 'nothing' }],
	['whichCommand'],
	['modelFile', { model: 'intent-3', file: 'weights.bin', from: 0 }],
	['modelFile', { model: 'intent-3', file: 'weights.bin', from: 393_216 }],
	['modelFile', { model: 'old', file: 'weights.bin', from: 0 }],
	['modelFile', { model: 'intent-3', file: '../x', from: 0 }],
	['modelFile', { model: 'intent-3', file: 'vocab.txt', from: -1 }],
	['toString'],
	['constructor'],
	['']
];
const SOUND: [string, unknown][] = [
	['transcribe', { audio: second.toString('base64'), more: true }],
	['transcribe', { audio: second.toString('base64') }],
	['transcribe', { audio: '' }],
	// An error drops what was there.
	['transcribe', { audio: second.toString('base64'), more: true }],
	['transcribe', { audio: 'no!' }],
	['transcribe', { audio: 'AAAA' + 'AAAA' }],
	['transcribe', { audio: second.toString('base64'), more: true }],
	['transcribe', { audio: 'AAAA' }],
	['transcribe', { audio: 4 }],
	['transcribe'],
	...Array.from({ length: 12 }, (): [string, unknown] => [
		'transcribe',
		{ audio: Buffer.alloc(5 * 32_000).toString('base64'), more: true }
	]),
	['transcribe', { audio: 'AAA=' }],
	['transcribe', { audio: second.toString('base64') }]
];
const RAW: [string, string | Buffer, number?][] = [
	['broken JSON', '{"id":1,"method":\n'],
	['no object', 'null\n'],
	['a list', '[]\n'],
	['a number', '42\n'],
	['a method that is no text', '{"id":1,"method":5}\n'],
	['an id that is a list', '{"id":[1],"method":"mute"}\n'],
	['an id that is a text', '{"id":"é","method":"mute"}\n'],
	['no id', '{"method":"mute"}\n'],
	['empty lines', '\n\r\n  \n{"id":2,"method":"mute"}\r\n'],
	['params that are a list', '{"id":3,"method":"say","params":["x"]}\n'],
	['two in one', '{"id":4,"method":"mute"}\n{"id":5,"method":"unmute"}\n', 2],
	['broken UTF-8', Buffer.from('7b226964223a362c226d6574686f64223a22c3ff227d0a', 'hex')],
	['a 0 in it', '{"id":7,"method":"a\\u0000b"}\n'],
	['half of an emoji', '{"id":8,"method":"say","params":{"text":"\\ud83c x"}}\n'],
	['deep', `{"id":9,"method":"mute","params":${'['.repeat(150)}${']'.repeat(150)}}\n`],
	['another 0', Buffer.from([0, 10])]
];

type Said = Record<string, unknown>;
/** What the daemon was asked. */
const calls = (s: Side) =>
	fs
		.readFileSync(path.join(s.folder, 'calls.txt'), 'utf8')
		.trim()
		.split('\n')
		.map((l) => JSON.parse(l));

async function overTheSocket(s: Side): Promise<Said> {
	const out: Said = {};
	out['the socket'] = (fs.statSync(path.join(s.folder, 's.sock')).mode & 0o777).toString(8);
	out['another daemon'] = await s.another();
	const c = await open(s.folder);
	for (const [method, params] of [...REQUESTS, ...SOUND]) {
		const key = `${Object.keys(out).length} ${method} ${JSON.stringify(params)?.slice(0, 60)}`;
		out[key] = await c.ask(method, params);
	}
	for (const [name, bytes, want] of RAW) out[name] = await c.raw(bytes, want);
	const halves = [Buffer.from('{"id":10,"method":"say","params":{"text":"é'), Buffer.from('"}}\n')];
	c.conn.write(halves[0]!.subarray(0, -1));
	await sleep(50);
	out['in halves'] = await c.raw(Buffer.concat([halves[0]!.subarray(-1), halves[1]!]));
	out['a slow one holds up nobody'] =
		(await Promise.all([c.ask('ask', { title: 'x' }), c.ask('mute')]),
		c.lines.slice(-2).map((l) => l.result?.reason ?? 'status'));
	out['written down at the same time'] = await Promise.all([
		c.ask('transcribe', SOUND[1]![1]),
		c.ask('transcribe', SOUND[1]![1])
	]);

	const hears = await open(s.folder);
	await hears.ask('subscribe');
	await hears.ask('subscribe');
	await c.ask('say', { text: 'events' });
	await hears.until(() => hears.lines.length >= 4);
	out['events'] = hears.lines.slice(2);
	hears.conn.destroy();

	const line = (size: number) => `{"id":1,"method":"mute","x":"${'x'.repeat(size - 31)}"}`;
	out['the longest line'] = await c.raw(line(256 * 1024) + '\n');
	for (const [name, bytes] of [
		['one more', line(256 * 1024 + 1) + '\n'],
		['without an end', 'x'.repeat(400_000)]
	] as const) {
		const long = await open(s.folder);
		out[name] = [await long.raw(bytes), await long.closed()];
	}
	const half = await open(s.folder);
	half.conn.end('{"id":1,"meth');
	out['gone in the middle'] = await half.closed();
	out['what it asked the daemon'] = calls(s);
	const deaf = await open(s.folder);
	deaf.conn.pause();
	for (let i = 0; i < 40; i++)
		deaf.conn.write(
			JSON.stringify({
				id: i,
				method: 'modelFile',
				params: REQUESTS.find((r) => r[0] === 'modelFile')![1]
			}) + '\n'
		);
	const asked = performance.now();
	out['meanwhile'] = [(await c.ask('mute')).error, performance.now() - asked < 1500];
	await sleep(500);
	deaf.conn.resume();
	out['one that does not read'] = [await deaf.closed(), deaf.lines.length < 40];
	c.conn.destroy();
	return out;
}

async function overTheNetwork(s: Side): Promise<Said> {
	const out: Said = {};
	const pc = await open(s.folder);
	const callsFile = path.join(s.folder, 'calls.txt');
	out['before phones are on'] = [
		await pc.ask('pairPhone'),
		fs.existsSync(path.join(s.folder, 'phones.json')),
		await pc.ask('phones')
	];
	await pc.ask('configure', { patch: { phone: { enabled: true } } });
	const invite = async () => {
		const { result } = await pc.ask('pairPhone');
		return { ...result, ...parseCode(result.code)! } as {
			secret: string;
			pin: string;
			port: number;
			code: string;
			qr: string;
			expiresAt: number;
		};
	};
	const first = await invite();
	const { port } = first;
	const good = await dial(port);
	out['the invite'] = [
		first.qr.startsWith(`lull-sail:${first.code}?p=${port}&h=127.0.0.1`),
		Math.abs(first.expiresAt - Date.now() - 300_000) < 5000,
		good.pin.startsWith(first.pin),
		good.conn instanceof tls.TLSSocket && [good.conn.getProtocol(), good.conn.getCipher().name]
	];
	out['only TLS 1.3'] = await works(dial(port, undefined, { maxVersion: 'TLSv1.2' }));
	out['paired'] = await good.ask('pair', {
		code: first.secret,
		name: '  Pi\u200bxel\u0007 \u{1F4F1} with a name that is much longer than anybody needs '
	});
	const key = (out['paired'] as Any).result.key as string;
	const again = await dial(port);
	const quiet = await dial(port);
	await quiet.ask('pair', { code: (await invite()).secret, name: 'Quiet' });
	const since = performance.now();
	const silence = quiet.closed(63_000).then((gone) => [gone, performance.now() - since > 59_000]);
	out['the same code again'] = [
		await again.ask('pair', { code: first.secret }),
		await again.closed()
	];
	for (const [method, params] of [
		['hello', { key: 'A'.repeat(43) }],
		['hello', {}],
		['hello', { key: 4 }],
		['status'],
		['pair'],
		['subscribe']
	] as const) {
		const stranger = await dial(port);
		out[`a stranger: ${method} ${JSON.stringify(params)}`] = [
			await stranger.ask(method, params),
			await stranger.closed()
		];
	}
	const junk = talk(net.connect(port, '127.0.0.1'));
	junk.conn.write('GET / HTTP/1.1\r\n\r\n');
	out['no TLS at all'] = await junk.closed();
	const long = await dial(port);
	out['a stranger that talks on'] = [await long.raw('x'.repeat(2000)), await long.closed()];
	const next = await invite();
	for (let i = 0; i < 11; i++) {
		const guess = await dial(port);
		out[`wrong code ${i}`] = [
			(
				await guess.ask('pair', {
					code: next.secret.slice(0, 7) + (i === 10 ? next.secret[7] : '*')
				})
			).error,
			await guess.closed()
		];
	}
	out['phones'] = await pc.ask('phones');

	// As a phone does: it asks for what it may, and waits when it asked too much.
	fs.rmSync(callsFile, { force: true });
	const slowly = async (t: Talk, method: string, params?: unknown) => {
		await sleep(105);
		return t.ask(method, params);
	};
	for (const [method, params] of [...REQUESTS, ...SOUND]) {
		const key = `${Object.keys(out).length} a phone: ${method} ${JSON.stringify(params)?.slice(0, 60)}`;
		out[key] = await slowly(good, method, params);
	}
	out['phone_methods'] = PHONE_METHODS.filter(
		(m) => !REQUESTS.some((r) => r[0] === m) && !['subscribe', 'transcribe'].includes(m)
	);
	for (const method of ['phones', 'pairPhone', 'removePhone', 'pair', 'hello'])
		out[`a phone: ${method}`] = await slowly(good, method, { key, id: 'x' });
	await sleep(1000);
	await good.ask('subscribe');
	const from = good.lines.length;
	await pc.ask('say', { text: 'events' });
	await good.until(() => good.lines.length >= from + 2);
	out['events'] = good.lines.slice(from);
	out['what it asked the daemon'] = fs
		.readFileSync(callsFile, 'utf8')
		.trim()
		.split('\n')
		.map((l) => JSON.parse(l));
	await sleep(4200);
	const many = await Promise.all(Array.from({ length: 80 }, () => good.ask('status')));
	const refused = many.filter((a) => a.error?.code === 'too_fast');
	out['too fast'] = [refused.length > 30 && refused.length < 41, refused[0]];

	const other = await dial(port);
	out['the same phone again'] = [
		await other.ask('hello', { key }),
		await good.closed(),
		(await other.ask('status')).result?.phones
	];
	const cut = await dial(port);
	await cut.ask('hello', { key });
	out['its place is taken'] = await other.closed();
	out['too long for a phone'] = [await cut.raw('x'.repeat(300 * 1024)), await cut.closed()];

	// What somebody on the same network can do: change a byte, or say all of it once more.
	const sent: Buffer[] = [];
	let toPc: net.Socket | undefined;
	const wire = net.createServer((conn) => {
		toPc = net.connect(port, '127.0.0.1');
		conn.on('data', (d: Buffer) => (sent.push(d), toPc!.write(d)));
		toPc.pipe(conn);
		for (const end of [conn, toPc]) end.on('error', () => {});
		toPc.on('close', () => conn.destroy());
	});
	await new Promise<void>((r) => wire.listen(0, '127.0.0.1', r));
	const heard = await dial((wire.address() as net.AddressInfo).port);
	await heard.ask('hello', { key });
	const before = sent.length;
	fs.rmSync(callsFile, { force: true });
	await heard.ask('say', { text: 'open the garage' });
	toPc!.write(Buffer.concat(sent.slice(before)));
	out['said once more'] = [await heard.closed(), Buffer.concat(sent).includes('garage')];
	const replay = talk(net.connect(port, '127.0.0.1'));
	for (const d of sent) replay.conn.write(d);
	out['all of it once more'] = [
		await replay.closed(7000),
		fs.readFileSync(callsFile, 'utf8').trim()
	];
	wire.close();

	const phone = await dial(port);
	await phone.ask('hello', { key });
	const [{ id }] = (await pc.ask('phones')).result;
	out['removed'] = [
		await pc.ask('removePhone', { id }),
		await phone.closed(),
		await pc.ask('removePhone', {}),
		await pc.ask('phones')
	];
	const gone = await dial(port);
	out['not any more'] = [await gone.ask('hello', { key }), await gone.closed()];

	// Strangers that say nothing: six from one address, 32 in all, and five seconds each.
	const silent: Talk[] = [];
	for (let i = 0; i < 6; i++) silent.push(await dial(port, '127.0.0.2'));
	out['a seventh'] = [await works(dial(port, '127.0.0.2')), await works(dial(port, '127.0.0.3'))];
	for (let i = 0; i < 26; i++) silent.push(await dial(port, `127.0.0.${4 + Math.floor(i / 6)}`));
	out['one too many'] = await works(dial(port, '127.0.0.20'));
	const begun = performance.now();
	const plain = silent[0]!;
	await plain.closed(7000);
	await Promise.all(silent.map((t) => t.closed(7000)));
	const took = performance.now() - begun;
	out['strangers that say nothing'] = [
		silent.every((t) => t.isClosed()),
		took > 3500 && took < 6500,
		await works(dial(port, '127.0.0.2'))
	];

	const keys: string[] = [];
	for (let i = 0; i < 21; i++) {
		const one = await dial(port, `127.0.0.${30 + i}`);
		const answer = await one.ask('pair', {
			code: (await invite()).secret,
			name: i === 3 ? '\u202e' : `Phone ${i}`
		});
		if (answer.result) keys.push(answer.result.key);
		else out['phone 21'] = [i, answer];
		one.conn.destroy();
	}
	await sleep(100);
	out['all phones'] = [await pc.ask('phones'), (await pc.ask('status')).result.phones];
	out['phones.json'] = [
		fs.statSync(path.join(s.folder, 'phones.json')).mode & 0o777,
		mask(JSON.parse(fs.readFileSync(path.join(s.folder, 'phones.json'), 'utf8')))
	];
	out['no key in it'] = keys.some((k) =>
		fs.readFileSync(path.join(s.folder, 'phones.json'), 'utf8').includes(k)
	);

	out['a silent phone'] = await silence;

	const last = await dial(port);
	await last.ask('hello', { key: keys[0] });
	const code = await invite();
	await pc.ask('configure', { patch: { phone: { enabled: false } } });
	out['off'] = [await last.closed(), await works(dial(port)), await pc.ask('pairPhone')];
	const taken = net.createServer();
	await new Promise<void>((r) => taken.listen(0, '127.0.0.1', r));
	const { port: busy } = taken.address() as net.AddressInfo;
	await pc.ask('configure', { patch: { phone: { enabled: true, port: busy } } });
	out['a port that is taken'] = JSON.parse(
		JSON.stringify((await pc.ask('status')).result.problems).replaceAll(String(busy), 'PORT')
	);
	taken.close();
	await pc.ask('configure', { patch: { phone: { port: 0 } } });
	const { port: now } = await invite();
	const old = await dial(now);
	out['on again'] = [
		(await pc.ask('status')).result.problems,
		await old.ask('pair', { code: code.secret })
	];
	pc.conn.destroy();
	return { ...out, ...({ [KEYS]: keys } as Said) };
}
const KEYS = 'keys';

/** What is new each time, by the name of its field. */
function mask(value: unknown, field = ''): unknown {
	if (Array.isArray(value)) return value.map((v) => mask(v, field));
	if (value && typeof value === 'object')
		return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mask(v, k)]));
	const shapes: Record<string, RegExp> = {
		key: /^([\w-]{43}|-----BEGIN PRIVATE KEY-----\n[^]+\n-----END PRIVATE KEY-----\n)$/,
		id: /^[0-9a-f]{8}$/,
		keyHash: /^[0-9a-f]{64}$/
	};
	if (shapes[field]?.test(String(value))) return `a ${field}`;
	if (field === 'cert') return String(value).replace(/[\w+/=]{10,}/g, 'x').length < 200 && 'a cert';
	if (['addedAt', 'expiresAt'].includes(field))
		return Math.abs(Number(value) - Date.now()) < 400_000 && Number.isInteger(value);
	return field === 'port' && Number(value) > 1023 ? 'a port' : value;
}
/** One order of fields, and nothing where a field is null. */
const plain = (v: unknown): unknown =>
	Array.isArray(v)
		? v.map(plain)
		: v && typeof v === 'object'
			? Object.fromEntries(
					Object.entries(v)
						.filter(([, x]) => x !== null && x !== undefined)
						.sort(([a], [b]) => (a < b ? -1 : 1))
						.map(([k, x]) => [k, plain(x)])
				)
			: v;

let same = 0;
let wrong = 0;
function compare(what: string, ts: Said, fret: Said) {
	for (const name of new Set([...Object.keys(ts), ...Object.keys(fret)])) {
		if (name === KEYS) continue;
		const [a, b] = [ts, fret].map((s) => JSON.stringify(plain(mask(s[name]))) ?? 'nothing');
		if (a === b) {
			same++;
			if (process.env.SHOW) console.log(`${what}, ${name}: ${a!.slice(0, 200)}`);
			continue;
		}
		wrong++;
		let at = 0;
		while (a![at] === b![at]) at++;
		console.log(
			`${what}, ${name}:\n  TypeScript ${a!.slice(Math.max(0, at - 60), at + 160)}\n  Fret       ${b!.slice(Math.max(0, at - 60), at + 160)}`
		);
	}
}

// ---- both, side by side ----

const SIDES = [TYPESCRIPT, FRET];
// What is left of a daemon that was killed is no daemon.
execFileSync('python3', [
	'-c',
	'import socket,sys; socket.socket(socket.AF_UNIX).bind(sys.argv[1])',
	path.join(FRET.folder, 's.sock')
]);
execFileSync('python3', [
	'-c',
	'import socket,sys; socket.socket(socket.AF_UNIX).bind(sys.argv[1])',
	path.join(TYPESCRIPT.folder, 's.sock')
]);
let stops = await Promise.all(SIDES.map((s) => s.start()));

const socket = await Promise.all(SIDES.map(overTheSocket));
compare('socket', socket[0]!, socket[1]!);

// The client of each version, with the daemon of the other.
const inTs = async (s: Side) => {
	const at = path.join(s.folder, 's.sock');
	const events: unknown[] = [];
	const c = await connect(at);
	c.onEvent((e) => events.push(e));
	const ask = (method: Any, params?: unknown) =>
		(c.call as Any)(method, params).catch((e: Error) => ({ failed: e.message }));
	const said = [
		await ask('status'),
		await ask('subscribe'),
		await ask('say', { text: 'events' }),
		await ask('say', { text: 'busy' }),
		await ask('runRoutine', { name: 'none' }),
		await ask('history', { limit: 2 }),
		await ask('say', { text: 'é'.repeat(5000), aloud: true }),
		...(await Promise.all([ask('mute'), ask('cancel')]))
	];
	c.close();
	const closed = { failed: 'The daemon closed the connection.' };
	return [
		...said,
		...events,
		closed,
		said[0],
		1,
		await connect(path.join(scratch, 'none')).catch((e: Error) => e.message)
	];
};
// One after the other, as each hears the events of everybody who talks to the same daemon.
const clients = (
	await Promise.all(
		SIDES.map(async (s) => {
			const ts = await inTs(s);
			const fret = await run(program, ['ask', path.join(s.folder, 's.sock')]);
			return [ts, JSON.parse(fret.stdout)];
		})
	)
).flat();
compare(
	'client',
	{ 'with TypeScript': clients[0], 'with Fret': clients[0], 'in Fret with TypeScript': clients[0] },
	{ 'with TypeScript': clients[1], 'with Fret': clients[2], 'in Fret with TypeScript': clients[3] }
);

const network = await Promise.all(SIDES.map(overTheNetwork));
compare('phone', network[0]!, network[1]!);

// Each goes on with the phones of the other.
for (const stop of stops) await stop();
const files = SIDES.map((s) => fs.readFileSync(path.join(s.folder, 'phones.json'), 'utf8'));
const swapped: Said[] = [];
for (const [i, s] of SIDES.entries()) {
	fs.writeFileSync(path.join(s.folder, 'phones.json'), files[1 - i]!);
	const stop = await s.start();
	const pc = await open(s.folder);
	await pc.ask('configure', { patch: { phone: { enabled: true, port: 0 } } });
	const { result } = await pc.ask('pairPhone');
	const phone = await dial(result.port);
	const { cert } = JSON.parse(files[1 - i]!);
	const key = (network[1 - i]![KEYS] as string[])[7];
	swapped.push({
		'the same PC':
			phone.pin === fingerprint(cert) && phone.pin.startsWith(parseCode(result.code)!.pin),
		'the same phone': await phone.ask('hello', { key }),
		'one phone less': [
			await pc.ask('removePhone', { id: JSON.parse(files[1 - i]!).phones[2].id }),
			(await pc.ask('phones')).result.length
		],
		'the same file': plain(
			JSON.parse(fs.readFileSync(path.join(s.folder, 'phones.json'), 'utf8')).phones.length
		)
	});
	await stop();
	// A damaged one lets nobody in.
	const bad: Said = {};
	for (const text of [
		'{"phones": [',
		'[]',
		'{"key":"a","cert":"b"}',
		'{"key":"a","cert":"b","phones":[{"id":"x"}]}',
		'{"key":"a","cert":"b","phones":[]}'
	]) {
		fs.writeFileSync(path.join(s.folder, 'phones.json'), text);
		const end = await s.start();
		const c = await open(s.folder);
		await c.ask('configure', { patch: { phone: { enabled: true, port: 0 } } });
		const problem = (await c.ask('status')).result.problems[0]?.message.replace(s.folder, '');
		// Each library has its own words for a key that is none.
		bad[text] = [
			problem?.replace(/^(Phones cannot connect: )(?!\/).*/, '$1…'),
			(await c.ask('pairPhone')).error,
			(await c.ask('phones')).error?.message.replace(s.folder, '')
		];
		await end();
	}
	swapped[i] = { ...swapped[i], ...bad };
}
compare('phones.json', swapped[0]!, swapped[1]!);
console.log(`${same} the same, ${wrong} different`);
process.exit(wrong ? 1 : 0);
