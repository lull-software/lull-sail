import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import {
	MAX_LINE,
	type Method,
	type Request,
	type Response,
	type ServerEvent
} from '../core/protocol.ts';
import { parseConfig } from '../core/config.ts';
import { STEERING, type Steering } from '../core/machine/state.ts';
import { SERVER_NAME, type McpServer } from '../core/servers/server.ts';
import { ROUTES, type RouteId } from '../core/types.ts';
import type { Daemon } from './daemon.ts';
import { APP } from './paths.ts';

/** A client that stops reading gets dropped once this much is waiting for it. */
const MAX_BACKLOG = 4 * 1024 * 1024;
const MAX_SAY = 8000;

class BadRequest extends Error {
	readonly code: string;
	constructor(code: string, message: string) {
		super(message);
		this.code = code;
	}
}

/** True when something answers on the socket: another daemon is running. */
function socketAlive(socketPath: string): Promise<boolean> {
	return new Promise((resolve) => {
		const c = net.connect(socketPath);
		c.once('connect', () => {
			c.destroy();
			resolve(true);
		});
		c.once('error', () => resolve(false));
	});
}

export async function serve(daemon: Daemon, socketPath: string, log: (line: string) => void) {
	if (Buffer.byteLength(socketPath) > 107) {
		throw new Error(
			`The socket path is too long for a Unix socket (over 107 bytes): ${socketPath}`
		);
	}
	const dir = path.dirname(socketPath);
	const created = fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	if (created || path.basename(dir).startsWith(APP)) fs.chmodSync(dir, 0o700);
	if (fs.existsSync(socketPath)) {
		if (await socketAlive(socketPath)) {
			throw new Error(`Lull Sail is already running (${socketPath}).`);
		}
		fs.rmSync(socketPath, { force: true });
	}

	const server = net.createServer((conn) => {
		let buffer = '';
		let unsubscribe: (() => void) | null = null;
		const send = (message: Response | ServerEvent) => {
			if (conn.destroyed) return;
			if (conn.writableLength > MAX_BACKLOG) return void conn.destroy();
			conn.write(JSON.stringify(message) + '\n');
		};
		conn.setEncoding('utf8');
		conn.on('data', (chunk: string) => {
			buffer += chunk;
			if (buffer.length > MAX_LINE && !buffer.includes('\n')) {
				send({ id: null, error: { code: 'too_long', message: 'Line too long.' } });
				return void conn.destroy();
			}
			let nl: number;
			while ((nl = buffer.indexOf('\n')) !== -1) {
				const line = buffer.slice(0, nl).trim();
				buffer = buffer.slice(nl + 1);
				if (line) void handle(line);
			}
		});
		conn.on('close', () => unsubscribe?.());
		conn.on('error', () => {});

		async function handle(line: string) {
			let request: Request;
			try {
				request = JSON.parse(line) as Request;
				if (!request || typeof request !== 'object' || typeof request.method !== 'string') throw 0;
			} catch {
				return send({
					id: null,
					error: { code: 'bad_request', message: 'Expected a JSON request.' }
				});
			}
			const id = typeof request.id === 'number' || typeof request.id === 'string' ? request.id : 0;
			try {
				const result = await call(request.method, request.params);
				send({ id, result });
				if (request.method === 'subscribe' && !unsubscribe) unsubscribe = daemon.subscribe(send);
			} catch (e) {
				const code = e instanceof BadRequest ? e.code : 'failed';
				send({ id, error: { code, message: (e as Error).message } });
			}
		}
	});

	const started = (turnId: string | null) => {
		if (!turnId) throw new BadRequest('busy', 'Sail is still answering. Cancel it first.');
		return { turnId };
	};

	/** MCP servers from a client, checked as the config file is. */
	const servers = (value: unknown): Record<string, McpServer> => {
		const { config, problems } = parseConfig({ tools: { servers: value } });
		if (problems.length) throw new BadRequest('bad_request', problems.join('; '));
		return config.tools.servers;
	};

	async function call(method: Method, params: unknown): Promise<unknown> {
		const p = (params && typeof params === 'object' ? params : {}) as Record<string, unknown>;
		switch (method) {
			case 'status':
			case 'subscribe':
				return daemon.status();
			case 'mute':
			case 'unmute':
			case 'toggle':
			case 'cancel':
				return daemon.dispatch(method);
			case 'say': {
				const text = typeof p.text === 'string' ? p.text.trim() : '';
				const route = (p.route ?? 'ask') as RouteId;
				if (!text || text.length > MAX_SAY) {
					throw new BadRequest('bad_request', `text must be 1 to ${MAX_SAY} characters.`);
				}
				if (!ROUTES.includes(route))
					throw new BadRequest('bad_request', 'route must be ask or idea.');
				return started(daemon.say(text, route, p.aloud === true));
			}
			case 'welcome':
				if (!daemon.config().config.welcome.items.length) {
					throw new BadRequest('bad_request', 'Tell Sail first what your welcome should hold.');
				}
				return started(daemon.welcome());
			case 'runRoutine': {
				const name = typeof p.name === 'string' ? p.name : '';
				if (!Object.hasOwn(daemon.config().config.routines, name)) {
					throw new BadRequest('bad_request', 'You have no command with that name.');
				}
				const status = daemon.runRoutine(name);
				if (!status) {
					throw new BadRequest('busy', 'Sail is still busy with a request. Cancel it first.');
				}
				return status;
			}
			case 'steerRoutine':
				if (!STEERING.includes(p.do as Steering)) {
					throw new BadRequest('bad_request', `do must be one of ${STEERING.join(', ')}.`);
				}
				return daemon.steerRoutine(p.do as Steering);
			case 'history': {
				const limit = typeof p.limit === 'number' && p.limit > 0 ? Math.min(p.limit, 1000) : 50;
				return daemon.history(limit);
			}
			case 'clearHistory':
				daemon.clearHistory();
				return null;
			case 'config':
				return daemon.config();
			case 'configure': {
				const patch = p.patch;
				if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
					throw new BadRequest('bad_request', 'patch must be an object.');
				}
				try {
					return await daemon.configure(patch as Record<string, unknown>);
				} catch (e) {
					throw new BadRequest('invalid_config', (e as Error).message);
				}
			}
			case 'reload':
				return daemon.reload();
			case 'ask': {
				const title = typeof p.title === 'string' ? p.title.trim() : '';
				const detail = typeof p.detail === 'string' ? p.detail.trim() : '';
				if (!title || title.length > 300 || detail.length > 4000) {
					throw new BadRequest(
						'bad_request',
						'title must be 1 to 300 characters, detail at most 4000.'
					);
				}
				const tool = typeof p.tool === 'string' && p.tool.length <= 200 ? p.tool : undefined;
				const choices = p.choices as string[] | undefined;
				if (
					choices !== undefined &&
					!(
						Array.isArray(choices) &&
						choices.length <= 6 &&
						choices.length > 1 &&
						choices.every((c) => typeof c === 'string' && c && c.length <= 1000)
					)
				) {
					throw new BadRequest('bad_request', 'choices must be 2 to 6 texts.');
				}
				return daemon.ask({ title, detail, tool, choices });
			}
			case 'answer':
				if (typeof p.allow !== 'boolean') {
					throw new BadRequest('bad_request', 'allow must be true or false.');
				}
				if (p.choice !== undefined && !Number.isInteger(p.choice)) {
					throw new BadRequest('bad_request', 'choice must be a whole number.');
				}
				return daemon.answer(p.allow, p.choice as number | undefined);
			case 'previewVoice':
				return daemon.previewVoice();
			case 'previewSound':
				return daemon.previewSound();
			case 'teachVoice': {
				const who = p.who ?? 'me';
				if (who !== 'me' && who !== 'other') {
					throw new BadRequest('bad_request', 'who must be me or other.');
				}
				return daemon.teachVoice(who);
			}
			case 'forgetVoice':
				return daemon.forgetVoice();
			case 'speakers':
				return daemon.speakers();
			case 'models':
				return daemon.models();
			case 'threads':
				return daemon.threads();
			case 'checkServers':
				return daemon.checkServers(p.servers === undefined ? undefined : servers(p.servers));
			case 'signIn': {
				const name = typeof p.name === 'string' ? p.name : '';
				const server = servers({ [name]: p.server })[name]!;
				if (!('url' in server)) {
					throw new BadRequest('bad_request', 'Only a server with a url has a sign-in.');
				}
				await daemon.signIn(name, server);
				return null;
			}
			case 'signOut':
				if (typeof p.name !== 'string' || !SERVER_NAME.test(p.name)) {
					throw new BadRequest('bad_request', 'name must be the name of a server.');
				}
				await daemon.signOut(p.name);
				return null;
			case 'recent': {
				const said = daemon.recent();
				if (!said) throw new BadRequest('bad_request', 'Sail is not working on a request.');
				return said;
			}
			default:
				throw new BadRequest('unknown_method', `Unknown method "${String(method)}".`);
		}
	}

	await new Promise<void>((resolve, reject) => {
		server.once('error', reject);
		server.listen(socketPath, () => {
			server.off('error', reject);
			resolve();
		});
	});
	fs.chmodSync(socketPath, 0o600);
	server.on('error', (e) => log(`socket: ${e.message}`));

	return {
		close() {
			server.close();
			fs.rmSync(socketPath, { force: true });
		}
	};
}
