// What the TypeScript makes of settings, timers, turns, forecasts, files, codes, and what clients send, next to the made-up inputs.
// values.fret does the same in Fret.
import fs from 'node:fs';
import net from 'node:net';
import { join } from 'node:path';
import { machineSettings, parseConfig, usesIntent, hearsDutch } from '../../src/core/config.ts';
import { modelMessages } from '../../src/core/gate.ts';
import { SOURCE_KINDS, sourcesFor, withSource } from '../../src/core/lookup/sources.ts';
import { readTasks, tasksAsk, tasksReply } from '../../src/core/lookup/tasks.ts';
import { timeReply } from '../../src/core/lookup/time.ts';
import {
	forecastLines,
	weatherAsk,
	weatherReply,
	type Forecast
} from '../../src/core/lookup/weather.ts';
import { failureReason, notification } from '../../src/core/messages.ts';
import { stepsOf } from '../../src/core/orders/parts.ts';
import { quickPlan, volumeStep } from '../../src/core/orders/plan.ts';
import { quickCommand } from '../../src/core/orders/rules.ts';
import * as phones from '../../src/core/phones.ts';
import * as prompts from '../../src/core/prompts.ts';
import type { T3Thread } from '../../src/core/protocol.ts';
import * as models from '../../src/core/provider-models.ts';
import {
	beatTitle,
	beatsOf,
	describeStep,
	isWorkout,
	stepLabel
} from '../../src/core/routines/beats.ts';
import { EXAMPLES } from '../../src/core/routines/examples.ts';
import { fitsPhone } from '../../src/core/routines/routine.ts';
import { SAID } from '../../src/core/routines/steering.ts';
import { CATEGORIES } from '../../src/core/servers/categories.ts';
import { firstRules } from '../../src/core/servers/check.ts';
import { hasFolder, withoutFolder } from '../../src/core/servers/folder.ts';
import { KNOWN_SERVERS } from '../../src/core/servers/known.ts';
import {
	readPasted,
	readServers,
	toFields,
	withFields,
	type PastedServer
} from '../../src/core/servers/pasted.ts';
import { launchOf } from '../../src/core/servers/server.ts';
import { spokenAnswer, spokenQuestion, VOICE_SAMPLE } from '../../src/core/spoken.ts';
import { threadState, waitsForYou } from '../../src/core/threads.ts';
import { duration } from '../../src/core/timers/countdown.ts';
import { timerOrder } from '../../src/core/timers/order.ts';
import { timerPlan, timerTitle } from '../../src/core/timers/plan.ts';
import {
	nextAlarm,
	parseTimers,
	ringDue,
	steerTimers,
	TIMER_STEERING,
	type Timer
} from '../../src/core/timers/timers.ts';
import * as tools from '../../src/core/tools.ts';
import type { Echo, Question, TurnRecord } from '../../src/core/types.ts';
import { parseVoiceprint, sameSpeaker, score } from '../../src/core/voiceprint.ts';
import { wakeWords } from '../../src/core/wake-name.ts';
import { serve } from '../../src/engine/server.ts';
import { Dice, sentences, type Choice } from './inputs.ts';

type Any = Record<string, any>;
const mapped = <T, R>(all: Record<string, T>, write: (one: T) => R): Record<string, R> =>
	Object.fromEntries(Object.entries(all).map(([name, one]) => [name, write(one)]));
const WAKE = wakeWords(['Sail']);

const ANSWERS: Record<string, (input: Any) => unknown> = {
	config({ written, canSpeak, echo, read, tools: asked }) {
		const { config: c, problems } = parseConfig(written);
		const unasked = tools.unaskedTools(c.tools);
		const s = machineSettings(c, canSpeak, echo as Echo);
		const { sources, servers, files } = c.tools;
		return {
			config: c,
			problems,
			intent: usesIntent(c),
			dutch: hearsDutch(c.listen),
			allowed: tools.allowedTools(c.tools),
			unasked,
			enabled: tools.enabledServers(c.tools).map(([name]) => name),
			runs: asked.map((t: string) => tools.runsUnasked(t, read, unasked)),
			sourceOf: asked.map(tools.sourceOf),
			files: prompts.filesNote(files),
			servers: prompts.serversNote(servers),
			sources: prompts.sourcesNote(sources),
			look: prompts.lookNote(sources),
			for: Object.fromEntries(
				SOURCE_KINDS.map((kind) => [kind, sourcesFor(sources, kind, (about) => about.length > 5)])
			),
			with: sources.length ? withSource(sources, sources[0]!) : [],
			folders: mapped(servers, (one) => hasFolder(launchOf(one))),
			launches: mapped(servers, launchOf),
			beats: mapped(c.routines, (r) =>
				beatsOf(r.steps).map((b) => ({
					...b,
					title: beatTitle(b),
					...(b.do === 'wait' ? { after: !!b.after, count: !!b.count, rest: !!b.rest } : {})
				}))
			),
			workouts: mapped(c.routines, (r) => isWorkout(beatsOf(r.steps))),
			steps: mapped(c.routines, (r) =>
				r.steps.map((step) => [stepLabel(step), describeStep(step)])
			),
			phone: mapped(c.routines, fitsPhone),
			talkOver: s.talkOver,
			speak: s.speak,
			recall: s.recall,
			endSilenceMs: s.endSilenceMs
		};
	},

	timers({ timers, now, ids, said, silent }) {
		const some = parseTimers(timers);
		const due = ringDue(some, now);
		const again = ringDue(due.timers, now + 3000);
		const order = timerOrder(said, WAKE);
		return {
			read: some,
			due: due.timers,
			up: due.up,
			again: again.again,
			missed: due.missed,
			last: again.timers,
			next: nextAlarm(some),
			nextDue: nextAlarm(due.timers),
			steered: Object.fromEntries(
				TIMER_STEERING.map((how) => [
					how,
					steerTimers(steerTimers(due.timers, ids, how, now), ids, 'resume', now + 5000)
				])
			),
			titles: some.map((t: Timer) => [
				timerTitle(t),
				timerTitle(t, 'nl'),
				duration(t.seconds),
				duration(t.seconds, 'nl')
			]),
			plan: order && timerPlan(order, due.timers, now, { silent })
		};
	},

	turn({ turn, question, thread }) {
		const record = turn as TurnRecord;
		return {
			turn: record,
			failed: failureReason(record),
			aloud: spokenAnswer(record),
			told: notification(record),
			question: { json: question, aloud: spokenQuestion(question as Question) },
			thread: { waits: waitsForYou(thread as T3Thread), state: threadState(thread as T3Thread) }
		};
	},

	weather: ({ now, hours, asked }) => ({
		lines: forecastLines({ now, hours }),
		replies: asked.map((t: string) => {
			const ask = weatherAsk(t);
			return ask && weatherReply(ask, { now, hours }, 'Gent');
		})
	}),
	tasks({ file, asked, today }) {
		const { headings, tasks } = readTasks(file);
		const replies = asked.map((t: string) => {
			const ask = tasksAsk(t, headings);
			return ask && tasksReply(tasks, ask, today);
		});
		return { headings, tasks, replies };
	},
	clock({ at, zone }) {
		const now = new Date(at);
		const there = { name: 'Tokyo', timeZone: zone };
		return [
			timeReply({ what: 'date', place: null }, now),
			timeReply({ what: 'time', place: null }, now),
			timeReply({ what: 'date', place: null }, now, there),
			timeReply({ what: 'time', place: null }, now, there),
			prompts.welcomeRequest(now)
		];
	},

	pasted({ text, list }) {
		const one = ({ name, launch, fields, blanks }: PastedServer) => ({
			name,
			launch,
			fields,
			blanks,
			folder: hasFolder(launch),
			filled: withFields(
				launch,
				fields.map((f) => ({ ...f, value: ` key ${f.value}` }))
			),
			saved: toFields(
				withFields(
					launch,
					fields.map((f) => ({ ...f, value: `${f.prefix}abc` }))
				)
			)
		});
		return {
			servers: readPasted(text).map(one),
			listed: readServers(list).map(one),
			line: withoutFolder(text)
		};
	},

	phones({ typed, bytes, pin, port, hosts, method, params }) {
		const code = { pin, secret: phones.randomSecret(Uint8Array.from(bytes)) };
		const invite = phones.inviteText({ ...code, port, hosts });
		return {
			params: phones.phoneParams(method, params),
			code: phones.codeText(code),
			read: phones.parseCode(phones.codeText(code)),
			typed: phones.parseCode(typed),
			invite,
			invited: phones.parseInvite(invite),
			other: phones.parseInvite(typed),
			address: phones.parseAddress(typed),
			isHost: phones.isHost(typed)
		};
	},
	models({ codex, antigravity }) {
		let first: models.ProviderModel[] = [];
		try {
			first = models.codexModels(codex);
		} catch {}
		const other = models.antigravityModels(antigravity);
		const all = [...first, ...other];
		return {
			codex: first,
			antigravity: other,
			efforts: [null, '?', ...all.map((m) => m.id)].map((id) => models.effortsOf(all, id))
		};
	},
	music({ said, now, volume }) {
		const command = quickCommand(said, WAKE);
		return command && { volume: volumeStep(command, volume), plan: quickPlan(command, now) };
	},
	voice({ parts, print, least }) {
		const mine = parseVoiceprint(print);
		return { print: mine, score: mine && score(parts, mine), same: sameSpeaker(parts, least) };
	},

	prompts({ names, items, said, tool, input, found, dutch }) {
		const offers = items.map((name: string, i: number) => ({ name, reads: i % 2 === 0 }));
		return {
			instructions: {
				ask: prompts.instructionsFor('ask', names, items),
				idea: prompts.instructionsFor('idea', names, items)
			},
			outputs: prompts.outputsNote(items),
			maybe: prompts.maybeNotForSail(said),
			after: prompts.afterQuick(
				items.map((request: string) => ({ request, note: said })),
				said
			),
			found: prompts.withFound(found, said),
			first: prompts.firstTurnPrompt(said, said),
			messages: modelMessages(said, { names, dutch }),
			tool: tools.describeTool(tool, input),
			rules: firstRules(said, offers)
		};
	},
	parts: ({ said, one }) =>
		stepsOf(
			said,
			async (t): Promise<{ act?: string; found?: string } | null> => {
				if (/music|timer/i.test(t)) return { act: t };
				return /weather/i.test(t) ? { found: t } : null;
			},
			() => one
		),
	asked: ({ method, params }) => asked(method, params),

	fixed: () => ({
		samples: VOICE_SAMPLE,
		models: models.CLAUDE_MODELS,
		examples: EXAMPLES,
		guides: (Object.keys(SAID.en) as (keyof typeof SAID.en)[]).map((guide) => ({
			guide,
			en: SAID.en[guide],
			nl: SAID.nl[guide]
		})),
		kinds: Object.entries(CATEGORIES).map(([id, { label, use }]) => ({ id, label, use })),
		known: KNOWN_SERVERS,
		notes: [
			prompts.TOOLS_NOTE,
			prompts.WELCOME_NOTE,
			prompts.COMMANDS_NOTE,
			prompts.TIMERS_NOTE,
			prompts.T3_NOTE,
			prompts.DESKTOP_NOTE,
			prompts.MUSIC_NOTE,
			prompts.RECALL_NOTE
		]
	})
};
export const value = (input: Any): unknown => ANSWERS[input.kind]!(input);

// ---- the socket ----

/** What a request came down to in the daemon, as the parameters a client could have given. */
const PARAMS: Record<string, (...args: any[]) => unknown> = {
	say: (text, route, aloud) => ({ text, route, aloud }),
	runRoutine: (name) => ({ name }),
	steerRoutine: (how) => ({ do: how }),
	setTimer: (seconds, name) => ({ seconds, name }),
	steerTimer: (how, id) => ({ do: how, id }),
	// Fret counts whole turns, and has no model that is not a text.
	history: (limit) => ({ limit: Math.max(1, Math.floor(limit)) }),
	configure: (patch) => ({ patch }),
	ask: (question) => question,
	answer: (allow, choice, question) => ({ allow, choice, question }),
	teachVoice: (who) => ({ who }),
	towns: (name) => ({ name }),
	checkServers: (servers) => ({ servers }),
	signIn: (name, server) => ({ name, server }),
	signOut: (name) => ({ name }),
	whichCommand: (text) => ({ text }),
	modelPart: (model, file, from) => ({ model: typeof model === 'string' ? model : '', file, from }),
	remove: (id) => ({ id })
};
let socket: net.Socket | undefined;
let waiting: ((line: string) => void) | undefined;
let called: unknown;

/** Opens the real server on a socket in `folder`, with a daemon that only says what it was asked. */
export async function openSocket(folder: string): Promise<() => void> {
	const config = () => ({ config: { welcome: { items: ['x'] }, routines: { work: {} } } });
	const record =
		(name: string) =>
		(...args: unknown[]) => {
			called = PARAMS[name]?.(...args);
			return { turn: 'x' };
		};
	const phoneLink = new Proxy(
		{},
		{ get: (_, name) => (name === 'start' ? async () => {} : record(String(name))) }
	);
	const daemon = new Proxy(
		{},
		{
			get: (_, name) =>
				name === 'config' ? config : name === 'phones' ? phoneLink : record(String(name))
		}
	);
	const path = join(folder, 'sail.sock');
	const server = await serve(daemon as never, path, () => {});
	socket = net.connect(path);
	let got = '';
	socket.setEncoding('utf8').on('data', (chunk) => {
		got += chunk;
		const end = got.indexOf('\n');
		if (end < 0) return;
		const line = got.slice(0, end);
		got = '';
		waiting?.(line);
	});
	return () => {
		socket?.destroy();
		server.close();
		fs.rmSync(path, { force: true });
	};
}
async function asked(method: string, params: unknown): Promise<unknown> {
	called = undefined;
	const line = await new Promise<string>((resolve) => {
		waiting = resolve;
		socket!.write(JSON.stringify({ id: 1, method, params }) + '\n');
	});
	const { error } = JSON.parse(line);
	return error ?? { method, params: called };
}

// ---- the inputs ----

/** Anything a field may hold by mistake. */
const ODD = [
	null,
	true,
	0,
	1,
	2.5,
	-3,
	70_000,
	'',
	' ',
	'x',
	'claude',
	[],
	['a'],
	['a', 2],
	{},
	{ a: 1 }
];
const LONG = 'word '.repeat(70);

const SERVERS: Any = {
	github: {
		url: 'https://api.github.com/mcp',
		headers: { Authorization: 'Bearer x' },
		allow: ['list_issues'],
		category: 'code'
	},
	homeassistant: { type: 'sse', url: 'http://ha.local/mcp', unasked: ['turn_on', 'turn_off'] },
	files: {
		command: 'npx',
		args: ['-y', 'fs', '/home/me/Notes'],
		env: { A: '1' },
		about: 'my notes  and\nplans'
	},
	mail: { command: 'mail-mcp', allow: ['search_mail'], unasked: ['mark_read'], enabled: false },
	'My Tool': { command: 'x' },
	lull: { command: 'x' },
	a__b: { command: 'x' },
	noway: { args: ['x'] },
	web: { url: 'ftp://x' },
	kind: { url: 'https://x.y', type: 'ws' },
	heads: { url: 'https://x.y', headers: { a: 1 } },
	args: { command: 'x', args: 'a b' },
	env: { command: 'x', env: { A: 1 } },
	about: { command: 'x', about: LONG, category: 'nothing' },
	lists: { command: 'x', allow: 'all' },
	odd: 3
};
const SOURCES = [
	{ for: 'weather', in: 'Antwerp' },
	{ for: 'weather', about: 'home', in: 'Gent' },
	{ for: 'tasks', about: 'school', in: '~/School/todo.md' },
	{ for: 'tasks', in: '/home/me/todo.md' },
	{ for: 'weather', in: '/home/me' },
	{ for: 'other', about: 'x', in: 'two words' },
	{ for: 'tasks', in: 'my todo' },
	{ for: 'email', in: 'mail' },
	{ for: 'email', about: 'Work', in: 'outlook' },
	{ for: 'email', in: '~/mail' },
	{ for: 'calendar', in: 'https://x.y' },
	{ for: 'calendar', in: 'agenda' },
	{ for: 'other', about: 'recipes', in: 'https://recipes.example/all' },
	{ for: 'other', in: 'notion' },
	{ for: 'other', about: 'Recipes', in: 'notion' },
	{ for: 'stars', in: 'x' },
	{ for: 'tasks' },
	'x',
	{ for: 'email', about: LONG, in: 'mail' }
];
const STEPS = [
	{ do: 'say', text: 'Good morning' },
	{ do: 'say', text: '  two\n lines ' },
	{ do: 'say', text: '' },
	{ do: 'open', app: 'Firefox' },
	{ do: 'music', play: 'pause' },
	{ do: 'music', play: 'resume' },
	{ do: 'music', play: 'Focus' },
	{ do: 'volume', percent: 20 },
	{ do: 'volume', percent: 120 },
	{ do: 'ask', request: 'What is in my calendar?' },
	{ do: 'wait', seconds: 90 },
	{ do: 'wait', seconds: 0 },
	{ do: 'wait', seconds: 5000 },
	{ do: 'exercise', name: 'Squats', sets: 3, reps: 12, rest: 60 },
	{ do: 'exercise', name: 'Plank', sets: 2, seconds: 45, rest: 0 },
	{ do: 'exercise', name: 'Push-ups', reps: 1 },
	{ do: 'exercise', name: 'Push-ups', sets: 1, reps: 1, seconds: 3 },
	{ do: 'exercise', name: 'Push-ups' },
	{ do: 'run', command: 'rm' },
	{ do: 'say', text: LONG.repeat(3) },
	{ do: 'say' },
	{ do: 'open', app: '' },
	{ do: 'open', app: 'x'.repeat(101) },
	{ do: 'music', play: 3 },
	{ do: 'ask' },
	{ do: 'exercise', sets: 2, reps: 3 },
	{ do: 'exercise', name: 'Squats', sets: 21, reps: 3 },
	{ do: 'exercise', name: 'Squats', rest: 901, reps: 3 },
	{ do: 'exercise', name: 'Squats', reps: 501 },
	{ do: 'exercise', name: 'Squats', seconds: 0 },
	null,
	'say hi'
];
const PHRASES = [
	'Start my workout',
	"Wake up, let's get to work",
	'stop',
	'yes',
	'Good night, see you tomorrow',
	'hé',
	'',
	LONG,
	'  spaced   out  ',
	3
];
const SETTINGS: Record<string, unknown[]> = {
	wakeWords: [['Sail'], ['Jarvis', 'Mister Sail'], ['!!'], [], ['x'.repeat(41)]],
	wakeUp: [false],
	withoutName: [false],
	provider: ['codex', 'antigravity', 'gpt'],
	'providers.claude': [
		{ model: 'opus', effort: 'high' },
		{ effort: 'huge', tools: [] },
		{ command: 'cc', ready: false },
		{ model: null }
	],
	'providers.codex': [
		{ model: 'gpt-6', effort: 'xhigh' },
		{ model: null, effort: 3 }
	],
	'providers.antigravity': [{ command: 'agy2', effort: 'low' }],
	listen: [
		{ engine: 'parakeet-v3' },
		{ engine: 'moonshine-base-en', threads: 2.9 },
		{ engine: 'nope' },
		{ engine: 'whisper.cpp' },
		{}
	],
	request: [
		{ engine: 'whisper.cpp', model: 'whisper-small', language: 'nl', threads: 8, server: '/bin/w' },
		{ engine: 'whisper.cpp', model: 'x', threads: 0 },
		null
	],
	gate: [{ model: 'qwen3:4b' }, { api: 'openai', url: 'http://x', keepAlive: '5m', model: null }],
	historySize: [0, 20],
	timing: [{ endSilenceMs: 900 }, { followUpMs: 0, conversationMs: 1 }, { openerWaitMs: '7' }],
	sounds: [false],
	soundVolume: [1, 100, 101, 0],
	notifications: [false],
	speak: [
		{ enabled: false },
		{ voice: 'M3', speed: 1.3 },
		{ voice: 'X1', speed: 2, threads: 0 },
		{ threads: 3.7, talkOver: false }
	],
	myVoice: [{ only: true }, { match: 0.9 }, { match: 1 }],
	microphone: ['alsa_input.x', null],
	speakers: [['a', 'b', 'a'], [''], ['a', 3]],
	startMuted: [true],
	welcome: [
		{ items: ['The weather in Antwerp', 'My tasks'] },
		{ items: Array(13).fill('x') },
		{ items: [' '] },
		{ enabled: false, items: ['x'.repeat(301)] }
	],
	phone: [
		{ enabled: true },
		{ enabled: true, port: 80 },
		{ enabled: true, host: '192.168.1.4' },
		{ enabled: true, host: 'my host' },
		{ port: 1024.5 }
	],
	tools: [
		{ files: ['~/x.md', '/y.md'] },
		{ files: ['x.md'] },
		{ t3: true, recall: true },
		{ desktop: true, music: true }
	],
	nonsense: [1]
};
const TOOLS = [
	'mcp__lull__read_file',
	'mcp__lull__recent_speech',
	'mcp__lull__set_timer',
	'mcp__lull__t3_start_thread',
	'mcp__lull__set_volume',
	'mcp__lull-music__play_vibe',
	'mcp__homeassistant__turn_on',
	'mcp__mail__mark_read',
	'mcp__github__list_issues',
	'WebFetch',
	'mcp____x'
];

const some = <T>(dice: Dice, all: readonly T[], most: number): T[] =>
	Array.from({ length: dice.below(most + 1) }, () => dice.pick(all));

function routines(dice: Dice): unknown {
	if (dice.chance(0.05)) return dice.pick(ODD);
	if (dice.chance(0.03)) {
		const one = (i: number) => [
			`n${i}`,
			{ phrases: [`this is number ${i} now`], steps: [{ do: 'wait', seconds: 1 }] }
		];
		return Object.fromEntries(Array.from({ length: 53 }, (_, i) => one(i)));
	}
	const names = ['work', 'Workout', 'Good night', ' ', 'x'.repeat(61), 'é t', 'again'];
	return Object.fromEntries(
		some(dice, names, 4).map((name) => [
			name,
			dice.chance(0.05)
				? dice.pick(ODD)
				: {
						...(dice.chance(0.8) ? { enabled: dice.chance(0.8) } : {}),
						phrases: dice.chance(0.5)
							? [`${dice.pick(['start', 'begin with', 'let us do'])} ${name} now`]
							: some(dice, PHRASES, 3),
						steps: some(
							dice,
							dice.chance(0.6) ? STEPS.slice(3, 6).concat(STEPS.slice(13, 15)) : STEPS,
							5
						)
					}
		])
	);
}
function written(dice: Dice): unknown {
	if (dice.chance(0.01)) return dice.pick(ODD);
	const out: Any = {};
	for (const key of Object.keys(SETTINGS)) {
		if (!dice.chance(0.35)) continue;
		const value = dice.chance(0.06) ? dice.pick(ODD) : structuredClone(dice.pick(SETTINGS[key]!));
		const [group, one] = key.split('.') as [string, string | undefined];
		if (one) out[group] = { ...out[group], [one]: value };
		else out[group] = value;
	}
	if (dice.chance(0.5)) out.routines = routines(dice);
	if (dice.chance(0.7) && (out.tools === undefined || typeof out.tools === 'object')) {
		const names = some(dice, Object.keys(SERVERS).slice(0, dice.chance(0.5) ? 4 : 99), 5);
		out.tools = {
			...out.tools,
			servers: Object.fromEntries(names.map((name) => [name, SERVERS[name]])),
			sources: dice.chance(0.03)
				? Array.from({ length: 33 }, (_, i) => ({ for: 'other', about: `n${i}`, in: 'notion' }))
				: some(dice, dice.chance(0.5) ? SOURCES.slice(0, 7) : SOURCES, 6)
		};
	}
	// TypeScript lets these through when they are no text. Fret leaves them out.
	if (typeof out.microphone !== 'string') delete out.microphone;
	if (Array.isArray(out.providers?.claude?.tools)) out.providers.claude.tools = ['Read'];
	return out;
}

const DAY = 86_400_000;
const START = Date.UTC(2026, 11, 30, 14, 5);
const ZONES = [
	'Asia/Tokyo',
	'America/New_York',
	'Asia/Kolkata',
	'Pacific/Auckland',
	'Europe/London'
];
const ahead = (at: number, timeZone: string): number => {
	const shown = new Date(at).toLocaleString('sv-SE', { timeZone }).replace(' ', 'T');
	return Math.round((Date.parse(`${shown}Z`) - Math.floor(at / 1000) * 1000) / 60_000);
};

const PASTED = [
	'claude mcp add --transport http sentry https://mcp.sentry.dev/mcp',
	'claude mcp add airtable -e AIRTABLE_API_KEY=YOUR_KEY -e B="c d" -- npx -y airtable-mcp-server --flag',
	'claude mcp add -t http github https://api.githubcopilot.com/mcp \\\n  -H "Authorization: Bearer YOUR_GITHUB_PAT" -H \'X-Key: abc\'',
	`claude mcp add-json weather '{"type":"sse","url":"https://weather.example/mcp"}'`,
	'claude mcp add-json \'{"command":"x"}\'',
	'claude mcp add lonely',
	'claude mcp add --transport http',
	'claude mcp add a -H "X-Key:  v" -e =x -s user https://a.b/mcp',
	`A="x \\"y\\" \\$z" 'b c'd "e\\n"`,
	'claude mcp remove x',
	'{"command": []}',
	'claude mcp add --scope user my tool-mcp a b --c',
	'mcp add x y',
	'npx -y @modelcontextprotocol/server-filesystem /path/to/folder',
	'$ npx -y @upstash/context7-mcp@latest',
	'docker run -i --rm -e TOKEN -e OTHER=1 mcp/brave-search',
	'docker run hello',
	'uv run --script /home/me/thunderbird-mcp/server.py',
	'node "/home/me/my tools/dist/index.js" --key ${API_KEY}',
	'API_KEY=abc FOO="a b" npx -y some-mcp "it\'s \\"fine\\"" a\\ b',
	'# install it first\nspotify-mcp --stdio',
	'lull-music-mcp',
	'https://mcp.notion.com/mcp',
	'https://<your-site>.example.com/mcp',
	'http://127.0.0.1:3845/mcp',
	'http://homeassistant.local:8123/mcp_server/sse/',
	'https://user:pw@api.Some-Thing.co.uk:99/x?y#z',
	'http://[::1]:3000/mcp',
	'https://localhost/sse',
	'{ "mcpServers": { "github": { "command": "docker", "args": ["run", "-i", "-e", "GITHUB_TOKEN", "ghcr.io/x/github-mcp-server"], "env": { "GITHUB_TOKEN": "<YOUR_TOKEN>" }, } } }',
	'```json\n{ "servers": { "a": {"url": "https://a.example/mcp", "headers": {"Authorization": "Bearer <token>", "X": "Token abc", "N": 3}} } }\n```',
	'"mcpServers": { "x": {"command": ["npx", "-y", "@playwright/mcp@latest"], "environment": {"A": "..."}} }',
	'{\n// your token goes here\n"docs": { "serverUrl": "https://docs.example.com/mcp" }, }',
	'{"name": "Mine!", "command": "x"}',
	'{"mcp": {"servers": {"a": {"httpUrl": "https://a.b"}, "theme": "dark"}}}',
	'{ "mcpServers": ',
	'{"method":"initialize","params":{"capabilities":{"roots":{"listChanged":true},"x":1.50}},"id":0}',
	'{"method":"initialize","params":{"roots":1}}',
	'{"method":"other","params":{"capabilities":{"roots":{}}}}',
	'"roots" {',
	'',
	'[]',
	'"text"'
];

const MARKDOWN = [
	'```',
	'~~~',
	'# Work',
	'## Marketing Website ASE ##',
	'### **Garden**',
	'#',
	'#no heading',
	'- [ ] call the garage',
	'- [x] paid the bill',
	'  - [ ] ask for the price',
	'    - [ ] and the color',
	'* [ ] buy [[milk|oat milk]] 📅 2026-12-30',
	'1. [ ] write to [Ann](mailto:x) due: 2026-12-24',
	'+ [-] dropped it',
	'- [ ] **fix** the `door` ⏳ 2027-01-02',
	'- a plain line',
	'',
	'Some text',
	'\t- [ ] with a tab',
	'- [ ]',
	'- [/] half way',
	'> - [ ] quoted'
];
const TASK_QUESTIONS = [
	'What do I have to do?',
	'What are my tasks for work?',
	'what is due today',
	'anything overdue',
	'tasks for the marketing website',
	'what is left in the garden',
	"What's on my to-do list for school?",
	'how many tasks do I have left',
	'what should I do for ASE',
	'read me my list',
	'wat moet ik doen'
];
const WEATHER_QUESTIONS = [
	"What's the weather?",
	'Do I need a coat tomorrow?',
	'will it rain tonight',
	'weather this weekend',
	'weather on friday morning',
	'is it cold on wednesday',
	'what is the weather in Paris tomorrow evening',
	'will it rain this afternoon',
	'weather sunday night',
	'how hot is it today',
	'weather tomorrow night'
];
const SONGS = ['"Tide" by The Sea', '"A " by B" by C', '"No Artist"'];

function nowPlaying(dice: Dice): string {
	if (dice.chance(0.1)) return 'Nothing plays.';
	const at = dice.pick(['0:00', '0:02', '0:03', '2:10', '12:10', '1:02:03']);
	return [
		`${dice.pick(['Playing', 'Starting', 'Paused on', 'Stopped on'])} ${dice.pick(SONGS)}, on ${dice.pick(['this computer', 'Kitchen'])}.`,
		...(dice.chance(0.8) ? [`At ${at} of 3:20.`] : []),
		...(dice.chance(0.8) ? [`Volume ${dice.pick([0, 5, 50, 90, 100])} %.`] : [])
	].join('\n');
}

const KEY = [
	'text',
	'route',
	'aloud',
	'do',
	'seconds',
	'name',
	'id',
	'limit',
	'patch',
	'title',
	'detail',
	'tool',
	'choices',
	'allow',
	'choice',
	'question',
	'who',
	'servers',
	'server',
	'file',
	'from',
	'model'
];
const PARAM: Any = {
	text: ['What time is it?', '  padded ', 'x'.repeat(8001)],
	route: ['ask', 'idea', 'none'],
	aloud: [true, false],
	do: ['pause', 'resume', 'next', 'back', 'stop', 'go'],
	seconds: [1, 86_400, 86_401, 0, 2.5, 600],
	name: ['work', 'pasta', ' the  long\none ', 'x'.repeat(41), 'github', 'x'.repeat(81)],
	id: ['a', 3],
	limit: [1, 50, 5000, -1],
	patch: [{ sounds: false }, {}, []],
	title: ['Start a thread', '', 'x'.repeat(301)],
	detail: ['all of it', 'x'.repeat(4001)],
	tool: ['t3_start_thread', 'x'.repeat(201)],
	choices: [['a', 'b'], ['a'], ['a', ''], ['a', 'b', 'c', 'd', 'e', 'f', 'g']],
	allow: [true, false],
	choice: [1, 2, 1.5],
	question: ['q1', 3],
	who: ['me', 'other', 'them'],
	servers: [SERVERS, { github: SERVERS.github }, {}],
	server: [SERVERS.github, SERVERS.files, SERVERS.web],
	file: ['weights.bin', 'vocab.txt', '/etc/passwd'],
	from: [0, 262_144, -1, 1.5],
	model: ['intent-3', 3]
};
/** What a method is mostly called with, so most requests are good ones. */
const NEEDS: Record<string, string[]> = {
	status: [],
	mute: [],
	unmute: [],
	toggle: [],
	cancel: [],
	say: ['text', 'route', 'aloud'],
	welcome: [],
	steerRoutine: ['do'],
	setTimer: ['seconds', 'name'],
	steerTimer: ['do', 'id'],
	history: ['limit'],
	clearHistory: [],
	config: [],
	configure: ['patch'],
	reload: [],
	ask: ['title', 'detail', 'tool', 'choices'],
	answer: ['allow', 'choice', 'question'],
	previewVoice: [],
	previewSound: [],
	teachVoice: ['who'],
	forgetVoice: [],
	speakers: [],
	towns: ['name'],
	models: [],
	threads: [],
	checkServers: ['servers'],
	signIn: ['name', 'server'],
	signOut: ['name'],
	recent: [],
	commands: [],
	whichCommand: ['text'],
	modelFile: ['model', 'file', 'from'],
	phones: [],
	pairPhone: [],
	removePhone: ['id'],
	nothing: []
};
function request(dice: Dice): Any {
	const method = dice.pick(Object.keys(NEEDS));
	const params: Any = {};
	for (const key of NEEDS[method]!)
		if (dice.chance(0.85)) params[key] = dice.chance(0.1) ? dice.pick(ODD) : dice.pick(PARAM[key]);
	if (dice.chance(0.1)) params[dice.pick(KEY)] = dice.pick(ODD);
	return { kind: 'asked', method, params: dice.chance(0.03) ? dice.pick(ODD) : params };
}

const INPUTS: [count: number, make: (dice: Dice, said: () => string) => Any][] = [
	[1, () => ({ kind: 'fixed' })],
	[
		3000,
		(dice) => ({
			kind: 'config',
			written: written(dice),
			canSpeak: dice.chance(0.8),
			echo: dice.pick(['none', 'removed', 'heard']),
			read: some(dice, ['homeassistant', 'WebFetch', '(talk)', 'mail', 'lull-music'], 2),
			tools: TOOLS
		})
	],
	[
		3000,
		(dice, said) => ({
			kind: 'timers',
			now: START,
			ids: some(dice, ['t0', 't1', 't2', 't3'], 3),
			silent: dice.chance(0.3),
			said: dice.chance(0.6)
				? dice.pick([
						'stop the pasta timer',
						'pause all timers',
						'how long is left',
						'set a timer for 90 seconds',
						'Zet een timer van tien minuten voor de pasta',
						'resume the timer',
						'stop the alarm',
						'cancel the ten minute timer',
						'hoe lang nog',
						'stop de timer',
						'pauzeer alle timers',
						'hervat de timer',
						'pauzeer de timer',
						'set a timer for two minutes',
						'zet een timer van een uur'
					])
				: said(),
			timers: dice.chance(0.02)
				? dice.pick(ODD)
				: Array.from({ length: dice.chance(0.08) ? 40 : dice.below(5) }, (_, i) =>
						dice.chance(0.05)
							? dice.pick(ODD)
							: {
									id: `t${i}`,
									name: dice.pick([null, null, 'pasta', 'eggs', 'Tea', 3]),
									seconds: dice.pick([1, 59, 60, 90, 119, 600, 3600, 5400, 7325, 86_400, 0, 2.5]),
									until:
										START +
										dice.pick([-700_000, -600_000, -1000, 0, 1, 60_000, 754_321, 7_200_000]),
									left: dice.pick([null, null, null, 30_000, 61_500]),
									ringing: null
								}
					)
		})
	],
	[
		2000,
		(dice, said) => {
			const status = dice.pick(['transcribing', 'thinking', 'done', 'failed', 'cancelled']);
			const ended = ['done', 'failed', 'cancelled'].includes(status);
			return {
				kind: 'turn',
				turn: {
					id: 'a',
					conversationId: 'b',
					route: dice.pick(['ask', 'idea']),
					provider: dice.pick(['claude', 'codex', 'antigravity']),
					heard: said(),
					request: dice.pick([null, said()]),
					reply: dice.pick([
						'',
						`# A title\n\n${said()}`,
						`✓ ${said()}`,
						`${said()} ${said()}\n\n- one\n- two`,
						'```\ncode\n```',
						LONG.repeat(3)
					]),
					status,
					error:
						status === 'failed'
							? {
									code: dice.pick([
										'limit',
										'not_signed_in',
										'not_installed',
										'session_lost',
										'timeout',
										'other'
									]),
									message: dice.pick([said(), LONG])
								}
							: null,
					startedAt: START,
					endedAt: ended ? START + 1234.5 : null,
					typed: dice.chance(0.5),
					note: dice.pick([null, '/home/me/x.md'])
				},
				question: {
					id: 'q',
					title: said(),
					detail: 'x',
					askedAt: 5,
					...(dice.chance(0.5) ? { choices: [said(), 'b', 'c.md'] } : {})
				},
				thread: {
					id: 'x',
					title: 'y',
					project: 'z',
					status: dice.pick(['running', 'idle', 'completed', 'failed', 'interrupted']),
					waitingForInput: dice.chance(0.3),
					settled: dice.chance(0.3),
					snoozed: dice.chance(0.3),
					updatedAt: 1,
					messages: 2
				}
			};
		}
	],
	[
		1000,
		(dice) => {
			const day = START - (START % DAY) + dice.below(400) * DAY;
			const wet = dice.next();
			const time = (at: number) => new Date(at).toISOString().slice(0, 16);
			const codes = dice.pick([
				[0, 1, 2, 3],
				[45, 48, 3],
				[51, 61, 63, 65, 80, 82],
				[71, 73, 75, 85],
				[95, 96, 99, 1],
				[0, 63, 71, 95]
			]);
			const now: Forecast['now'] = {
				time: time(day + dice.below(DAY / 900_000) * 900_000),
				temperature: dice.below(300) / 10 - 5,
				feels: dice.below(300) / 10 - 8,
				code: dice.pick(codes),
				wind: dice.below(900) / 10
			};
			const hours = Array.from({ length: 8 * 24 }, (_, i) => ({
				time: time(day + i * 3_600_000),
				temperature: dice.below(300) / 10 - 5,
				chance: dice.chance(wet) ? dice.below(101) : 5,
				rain: dice.chance(wet) ? dice.below(40) / 10 : 0,
				code: dice.pick(codes),
				wind: dice.below(dice.pick([200, 900])) / 10
			}));
			return { kind: 'weather', now, hours, asked: WEATHER_QUESTIONS };
		}
	],
	[
		1500,
		(dice) => ({
			kind: 'tasks',
			today: '2026-12-30',
			asked: TASK_QUESTIONS,
			file: dice.chance(0.5)
				? some(dice, MARKDOWN, 25).join('\n')
				: MARKDOWN.slice(0, 2 + dice.below(18)).join('\n')
		})
	],
	[
		1000,
		(dice) => {
			const at = START - 400 * DAY + dice.below(900 * 1440) * 60_000 + dice.below(60_000);
			const zone = dice.pick(ZONES);
			return {
				kind: 'clock',
				at,
				zone,
				here: -new Date(at).getTimezoneOffset(),
				there: ahead(at, zone)
			};
		}
	],
	[
		1500,
		(dice) => {
			const text = dice.pick(PASTED);
			const cut = text.split(' ');
			cut.splice(dice.below(cut.length), 1);
			return {
				kind: 'pasted',
				text: dice.chance(0.3) ? text : dice.chance(0.5) ? cut.join(' ') : ` ${text}\n`,
				list: dice.pick([
					SERVERS,
					{},
					null,
					['x'],
					{ a: { command: 'x', args: ['-e', 'A'] }, b: { url: 'x.y' } }
				])
			};
		}
	],
	[
		1500,
		(dice) => ({
			kind: 'phones',
			bytes: Array.from({ length: 10 }, () => dice.below(256)),
			pin: Array.from({ length: 40 }, () => dice.pick([...'0123456789abcdef'])).join(''),
			port: dice.pick([1024, 47_800, 65_535]),
			hosts: some(dice, ['192.168.1.4', 'pc.local', 'my-pc'], 3),
			method: dice.pick(['say', 'answer', 'history', 'status', 'setTimer']),
			params: dice.chance(0.1)
				? dice.pick(ODD)
				: {
						text: 'x',
						route: 'idea',
						aloud: true,
						allow: true,
						limit: dice.pick([3, 101, -1, 'x']),
						...(dice.chance(0.5) ? { question: dice.pick(['q', 3]) } : {})
					},
			typed: dice.pick([
				'0O1I-l2ab cdef ghjk mnpq rstv wxyz 0',
				'oooo-iiii-llll-0123-4567-89ab-cdef',
				'uuuu-0000-0000-0000-0000-0000-0000',
				'192.168.1.4:47800',
				'pc.local',
				'pc.local:80',
				'pc.local:',
				' my-pc ',
				'a:b',
				'-x',
				'UPPER.local',
				'lull-sail:0000-0000-0000-0000-0000-0000-0000?p=47800&h=a%2Cb',
				'lull-sail:x?p=1',
				'x'.repeat(254),
				''
			])
		})
	],
	[
		200,
		(dice) => ({
			kind: 'models',
			codex:
				dice.pick(['nothing here\n', '{"models": [', '']) +
				(dice.chance(0.8)
					? JSON.stringify({
							models: some(
								dice,
								[
									{
										slug: 'gpt-6-luna',
										display_name: 'GPT-6-Luna',
										description: 'Fast.',
										visibility: 'list',
										supported_reasoning_levels: [
											{ effort: 'low' },
											{ effort: 'max' },
											{ effort: 'ultra' }
										]
									},
									{
										slug: 'gpt-5',
										display_name: 'GPT 5',
										visibility: 'list',
										supported_reasoning_levels: []
									},
									{
										slug: 'old',
										display_name: 'Old',
										description: 'x',
										visibility: 'hide',
										supported_reasoning_levels: []
									}
								],
								4
							)
						})
					: ''),
			antigravity: some(
				dice,
				[
					'gemini-4-neon-low\tGemini Neon (Low)',
					'gemini-4-neon-high\tGemini Neon (High)',
					'gemini-4-neon-xhigh\tGemini Neon (XHigh)',
					'pro\tOrchestrator (Carbon)',
					'broken',
					'\tx',
					'Models:'
				],
				7
			).join('\n')
		})
	],
	[
		3000,
		(dice, said) => ({
			kind: 'music',
			now: nowPlaying(dice),
			volume: dice.pick([0, 5, 50, 90, 100, 33.5]),
			said: dice.chance(0.3)
				? said()
				: dice.pick([
						'louder',
						'a lot louder',
						'turn it down a bit',
						'zachter',
						'volume to 30%',
						'pause the music',
						'zet de muziek op pauze',
						'resume the music',
						'hervat de muziek',
						'next song',
						'volgend nummer',
						'previous song',
						'what song is this',
						'welk liedje is dit'
					])
		})
	],
	[
		500,
		(dice) => {
			const row = () =>
				Array.from({ length: 4 }, () => dice.below(200) / 100 - (dice.chance(0.3) ? 1 : 0));
			return {
				kind: 'voice',
				parts: Array.from({ length: 2 + dice.below(3) }, row),
				least: dice.next(),
				print: dice.chance(0.1)
					? dice.pick(ODD)
					: { model: 'm', mine: row(), other: dice.pick([null, row(), [1, 2]]) }
			};
		}
	],
	[
		500,
		(dice, said) => ({
			kind: 'prompts',
			names: some(dice, ['Sail', 'Jarvis', 'Mister Sail'], 3),
			items: some(dice, ['The weather in Gent', 'my_tasks', 'send_mail', 'list_events'], 3),
			said: said(),
			tool: dice.pick(TOOLS),
			input: dice.pick([
				{},
				{ a: 1, b: 'x\ny', c: [1, 'é'], d: { e: null } },
				{ text: LONG.repeat(9) }
			]),
			...(dice.chance(0.5) ? { found: said() } : {}),
			dutch: dice.chance(0.5)
		})
	],
	[
		2000,
		(dice, said) => ({
			kind: 'parts',
			one: dice.chance(0.1),
			said: dice.chance(0.2)
				? said()
				: Array.from({ length: 1 + dice.below(4) }, () =>
						dice.pick([
							'pause the music',
							'set a timer',
							'what is the weather',
							'tell me a joke',
							'if it rains, stop the music',
							'call who is there',
							'okay'
						])
					).join(dice.pick([' and ', ', ', '. ', ', and then ', ' en ', ' plus ']))
		})
	],
	[6000, request]
];

export function values(choice: Choice): Any[] {
	const dice = new Dice(choice.seed * 10 + 3);
	const all = sentences(false, choice)
		.map((s) => s.text)
		.filter((text) => /\w{2}/.test(text));
	return INPUTS.flatMap(([count, make]) =>
		Array.from({ length: count }, () => make(dice, () => dice.pick(all)))
	);
}
