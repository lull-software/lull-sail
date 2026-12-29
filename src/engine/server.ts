import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { MODEL_FILES, type Method } from '../core/protocol.ts';
import { parseConfig } from '../core/config.ts';
import { STEERING, type Steering } from '../core/machine/state.ts';
import { SERVER_NAME, type McpServer } from '../core/servers/server.ts';
import { ROUTES, type RouteId } from '../core/types.ts';
import {
	isTimerTime,
	MAX_TIMER_NAME,
	TIMER_STEERING,
	type TimerSteering
} from '../core/timers/timers.ts';
import type { Daemon } from './daemon.ts';
import { createDictation, type Dictation } from './dictation.ts';
import { answerLines, BadRequest } from './lines.ts';
import { APP } from './paths.ts';

const MAX_SAY = 8000;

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
		const dictation = createDictation(daemon.transcribe);
		conn.on('close', dictation.drop);
		answerLines(conn, {
			call: (method, params) => call(method as Method, params, dictation),
			subscribe: daemon.subscribe
		});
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

	async function call(method: Method, params: unknown, dictation: Dictation): Promise<unknown> {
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
			case 'setTimer': {
				const name = typeof p.name === 'string' ? p.name.replace(/\s+/g, ' ').trim() : '';
				if (!isTimerTime(p.seconds)) {
					throw new BadRequest('bad_request', 'seconds must be a whole number from 1 to 86400.');
				}
				if (name.length > MAX_TIMER_NAME) {
					throw new BadRequest('bad_request', `name must be at most ${MAX_TIMER_NAME} characters.`);
				}
				const status = daemon.setTimer(p.seconds, name || null);
				if (!status) throw new BadRequest('busy', 'Too many timers run already. Stop one first.');
				return status;
			}
			case 'steerTimer':
				if (!TIMER_STEERING.includes(p.do as TimerSteering)) {
					throw new BadRequest('bad_request', `do must be one of ${TIMER_STEERING.join(', ')}.`);
				}
				if (p.id !== undefined && typeof p.id !== 'string') {
					throw new BadRequest('bad_request', 'id must be a text.');
				}
				return daemon.steerTimer(p.do as TimerSteering, p.id);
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
				if (p.question !== undefined && typeof p.question !== 'string') {
					throw new BadRequest('bad_request', 'question must be a text.');
				}
				return daemon.answer(p.allow, p.choice as number | undefined, p.question);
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
			case 'towns': {
				const name = typeof p.name === 'string' ? p.name.trim() : '';
				if (!name || name.length > 80)
					throw new BadRequest('bad_request', 'Give the name of a town.');
				return daemon.towns(name);
			}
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
			case 'transcribe':
				return { text: await dictation.add(p.audio, p.more === true) };
			case 'commands':
				return daemon.commands();
			case 'whichCommand':
				if (typeof p.text !== 'string' || p.text.length > MAX_SAY) {
					throw new BadRequest('bad_request', `text must be at most ${MAX_SAY} characters.`);
				}
				return { name: daemon.whichCommand(p.text) };
			case 'modelFile': {
				const file = MODEL_FILES.find((f) => f === p.file);
				if (!file || !Number.isSafeInteger(p.from) || (p.from as number) < 0) {
					throw new BadRequest('bad_request', 'Say which file, and from which byte.');
				}
				const part = await daemon.modelPart(p.model, file, p.from as number);
				if (!part) throw new BadRequest('bad_request', 'Sail does not use that model now.');
				return part;
			}
			case 'phones':
				return daemon.phones.list();
			case 'pairPhone':
				return daemon.phones.pair();
			case 'removePhone':
				if (typeof p.id !== 'string') throw new BadRequest('bad_request', 'id must be a text.');
				daemon.phones.remove(p.id);
				return null;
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
	await daemon.phones.start({
		call,
		subscribe: daemon.subscribe,
		transcribe: daemon.transcribe
	});

	return {
		close() {
			server.close();
			fs.rmSync(socketPath, { force: true });
		}
	};
}
