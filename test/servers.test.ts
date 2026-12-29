import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseConfig } from '../src/core/config.ts';
import { firstRules, readsByName } from '../src/core/servers/check.ts';
import { KNOWN_SERVERS } from '../src/core/servers/known.ts';
import { readConfig, writeConfig } from '../src/engine/config-file.ts';

// A stand-in for Claude Code 2.1.357. It answers `mcp_status` as that one does for each kind of
// server, and keeps the servers it was told to add, with the sign-in, in a file.
const CLI = `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
const dir = process.env.STAND_IN;
fs.appendFileSync(dir + '/log', args.slice(0, 3).join(' ') + '\\n');
const signed = dir + '/signed-in';
// The address each name was added with. Claude Code keeps a sign-in by both.
const added = dir + '/added-';
if (args[0] === 'mcp') {
	if (args[1] === 'add') fs.writeFileSync(added + args[6], args[7]);
	if (args[1] === 'login') {
		if (!process.stdin.isTTY) process.exit(1);
		if (args[2] === 'never') return setInterval(() => {}, 1000);
		if (args[2] === 'noapps') {
			console.log('SDK auth failed: Incompatible auth server: does not support dynamic client registration');
			process.exit(1);
		}
		fs.writeFileSync(signed, fs.readFileSync(added + args[2]));
	}
	if (args[1] === 'remove' && fs.existsSync(added + args[4])) {
		const address = fs.readFileSync(added + args[4], 'utf8');
		if (fs.existsSync(signed) && fs.readFileSync(signed, 'utf8') === address) fs.rmSync(signed);
		fs.rmSync(added + args[4]);
	}
	process.exit(0);
}
const file = args[args.indexOf('--mcp-config') + 1];
fs.appendFileSync(dir + '/log', 'mode ' + (fs.statSync(file).mode & 0o777).toString(8) + '\\n');
const { mcpServers } = JSON.parse(fs.readFileSync(file, 'utf8'));
let asked = 0;
const status = (name) => {
	const failed = (error) => ({ name, status: 'failed', error });
	if (name === 'slow' && asked < 3) return { name, status: 'pending' };
	if (['dies', 'typo', 'npm'].includes(name)) return failed('Connection closed');
	if (name === 'badkey') return failed('Server rejected the configured Authorization header (HTTP 401).');
	if (name === 'nokey') return failed('Dynamic Client Registration rejected (HTTP 401): ');
	if (name === 'noapps') return failed('Incompatible auth server: does not support dynamic client registration');
	if (name === 'nohost') return failed('ECONNREFUSED: Unable to connect.');
	const isSigned = () => fs.existsSync(signed) && fs.readFileSync(signed, 'utf8') === mcpServers[name].url;
	if (name === 'lan' || (name === 'pages' && !isSigned())) return { name, status: 'needs-auth' };
	const tools = [
		{ name: 'peek', annotations: { readOnly: true } },
		{ name: 'get_and_wipe', annotations: { destructive: true } },
		{ name: 'search_pages', annotations: {} },
		{ name: 'send_page', annotations: {} }
	];
	return { name, status: 'connected', tools };
};
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
	const { request_id, request } = JSON.parse(line);
	const response = request.subtype === 'mcp_status' ? { mcpServers: Object.keys(mcpServers).map(status) } : {};
	asked++;
	console.log(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id, response } }));
});
`;

let dir: string;
let claude: string;
let servers: typeof import('../src/engine/servers.ts');
const log = () => fs.readFileSync(path.join(dir, 'log'), 'utf8');
const parsed = (list: Record<string, object>) =>
	parseConfig({ tools: { servers: list } }).config.tools.servers;
const web = (name: string, headers = {}) => {
	const server = parsed({ [name]: { url: `https://${name}.example/mcp`, headers } })[name]!;
	if (!('url' in server)) throw new Error('not on the web');
	return server;
};

const printing = (...lines: string[]) => ({
	command: 'sh',
	args: ['-c', 'printf "%s\\n" "$@" >&2; exit 1', 'sh', ...lines]
});

beforeEach(async () => {
	dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lull-servers-'));
	claude = path.join(dir, 'claude');
	fs.writeFileSync(claude, CLI, { mode: 0o755 });
	vi.stubEnv('STAND_IN', dir);
	vi.stubEnv('LULL_SAIL_SOCKET', path.join(dir, 'run/daemon.sock'));
	vi.stubEnv('XDG_DATA_HOME', path.join(dir, 'data'));
	vi.resetModules();
	servers = await import('../src/engine/servers.ts');
});
afterEach(() => {
	vi.unstubAllEnvs();
	fs.rmSync(dir, { recursive: true, force: true });
});

describe('checking a tool server', () => {
	it('tells what it offers, and which tools only look', async () => {
		const { slow } = await servers.checkServers(parsed({ slow: { command: 'sh' } }), claude);
		expect(slow).toEqual({
			state: 'ready',
			tools: [
				{ name: 'peek', reads: true },
				{ name: 'get_and_wipe', reads: false },
				{ name: 'search_pages', reads: true },
				{ name: 'send_page', reads: false }
			]
		});
	});

	it('says in plain words what is wrong', async () => {
		const checks = await servers.checkServers(
			{
				...parsed({
					gone: { command: 'not-a-command-here' },
					dies: { command: 'sh', args: ['-c', 'echo "Error: API_KEY is not set" >&2; exit 1'] },
					typo: printing('npm error code E404', 'npm error 404 Not Found - GET https://x'),
					npm: printing(
						'npm error network This is a problem related to network connectivity.',
						'npm error A complete log of this run can be found in: /x.log'
					)
				}),
				badkey: web('badkey', { Authorization: 'Bearer x' }),
				nohost: web('nohost'),
				nokey: web('nokey'),
				noapps: web('noapps')
			},
			claude
		);
		const reason = (name: string) => {
			const check = checks[name];
			return check?.state === 'failed' ? check.reason : check;
		};
		expect(reason('gone')).toBe('There is no "not-a-command-here" on this computer.');
		expect(reason('dies')).toBe('It stopped right away: API_KEY is not set');
		expect(reason('typo')).toBe('There is no package with this name. Look for a typo.');
		expect(reason('npm')).toMatch(/related to network connectivity\.$/);
		expect(reason('badkey')).toBe('It did not accept the key.');
		expect(checks.nokey).toEqual({ state: 'wantsKey' });
		expect(checks.noapps).toEqual({ state: 'wantsKey' });
		expect(reason('nohost')).toBe('Nothing answers at nohost.example.');
	});

	it('keeps the keys in a file only the user can read, and only during the check', async () => {
		await servers.checkServers({ badkey: web('badkey', { Authorization: 'Bearer x' }) }, claude);
		expect(log()).toContain('mode 600');
		expect(fs.readdirSync(path.join(dir, 'run'))).toEqual([]);
	});
});

describe('signing in to a tool server', () => {
	const state = async () =>
		(await servers.checkServers({ pages: web('pages') }, claude)).pages?.state;

	it('goes through Claude Code, and is forgotten on request', async () => {
		expect(await state()).toBe('signIn');
		await servers.signIn('pages', web('pages'), claude);
		expect(await state()).toBe('ready');
		await servers.signOut('pages', claude);
		expect(await state()).toBe('signIn');
	});

	it('leaves the sign-in of the same server in the own Claude Code of the user alone', async () => {
		const own = path.join(dir, 'signed-in');
		fs.writeFileSync(own, web('pages').url);
		expect(await state()).toBe('signIn');
		await servers.signOut('pages', claude);
		expect(fs.readFileSync(own, 'utf8')).toBe(web('pages').url);
	});

	it('is not offered over plain http, where Claude Code refuses to sign in', async () => {
		const { lan } = parsed({ lan: { url: 'http://homeassistant.local:8123/api/mcp' } });
		const local = parsed({ pages: { url: 'http://127.0.0.1:8123/mcp' } }).pages!;
		const checks = await servers.checkServers({ lan: lan!, pages: local }, claude);
		expect(checks).toEqual({ lan: { state: 'wantsKey' }, pages: { state: 'signIn' } });
	});

	it('says so when the service only takes a key', async () => {
		const signingIn = servers.signIn('noapps', web('noapps'), claude);
		await expect(signingIn).rejects.toThrow('Use a key instead');
	});

	it('can be stopped while the browser is open', async () => {
		const signingIn = servers.signIn('never', web('never'), claude);
		const failed = expect(signingIn).rejects.toThrow('did not finish');
		await vi.waitFor(() => expect(log()).toContain('mcp login never'), 5000);
		await servers.signOut('never', claude);
		await failed;
	});
});

describe('which tools only look things up', () => {
	it('is guessed from the name, and a tool that may change something never counts', () => {
		const looks = [
			'list_events',
			'getUser',
			'search',
			'read_file',
			'HassGetState',
			'show-tabs',
			'ask_question'
		];
		const changes = [
			'create_event',
			'search_and_replace',
			'get_or_create_user',
			'query',
			'execute_sql',
			'HassTurnOn',
			'mark_as_read'
		];
		for (const name of looks) expect(readsByName(name), name).toBe(true);
		for (const name of changes) expect(readsByName(name), name).toBe(false);
	});
});

describe('what a new tool may do', () => {
	it('is looking things up, and everything else asks first', () => {
		const tools = [
			{ name: 'search_mail', reads: true },
			{ name: 'send_mail', reads: false }
		];
		const rules = { enabled: true, allow: ['search_mail'], unasked: [], about: '' };
		expect(firstRules('work', tools)).toEqual({ ...rules, category: 'email' });
		expect(firstRules('work', tools, 'notes')).toEqual({ ...rules, category: 'notes' });
	});
});

describe('the known tools', () => {
	it('are all servers the config takes, each with a name and an address of its own', () => {
		const list = Object.fromEntries(KNOWN_SERVERS.map((s) => [s.name, s.launch]));
		const { config, problems } = parseConfig({ tools: { servers: list } });
		expect(problems).toEqual([]);
		expect(Object.keys(config.tools.servers)).toHaveLength(KNOWN_SERVERS.length);
	});
});

describe('changing the servers in the config file', () => {
	it('replaces one as a whole, removes one with null and leaves the rest', () => {
		const file = path.join(dir, 'config.json');
		const set = (list: Record<string, object | null>) =>
			writeConfig({ tools: { servers: list } }, file);
		set({ notes: { command: 'x', env: { KEY: 'old' } }, mail: { command: 'y' } });
		set({ notes: { url: 'https://notes.example/mcp' } });
		expect(readConfig(file).raw).toEqual({
			tools: {
				servers: { notes: { url: 'https://notes.example/mcp' }, mail: { command: 'y' } }
			}
		});
		set({ notes: null, never: null });
		expect(Object.keys(readConfig(file).config.tools.servers)).toEqual(['mail']);
	});
});
