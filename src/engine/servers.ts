import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	launchOf,
	type McpServer,
	type ServerLaunch,
	type WebServer
} from '../core/servers/server.ts';
import { hasFolder } from '../core/servers/folder.ts';
import { readsByName, type ServerCheck, type ServerTool } from '../core/servers/check.ts';
import { paths } from './paths.ts';
import { childEnv, jsonLines, onPath, spawnTracked } from './proc.ts';
import { lastError, obj, str } from './providers/provider.ts';

// The MCP servers the user adds. Claude Code starts them, tells what they offer and signs the
// user in, so what Sail shows is what Claude can use, and Sail never sees a token.

/** Long, because npx and uvx download a server the first time. */
const CHECK_MS = 90_000;
const POLL_MS = 300;
const SIGN_IN_MS = 5 * 60_000;
/** How long a server that closed the connection gets to say why. */
const REASON_MS = 10_000;

/** npx and uvx know no package with the name in the command. */
const NO_PACKAGE = /npm error code E404|not found in the package registry/;
/** The last line npm prints, which says nothing about what went wrong. */
const NPM_LOG = /^npm error A complete log.*$/m;
/** A service such as GitHub lets no app sign in that it does not know, and wants a key instead. */
const UNKNOWN_APP = /dynamic client registration/i;
const WANTS_KEY = /\b40[13]\b|authorization header/i;

const COMES_WITH: Record<string, string> = {
	npx: 'Node.js',
	node: 'Node.js',
	uvx: 'uv',
	uv: 'uv',
	docker: 'Docker'
};

function claudeBinary(command: string): string {
	const binary = onPath(command);
	if (!binary) throw new Error('Tools need Claude Code, which is not installed.');
	return binary;
}

const MCP_RUN = fileURLToPath(new URL('../mcp-run.ts', import.meta.url));

/**
 * Claude Code keeps a sign-in by a server's name and address, as text. With /./ in it, the address
 * reaches the same place, and Sail's sign-in stays apart from one the user's own Claude Code has.
 */
const ownAddress = (url: string) => url.replace(/^(https?:\/\/[^/?#]+)\/?/, '$1/./');

/**
 * What Claude Code gets to reach a server. One the user gave a folder starts through mcp-run.ts,
 * which keeps it to that folder.
 */
export function startOf(server: McpServer): ServerLaunch {
	const launch = launchOf(server);
	if ('url' in launch) return { ...launch, url: ownAddress(launch.url) };
	if (!hasFolder(launch)) return launch;
	const { command, args, env } = launch;
	return { command: process.execPath, args: [MCP_RUN, command, ...args], env };
}

/** Starts the servers in a Claude Code of their own, which is asked nothing, and ends it again. */
export async function checkServers(
	servers: Record<string, McpServer>,
	command: string
): Promise<Record<string, ServerCheck>> {
	const checks: Record<string, ServerCheck> = {};
	const start: [string, McpServer][] = [];
	for (const [name, server] of Object.entries(servers)) {
		if ('url' in server || onPath(server.command)) start.push([name, server]);
		else checks[name] = { state: 'failed', reason: missing(server.command) };
	}
	if (!start.length) return checks;
	const found = await claudeStatus(claudeBinary(command), start);
	await Promise.all(
		start.map(async ([name, server]) => {
			checks[name] = await toCheck(server, found.get(name));
		})
	);
	return checks;
}

function missing(command: string): string {
	const from = COMES_WITH[command];
	return `There is no "${command}" on this computer.${from ? ` It comes with ${from}.` : ''}`;
}

type Found = Record<string, unknown>;

async function claudeStatus(
	binary: string,
	servers: [string, McpServer][]
): Promise<Map<string, Found>> {
	const dir = path.dirname(paths.socket);
	fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	const file = path.join(dir, `check-${crypto.randomUUID()}.json`);
	const mcpServers = Object.fromEntries(servers.map(([name, s]) => [name, startOf(s)]));
	// The keys of a server are in it, so only the user can read it, and it is gone after the check.
	fs.writeFileSync(file, JSON.stringify({ mcpServers }), { mode: 0o600 });
	fs.mkdirSync(paths.workspace, { recursive: true, mode: 0o700 });
	const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json'];
	args.push('--verbose', '--restricted', '--strict-mcp-config', '--tools', '');
	const proc = spawnTracked(binary, [...args, '--mcp-config', file], {
		cwd: paths.workspace,
		env: childEnv({ MCP_TIMEOUT: String(CHECK_MS) }),
		stdio: ['pipe', 'pipe', 'pipe']
	});
	const stdin = proc.child.stdin!;
	stdin.on('error', () => {});
	const ask = (subtype: string) =>
		stdin.write(
			JSON.stringify({ type: 'control_request', request_id: subtype, request: { subtype } }) + '\n'
		);
	const found = new Map<string, Found>();
	let timers: NodeJS.Timeout[] = [];
	try {
		await new Promise<void>((resolve, reject) => {
			jsonLines(proc.child, (o) => {
				if (o.type !== 'control_response') return;
				const response = obj(o.response);
				if (response?.subtype === 'error') {
					reject(new Error('This Claude Code is too old to check tools. Update it.'));
				}
				const list = obj(response?.response)?.mcpServers;
				if (!Array.isArray(list)) return;
				for (const s of list as Found[]) found.set(String(s.name), s);
				if (list.every((s) => s.status !== 'pending')) resolve();
			});
			void proc.exited.then((exit) =>
				reject(new Error(`Claude Code stopped: ${lastError(exit.stderr) || 'no reason given'}`))
			);
			ask('initialize');
			ask('mcp_status');
			timers = [setInterval(() => ask('mcp_status'), POLL_MS), setTimeout(resolve, CHECK_MS)];
		});
	} finally {
		for (const timer of timers) clearTimeout(timer);
		proc.kill();
		fs.rmSync(file, { force: true });
	}
	return found;
}

async function toCheck(server: McpServer, found: Found | undefined): Promise<ServerCheck> {
	if (found?.status === 'connected') {
		const tools = Array.isArray(found.tools) ? found.tools : [];
		return { state: 'ready', tools: tools.map(toTool) };
	}
	if (found?.status === 'needs-auth') {
		return 'url' in server && !canSignIn(server.url) ? { state: 'wantsKey' } : { state: 'signIn' };
	}
	const error = str(found?.error) ?? '';
	if ('url' in server) return webCheck(server, error);
	if (!found || found.status === 'pending' || /timed out/i.test(error)) {
		return { state: 'failed', reason: 'It started, but does not answer.' };
	}
	const printed = await lastWords(server);
	if (NO_PACKAGE.test(printed)) {
		return { state: 'failed', reason: 'There is no package with this name. Look for a typo.' };
	}
	const why = lastError(printed.replace(NPM_LOG, '')).slice(0, 300);
	return { state: 'failed', reason: `It stopped right away${why ? `: ${why}` : '.'}` };
}

/** Claude Code signs in over https only, or on this computer itself. */
function canSignIn(url: string): boolean {
	const { protocol, hostname } = new URL(url);
	return protocol === 'https:' || /^(localhost|127\.[\d.]+|\[::1\])$/.test(hostname);
}

function toTool(tool: Found): ServerTool {
	const name = str(tool.name) ?? '';
	const says = obj(tool.annotations) ?? {};
	const reads = Object.keys(says).length ? says.readOnly === true : readsByName(name);
	return { name, reads };
}

function webCheck(server: WebServer, error: string): ServerCheck {
	const failed = (reason: string): ServerCheck => ({ state: 'failed', reason });
	if (WANTS_KEY.test(error) || UNKNOWN_APP.test(error)) {
		const hasKey = Object.keys(server.headers).length > 0;
		return hasKey ? failed('It did not accept the key.') : { state: 'wantsKey' };
	}
	const host = URL.parse(server.url)?.host ?? server.url;
	if (!error || /timed out|connect|ENOTFOUND|resolve/i.test(error)) {
		return failed(`Nothing answers at ${host}.`);
	}
	return failed(`${host} answered with an error: ${error.slice(0, 200)}`);
}

/** Claude Code does not pass on what a server printed before it stopped, so Sail starts it once more. */
async function lastWords(server: Exclude<McpServer, WebServer>): Promise<string> {
	const proc = spawnTracked(server.command, server.args, {
		cwd: paths.workspace,
		env: childEnv(server.env),
		stdio: ['pipe', 'ignore', 'pipe']
	});
	const timer = setTimeout(proc.kill, REASON_MS);
	const { stderr } = await proc.exited;
	clearTimeout(timer);
	return stderr;
}

const quote = (word: string) => `'${word.replaceAll("'", "'\\''")}'`;

let signingIn: { name: string; stop(): void } | null = null;

/**
 * Signs in to a server in the browser. Claude Code keeps the token by the server's name and
 * address, and only for a server in its own settings, so Sail adds it there for its own folder.
 */
export async function signIn(name: string, server: WebServer, command: string): Promise<void> {
	const claude = claudeBinary(command);
	await signOut(name, command);
	await claudeMcp(claude, [
		'add',
		'--scope',
		'local',
		'-t',
		server.type,
		name,
		ownAddress(server.url)
	]);
	// `claude mcp login` wants a terminal, which `script` gives it.
	const login = [claude, 'mcp', 'login', name].map(quote).join(' ');
	const proc = spawnTracked('script', ['-qec', login, '/dev/null'], {
		cwd: paths.workspace,
		env: childEnv(),
		stdio: ['pipe', 'pipe', 'pipe']
	});
	proc.child.stdin!.on('error', () => {});
	let printed = '';
	proc.child.stdout!.on('data', (d: Buffer) => (printed = (printed + d.toString()).slice(-4096)));
	let stopped = false;
	const stop = () => {
		stopped = true;
		// Ctrl+C, which ends the login at once. `script` itself waits for it.
		proc.child.stdin!.write('\x03');
		setTimeout(proc.kill, 500).unref();
	};
	const mine = { name, stop };
	signingIn = mine;
	const timer = setTimeout(stop, SIGN_IN_MS);
	const { code } = await proc.exited;
	clearTimeout(timer);
	if (signingIn === mine) signingIn = null;
	if (UNKNOWN_APP.test(printed)) {
		throw new Error('It does not let Sail sign in. Use a key instead.');
	}
	if (stopped || code !== 0) throw new Error('The sign-in did not finish. Try it again.');
}

/** Forgets the sign-in to a server, and stops one that is under way. */
export async function signOut(name: string, command: string): Promise<void> {
	if (signingIn?.name === name) signingIn.stop();
	const binary = onPath(command);
	if (binary) await claudeMcp(binary, ['remove', '--scope', 'local', name]).catch(() => {});
}

async function claudeMcp(binary: string, args: string[]): Promise<void> {
	fs.mkdirSync(paths.workspace, { recursive: true, mode: 0o700 });
	const proc = spawnTracked(binary, ['mcp', ...args], {
		cwd: paths.workspace,
		env: childEnv(),
		stdio: ['ignore', 'ignore', 'pipe']
	});
	const { code, stderr } = await proc.exited;
	if (code !== 0) throw new Error(lastError(stderr) || 'Claude Code could not add the tool.');
}
