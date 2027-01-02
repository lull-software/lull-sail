// What cli.ts gives both versions of `lull-sail`: what is typed, what the daemon does, and what is on the computer.
import { DEFAULT_CONFIG, INTENT_MODEL } from '../../src/core/config.ts';
import { inviteText } from '../../src/core/phones.ts';

export type Say = (...lines: unknown[]) => void;
export interface Daemon {
	/** What it answers to a method, or what it has against it. */
	answers?: Record<string, unknown>;
	refuses?: Record<string, string>;
	/** What it says by itself after a method, in milliseconds after the answer. */
	then?: Record<string, [after: number, line: unknown][]>;
	/** It hangs up at this request, counted from 0, or so many milliseconds after the answer to a method. */
	hangs?: number;
	hangsAfter?: Record<string, number>;
	/** It hangs up with half a line. */
	half?: boolean;
	/** It says things first that no client knows. The TypeScript shows an unknown event in `watch` as if it were a status. */
	noise?: 'lines' | 'events';
}
export interface Case {
	name: string;
	args: string[];
	/** None: nobody listens. */
	daemon?: Daemon;
	config?: unknown;
	/** What is on the PATH besides the plain tools, each with its script. */
	programs?: Record<string, string>;
	/** In the home folder. */
	files?: Record<string, string>;
	env?: Record<string, string>;
	/** The models of these settings are there. */
	models?: string[];
	types?: string[];
	/** Ctrl+C once it printed this. */
	interrupt?: RegExp;
	/** A unit of another program makes way for this one, so Fret starts the service again. */
	restarts?: boolean;
}

const AT = Date.UTC(2026, 11, 24, 23, 4, 5);
const turn = (id: string, more = {}) => ({
	id,
	conversationId: 'c1',
	route: 'ask',
	provider: 'claude',
	heard: 'hey sail what time is it',
	request: 'What time is it?',
	reply: 'It is four.\n\n\nAlmost five.',
	status: 'done',
	error: null,
	startedAt: AT,
	endedAt: AT + 4000,
	typed: false,
	note: null,
	...more
});
// A bell, colors and a cleared screen, as a web page could put them in an answer.
const ODD = 'a\u0007\u001b[31mred\u001b[2J\t"q" \\ é🙂\u2028\u0085\u007f end';
const TURNS = [
	turn('t1'),
	turn('t2', { route: 'idea', note: '/home/me/Ideas/a b.md', reply: '# An idea\n- one\n- two\n' }),
	turn('t3', {
		status: 'failed',
		error: { code: 'x', message: 'No network.\nReally.' },
		reply: ''
	}),
	turn('t4', { status: 'cancelled', request: null, endedAt: AT - 12 * 3600_000 }),
	turn('t5', { request: ODD, reply: ODD, heard: '' })
];
const status = (more = {}) => ({
	version: '0.1.0',
	protocol: 1,
	pid: 7,
	name: 'Sail',
	muted: false,
	speaking: false,
	phase: 'listening',
	route: null,
	provider: 'claude',
	draft: null,
	turn: null,
	question: null,
	routine: null,
	timers: [],
	myVoice: { only: true, taught: true, other: false, teaching: null, last: null },
	phones: { paired: 0, connected: 0 },
	problems: [],
	engines: { listen: 'moonshine-tiny-en', request: null, gate: null, voice: null },
	download: null,
	stats: {
		startedAt: Date.now() - 86_400_000,
		audioSeconds: 86399.5,
		vadSeconds: 12.25,
		utterances: 41,
		speechSeconds: 99.5,
		gated: 7,
		modelCalls: 2,
		turns: 5,
		cpuSeconds: 12.25,
		cpuPercent: 0.3,
		rssMb: 181.5
	},
	...more
});
const question = (choices?: string[]) => ({
	id: 'q1',
	title: 'Send the mail to Ann?',
	detail: 'Hi',
	askedAt: AT,
	...(choices && { choices })
});
const FILES = ['/home/me/a.md', '/home/me/b c.md'];
const STATUSES: Record<string, unknown> = {
	listening: status(),
	talked: status({ speaking: true, provider: 'codex' }),
	muted: status({ muted: true, phase: 'thinking' }),
	capturing: status({
		phase: 'capturing',
		route: 'ask',
		draft: { route: 'ask', text: 'what "time"' }
	}),
	idea: status({ phase: 'capturing', route: 'idea' }),
	thinking: status({ phase: 'thinking', provider: 'antigravity' }),
	followup: status({ phase: 'followup' }),
	talking: status({ phase: 'talking' }),
	question: status({ question: question() }),
	choices: status({ question: question(FILES), muted: true }),
	full: status({
		problems: [
			{ code: 'a', message: 'The model is gone.' },
			{ code: 'b', message: ODD }
		],
		engines: {
			listen: 'parakeet-v3',
			request: 'whisper.cpp large',
			gate: 'qwen3:1.7b',
			voice: 'F1'
		},
		unknown: { later: [1, {}, [], null, 1.5, ODD] }
	})
};
const SPEAKERS = [
	{ name: 'hdmi', description: 'HDMI 4', default: false, connected: true },
	{ name: 'jack', description: `Analog ${ODD}`, default: true, connected: true },
	{ name: 'box', description: 'Box', default: false, connected: false }
];
const PHONES = [
	{ id: 'p1', name: "Ann's phone", addedAt: AT, connected: true },
	{ id: 'p2', name: 'Old', addedAt: Date.UTC(2026, 2, 5, 12), connected: false }
];
const info = (config = {}) => ({
	path: '/c.json',
	config: { ...DEFAULT_CONFIG, ...config },
	problems: []
});
const hosts = ['192.168.1.20', '100.101.102.103', 'desk.local'];
const secret = { pin: '0123456789abcdef012345678', secret: 'ABCD2345' };
export const invite = (more = {}) => ({
	code: '04HM-ASW9-NF6Y-Y04H-MASW-ABCD-2345',
	qr: inviteText({ ...secret, port: 47800, hosts }),
	hosts,
	port: 47800,
	expiresAt: 0,
	firewall: null,
	...more
});
const answers = {
	status: status(),
	subscribe: status(),
	mute: STATUSES.muted,
	unmute: status(),
	toggle: STATUSES.talked,
	cancel: STATUSES.choices,
	say: { turnId: 't9' },
	welcome: { turnId: 't9' },
	history: TURNS,
	speakers: SPEAKERS,
	config: info(),
	configure: info(),
	answer: status(),
	phones: PHONES,
	removePhone: null,
	pairPhone: invite(),
	forgetVoice: status(),
	teachVoice: status()
};
const event = (name: string, data: unknown) => ({ event: name, data });
const ended = (more = {}): Daemon['then'] => ({
	...{
		say: [
			[10, event('turn', turn('t8', { reply: 'Not mine.' }))],
			[20, event('turn', turn('t9', more))]
		],
		welcome: [[10, event('turn', turn('t9', more))]]
	}
});
const daemon = (more: Daemon = {}): Daemon => ({
	then: ended(),
	...more,
	answers: { ...answers, ...more.answers }
});

/** Each command with what can be typed after it. */
const TYPED = [
	'mute',
	'unmute',
	'toggle',
	'cancel',
	'status',
	'status --json',
	'status --jso',
	'status now',
	'status --json=1',
	'watch',
	'watch --json',
	'watch -j',
	'history',
	'history -n 3',
	'history -n3 --json',
	'history --n=2',
	'history --n 0',
	'history -n many',
	'history -n',
	'history -n -5',
	'history --n --json',
	'history 5',
	'say',
	'say what time is it',
	'say --idea a  lighthouse',
	'say --ide a',
	'say -x',
	'say -',
	'say -- --idea',
	'say --idea',
	'say --idea=1 x',
	'welcome',
	'welcome now',
	'allow',
	'allow 1',
	'deny',
	'deny 1',
	'speakers',
	'speakers 1',
	'speakers 2 3',
	'speakers default',
	'speakers default 1',
	'speakers 0',
	'speakers 4',
	'speakers 1.5',
	'speakers x',
	'my-voice',
	'my-voice status',
	'my-voice on',
	'my-voice off',
	'my-voice forget',
	'my-voice dance',
	'my-voice test',
	'my-voice teach',
	'my-voice teach --other',
	'my-voice --others',
	'phone',
	'phone pair',
	'phone list',
	'phone on',
	'phone off',
	'phone remove',
	'phone remove 2',
	'phone remove 3',
	'phone remove x',
	'phone call'
];
const MODES: Record<string, Daemon | undefined> = {
	there: daemon(),
	gone: undefined,
	'hangs up at once': daemon({ hangs: 0 }),
	'hangs up at the second': daemon({ hangs: 1 }),
	'hangs up at the third': daemon({ hangs: 2 }),
	'hangs up in a line': daemon({ hangs: 0, half: true }),
	'hangs up in the second line': daemon({ hangs: 1, half: true }),
	refuses: daemon({
		refuses: Object.fromEntries(Object.keys(answers).map((m) => [m, 'It broke: no.']))
	}),
	'says what nobody knows': daemon({ noise: 'events' })
};
const follows = (args: string[]) => args[0] === 'watch' || args.join(' ') === 'my-voice test';

function commands(): Case[] {
	return Object.entries(MODES).flatMap(([mode, does]) =>
		TYPED.map((typed) => {
			const args = typed.split(' ');
			const hangsAfter = follows(args) ? { subscribe: 60 } : undefined;
			return {
				name: `${typed}, ${mode}`,
				args,
				daemon: does && {
					...does,
					hangsAfter,
					noise: typed === 'watch' && does.noise ? 'lines' : does.noise
				}
			};
		})
	);
}
const LANGUAGES = [
	'C',
	'en_GB.UTF-8',
	'en_IE.UTF-8',
	'en_ZA.UTF-8',
	'nl_BE.UTF-8',
	'nl_NL.UTF-8',
	'de_DE.UTF-8',
	'fr_FR.UTF-8',
	'fr_BE',
	'it_IT.UTF-8',
	'pt_BR.UTF-8',
	'pl_PL.UTF-8'
];

function shown(): Case[] {
	const out: Case[] = [];
	for (const [name, s] of Object.entries(STATUSES)) {
		for (const typed of [
			'status',
			'status --json',
			'mute',
			'allow',
			'allow 2',
			'allow 3',
			'allow x',
			'deny'
		]) {
			const method = typed === 'mute' ? 'mute' : 'status';
			out.push({
				name: `${typed} while ${name}`,
				args: typed.split(' '),
				daemon: daemon({ answers: { [method]: s } })
			});
		}
	}
	const all = Object.values(STATUSES).map((s, i): [number, unknown] => [5 * i, event('status', s)]);
	const turns = TURNS.map((t, i): [number, unknown] => [5 * (i + all.length), event('turn', t)]);
	for (const typed of ['watch', 'watch --json']) {
		out.push({
			name: `${typed} of everything`,
			args: typed.split(' '),
			daemon: daemon({
				then: { subscribe: [...all, ...all.slice(0, 1), ...turns] },
				hangsAfter: { subscribe: 250 }
			})
		});
	}
	for (const [i, t] of TURNS.entries()) {
		const then = ended({ ...t, id: 't9' });
		out.push({ name: `say, turn ${i}`, args: ['say', 'x'], daemon: daemon({ then }) });
		out.push({ name: `welcome, turn ${i}`, args: ['welcome'], daemon: daemon({ then }) });
	}
	for (const LANG of LANGUAGES) {
		for (const args of [['history'], ['phone', 'list']]) {
			out.push({ name: `${args.join(' ')} in ${LANG}`, args, daemon: daemon(), env: { LANG } });
		}
	}
	for (const method of ['history', 'phones', 'speakers']) {
		const typed = { history: ['history'], phones: ['phone', 'list'], speakers: ['speakers'] }[
			method
		]!;
		out.push({ name: `no ${method}`, args: typed, daemon: daemon({ answers: { [method]: [] } }) });
	}
	out.push({
		name: 'no history, as JSON',
		args: ['history', '--json'],
		daemon: daemon({ answers: { history: [] } })
	});
	for (const speakers of [['box', 'jack'], ['gone']]) {
		out.push({
			name: `speakers on ${speakers}`,
			args: ['speakers'],
			daemon: daemon({ answers: { config: info({ speakers }) } })
		});
	}
	for (const myVoice of [
		{ only: false, taught: false, other: false },
		{ only: false, taught: true, other: true },
		{ only: true, taught: false, other: false }
	]) {
		const s = status({ myVoice: { ...myVoice, teaching: null, last: null } });
		for (const action of ['status', 'on', 'off', 'forget', 'test']) {
			out.push({
				name: `my-voice ${action}, ${JSON.stringify(myVoice)}`,
				args: ['my-voice', action],
				daemon: daemon({ answers: { status: s, subscribe: s }, hangsAfter: { subscribe: 50 } })
			});
		}
	}
	return out;
}

function voices(): Case[] {
	const teaching = (done: number, total = 8) =>
		event(
			'status',
			status({
				myVoice: {
					only: true,
					taught: false,
					other: false,
					last: null,
					teaching: { who: 'me', done, total }
				}
			})
		);
	const heard = (at: number, score: number, match: boolean) =>
		event(
			'status',
			status({
				myVoice: {
					only: true,
					taught: true,
					other: false,
					teaching: null,
					last: { at, score, match }
				}
			})
		);
	const steps = [0, 0, 1, 2, 2, 7, 8].map((n, i): [number, unknown] => [5 * i, teaching(n)]);
	const teach = { teachVoice: steps };
	return [
		...['teach', 'teach --other'].map((typed): Case => ({
			name: `my-voice ${typed}, eight sentences`,
			args: ['my-voice', ...typed.split(' ')],
			daemon: daemon({ then: teach, answers: { teachVoice: { later: 60 } } })
		})),
		{
			name: 'my-voice teach of more sentences than there are',
			args: ['my-voice', 'teach'],
			daemon: daemon({
				then: { teachVoice: [[0, teaching(9, 20)]] },
				answers: { teachVoice: { later: 30 } }
			})
		},
		{
			name: 'my-voice teach, stopped with Ctrl+C',
			args: ['my-voice', 'teach'],
			interrupt: /1\/8/,
			daemon: daemon({
				then: {
					teachVoice: steps.slice(0, 1),
					cancel: [[10, { id: 2, error: { code: 'x', message: 'Stopped.' } }]]
				},
				answers: { teachVoice: { never: true } }
			})
		},
		{
			name: 'my-voice test',
			args: ['my-voice', 'test'],
			daemon: daemon({
				hangsAfter: { subscribe: 150 },
				then: {
					config: [
						[10, heard(1, 0.625, true)],
						[15, heard(1, 0.625, true)],
						[20, heard(2, 0.1, false)],
						[25, heard(3, 1, true)]
					]
				}
			})
		}
	];
}

function phones(): Case[] {
	const soon = { expiresAt: Date.now() + 600_000 };
	const paired = { id: 'p3', name: 'New', addedAt: AT, connected: true };
	const problem = {
		problems: [
			{ code: 'x', message: 'no' },
			{ code: 'phones', message: 'Port 47800 is taken.' }
		]
	};
	return [
		{
			name: 'phone, paired after a while',
			args: ['phone'],
			daemon: daemon({
				answers: {
					pairPhone: invite({ ...soon, firewall: 'sudo ufw allow 47800/tcp' }),
					phones: { turns: [PHONES, PHONES, [...PHONES, paired]] }
				}
			})
		},
		{
			name: 'phone, and the daemon goes away',
			args: ['phone'],
			daemon: daemon({ answers: { pairPhone: invite(soon) }, hangs: 3 })
		},
		{
			name: 'phone, refused',
			args: ['phone'],
			daemon: daemon({ refuses: { pairPhone: 'Turn on phones first.' } })
		},
		{
			name: 'phone, refused with a problem',
			args: ['phone'],
			daemon: daemon({
				refuses: { pairPhone: 'Turn on phones first.' },
				answers: { status: status(problem) }
			})
		}
	];
}

/** How long an invite can be, in bytes: every size of a code, at its edges, and every length that is likely. */
export function inviteLengths(): number[] {
	const edges = [
		17, 32, 53, 78, 106, 134, 154, 192, 230, 271, 321, 367, 425, 458, 520, 586, 644, 718, 792, 858,
		929, 1003, 1091, 1171, 1273
	];
	const large = [
		1367, 1465, 1528, 1628, 1732, 1840, 1952, 2068, 2188, 2303, 2431, 2563, 2699, 2809, 2953
	];
	return [
		...Array.from({ length: 300 }, (_, i) => i + 1),
		...[...edges, ...large].flatMap((n) => [n, n + 1])
	].filter((n) => n <= 2953);
}
/** Starts like an invite, and the rest is different each time. */
export function inviteOf(length: number): string {
	const start = inviteText({ ...secret, port: 1024 + length, hosts: ['10.0.0.1'] });
	let all = length < start.length ? start.slice(0, length) : start;
	for (let n = length * 7919; all.length < length; n = (n * 48271) % 2147483647)
		all += n.toString(36);
	return all.slice(0, length);
}
/** It is no longer valid, so the command ends at once. */
export const codes = (): Case[] =>
	inviteLengths().map((length) => ({
		name: `a code of ${length} bytes`,
		args: ['phone'],
		daemon: daemon({ answers: { phones: [], pairPhone: invite({ qr: inviteOf(length) }) } })
	}));

// ---- what is on the computer ----
const DUMP = JSON.stringify([
	{
		id: 1,
		type: 'PipeWire:Interface:Metadata',
		props: { 'metadata.name': 'default' },
		metadata: [{ key: 'default.audio.sink', value: { name: 'jack' } }]
	},
	{
		id: 2,
		type: 'PipeWire:Interface:Node',
		info: {
			props: { 'media.class': 'Audio/Sink', 'node.name': 'jack', 'node.description': 'Analog' }
		}
	}
]);
const ALL = ['silero-vad', 'moonshine-tiny-en', INTENT_MODEL, 'supertonic-3'];
const GOOD = {
	'pw-record': '',
	'pw-play': '',
	'notify-send': '',
	claude: `echo '{"loggedIn": true}'`
};
const USUAL = { programs: GOOD, models: ALL };
const server = (command: string) => ({ command, args: [], env: {} });
const gate = (path: string) => ({
	gate: { model: 'qwen3:1.7b', url: `http://127.0.0.1:WEB/${path}` }
});

function computers(): Case[] {
	const out: Case[] = [];
	const doctor = (name: string, more: Partial<Case>) =>
		out.push({ name: `doctor, ${name}`, args: ['doctor'], ...USUAL, ...more });
	const setup = (name: string, more: Partial<Case>) =>
		out.push({ name: `setup, ${name}`, args: ['setup'], ...USUAL, ...more });
	doctor('all is well', { daemon: daemon() });
	doctor('nothing is there', { programs: {}, models: [] });
	doctor('no daemon', {});
	doctor('a daemon that hangs up', { daemon: daemon({ hangs: 0 }) });
	// Not one that refuses `status`: the TypeScript then never ends.
	for (const s of ['full', 'choices', 'muted'])
		doctor(`a daemon that is ${s}`, { daemon: daemon({ answers: { status: STATUSES[s] } }) });
	doctor('one thing to fix', { models: ALL.slice(1) });
	for (const program of Object.keys(GOOD)) {
		doctor(`without ${program}`, {
			programs: Object.fromEntries(Object.entries(GOOD).filter(([name]) => name !== program))
		});
	}
	doctor('other recorders and players', {
		programs: {
			...GOOD,
			'pw-record': 'NO',
			'pw-play': 'NO',
			arecord: '',
			parec: '',
			aplay: '',
			paplay: ''
		}
	});
	doctor('a config that is no JSON', { files: { '.config/lull-sail/config.json': '{"a":' } });
	doctor('a config with mistakes', {
		config: {
			later: 1,
			provider: 'gemini',
			speak: { speed: 9 },
			listen: { engine: 'x' },
			sounds: 'yes'
		}
	});
	doctor('everything off', {
		config: { withoutName: false, speak: { enabled: false } },
		models: ['silero-vad', 'moonshine-tiny-en']
	});
	doctor('other models', {
		config: {
			myVoice: { only: true },
			listen: { engine: 'parakeet-v3' },
			request: { engine: 'parakeet-v3' }
		},
		models: ['parakeet-v3']
	});
	for (const name of ['whisper-server', '/opt/none', 'missing']) {
		const config = { request: { engine: 'whisper.cpp', server: name, model: 'whisper-small' } };
		doctor(`whisper.cpp at ${name}`, { config, programs: { ...GOOD, 'whisper-server': '' } });
	}
	const clis = {
		claude: [
			`echo '{"loggedIn" :  true, "a": 1}'`,
			`echo '{"loggedIn":false}'`,
			`echo '{"loggedIn":true}'; exit 1`,
			'echo oops >&2',
			`echo '"loggedIn":true' >&2`,
			'kill -9 $$'
		],
		codex: ['', 'exit 1', 'echo x; kill $$'],
		antigravity: ['']
	};
	for (const [provider, scripts] of Object.entries(clis)) {
		const command = provider === 'antigravity' ? 'agy' : provider;
		for (const script of scripts)
			doctor(`${provider} that does: ${script}`, {
				config: { provider },
				programs: { ...GOOD, [command]: script }
			});
		doctor(`${provider} under another name`, {
			config: { provider, providers: { [provider]: { command: 'other one' } } },
			programs: { ...GOOD, 'other one': '' }
		});
		doctor(`${provider} that is missing`, {
			config: { provider, providers: { [provider]: { command: '/none/x; touch y' } } }
		});
	}
	for (const path of [
		'has',
		'hasnot',
		'broken',
		'null',
		'empty',
		'moved',
		'lost',
		'slow',
		'has//'
	]) {
		doctor(`Ollama that is ${path}`, { config: gate(path) });
		setup(`Ollama that is ${path}`, { config: gate(path) });
		setup(`Ollama that is ${path}, with its program`, {
			config: gate(path),
			programs: { ollama: 'echo pulling; echo slowly >&2' }
		});
	}
	for (const model of ['gemma', 'gemma:latest', '', '$(touch x); `id`']) {
		const config = { gate: { ...gate('has').gate, model } };
		doctor(`the local model "${model}"`, { config });
		setup(`the local model "${model}"`, { config, programs: { ollama: 'exit 3' } });
	}
	const openai = { gate: { ...gate('has').gate, api: 'openai' } };
	doctor('a server like that of OpenAI', { config: openai });
	setup('a server like that of OpenAI', { config: openai });
	setup('no local model', {});
	setup('a model that cannot be downloaded', { models: ALL.slice(0, 2) });
	setup('a config with mistakes', { config: { later: 1 } });
	const servers = {
		mail: server('mail-mcp'),
		gone: server('gone-mcp'),
		off: { ...server('gone-mcp'), enabled: false },
		web: {
			type: 'http',
			url: 'https://mail.example/mcp?key=1',
			headers: { Authorization: 'Bearer SECRET' }
		}
	};
	for (const music of [true, false])
		doctor(`tools, music ${music}`, {
			config: { tools: { music, servers } },
			programs: { ...GOOD, 'mail-mcp': '' }
		});
	doctor('Lull Music', {
		config: { tools: { music: true } },
		programs: { ...GOOD, 'lull-music-mcp': '' }
	});
	const t3 = { config: { tools: { t3: true } } };
	doctor('T3 Code that is missing', t3);
	doctor('T3 Code without projects', { ...t3, programs: { ...GOOD, t3: '' } });
	doctor('T3 Code with projects', {
		...t3,
		programs: { ...GOOD, t3: '' },
		files: { '.t3/userdata/statev2.sqlite': 'PROJECTS' }
	});
	const desktop = { config: { tools: { desktop: true } } };
	const entry = (name: string) => `[Desktop Entry]\nType=Application\nName=${name}\n`;
	const files = {
		'.local/share/applications/a.desktop': entry('A'),
		'.local/share/applications/b/c.desktop': entry('C')
	};
	doctor('no wpctl', desktop);
	doctor('apps', { ...desktop, files, programs: { ...GOOD, wpctl: '' } });
	doctor('apps with uwsm', { ...desktop, files, programs: { ...GOOD, wpctl: '', uwsm: '' } });
	const speakers = { config: { speakers: ['jack', 'box'] } };
	for (const [name, script] of Object.entries({
		'that answers': `echo '${DUMP}'`,
		'that fails': 'echo no >&2; exit 1',
		'that says nothing': ''
	})) {
		doctor(`pw-dump ${name}`, { ...speakers, programs: { ...GOOD, 'pw-dump': script } });
	}
	doctor('no pw-dump', speakers);

	const unit = '.config/systemd/user/lull-sail.service';
	const service = (name: string, typed: string[], more: Partial<Case> = {}) =>
		out.push({
			name: `service, ${name}`,
			args: ['service', ...typed],
			programs: { systemctl: '[ "$2" = restart ] || { echo told; echo warned >&2; }' },
			...more
		});
	for (const typed of [[], ['print'], ['start'], ['install'], ['uninstall']]) {
		service(typed.join(' ') || 'nothing', typed);
		service(`${typed.join(' ')} over an old one`, typed, {
			files: { [unit]: 'ExecStart=node cli.ts daemon' },
			restarts: true
		});
	}
	for (const script of ['exit 1', '[ "$2" != enable ]', '[ "$2" != daemon-reload ]', 'kill $$']) {
		service(`install with a systemctl that does: ${script}`, ['install'], {
			programs: { systemctl: script }
		});
	}
	service('install without systemctl', ['install'], { programs: {} });
	service('uninstall without systemctl', ['uninstall'], { programs: {} });
	service('an odd PATH', ['print'], { env: { PATH: '/a b:/50%:/"q"\\x:/$HOME:/é' } });
	service('another place for the config', ['install'], {
		env: { XDG_CONFIG_HOME: 'HOME/else where' }
	});
	return out;
}

// ---- what Claude Code starts ----
/** Node ends a line at a line separator inside of it, so the TypeScript breaks such a message in two. */
const ONE_LINE = ODD.replace('\u2028', '');
const rpc = (id: number, method: string, params: unknown) =>
	JSON.stringify({ jsonrpc: '2.0', id, method, params });
const tool = (id: number, name: string, args: unknown) =>
	rpc(id, 'tools/call', { name, arguments: args });
const timers = status({
	timers: [{ id: 'a', name: 'tea', seconds: 60, endsAt: null, left: 30_000, ringing: false }]
});

function servers(): Case[] {
	const start = rpc(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {} });
	const asks = tool(2, 'approve', {
		tool_name: 'mcp__mail__send',
		input: { to: 'Ann', text: ONE_LINE }
	});
	const modes: Record<string, Daemon | undefined> = {
		there: daemon({
			answers: {
				status: timers,
				ask: { allow: true, reason: '' },
				setTimer: timers,
				steerTimer: timers
			}
		}),
		gone: undefined,
		'hangs up': daemon({ hangs: 0 }),
		refuses: daemon({ refuses: { status: 'no', ask: 'no', config: 'no', setTimer: 'no' } })
	};
	const out: Case[] = [];
	for (const [mode, does] of Object.entries(modes)) {
		for (const [what, line] of Object.entries({
			approve: asks,
			'list timers': tool(2, 'list_timers', {}),
			'set a timer': tool(2, 'set_timer', { seconds: 90, name: 'tea' }),
			'set the welcome': tool(2, 'set_welcome', { items: ['The weather'] }),
			'list commands': tool(2, 'list_commands', {}),
			'a tool that is not there': tool(2, 'rm', {})
		})) {
			out.push({
				name: `mcp, ${what}, ${mode}`,
				args: ['mcp'],
				daemon: does,
				types: [start, line]
			});
		}
	}
	for (const env of [{}, { LULL_T3: '1', LULL_DESKTOP: '1', LULL_RECALL: '1' }] as Record<
		string,
		string
	>[]) {
		out.push({
			name: `mcp, its tools with ${Object.keys(env)}`,
			args: ['mcp'],
			env,
			types: [start, rpc(2, 'tools/list', {}), 'no JSON']
		});
	}
	return out;
}
function runs(): Case[] {
	const offer = rpc(1, 'initialize', {
		capabilities: { roots: { listChanged: true }, sampling: {} }
	});
	const run = (name: string, args: string[], types: string[] = []): Case => ({
		name: `mcp-run, ${name}`,
		args: ['mcp-run', ...args],
		types
	});
	return [
		run(
			'a server with a folder',
			['sh', '-c', 'echo "up $1" >&2; cat; exit 3', 'sh', '/notes of "me"'],
			[offer, rpc(2, 'tools/list', {}), ONE_LINE, '']
		),
		run('a server that stops by itself', ['sh', '-c', 'exit 7'], [offer]),
		run('a server that is killed', ['sh', '-c', 'kill -9 $$']),
		run('a server that is not there', ['/no/such/server'])
	];
}

const other = (): Case[] =>
	[
		[],
		['help'],
		['--help'],
		['-h'],
		['version'],
		['--version'],
		['dance'],
		[''],
		['help', 'me'],
		['-x']
	].map((args) => ({ name: `"${args.join(' ')}"`, args }));

export const cases = (): Case[] => [
	...other(),
	...commands(),
	...shown(),
	...voices(),
	...phones(),
	...computers(),
	...servers(),
	...runs()
];
