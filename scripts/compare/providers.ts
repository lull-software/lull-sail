// Gives what starts other programs in TypeScript and in Fret the same work, and compares the two: the whole command line, environment, folder
// and input of each CLI, what becomes of what it says, the checks of MCP servers, and what goes to the local model.
//
//     node scripts/compare/providers.ts [--turns 300] [--seed 0] [--show 5]
//
// scripts/compare/stand-in.cjs plays every CLI, and everything is in a scratch folder, so no provider is asked anything. It needs `npm ci`.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs, promisify } from 'node:util';
import { parseConfig } from '../../src/core/config.ts';
import { createGateModel } from '../../src/engine/gate-model.ts';
import { otherServers } from '../../src/engine/other-apps.ts';
import { paths } from '../../src/engine/paths.ts';
import { mcpConfig } from '../../src/engine/providers/claude.ts';
import { createProviders, ProviderError } from '../../src/engine/providers/index.ts';
import { checkServers, signIn, signOut } from '../../src/engine/servers.ts';
import { differences } from './differences.ts';
import { Dice } from './inputs.ts';

type Any = any;

// ---- the side in TypeScript ----

const failed = (e: unknown) => ({ fail: (e as Error).message.trim() });
const ANSWERS: Record<string, (input: Any) => Promise<unknown>> = {
	async turn({ provider, config, request }) {
		const all = createProviders(parseConfig(config).config);
		const one = all[provider as keyof typeof all];
		const shown: unknown[] = [];
		const tools: string[] = [];
		const run = one.run({ ...request, onTool: (t) => tools.push(t) }, (text, session) =>
			shown.push([text, session])
		);
		const outcome = await run.done.then(
			(reply) => ({ text: reply.text, session: reply.sessionId }),
			(e) => (e instanceof ProviderError ? e.toTurnError() : failed(e))
		);
		await run.exited;
		one.close?.();
		return { shown, tools, outcome };
	},
	models: ({ provider, config }) => {
		const all = createProviders(parseConfig(config).config);
		return all[provider as keyof typeof all].models().catch(failed);
	},
	mcp: async ({ config }) =>
		JSON.stringify(mcpConfig(parseConfig(config).config.tools, '/run/x/daemon.sock')),
	servers: ({ servers, command }) =>
		checkServers(parseConfig({ tools: { servers } }).config.tools.servers, command).catch(failed),
	async sign({ name, url, command }) {
		const server = { type: 'http', url, headers: {} } as const;
		const into = await signIn(name, server, command).then(() => null, failed);
		await signOut(name, command);
		return into;
	},
	apps: async ({ home }) => otherServers(home),
	async gate({ gate, names, dutch, text }) {
		const model = createGateModel(gate, { names, dutch });
		return model && { label: model.label, said: await model.classify(text).catch(failed) };
	}
};

// ---- what both get ----

const ODD = [null, '', 'x', 5, true, [], ['a'], {}, { a: 1 }, ' \u00a0é\u2028🎈 '];
const SAID = [
	'what is the boiling point of water',
	'-v',
	'--resume x',
	' two  words\n"quoted" \\ $HOME `id` \u2028 \u0007 🎈 é ',
	'x'.repeat(200_000 - 80_000)
];
const ERRORS = [
	'',
	'Invalid API key · Please run /login',
	'mise ~/.config/mise/config.toml tools: codex@1\nWARNING: x\n',
	'Error: thread/resume: thread/resume failed: no rollout found for thread id t-9 (code -32600)',
	'No conversation found with session ID: gone\n',
	'conversation "c-9" not found',
	'one\n  error: two 429\nmise x\nlast',
	'mised\nError:   ' + 'long 🎈 '.repeat(20),
	'HTTP 4290\r\nplain\r\n',
	'You have hit your USAGE LIMIT',
	'x'.repeat(6000) + '\nthe end'
];
/** Trimmed from real runs, as in test/providers.test.ts and test/claude-process.test.ts. */
const message = 'You’ve hit your usage limit. Upgrade to Plus to continue using Codex.';
const delta = (type: string, text: string) => ({
	type: 'stream_event',
	event: { type: 'content_block_delta', index: 1, delta: { type, text, thinking: '' } },
	session_id: 's-1'
});
const begin = { type: 'stream_event', event: { type: 'message_start' }, session_id: 's-1' };
const block = (content_block: object) => ({
	type: 'stream_event',
	event: { type: 'content_block_start', index: 0, content_block }
});
const agy = (result: object) => ({ event: 'result', result });
const STREAMS: Record<string, object[][]> = {
	claude: [
		[
			{ type: 'system', subtype: 'init', session_id: 's-1', model: 'claude-sonnet-5-5' },
			begin,
			delta('thinking_delta', ''),
			delta('text_delta', '100 °C'),
			delta('text_delta', ' at sea level.'),
			{ type: 'rate_limit_event', rate_limit_info: { status: 'allowed' } },
			{
				type: 'result',
				subtype: 'success',
				is_error: false,
				result: '100 °C at sea level.',
				session_id: 's-1'
			}
		],
		[
			begin,
			block({ type: 'tool_use', id: 'toolu_0', name: 'mcp__home__lamp', input: {} }),
			begin,
			block({ type: 'text', text: '' }),
			delta('text_delta', '✓ Turned the desk lamp on.'),
			{ type: 'result', is_error: false }
		],
		[
			{
				type: 'result',
				subtype: 'error_during_execution',
				is_error: true,
				num_turns: 0,
				session_id: 'gone'
			}
		],
		[{ type: 'result', is_error: true, result: "You've hit your usage limit · resets 6pm" }],
		[
			{
				type: 'result',
				subtype: 'error_during_execution',
				is_error: true,
				session_id: 's-gone',
				errors: ['No conversation found with session ID: s-gone', 3, null]
			}
		]
	],
	codex: [
		[
			{ type: 'thread.started', thread_id: 't-1' },
			{ type: 'turn.started' },
			{ type: 'item.completed', item: { id: 'item_0', type: 'reasoning', text: 'thinking' } },
			{ type: 'item.updated', item: { id: 'item_1', type: 'agent_message', text: 'Canb' } },
			{ type: 'item.completed', item: { id: 'item_1', type: 'agent_message', text: 'Canberra.' } },
			{ type: 'item.completed', item: { type: 'agent_message', text: ' Or not. ' } },
			{ type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 3 } }
		],
		[
			{ type: 'thread.started', thread_id: 't-1' },
			{ type: 'turn.started' },
			{ type: 'error', message },
			{ type: 'turn.failed', error: { message } }
		]
	],
	antigravity: [
		[
			{ event: 'init', conversation_id: 'c-1', init: { cwd: '/tmp' } },
			{
				event: 'step_update',
				step_update: { step_index: 0, state: 'DONE', step_type: 'user_input' }
			},
			agy({ conversation_id: 'c-1', status: 'SUCCESS', response: 'Canberra. ' })
		],
		[agy({ status: 'ERROR', response: '', error: 'Individual quota reached. Please upgrade.' })],
		[agy({ status: 'ERROR', error: 'conversation "c-9" not found' })]
	]
};
const NOISE = ['mise trusted the config', '{broken', '[]', 'null', '"x"', '', '   {"type":"x"}  '];

/** One field of an event, at any depth, becomes something else or goes. */
function disturb(dice: Dice, event: Any): Any {
	const out = structuredClone(event);
	let at = out;
	for (;;) {
		const key = dice.pick(Object.keys(at));
		if (at[key] && typeof at[key] === 'object' && Object.keys(at[key]).length && dice.chance(0.8)) {
			at = at[key];
			continue;
		}
		if (dice.chance(0.3)) delete at[key];
		else at[key] = dice.pick(ODD);
		return out;
	}
}
/** What a CLI writes, cut in pieces at any byte. */
function stream(dice: Dice, provider: string): string[] {
	let events: Any[] = [...dice.pick(STREAMS[provider]!)];
	if (dice.chance(0.6)) {
		for (let n = dice.below(3); n >= 0 && events.length; n--) {
			const i = dice.below(events.length);
			if (dice.chance(0.6)) events[i] = disturb(dice, events[i]);
			else if (dice.chance(0.5)) events.splice(i, 1);
			else events = events.toSpliced(i, 0, events[dice.below(events.length)]);
		}
	}
	const lines = events.map((e) => JSON.stringify(e));
	if (dice.chance(0.4)) lines.splice(dice.below(lines.length + 1), 0, dice.pick(NOISE));
	const ending = dice.chance(0.2) ? '\r\n' : '\n';
	const all = Buffer.from(lines.join(ending) + (dice.chance(0.9) ? ending : ''));
	const pieces: string[] = [];
	for (let at = 0; at < all.length;) {
		const size = 1 + dice.below(dice.pick([4, 40, 400]));
		pieces.push(all.subarray(at, (at += size)).toString('base64'));
	}
	return pieces;
}

const KEYS = { Authorization: 'Bearer "x" \u2028 é' };
const SERVERS: Record<string, object> = {
	notion: { url: 'https://mcp.notion.com/mcp', category: 'notes', allow: ['search'] },
	github: { url: 'https://api.github.com', headers: KEYS, about: 'work "code"' },
	home: { type: 'sse', url: 'http://homeassistant.local:8123/api/mcp?x=/y', unasked: ['on'] },
	files: { command: 'npx', args: ['-y', 'fs', '/home/me/Notes', ''], env: { A: '1', B: '' } },
	notes: { command: 'notes mcp', args: ['~/x'], allow: ['read'], category: 'notes' },
	mail: { command: 'mail-mcp', args: ['--x'], allow: ['search_mail'], about: 'my mail at work' },
	off: { command: 'off', enabled: false }
};
const some = <T>(dice: Dice, all: readonly T[]): T[] => all.filter(() => dice.chance(0.4));
function settings(dice: Dice, command: string): object {
	const model = [undefined, null, '', 'gpt-6-luna', 'two words'];
	const effort = [undefined, null, 'low', 'medium', 'high', 'xhigh', 'max', 'silly'];
	const cli = () => ({ command, model: dice.pick(model), effort: dice.pick(effort) });
	return {
		providers: {
			claude: {
				command,
				model: dice.pick(['sonnet', 'opus', undefined]),
				effort: dice.pick(effort),
				tools: dice.pick([undefined, [], ['WebSearch'], ['WebFetch', 'X(a b)']]),
				ready: false
			},
			codex: cli(),
			antigravity: cli()
		},
		tools: {
			servers: Object.fromEntries(some(dice, Object.entries(SERVERS))),
			files: some(dice, ['~/todo.md', '/home/me/été notes.md']),
			sources: some(dice, [
				{ for: 'weather', in: 'Antwerp' },
				{ for: 'tasks', about: 'school', in: '~/todo.md' },
				{ for: 'email', in: 'mail' },
				{ for: 'other', about: 'recipes', in: 'https://recipes.example/all' }
			]),
			t3: dice.chance(0.5),
			desktop: dice.chance(0.5),
			music: dice.chance(0.5),
			recall: dice.chance(0.5)
		}
	};
}

const WRONG = [
	'Connection closed',
	'Request timed out',
	'Server rejected the configured Authorization header (HTTP 401).',
	'Incompatible auth server: does not support dynamic client registration',
	'ECONNREFUSED: Unable to connect.',
	'HTTP 500 ' + 'é'.repeat(300),
	'HTTP 4031',
	undefined
];
const PLACES = [
	'https://a.example/mcp',
	'https://a.example',
	'https://me@A.example:443/x',
	'http://a.example:80?x=1',
	'http://localhost:3000/mcp',
	'http://127.0.0.1:8123#x',
	'http://[::1]:99/mcp',
	'http://localhost.example/mcp',
	'https://b.example:8443'
];
const PRINTS = [
	...ERRORS.slice(0, 9),
	'npm error code E404\nnpm error 404 Not Found',
	'× No solution found: x was not found in the package registry',
	'npm error network Look at the network.\nnpm error A complete log of this run can be found in: /x.log'
];
const TOOLS = [
	{ name: 'peek', annotations: { readOnly: true } },
	{ name: 'get_and_wipe', annotations: { destructive: true } },
	{ name: 'search_pages', annotations: {} },
	{ name: 'send_page' },
	{ name: 3, annotations: ['x'] },
	{ annotations: { readOnly: 'yes' } }
];
function checked(dice: Dice, command: string) {
	const servers: Record<string, object> = {};
	const says: Record<string, object> = {};
	for (let i = 0; i < 12; i++) {
		const name = `s${i}`;
		servers[name] = dice.chance(0.5)
			? { url: dice.pick(PLACES), headers: dice.chance(0.5) ? { K: 'v' } : {} }
			: dice.chance(0.2)
				? { command: dice.pick(['not-here', 'uvx-not', './no/such']) }
				: {
						command: 'sh',
						args: ['-c', 'printf "%s" "$P" >&2; exit 1', dice.pick(['/folder', 'x'])],
						env: { P: dice.pick(PRINTS), CLAUDE_CODE_X: '1' }
					};
		if (dice.chance(0.1)) continue;
		const status = dice.pick(['connected', 'needs-auth', 'failed', 'failed', 'failed', 'odd']);
		says[name] = { name, status, error: dice.pick(WRONG), tools: some(dice, TOOLS) };
	}
	return { kind: 'servers', servers, command, says };
}

const REPLIES: [api: 'ollama' | 'openai', status: number, body: string][] = [
	['ollama', 200, '{"message":{"content":"{\\"route\\":\\"ask\\",\\"complete\\":true}"}}'],
	['ollama', 200, '{"message":{"content":"no json"}}'],
	['ollama', 200, '{"message":{}}'],
	['ollama', 404, '{"error":"model \\"x\\" not found"}'],
	['ollama', 500, '{}'],
	['ollama', 200, '{"error":""}'],
	[
		'openai',
		200,
		'{"choices":[{"message":{"content":"{\\"route\\":\\"idea\\",\\"complete\\":false}"}}]}'
	],
	['openai', 200, '{"choices":[]}'],
	['openai', 200, '{"error":""}'],
	['openai', 200, '{"error":null}'],
	['openai', 401, '{"error":{"message":"no key"}}'],
	['openai', 200, '{"error":{"message":"busy"}}'],
	['openai', 500, '{"error":{}}'],
	['openai', 500, '{}']
];
const PASTED = [
	{ type: 'http', url: 'https://mcp.notion.com/mcp' },
	{ command: 'npx', args: ['db-mcp'], env: { DB_KEY: 'made-up', X: '${Y}' } },
	{ httpUrl: 'https://git.example/mcp', headers: { Authorization: 'Bearer ${PAGES_KEY}' } },
	{ type: 'ws', url: 'wss://x.example/mcp' },
	{ type: 'sdk' },
	{ command: 'docker', args: ['run', '-e', 'KEY', 'x/y'] }
];

function inputs(root: string, turns: number, seed: number, web: string): Any[] {
	const dice = new Dice(seed);
	const all: Any[] = [];
	const place = (name: string) => {
		const dir = path.join(root, 'clis', String(all.length));
		fs.mkdirSync(dir, { recursive: true });
		const command = path.join(dir, name);
		const code = fs.readFileSync(path.join(import.meta.dirname, 'stand-in.cjs'), 'utf8');
		fs.writeFileSync(command, `#!${process.execPath}\n${code}`, { mode: 0o755 });
		return command;
	};
	const add = (one: Any, command: string) => {
		fs.writeFileSync(path.join(path.dirname(command), 'case.json'), JSON.stringify(one));
		all.push(one);
	};
	for (let i = 0; i < turns; i++) {
		const provider = dice.pick(['claude', 'codex', 'antigravity']);
		const command = place(dice.pick(['cli', 'a=b c']));
		const request = {
			prompt: dice.pick(SAID),
			instructions: dice.pick(['Be brief.', ' "x"\n\n']),
			resume: dice.pick([null, null, 's-old', '']),
			cwd: root
		};
		const ends = { err: dice.pick(ERRORS), code: dice.pick([0, 0, 1, 3, 'SIGKILL']) };
		const pieces = stream(dice, provider);
		const config = settings(dice, dice.chance(0.02) ? 'not-here' : command);
		add({ kind: 'turn', provider, config, request, pieces, ...ends }, command);
	}
	const lists = [
		'mise x\n' +
			'{"models":[{"slug":"a","display_name":"A","description":"B.","visibility":"list","supported_reasoning_levels":[{"effort":"max"},{"effort":"low"}]}]}\n',
		'Fetching...\ngemini-4-neon-high\tGemini Neon (High)\ngemini-4-neon-low\tGemini Neon (Low)\n'
	];
	for (const provider of ['claude', 'codex', 'antigravity']) {
		for (const says of lists) {
			for (const [err, code] of [
				['', 0],
				[ERRORS[6], 1],
				['', 2]
			] as const) {
				const command = place('cli');
				const pieces = [Buffer.from(says).toString('base64')];
				const config = settings(dice, command);
				if (provider === 'codex' && says === lists[1] && !code) continue;
				add({ kind: 'models', provider, config, pieces, err, code }, command);
			}
		}
	}
	for (let i = 0; i < 300; i++) all.push({ kind: 'mcp', config: settings(dice, 'x') });
	for (let i = 0; i < 12; i++) {
		const command = place('cli');
		add(checked(dice, command), command);
	}
	for (const how of ['signs', 'noapps', 'fails']) {
		const command = place("it's claude");
		add({ kind: 'sign', name: how, url: dice.pick(PLACES), command, how }, command);
	}
	for (let i = 0; i < 60; i++) {
		const home = path.join(root, 'homes', String(i));
		const servers = () =>
			dice.chance(0.1)
				? dice.pick(ODD)
				: Object.fromEntries(some(dice, PASTED).map((s, n) => [`s${n}`, s]));
		for (const file of [
			'.claude.json',
			'.config/Claude/claude_desktop_config.json',
			'.gemini/settings.json',
			'.gemini/config/mcp_config.json'
		]) {
			if (dice.chance(0.3)) continue;
			const projects = {
				[paths.workspace]: { mcpServers: servers() },
				'/a': { mcpServers: servers() },
				'/b': 3
			};
			const text = JSON.stringify({ theme: 'x', mcpServers: servers(), projects });
			fs.mkdirSync(path.dirname(path.join(home, file)), { recursive: true });
			fs.writeFileSync(path.join(home, file), dice.chance(0.1) ? text.slice(0, -4) : text);
		}
		all.push({ kind: 'apps', home });
	}
	for (const [i, [api]] of REPLIES.entries()) {
		for (const end of ['', '//']) {
			const gate = { api, url: `${web}/${i}${end}`, model: 'qwen3:4b', keepAlive: '5m' };
			const names = dice.pick([['Sail'], ['Sail', 'Jarvis "x"']]);
			const text = dice.pick(SAID.slice(0, 4));
			all.push({ kind: 'gate', gate, names, dutch: dice.chance(0.5), text });
		}
	}
	all.push({
		kind: 'gate',
		gate: { api: 'ollama', url: web, model: null, keepAlive: '' },
		names: [],
		dutch: false,
		text: ''
	});
	return all;
}

// ---- both together ----

const AT_ONCE = 12;
async function side(from: string, to: string) {
	const all: Any[] = JSON.parse(fs.readFileSync(from, 'utf8'));
	const out: unknown[] = [];
	let next = 0;
	const work = async () => {
		for (let i = next++; i < all.length; i = next++)
			out[i] = (await ANSWERS[all[i].kind]!(all[i])) ?? null;
	};
	await Promise.all(Array.from({ length: AT_ONCE }, work));
	fs.writeFileSync(to, JSON.stringify(out));
	process.exit(0);
}

async function compare(turns: number, seed: number, show: number) {
	const root = fs.mkdtempSync(path.join(tmpdir(), 'sail-providers-'));
	const run = promisify(execFile);
	const fret = path.join(import.meta.dirname, '../fret.sh');
	const asked: string[] = [];
	const web = createServer((req, res) => {
		const parts: Buffer[] = [];
		req
			.on('data', (d: Buffer) => parts.push(d))
			.on('end', () => {
				asked.push(
					`${req.method} ${req.url} ${req.headers['content-type']} ${Buffer.concat(parts)}`
				);
				const [, status, body] = REPLIES[Number(req.url!.split('/')[1])]!;
				res.writeHead(status).end(body);
			});
	});
	await new Promise<void>((done) => web.listen(0, '127.0.0.1', done));
	// What a Claude Code session and Electron around Sail leave behind, and names that no shell lets through.
	const env: Record<string, string> = {
		PATH: process.env.PATH!,
		HOME: path.join(root, 'home'),
		XDG_DATA_HOME: path.join(root, 'data'),
		XDG_CONFIG_HOME: path.join(root, 'config'),
		XDG_RUNTIME_DIR: path.join(root, 'run'),
		LULL_SAIL_SOCKET: path.join(root, 'run/daemon.sock'),
		CLAUDECODE: '1',
		CLAUDE_CODE_ENTRYPOINT: 'sdk',
		CLAUDE_CODE_: '',
		CLAUDE_PID: '1',
		CLAUDE_CONFIG_DIR: '',
		CLAUDECODE2: 'stays',
		ELECTRON_RUN_AS_NODE: '',
		ELECTRON_NO_ATTACH_CONSOLE: '1',
		ELECTRON_OZONE: 'stays',
		'npm_config_//registry/:_authToken': 'a=b\nc',
		PWD: '/somewhere/else',
		SHLVL: '7',
		_: '/usr/bin/x',
		EMPTY: '',
		MCP_TIMEOUT: '1'
	};
	Object.assign(process.env, { XDG_DATA_HOME: env.XDG_DATA_HOME });
	const all = inputs(root, turns, seed, `http://127.0.0.1:${(web.address() as AddressInfo).port}`);
	const from = path.join(root, 'in.json');
	fs.writeFileSync(from, JSON.stringify(all));
	const program = path.join(root, 'providers');
	await run(fret, ['build', path.join(import.meta.dirname, 'providers.fret'), '-o', program]);
	const engine = (file: string) => path.join(import.meta.dirname, '../../src', file);
	const starts = [
		process.execPath,
		engine('cli.ts'),
		'mcp',
		'--',
		process.execPath,
		engine('mcp-run.ts')
	];
	const one = async (name: string, command: string, args: string[]) => {
		const to = path.join(root, `${name}.json`);
		await run(command, [...args, from, to, ...starts], { env, maxBuffer: 1e8 });
		const answers: unknown[] = JSON.parse(fs.readFileSync(to, 'utf8'));
		const seen = all.map((_, i) => {
			const file = path.join(root, 'clis', String(i), 'seen');
			if (!fs.existsSync(file)) return null;
			const lines = fs.readFileSync(file, 'utf8').replace(/check-[\w-]+\.json/g, 'check.json');
			fs.rmSync(file);
			return lines
				.trim()
				.split('\n')
				.map((l) => JSON.parse(l));
		});
		return { answers, seen, asked: asked.splice(0).sort() };
	};
	const ts = await one('ts', process.execPath, [import.meta.filename, '--side']);
	const theirs = await one('fret', program, []);
	web.close();
	let wrong = 0;
	const counts: Record<string, [all: number, differ: number, started: number]> = {};
	for (const [i, input] of all.entries()) {
		const count = (counts[input.kind] ??= [0, 0, 0]);
		count[0]++;
		count[2] += ts.seen[i]?.length ?? 0;
		for (const [what, a, b] of [
			['answer', ts.answers[i], theirs.answers[i]],
			['start', ts.seen[i], theirs.seen[i]]
		] as const) {
			const found = differences(a, b);
			if (!found.length) continue;
			count[1]++;
			if (++wrong > show) continue;
			console.log(
				`${input.kind} ${i} ${input.provider ?? ''}: another ${what} (TypeScript | Fret)`
			);
			for (const d of found.slice(0, 5)) console.log(`  ${d.slice(0, 600)}`);
		}
	}
	for (const [kind, [n, differ, started]] of Object.entries(counts)) {
		console.log(`${kind}: ${n} inputs, ${started} programs started, ${differ} differences`);
	}
	const asks = ts.asked.filter((a, i) => a !== theirs.asked[i]).length;
	console.log(`asked of the local model: ${ts.asked.length} requests, ${asks} differences`);
	if (ts.asked.length !== theirs.asked.length) wrong++;
	if (asks && show) console.log(ts.asked.find((a, i) => a !== theirs.asked[i])?.slice(0, 600));
	fs.rmSync(root, { recursive: true, force: true });
	process.exitCode = wrong + asks ? 1 : 0;
}
if (process.argv[2] === '--side') await side(process.argv[3]!, process.argv[4]!);
else {
	const { values } = parseArgs({
		options: {
			turns: { type: 'string', default: '300' },
			seed: { type: 'string', default: '0' },
			show: { type: 'string', default: '5' }
		}
	});
	await compare(Number(values.turns), Number(values.seed), Number(values.show));
}
