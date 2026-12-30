import { isObject, type Json } from '../json.ts';
import { CATEGORY_IDS, guessCategory, type CategoryId } from './categories.ts';

// An MCP server the user added: how to reach it, what it may do, and how the config holds it.

/** How Claude Code reaches an MCP server: a command it starts, or an address on the web. */
export type ServerLaunch = LocalServer | WebServer;
export interface LocalServer {
	command: string;
	args: string[];
	env: Record<string, string>;
}
export interface WebServer {
	type: 'http' | 'sse';
	url: string;
	headers: Record<string, string>;
}

/** An MCP server Claude may use when it answers. */
export type McpServer = ServerLaunch & ServerRules;

export interface ServerRules {
	enabled: boolean;
	/** Tools that only read. They run at once, also while the user still talks. */
	allow: string[];
	/** Tools that change something and need no yes. Every tool in neither list asks first. */
	unasked: string[];
	/** What it is for. Guessed from its name and tools when the config does not say. */
	category: CategoryId;
	/** What it is for in the user's own words, such as "my mail at work". */
	about: string;
}

/** The longest `about` of an MCP server. Claude reads it with every question. */
export const ABOUT_MAX = 200;

/** How long a removed server can come back as it was, with its key and its sign-in. */
export const UNDO_MS = 5 * 60_000;

/** Sail's own server, and the one of `tools.music`. */
export const LULL_SERVER = 'lull';
export const MUSIC_SERVER = 'lull-music';
export const isTaken = (name: string): boolean => name === LULL_SERVER || name === MUSIC_SERVER;

/** Claude Code names tools mcp__<server>__<tool>. */
export const SERVER_NAME = /^[a-z](?!.*__)[a-z0-9_-]{0,47}$/;

const strings = (x: unknown): x is string[] =>
	Array.isArray(x) && x.every((i) => typeof i === 'string');
const texts = (x: unknown): x is Record<string, string> => isObject(x) && strings(Object.values(x));

/** How to reach a server, or what is wrong with it. */
function parseLaunch(s: unknown): ServerLaunch | string {
	if (!isObject(s)) return 'needs a command or a url';
	const { command, args = [], env = {}, type = 'http', url, headers = {} } = s;
	if (url !== undefined) {
		if (typeof url !== 'string' || !/^https?:\/\/[^\s/]/.test(url))
			return 'url must start with https:// or http://';
		if (type !== 'http' && type !== 'sse') return 'type must be http or sse';
		if (!texts(headers)) return 'headers must hold text';
		return { type, url, headers };
	}
	if (typeof command !== 'string' || !command.trim()) return 'needs a command or a url';
	if (!strings(args)) return 'args must be a list of text';
	if (!texts(env)) return 'env must hold text';
	return { command, args, env };
}

export function parseServers(v: unknown, problems: string[]): Record<string, McpServer> {
	if (!isObject(v)) {
		problems.push('tools.servers: expected an object');
		return {};
	}
	const out: Record<string, McpServer> = {};
	for (const [name, s] of Object.entries(v)) {
		const where = `tools.servers.${name}`;
		if (!SERVER_NAME.test(name) || isTaken(name)) {
			problems.push(
				`${where}: use lower case letters, digits, - and _ ("lull" and "lull-music" are taken)`
			);
			continue;
		}
		const launch = parseLaunch(s);
		if (typeof launch === 'string') {
			problems.push(`${where}: ${launch}`);
			continue;
		}
		const { enabled, allow = [], unasked = [], category, about = '' } = s as Json;
		if (!strings(allow) || !strings(unasked)) {
			problems.push(`${where}: allow and unasked must be lists of text`);
			continue;
		}
		const known = CATEGORY_IDS.includes(category as CategoryId);
		if (category !== undefined && !known) {
			problems.push(`${where}.category: use one of ${CATEGORY_IDS.join(', ')}`);
		}
		const words = typeof about === 'string' ? about.replace(/\s+/g, ' ').trim() : '';
		if (typeof about !== 'string' || words.length > ABOUT_MAX) {
			problems.push(`${where}.about: use text of at most ${ABOUT_MAX} characters`);
		}
		out[name] = {
			...launch,
			enabled: enabled !== false,
			allow,
			unasked,
			category: known ? (category as CategoryId) : guessCategory(name, [...allow, ...unasked]),
			about: words.slice(0, ABOUT_MAX)
		};
	}
	return out;
}

/** A server without Sail's own fields, as Claude Code takes it. */
export function launchOf(s: McpServer): ServerLaunch {
	return 'url' in s
		? { type: s.type, url: s.url, headers: s.headers }
		: { command: s.command, args: s.args, env: s.env };
}
