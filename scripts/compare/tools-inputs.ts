// What tools.ts gives both versions: the lines Claude Code could send to Sail's MCP server, and what the daemon could ask of the rest.
import { sentences, Dice, type Choice } from './inputs.ts';
import type { Input } from './tools-answers.ts';
import { PROJECTS, THREAD } from './tools-world.ts';

/** One run of a program, on a computer of its own. */
export interface Run {
	name: string;
	env?: Record<string, string>;
	/** Nobody listens at the daemon's socket, or at the one of Lull Music. */
	noDaemon?: boolean;
	noMusic?: boolean;
	/** The settings that the daemon starts with, besides the usual ones. */
	tools?: Record<string, unknown>;
	without?: string[];
	broken?: string[];
	/** Lines for the MCP server, all at once or each after the answer to the one before. */
	lines?: string[];
	atOnce?: boolean;
	/** Or what goes to tools-answers.ts and tools.fret. */
	inputs?: Input[];
}

const ALL = { LULL_T3: '1', LULL_DESKTOP: '1', LULL_RECALL: '1' };
type Args = Record<string, unknown>;

const STEPS = [
	{ do: 'open', app: 'Firefox' },
	{ do: 'exercise', name: 'Squats', sets: 3, reps: 12, rest: 90 },
	{ do: 'ask', request: 'What is in my calendar today?' }
];
const MORNING = {
	name: 'Morning',
	phrases: ["Wake up, let's get to work", 'work time'],
	steps: STEPS
};
/** The tools with arguments that mean something. Every field is also left out, and swapped for something odd. */
const CALLS: [string, Args[]][] = [
	[
		'set_welcome',
		[
			{ items: ['The weather today in Antwerp', 'Unread "emails"\nof today'], enabled: true },
			{ enabled: false },
			{ items: [] },
			{ items: ['a', 5] },
			{ items: Array(13).fill('x') }
		]
	],
	['list_commands', [{}]],
	[
		'set_command',
		[
			{ ...MORNING, enabled: true, remove: false },
			{ name: 'workout', enabled: false },
			{ name: '  morning ', phrases: [] },
			{ name: 'Morning', steps: [{ do: 'run', command: 'rm -rf ~' }] },
			{ name: 'Evening', phrases: ['start my workout'], steps: STEPS },
			{ name: 'Long', phrases: ['x'], steps: Array(20).fill({ do: 'say', text: 'é'.repeat(400) }) },
			{ name: 'Off', remove: true },
			{ name: 'Nothing', remove: true },
			{ name: 'Morning', remove: true }
		]
	],
	['list_timers', [{}]],
	['set_timer', [{ seconds: 600, name: 'pasta' }, { seconds: 1.5 }]],
	['change_timer', [{ do: 'stop', id: 'a' }, { do: 'pause' }, { do: 'sing' }]],
	[
		'read_file',
		[
			...[
				'~/Notes/To-do.md',
				'~/long.txt',
				'~/Notes/todo archive.md',
				'~/gone.md',
				'~/Drive',
				'~/Groceries list.txt'
			],
			...[
				'~/Notes/../Notes/To-do.md',
				'/etc/passwd',
				'~/.ssh/id_rsa',
				'Notes/To-do.md',
				'~',
				'~/Notes/To-do.md/'
			]
		].map((path) => ({ path }))
	],
	[
		'allow_file',
		[
			...[
				'groceries',
				'todo',
				'to do.md',
				'work todo',
				'plan',
				'plan 3',
				'taxes',
				'Notes',
				'menageres',
				'ménagères',
				'odd name',
				'ssh',
				'inside dir'
			],
			...[
				'~/Work/app/TODO.md',
				'~/link.md',
				'~/way.md',
				'~/Linked/To-do.md',
				'~/Notes',
				'/etc/hostname',
				'~/../../etc/passwd',
				'~/Notes/../long.txt',
				' todo ',
				'~'
			]
		].map((name) => ({ name }))
	],
	[
		'set_source',
		[
			{ for: 'weather', about: '', in: 'antwerp' },
			...['Antwerp, Ohio', 'Nowhere', 'down', 'Kathmandu', '/etc/passwd'].map((where) => ({
				for: 'weather',
				in: where
			})),
			{ for: 'tasks', about: 'school', in: '~/Notes/To-do.md' },
			{ for: 'tasks', in: '~/other.md' },
			{ for: 'email', in: 'mail' },
			{ for: 'calendar', about: 'work', in: 'off' },
			{ for: 'email', in: 'gmail' },
			{ for: 'other', about: 'the menu', in: 'https://example.com/menu' },
			{ for: 'other', in: 'https://example.com' },
			{ for: 'lunch', in: 'mail' }
		]
	],
	['t3_projects', [{}]],
	['t3_recent', [{}]],
	[
		't3_threads',
		[
			{ project: '/code/app/' },
			...[PROJECTS[0], 'p3', 'p4', '/code/app/site/x', '/code/apples', '--help'].map((project) => ({
				project
			}))
		]
	],
	[
		't3_thread',
		[
			{ thread: THREAD, messages: 3 },
			...[0, 99, -3, 2.9, 0.5, '4', 'x'].map((messages) => ({ thread: THREAD, messages })),
			...['44444444-4444', '55555555-5555', '66666666-6666', '--help', ` ${THREAD} `].map(
				(thread) => ({ thread })
			)
		]
	],
	[
		't3_start_thread',
		[
			{ project: '/code/other', message: '--model x; rm -rf ~ $(whoami) `id`\nand "more"' },
			{ project: '/etc', message: 'x' }
		]
	],
	[
		't3_send_message',
		[
			{ thread: THREAD, message: "it's '$HOME'" },
			{ thread: '66666666-6666', message: 'x' }
		]
	],
	['get_volume', [{}]],
	[
		'open_app',
		[
			'firefox',
			'Spotify.',
			'code',
			'calc',
			'paint',
			'neovim',
			'café',
			'dolphin',
			'-rf',
			'$(id)'
		].map((name) => ({ name }))
	],
	[
		'set_volume',
		[
			{ level: 30 },
			{ level: 250 },
			{ change: -10 },
			{ change: 250.4 },
			{ mute: true },
			{ mute: false },
			{ level: 12.5, change: 5, mute: true }
		]
	],
	['recent_speech', [{}]]
];
/** Tools of others, which Sail only asks about. */
const OTHERS: [string, Args][] = [
	['mcp__mail__send_email', { to: 'a@b.c', body: 'Hi', list: [1, { a: null }], n: 1e21 }],
	['WebFetch', { url: 'https://example.com', prompt: 'x'.repeat(5000) }],
	['mcp__lull__nothing', { a: '🙂'.repeat(3000) }],
	['', {}]
];
const ODD = [
	'',
	' ',
	null,
	5,
	-1,
	1.5,
	true,
	false,
	[],
	['x'],
	{},
	'../../etc',
	'x'.repeat(500),
	'é🙂\n"\\',
	'__proto__'
];

/** Where the TypeScript trips over a value, calls one that is there missing, or takes true for 1. Fret does not. */
const trips = (tool: string, key: string, odd: unknown) =>
	(key === 'about' && odd === null) ||
	(key === 'messages' && odd === true) ||
	(tool === 'set_command' && key === 'name' && odd === '__proto__') ||
	(tool === 'set_command' && /phrases|steps/.test(key) && !odd);

function variants(tool: string, args: Args): Args[] {
	const all = [args];
	for (const key of Object.keys(args)) {
		const { [key]: _, ...rest } = args;
		const odd = ODD.filter((one) => !trips(tool, key, one));
		all.push(rest, ...odd.map((one) => ({ ...args, [key]: one })));
	}
	return [...all, { ...args, more: 1 }];
}

const line = (id: unknown, method: string, params?: unknown) =>
	JSON.stringify({ jsonrpc: '2.0', id, method, params });

/** Each call as Claude Code makes it: first the question, then the tool. */
function calls(tools: [string, Args[]][], few = false): string[] {
	let id = 0;
	return tools.flatMap(([name, all]) =>
		(few ? all : all.flatMap((args) => variants(name, args))).flatMap((args) => [
			line(++id, 'tools/call', {
				name: 'approve',
				arguments: { tool_name: `mcp__lull__${name}`, input: args }
			}),
			line(++id, 'tools/call', { name, arguments: args })
		])
	);
}

const BROKEN = [
	...[
		'',
		' ',
		'x',
		'{',
		'{}',
		'[]',
		'5',
		'null',
		'"x"',
		'[{"id":1}]',
		'{"id":1}',
		'{"id":null,"method":"ping"}'
	],
	...[
		'{"method":"tools/list"}',
		'{"id":2,"method":5}',
		'{"id":"a","method":"ping"}',
		'{"id":{"b":[1]},"method":"ping"}'
	],
	...[
		'{"id":false,"method":"ping"}',
		'{"id":0,"method":"ping","params":5}',
		'{"id":3,"method":"initialize","params":[]}'
	],
	...[
		'{"id":4,"method":"initialize","params":{"protocolVersion":7}}',
		'{"id":5,"method":"tools/call"}'
	],
	...[
		'{"id":6,"method":"tools/call","params":{"name":5}}',
		'{"id":7,"method":"tools/call","params":{"name":"get_volume","arguments":[]}}'
	],
	...[
		'{"id":8,"method":"tools/call","params":{"name":"constructor"}}',
		'{"id":9,"method":"ping"} trailing',
		'{"id":10,"method":"ping"}\r'
	],
	...[
		'{"id":11,"method":"resources/list"}',
		'\u0000',
		'{"id":"\ud83d\ude42","method":"ping"}',
		'{"id":12,"id":13,"method":"ping"}'
	]
];
const HELLO = [
	line('hello', 'initialize', { protocolVersion: '2025-03-26' }),
	line(undefined, 'notifications/initialized'),
	line('list', 'tools/list')
];

const ON = ['', '1', '0'];
const lists: Run[] = ON.flatMap((t3) =>
	ON.flatMap((desktop) =>
		ON.map((recall) => ({
			name: `list ${t3}|${desktop}|${recall}`,
			env: { LULL_T3: t3, LULL_DESKTOP: desktop, LULL_RECALL: recall },
			// A tool of a group that is off is not there, and the question for it holds its arguments as they are.
			lines: [
				...HELLO,
				...calls(
					[
						['t3_start_thread', [{ project: 'p2', message: 'x' }]],
						['open_app', [{ name: 'x' }]],
						['recent_speech', [{}]]
					],
					true
				)
			]
		}))
	)
);

/** What is asked of the daemon itself. */
const ABOUT = [
	...[
		['weather', 'weather'],
		['rain', 'weather'],
		['warm', 'weather'],
		['time', 'time'],
		['clock', 'time'],
		['day', 'time']
	],
	...[
		['task', 'tasks'],
		['todo', 'tasks'],
		['due', 'tasks'],
		['mail', 'email'],
		['calendar', 'calendar']
	]
];
const NOW = Date.UTC(2026, 11, 30, 13, 5);
const TOOLS = [
	{
		files: ['~/Notes/To-do.md', '~/longer.md', '~/École/dir.md/inside.markdown'],
		sources: [
			{ for: 'tasks', in: '~/Notes/To-do.md' },
			{ for: 'weather', in: 'Antwerp' }
		],
		desktop: true,
		music: true
	},
	{
		files: ['~/Notes/To-do.md', '~/École/dir.md/inside.markdown'],
		sources: [
			{ for: 'tasks', in: '~/Notes/To-do.md' },
			{ for: 'tasks', about: 'school', in: '~/École/dir.md/inside.markdown' }
		],
		desktop: true
	},
	{
		files: ['~/longer.md'],
		sources: [
			{ for: 'tasks', in: '~/longer.md' },
			{ for: 'email', in: 'mail' },
			{ for: 'weather', in: 'down' }
		],
		music: true
	},
	{
		files: [],
		sources: [{ for: 'tasks', in: '~/Notes/To-do.md' }],
		servers: { work: { command: 'x', category: 'other' } }
	},
	{
		files: ['~/gone.md'],
		sources: [
			{ for: 'tasks', in: '~/gone.md' },
			{ for: 'weather', in: 'Kathmandu' }
		],
		servers: { notes: { command: 'x', category: 'notes' } }
	},
	{}
];
const ASKED = [
	...[
		'Hey Sail, what time is it?',
		'what day is it',
		'what time is it in Tokyo',
		'what time is it in New York',
		'what time is it in Kathmandu'
	],
	...[
		'what time is it in Mars',
		'what time is it in Nowhere',
		'what time is it in Down',
		'how much time until christmas'
	],
	...[
		"what's the weather",
		'will it rain tomorrow',
		'will it rain tomorrow afternoon in Tokyo',
		'is it warmer than yesterday'
	],
	...[
		'what is the weather in Nowhere',
		'weather on friday',
		'will it rain next week',
		'what is the weather in Kathmandu'
	],
	...[
		'what are my tasks',
		'Sail, what are my tasks for the web app?',
		'which of my tasks is the most urgent',
		'what is due today'
	],
	...[
		'what are my tasks for school',
		'my tasks for the garden',
		'do I have tasks that are overdue',
		'what are my tasks for the attic'
	],
	...[
		'check my email',
		'what is in my calendar',
		'write a poem',
		'pause the music',
		'louder',
		'hey sail, louder',
		'a bit quieter',
		'volume at 30 percent'
	],
	...[
		'next song',
		'which song is this',
		'open Spotify',
		'open firefox',
		'open calc',
		'open paint',
		'set a timer for ten minutes',
		'set a pasta timer for 90 seconds'
	],
	...[
		'stop the timer',
		'how long is left',
		'zet de muziek harder',
		'open dolphin en pauzeer de muziek',
		'find a recipe with salt and pepper'
	]
];

/** Without music the first is done by half. "Louder" later in that conversation is then about the voice of Sail. */
const HALF = [
	...[
		'set a timer for ten minutes and pause the music',
		'what day is it',
		'what time is it',
		'louder'
	],
	...['open Spotify and pause the music', 'louder', 'a bit quieter', 'louder']
];
const turn = (heard: string, i: number, more: Args = {}) => ({
	...{
		id: `t${i}`,
		conversationId: `c${i % 3}`,
		route: i % 17 === 16 ? 'idea' : 'ask',
		provider: i % 4 ? 'claude' : 'codex'
	},
	...{
		heard,
		request: null,
		reply: '',
		status: 'thinking',
		error: null,
		startedAt: NOW,
		endedAt: null,
		typed: false
	},
	...more
});

const REPLIES = [
	...[
		'# Sleepy lamp\n\nA lamp that dims.\n\n- How?  \n\n',
		'# a/b: "c" <d>?\n\nx',
		'  # ..\n',
		'#',
		'# \n\nx',
		'No title here.\n# Later\n',
		'#No space',
		'#\tTab'
	],
	...[
		`# ${'long title '.repeat(12)}\n\nx`,
		`# ${'é'.repeat(59)}🙂 end`,
		'# `code` [link](x) **bold** #tag',
		'# One\r\n\r\nWindows',
		'',
		'   ',
		'## Second level',
		'# \u0007bell\u001f'
	]
];
const SAID = [
	null,
	'Hey, I got an idea: a lamp that dims when the kids sleep.',
	'a "quoted" \\ word\nand a line',
	'one...',
	'?!',
	'é🙂 \u2028 x',
	''
];
const NOTES = REPLIES.flatMap((reply, i) =>
	SAID.flatMap((request, j) =>
		['done', 'failed', 'cancelled'].map((status, k) => ({
			...turn('hey I got an idea', i * 100 + j * 10 + k, {
				route: (i + j) % 9 === 8 ? 'ask' : 'idea',
				request,
				reply,
				status
			}),
			conversationId: `c${(i * 7 + j) % 97}`,
			error: status === 'failed' ? { code: 'limit "x"', message: 'x' } : null,
			startedAt: NOW + j * 15_552_000_000,
			endedAt: NOW + j * 15_552_000_000 + 4321
		}))
	)
);

const ZONES = [
	'Europe/Brussels',
	'America/New_York',
	'Asia/Kathmandu',
	'America/St_Johns',
	'Pacific/Apia',
	'Australia/Lord_Howe',
	'UTC'
];
const LAN = 'Iface\tDestination\tGateway\nenp\t0080A8C0\t00000000\n';
const WAY = 'Iface\tDestination\tGateway\nenp\t00000000\t0180A8C0\n';
const SIX = `${'0'.repeat(32)} 00 ${'0'.repeat(32)} 00 x 00200200`;
const MOUNTS = [
	'29 1 0:26 /@ / rw - btrfs /dev/x rw',
	'80 29 0:60 / /home/you/Google\\040Drive\\040Two rw shared:9 - fuse.rclone drive: rw',
	...['nfs4', 'cifs', 'smb3', '9p', 'davfs', 'fuseblk', 'ext4', 'fuse.'].map(
		(kind) => `81 29 0:61 / /mnt/${kind} rw - ${kind} x rw`
	),
	''
];
const FEW: Input[] = [
	...[
		'Antwerp',
		'antwerp',
		'ANTWERP , ohio',
		'Antwerp, Belgium, Flanders',
		'Antwerp,',
		'',
		'New York',
		'Mars',
		'down',
		'a&b=c #d +é',
		'Nowhere'
	].map((name) => ({ kind: 'towns', name })),
	...['Antwerp', 'Antwerp', 'Tokyo', 'Kathmandu', 'down', 'Nowhere'].map((name) => ({
		kind: 'forecast',
		name
	})),
	...ZONES.flatMap((zone) =>
		[0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({ kind: 'zone', zone, at: NOW + i * 4_000_000_123 }))
	),
	...Array.from({ length: 24 }, (_, i) => ({ kind: 'here', at: NOW + i * 2_000_000_123 })),
	...[LAN, WAY, ''].flatMap((v4) =>
		[`${SIX}  lo\n`, `${SIX}  lo\n${SIX}  wlan0\n`, ''].map((v6) => ({ kind: 'route', v4, v6 }))
	),
	{ kind: 'mounts', text: MOUNTS.join('\n') },
	{ kind: 'there' },
	...['one\n', 'one\n', 'two\n', '', 'one\n'].map((boot) => ({
		kind: 'start',
		boot,
		file: '$W/home/.local/state/a/boot'
	})),
	{ kind: 'apps' },
	...[
		'firefox',
		'Spotify.',
		'code',
		'calc',
		'CALCULATOR',
		'paint',
		'  ',
		'neovim',
		'café',
		'notés',
		'org',
		'kde dolphin',
		'firefox.desktop',
		'gnome',
		'o'
	].map((name) => ({ kind: 'find', name })),
	...[
		'[Desktop Entry]\nType=Application\nName=A=B',
		'[Desktop Entry]\n Name=x\nType=Application',
		'Name=x',
		'[Desktop Entry]\nType=Link\nName=x',
		'[Desktop Entry]\nType=Application\nName=',
		'[Desktop Entry]\nType=Application\nName=One\nName=Two\n[Other]\nHidden=true',
		'# c\n\n[Desktop Entry]  \nName = x \nType=Application\nNoDisplay=True'
	].map((text) => ({ kind: 'entry', text })),
	...[
		'open Spotify',
		'open the calculator',
		'open kcalc',
		'open paint',
		'can you open firefox please',
		'open dolphin'
	].flatMap((text) => [
		{ kind: 'open', text, lang: 'en' },
		{ kind: 'open', text, lang: 'nl' },
		{ kind: 'open', text, lang: 'en', start: false }
	]),
	...[
		'louder',
		'a bit louder',
		'a lot quieter',
		'volume at 60 percent',
		'harder',
		'pause the music',
		'next song'
	].flatMap((text) => [
		{ kind: 'volume', text },
		{ kind: 'volume', text, start: false }
	]),
	...[
		'todo',
		'To-Do',
		'plan',
		'notes',
		'x',
		'groceries list',
		'groceries.txt',
		'long',
		'longer',
		'école',
		'inside',
		'~/way.md',
		'~/École/dir.md',
		'$W/home/Notes/To-do.md',
		'/',
		'~/',
		'todo.markdown',
		'plans 7'
	].flatMap((wanted) => [
		{ kind: 'files', wanted, skip: [] },
		{ kind: 'files', wanted, skip: ['$W/home/Drive', '$W/home/Plans'] }
	]),
	{ kind: 'threads' },
	{ kind: 'threads' }
];
const PLAYS = [
	'louder',
	'pause the music',
	'play the music',
	'next song',
	'previous song',
	'which song is this',
	'music at 40 percent',
	'pauzeer de muziek',
	'a lot quieter',
	'volgend nummer'
];
const ACTS = [
	...['Focus', 'deep sleep', 'Road trip', 'pause', 'resume', 'Blue, "odd"'].map((play) => ({
		do: 'music',
		play
	})),
	...[0, 35, 100].map((percent) => ({ do: 'volume', percent })),
	...['Firefox', 'calc', 'Paint'].map((app) => ({ do: 'open', app }))
].map((act) => ({ kind: 'act', act }));
const MUSIC: Input[] = Array.from({ length: 12 }, () => [
	{ kind: 'plays' },
	...PLAYS.map((text, i) => ({ kind: 'quick', text, start: i % 4 !== 3 })),
	...ACTS
]).flat();

const database = (name: string, file?: string, env: Record<string, string> = {}): Run => ({
	name: `database: ${name}`,
	env: { ...env, ...(file === undefined ? {} : { LULL_FILE: file }) },
	inputs: [{ kind: 'database' }, { kind: 'database' }]
});

export function runs(choice: Choice): Run[] {
	const dice = new Dice(choice.seed);
	const said = sentences(false, choice)
		.map(({ text }) => text)
		.filter((text) => !text.includes('\n'));
	const some = Array.from({ length: 400 }, () => dice.pick(said));
	const both = Array.from(
		{ length: 500 },
		() => `${dice.pick(ASKED)}${dice.pick([' and ', ', then ', '. And ', ', '])}${dice.pick(ASKED)}`
	);
	const talk = [...ASKED, ...both, ...some];
	const tens = [
		...TOOLS.map(() => HALF),
		...Array.from({ length: talk.length / 10 }, (_, i) => talk.slice(i * 10, i * 10 + 10))
	];
	const looks = TOOLS.flatMap((tools) =>
		[...ASKED, ...some.slice(0, 60)].flatMap((text) =>
			['claude', 'codex'].map((provider) => ({
				kind: 'look',
				text,
				provider,
				tools,
				about: ABOUT,
				now: NOW
			}))
		)
	);
	const carry = tens.map((ten, i) => ({
		...{
			kind: 'carry',
			tools: TOOLS[i % TOOLS.length],
			about: ABOUT,
			now: NOW,
			tells: i % 2 === 0,
			works: i % 5 === 4 ? 12 : 99
		},
		turns: ten.map((heard, j) => turn(heard, j))
	}));
	const wrong = { LULL_SAIL_SOCKET: '/nowhere/daemon.sock' };
	return [
		...lists,
		{ name: 'broken lines', env: ALL, lines: BROKEN, atOnce: true },
		...CALLS.map(([tool, all]): Run => ({
			name: `calls of ${tool}`,
			env: ALL,
			lines: calls([[tool, all]])
		})),
		{
			name: 'tools of others',
			env: ALL,
			lines: OTHERS.map(([tool_name, input], i) =>
				line(i, 'tools/call', { name: 'approve', arguments: { tool_name, input } })
			)
		},
		{
			name: 'all at once',
			env: ALL,
			lines: calls(
				CALLS.filter(([t]) => /^(read_file|list|recent|t3_projects|t3_threads)/.test(t)),
				true
			).filter((l) => !l.includes('approve')),
			atOnce: true
		},
		{ name: 'no daemon', env: { ...ALL, ...wrong }, noDaemon: true, lines: calls(CALLS, true) },
		{
			name: 'nothing allowed',
			env: ALL,
			tools: { files: [], sources: [], servers: {} },
			lines: calls(CALLS, true)
		},
		{
			name: 'nothing installed',
			env: ALL,
			without: ['t3', 'wpctl', 'uwsm', 'loginctl'],
			lines: calls(CALLS, true)
		},
		{
			name: 'everything fails',
			env: ALL,
			broken: ['t3', 'wpctl', 'uwsm'],
			lines: calls(CALLS, true)
		},
		{
			name: 'no T3 Code',
			env: { ...ALL, T3CODE_HOME: '/nowhere' },
			lines: calls(
				CALLS.filter(([t]) => t.startsWith('t3')),
				true
			)
		},
		{ name: 'looking up', inputs: looks },
		{ name: 'orders', inputs: carry },
		{ name: 'orders without music', noMusic: true, without: ['uwsm'], inputs: carry.slice(0, 40) },
		{
			name: 'orders while everything fails',
			broken: ['uwsm', 'wpctl'],
			inputs: carry.slice(0, 40)
		},
		{
			name: 'notes',
			inputs: [
				{ kind: 'notes', folder: '$W/home/lull/Ideas', turns: NOTES },
				{ kind: 'notes', folder: '$W/home/lull/Ideas', turns: NOTES.slice(0, 60) }
			]
		},
		{ name: 'the rest', inputs: FEW },
		{
			name: 'the rest, nothing installed',
			without: ['uwsm', 'wpctl', 't3', 'loginctl'],
			inputs: FEW.filter((i) => /open|volume|there/.test(i.kind))
		},
		{
			name: 'the rest, everything fails',
			broken: ['uwsm', 'wpctl', 't3', 'loginctl'],
			inputs: FEW.filter((i) => /open|volume|there/.test(i.kind))
		},
		{ name: 'music', inputs: MUSIC },
		{
			name: 'no music',
			noMusic: true,
			inputs: [
				{ kind: 'plays' },
				{ kind: 'quick', text: 'louder' },
				...ACTS.filter(({ act }) => act.do !== 'music' || 'play' in act)
			]
		},
		database('usual'),
		database('a theme', '{ "theme": "dark" }'),
		database('chosen', '{ "database": "$W/home/Notes" }'),
		database('not there', '{ "database": "$W/home/Nope" }'),
		...[
			'not json',
			'[]',
			'{ "database": "Notes" }',
			'{ "database": 3 }',
			'{ "database": null }',
			'{ "database": "" }',
			''
		].map((text, i) => database(`wrong ${i}`, text)),
		database('by variable', '{ "database": "$W/home/Notes" }', { LULL_DATABASE: '$W/home/Drive' }),
		database('by a wrong variable', undefined, { LULL_DATABASE: 'lull' })
	];
}
