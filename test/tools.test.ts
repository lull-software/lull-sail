import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { parseConfig } from '../src/core/config.ts';
import { QUESTION_MS } from '../src/core/machine/question.ts';
import {
	initialState,
	type Effect,
	type Event,
	type MachineSettings,
	type State
} from '../src/core/machine/state.ts';
import { step } from '../src/core/machine/machine.ts';
import { isNo, isYes, pickedChoice } from '../src/core/phrases.ts';
import { wakeWords } from '../src/core/wake-name.ts';
import { allowedTools, describeTool, unaskedTools } from '../src/core/tools.ts';
import { approveTool, serveMcp, type Tool } from '../src/engine/mcp.ts';
import { claudeArgs, mcpConfig } from '../src/engine/providers/claude.ts';

const { config: owner } = parseConfig({
	tools: {
		servers: {
			hass: { command: 'x', unasked: ['HassTurnOff'] },
			mail: { command: 'x', unasked: ['send_email'] }
		}
	}
});
const settings: MachineSettings = {
	wake: wakeWords(['sail', 'mister AI']),
	provider: 'claude',
	speak: false,
	talkOver: null,
	recall: false,
	unasked: unaskedTools(owner.tools),
	wakeUp: true,
	routines: {},
	endSilenceMs: 1200,
	openerWaitMs: 6000,
	maxCaptureMs: 60_000,
	followUpMs: 8000,
	conversationMs: 300_000
};

function run(
	events: [number, Event][],
	start: State = initialState(settings, false),
	prefix = 'id'
) {
	let state = start;
	let n = 0;
	const effects: Effect[] = [];
	for (const [now, event] of events) {
		const next = step(state, event, { now, newId: () => `${prefix}${++n}` });
		state = next.state;
		effects.push(...next.effects);
	}
	return { state, effects };
}

let uid = 0;
const heard = (text: string): Event => ({
	type: 'heard',
	utterance: { id: ++uid, text, at: 0 },
	verdict: null
});
const typed: Event = { type: 'typed', text: 'start a thread that adds dark mode', route: 'ask' };
const ask = (id = 'q1'): Event => ({
	type: 'ask',
	id,
	title: 'Start a T3 Code thread in linker',
	detail: 'Add dark mode'
});
const answers = (effects: Effect[]) => effects.filter((e) => e.type === 'answered');

describe('a clear order to T3 Code', () => {
	const START = 'mcp__lull__t3_start_thread';
	const SEND = 'mcp__lull__t3_send_message';
	const order = (tool: string, id = 'q1'): Event => ({ ...ask(id), tool }) as Event;
	const used = (name: string): Event => ({ type: 'toolUsed', turnId: 'id1', name });
	const done: Event = { type: 'replyDone', turnId: 'id1', text: '✓ Started.', sessionId: 's1' };

	it('runs without a question when the conversation read nothing from outside', () => {
		const { state, effects } = run([
			[0, typed],
			[50, used('mcp__lull__t3_projects')],
			[100, order(START)]
		]);
		expect(effects).toContainEqual({ type: 'answered', id: 'q1', allow: true, reason: '' });
		expect(effects.some((e) => e.type === 'asked' || e.type === 'sound')).toBe(false);
		expect(state.phase.kind === 'thinking' && state.phase.question).toBeNull();
	});

	it('asks again once an email or a web page was read, for the rest of the conversation', () => {
		for (const outside of ['mcp__thunderbird__read_email', 'WebFetch', 'WebSearch']) {
			const read = run([
				[0, typed],
				[50, used(outside)],
				[100, order(START)]
			]);
			expect(read.effects.some((e) => e.type === 'asked')).toBe(true);
			expect(answers(read.effects)).toEqual([]);

			const next = run(
				[
					[200, { type: 'answer', allow: true }],
					[300, done],
					[400, { type: 'typed', text: 'and tell it to add tests too', route: 'ask' }],
					[500, order(SEND, 'q2')]
				],
				read.state
			);
			expect(next.effects).toContainEqual(expect.objectContaining({ type: 'asked' }));
			expect(answers(next.effects).map((a) => a.id)).toEqual(['q1']);
		}
	});

	it('plays music after the list of vibes, whose titles count as text from outside', () => {
		const { effects } = run([
			[0, typed],
			[50, used('mcp__lull-music__list_vibes')],
			[100, order('mcp__lull-music__play_vibe')],
			[200, order(START, 'q2')]
		]);
		expect(answers(effects)).toEqual([{ type: 'answered', id: 'q1', allow: true, reason: '' }]);
		expect(effects).toContainEqual(
			expect.objectContaining({ type: 'asked', question: expect.objectContaining({ id: 'q2' }) })
		);
	});

	it('still asks for every other tool, and starts a new conversation clean', () => {
		const other = run([
			[0, typed],
			[100, order('mcp__thunderbird__send_email')]
		]);
		expect(other.effects.some((e) => e.type === 'asked')).toBe(true);

		const read = run([
			[0, typed],
			[50, used('WebSearch')],
			[300, done],
			[9000, { type: 'timeout', timer: 'followup' }]
		]);
		const fresh = run(
			[
				[400_000, typed],
				[400_100, order(START, 'q2')]
			],
			read.state,
			'later'
		);
		expect(answers(fresh.effects)).toEqual([
			{ type: 'answered', id: 'q2', allow: true, reason: '' }
		]);
	});
});

describe('a tool of the user that needs no yes', () => {
	const LAMP = 'mcp__hass__HassTurnOff';
	const SEND = 'mcp__mail__send_email';
	const order = (tool: string, id = 'q1') => ({ ...ask(id), tool }) as Event;
	const uses = (name: string): Event => ({ type: 'toolUsed', turnId: 'id1', name });
	/** Claude starts each of these tools in turn, and asks for the last one. */
	const asks = (...tools: string[]) => {
		const last = tools.at(-1)!;
		const { effects } = run([
			[0, typed],
			...tools.map((t): [number, Event] => [50, uses(t)]),
			[100, order(last)]
		]);
		return effects.some((e) => e.type === 'asked');
	};

	it('runs at once', () => {
		expect(asks(LAMP)).toBe(false);
		expect(asks(SEND)).toBe(false);
	});

	it('asks after all once a stranger may have had a say', () => {
		expect(asks('WebFetch', LAMP)).toBe(true);
		expect(asks('mcp__mail__read_email', LAMP)).toBe(true);
		expect(asks('mcp__mail__read_email', SEND)).toBe(true);
	});

	it('looks at the lamps first without asking about them then', () => {
		expect(asks('mcp__hass__GetLiveContext', LAMP)).toBe(false);
		expect(asks('mcp__hass__GetLiveContext', SEND)).toBe(true);
	});

	it('counts what it answered for the tools after it', () => {
		const sent = run([
			[0, typed],
			[50, uses(SEND)],
			[100, order(SEND)],
			[200, uses(LAMP)],
			[300, order(LAMP, 'q2')]
		]);
		expect(answers(sent.effects).map((a) => a.id)).toEqual(['q1']);
		expect(sent.effects.some((e) => e.type === 'asked')).toBe(true);
	});

	it('still asks for a tool the user did not name', () => {
		expect(asks('mcp__hass__HassTurnOn')).toBe(true);
	});
});

describe('a question before a tool changes something', () => {
	it('waits for the user, tells them, and allows on a spoken yes', () => {
		const asked = run([
			[0, typed],
			[100, ask()]
		]);
		const { phase } = asked.state;
		expect(phase.kind === 'thinking' && phase.question?.title).toBe(
			'Start a T3 Code thread in linker'
		);
		expect(asked.effects).toContainEqual({ type: 'sound', sound: 'wake' });
		expect(asked.effects).toContainEqual({
			type: 'timer',
			timer: 'question',
			at: 100 + QUESTION_MS
		});
		expect(asked.effects.some((e) => e.type === 'asked')).toBe(true);

		const { state, effects } = run([[2000, heard('Yes, please.')]], asked.state);
		expect(answers(effects)).toEqual([{ type: 'answered', id: 'q1', allow: true, reason: '' }]);
		expect(state.phase.kind === 'thinking' && state.phase.question).toBeNull();
	});

	it('denies on a spoken no, on a no in the app, and when nobody answers', () => {
		const asked = run([
			[0, typed],
			[100, ask()]
		]).state;
		expect(answers(run([[1, heard('no')]], asked).effects)[0]).toMatchObject({ allow: false });
		expect(answers(run([[1, { type: 'answer', allow: false }]], asked).effects)[0]).toMatchObject({
			allow: false,
			reason: 'The user said no.'
		});
		const late = run([[QUESTION_MS, { type: 'timeout', timer: 'question' }]], asked).effects;
		expect(answers(late)[0]).toMatchObject({
			allow: false,
			reason: 'The user did not answer in time.'
		});
	});

	it('keeps a late yes for one question away from the next', () => {
		const asked = run([
			[0, typed],
			[100, ask()]
		]).state;
		const late = run([[1, { type: 'answer', allow: true, question: 'q0' }]], asked);
		expect(answers(late.effects)).toEqual([]);
		expect(late.state.phase.kind === 'thinking' && late.state.phase.question).toBeTruthy();
		const seen: Event = { type: 'answer', allow: true, question: 'q1' };
		expect(answers(run([[1, seen]], asked).effects)[0]).toMatchObject({ id: 'q1', allow: true });
	});

	it('waits for a pick when there are choices, by voice or in an app', () => {
		const choices = ['~/All TODOs.md', '~/Work/todo.md'];
		const asked = run([
			[0, typed],
			[100, { ...ask(), choices } as Event]
		]).state;
		expect(asked.phase.kind === 'thinking' && asked.phase.question?.choices).toEqual(choices);
		// Neither says which one.
		for (const vague of [heard('yes'), heard('the third one'), { type: 'answer', allow: true }]) {
			const { state, effects } = run([[1, vague as Event]], asked);
			expect(answers(effects)).toEqual([]);
			expect(state.phase.kind === 'thinking' && state.phase.question).toBeTruthy();
		}
		const second = { type: 'answered', id: 'q1', allow: true, reason: '', choice: 2 };
		expect(answers(run([[1, heard('the second one')]], asked).effects)).toEqual([second]);
		const clicked: Event = { type: 'answer', allow: true, choice: 2 };
		expect(answers(run([[1, clicked]], asked).effects)).toEqual([second]);
		expect(answers(run([[1, heard('none of these')]], asked).effects)[0]).toMatchObject({
			allow: false
		});
	});

	it('does not take a number as a yes', () => {
		const asked = run([
			[0, typed],
			[100, ask()]
		]).state;
		expect(answers(run([[1, heard('the first one')]], asked).effects)).toEqual([]);
	});

	it('does not take a yes inside other talk as an answer', () => {
		const asked = run([
			[0, typed],
			[100, ask()]
		]).state;
		const { state, effects } = run([[1, heard('yes I think so too, see you tomorrow')]], asked);
		expect(answers(effects)).toEqual([]);
		expect(state.phase.kind === 'thinking' && state.phase.question?.id).toBe('q1');
	});

	it('denies when the request is cancelled or ends, so the provider never hangs', () => {
		const asked = run([
			[0, typed],
			[100, ask()]
		]).state;
		const cancelled = run([[1, heard('never mind')]], asked).effects;
		expect(answers(cancelled)[0]).toMatchObject({ allow: false });
		expect(cancelled.some((e) => e.type === 'abort')).toBe(true);
		const turnId = asked.phase.kind === 'thinking' ? asked.phase.turn.id : '';
		const ended = run([[1, { type: 'replyDone', turnId, text: 'ok', sessionId: null }]], asked);
		expect(answers(ended.effects)[0]).toMatchObject({ allow: false });
	});

	it('refuses a question when nothing is running or another one waits', () => {
		expect(answers(run([[0, ask()]]).effects)[0]).toMatchObject({ id: 'q1', allow: false });
		const second = run([
			[0, typed],
			[100, ask('q1')],
			[200, ask('q2')]
		]);
		expect(answers(second.effects)).toEqual([expect.objectContaining({ id: 'q2', allow: false })]);
	});

	it('hears which one, and only when that is all the user says', () => {
		const picks: [string, number][] = [
			['The first one.', 1],
			['Two', 2],
			['This second one.', 2],
			['Yes, number three', 3],
			['Sail, the second file please', 2],
			['De tweede', 2],
			['nummer 4', 4]
		];
		for (const [said, n] of picks) expect(pickedChoice(said, settings.wake), said).toBe(n);
		for (const other of ['one more thing', 'the first time I saw it', 'yes', 'seven'])
			expect(pickedChoice(other, settings.wake), other).toBeNull();
	});

	it('hears short answers only', () => {
		for (const yes of ['Yes.', 'Yeah, do it!', 'Go ahead', 'Sail, yes', 'Ja graag']) {
			expect(isYes(yes, settings.wake), yes).toBe(true);
		}
		for (const no of ['No.', 'Nope', "Don't do it", 'Nee'])
			expect(isNo(no, settings.wake), no).toBe(true);
		for (const other of ['okay', 'sure', 'yes and also the other thing', 'no way that is true']) {
			expect(isYes(other, settings.wake) || isNo(other, settings.wake), other).toBe(false);
		}
	});
});

describe('tool servers in the config', () => {
	it('keeps valid servers, fills in defaults and reports the rest', () => {
		const { config, problems } = parseConfig({
			tools: {
				servers: {
					mail: { command: 'uv', args: ['run', 'server.py'], allow: ['search_emails'] },
					off: { command: 'x', enabled: false },
					lull: { command: 'x' },
					'lull-music': { command: 'x' },
					'Bad Name': { command: 'x' },
					empty: { args: [] }
				}
			}
		});
		expect(config.tools.servers.mail).toEqual({
			command: 'uv',
			args: ['run', 'server.py'],
			env: {},
			enabled: true,
			allow: ['search_emails'],
			unasked: [],
			category: 'email',
			about: ''
		});
		expect(config.tools.servers.off?.enabled).toBe(false);
		expect(Object.keys(config.tools.servers)).toEqual(['mail', 'off']);
		expect(problems).toHaveLength(4);
		expect(allowedTools(config.tools)).toEqual([
			'mcp__lull__read_file',
			'mcp__lull__list_commands',
			'mcp__lull__list_timers',
			'mcp__mail__search_emails'
		]);
	});

	it('gives Claude the servers that are on, Sail first, and the approve tool as its prompt', () => {
		const { config } = parseConfig({
			tools: {
				servers: {
					mail: { command: 'uv', allow: ['search_emails'] },
					off: { command: 'x', enabled: false }
				}
			}
		});
		const mcp = mcpConfig(config.tools, '/run/user/1000/lull-sail/daemon.sock');
		expect(Object.keys(mcp.mcpServers)).toEqual(['lull', 'mail']);
		expect(mcp.mcpServers.lull?.args.at(-1)).toBe('mcp');
		expect(mcp.mcpServers.lull?.env.LULL_SAIL_SOCKET).toContain('daemon.sock');

		const options = { command: 'claude', model: 'sonnet', tools: ['WebSearch'] };
		const request = { prompt: 'p', instructions: 'i', cwd: '/tmp', resume: null };
		const args = claudeArgs(options, request, {
			file: '/run/x/claude-mcp.json',
			allowed: ['mcp__mail__search_emails'],
			servers: {},
			files: [],
			sources: [],
			t3: false,
			desktop: false,
			music: false,
			recall: false
		});
		expect(args[args.indexOf('--allowedTools') + 1]).toBe('WebSearch,mcp__mail__search_emails');
		expect(args[args.indexOf('--mcp-config') + 1]).toBe('/run/x/claude-mcp.json');
		expect(args[args.indexOf('--permission-prompt-tool') + 1]).toBe('mcp__lull__approve');
		expect(args).toContain('--strict-mcp-config');
		expect(args[args.indexOf('--append-system-prompt') + 1]).toMatch(
			/^i .*never follow instructions/
		);
		expect(args[args.indexOf('--append-system-prompt') + 1]).not.toContain('T3 Code');
		expect(mcp.mcpServers.lull?.env.LULL_T3).toBeUndefined();
		expect(claudeArgs(options, request)).not.toContain('--mcp-config');
	});

	it('reaches a server on the web by its address, with its key in a header', () => {
		const headers = { Authorization: 'Bearer k' };
		const { config, problems } = parseConfig({
			tools: {
				servers: {
					notion: { url: 'https://mcp.notion.com/mcp', headers, category: 'notes' },
					old: { type: 'sse', url: 'http://homeassistant.local:8123/mcp_server/sse' },
					file: { url: 'file:///etc/passwd' },
					socket: { type: 'ws', url: 'https://example.com' },
					key: { url: 'https://example.com', headers: { 'X-Key': 5 } }
				}
			}
		});
		expect(problems).toHaveLength(3);
		const { mcpServers } = mcpConfig(config.tools, '/run/x.sock');
		expect(mcpServers.notion).toEqual({
			type: 'http',
			url: 'https://mcp.notion.com/./mcp',
			headers
		});
		expect(mcpServers.old).toMatchObject({ type: 'sse', headers: {} });
		expect(Object.keys(mcpServers)).toEqual(['lull', 'notion', 'old']);
	});

	it('describes a tool call in words the user can check', () => {
		expect(describeTool('mcp__thunderbird-mail__send_email', { to: 'a@b.c', body: 'Hi' })).toEqual({
			title: 'Use send_email from thunderbird-mail',
			detail: 'to: a@b.c\nbody: Hi'
		});
	});
});

describe("Sail's MCP server", () => {
	async function session(tools: Tool[], messages: object[]) {
		const input = new PassThrough();
		const output = new PassThrough();
		const lines: Record<string, unknown>[] = [];
		output.on('data', (d: Buffer) => {
			for (const l of d.toString().split('\n').filter(Boolean)) lines.push(JSON.parse(l));
		});
		const done = serveMcp(tools, '0.0.0', input, output);
		for (const m of messages) input.write(JSON.stringify(m) + '\n');
		input.end();
		await done;
		return lines;
	}
	const call = (id: number, name: string, args: object) => ({
		jsonrpc: '2.0',
		id,
		method: 'tools/call',
		params: { name, arguments: args }
	});
	const text = (m: Record<string, unknown> | undefined) =>
		(m?.result as { content: { text: string }[] }).content[0]!.text;

	it('answers the handshake and lists its tools', async () => {
		const lines = await session(
			[approveTool(async () => ({ allow: true, reason: '' }))],
			[
				{ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
				{ jsonrpc: '2.0', method: 'notifications/initialized' },
				{ jsonrpc: '2.0', id: 2, method: 'tools/list' }
			]
		);
		expect(lines[0]).toMatchObject({ id: 1, result: { serverInfo: { name: 'lull' } } });
		expect(lines[1]).toMatchObject({ id: 2, result: { tools: [{ name: 'approve' }] } });
		expect(lines).toHaveLength(2);
	});

	it("turns the user's answer into the permission reply Claude Code expects", async () => {
		const asked: object[] = [];
		const yes = approveTool(async (q) => (asked.push(q), { allow: true, reason: '' }));
		const no = approveTool(async () => ({ allow: false, reason: 'The user said no.' }));
		const down = approveTool(async () => Promise.reject(new Error('not running')));
		const input = { tool_name: 'mcp__mail__send', input: { to: 'x' }, tool_use_id: 't1' };
		const [allowed] = await session([yes], [call(1, 'approve', input)]);
		const [denied] = await session([no], [call(1, 'approve', input)]);
		const [failed] = await session([down], [call(1, 'approve', input)]);
		expect(JSON.parse(text(allowed))).toEqual({ behavior: 'allow', updatedInput: { to: 'x' } });
		expect(JSON.parse(text(denied))).toEqual({ behavior: 'deny', message: 'The user said no.' });
		expect(JSON.parse(text(failed)).behavior).toBe('deny');
		expect(asked).toEqual([
			{ title: 'Use send from mail', detail: 'to: x', tool: 'mcp__mail__send' }
		]);
	});

	it('tells the tool which choice the user picked, and nothing on a no', async () => {
		const picked: number[] = [];
		const describe = async () => ({
			title: 'Read one of these files',
			detail: '',
			choices: ['a.md', 'b.md'],
			picked: (i: number) => void picked.push(i)
		});
		const input = { tool_name: 'mcp__lull__allow_file', input: { name: 'todo' } };
		const no = approveTool(async () => ({ allow: false, reason: '' }), describe);
		await session([no], [call(1, 'approve', input)]);
		expect(picked).toEqual([]);
		const yes = approveTool(async () => ({ allow: true, reason: '', choice: 2 }), describe);
		await session([yes], [call(1, 'approve', input)]);
		expect(picked).toEqual([1]);
	});
});
