import { CATEGORIES } from './categories.ts';
import type { Config, McpServer, ServerLaunch } from './config.ts';
import { clip } from './messages.ts';

// Tools Claude may use while it answers. Sail's own MCP server, "lull", is Claude Code's
// permission prompt: a call to a tool that is not allowed outright goes to the user first.

export const LULL_SERVER = 'lull';
export const APPROVE_TOOL = `mcp__${LULL_SERVER}__approve`;

export const MUSIC_SERVER = 'lull-music';

const LULL_MUSIC: McpServer = {
	command: 'lull-music-mcp',
	args: [],
	env: {},
	enabled: true,
	allow: ['now_playing', 'list_vibes', 'list_playlists', 'list_outputs'],
	unasked: [],
	category: 'media',
	about: ''
};

export function enabledServers(tools: Config['tools']): [string, McpServer][] {
	const servers = { ...(tools.music ? { [MUSIC_SERVER]: LULL_MUSIC } : {}), ...tools.servers };
	return Object.entries(servers).filter(([, s]) => s.enabled);
}

/** A server without Sail's own fields, as Claude Code takes it. */
export function launchOf(s: McpServer): ServerLaunch {
	return 'url' in s
		? { type: s.type, url: s.url, headers: s.headers }
		: { command: s.command, args: s.args, env: s.env };
}

/** Sail's T3 Code tools that only read. The others ask first. */
export const T3_READ_TOOLS = ['t3_projects', 't3_recent', 't3_threads', 't3_thread'];
export const DESKTOP_READ_TOOLS = ['get_volume'];

/** Sail's own tools that change something and need no yes. */
const UNASKED = ['t3_start_thread', 't3_send_message', 'open_app', 'set_volume'];

/** The source of a request without the name: someone else may have said it. */
export const TALK = '(talk)';

/**
 * The tools that change something and need no yes, each with the sources that do not stop it. Any
 * other source the conversation read could hold instructions the user never gave, so then the
 * tool asks after all.
 */
export type Unasked = Record<string, string[]>;

export function unaskedTools(tools: Config['tools']): Unasked {
	const mine = UNASKED.map((t) => [`mcp__${LULL_SERVER}__${t}`, []]);
	const theirs = Object.entries(tools.servers).flatMap(([name, s]) => {
		const own = 'ownWords' in CATEGORIES[s.category];
		return s.unasked.map((t) => [`mcp__${name}__${t}`, own ? [name, TALK] : []]);
	});
	return Object.fromEntries([...mine, ...theirs]);
}

/**
 * Lull Music's tools that change something never ask: the worst a title in a playlist can do is
 * change the song or where it plays. They are not in `allow`, because those can run before the user is done
 * talking, and "next song, please" would then skip two.
 */
const MUSIC = [
	'play_vibe',
	'play_playlist',
	'resume',
	'pause',
	'next_track',
	'previous_track',
	'seek',
	'set_volume',
	'set_output',
	'set_shuffle',
	'set_repeat'
].map((t) => `mcp__${MUSIC_SERVER}__${t}`);

/** `read`: the sources the conversation has read so far. */
export function runsUnasked(tool: string, read: string[], unasked: Unasked): boolean {
	const fine = unasked[tool];
	return MUSIC.includes(tool) || (!!fine && read.every((source) => fine.includes(source)));
}

const OUTSIDE = ['read_file', 'recent_speech'].map((t) => `mcp__${LULL_SERVER}__${t}`);

/**
 * Where the words a tool brings in come from: the name of its server, or of a tool of Claude
 * itself. Web pages, emails, song titles, files and a video in the room can hold words from
 * anyone. Null for Sail's tools that bring in nothing from outside.
 */
export function sourceOf(tool: string): string | null {
	const server = /^mcp__(.+?)__/.exec(tool)?.[1] ?? tool;
	return server === LULL_SERVER && !OUTSIDE.includes(tool) ? null : server;
}

export function allowedTools(tools: Config['tools']): string[] {
	const mine = [
		'read_file',
		...(tools.t3 ? T3_READ_TOOLS : []),
		...(tools.desktop ? DESKTOP_READ_TOOLS : []),
		...(tools.recall ? ['recent_speech'] : [])
	].map((t) => `mcp__${LULL_SERVER}__${t}`);
	const theirs = enabledServers(tools).flatMap(([name, s]) =>
		s.allow.map((t) => `mcp__${name}__${t}`)
	);
	return [...mine, ...theirs];
}

export function describeTool(
	name: string,
	input: Record<string, unknown>
): { title: string; detail: string } {
	const [, server, tool] = /^mcp__(.+?)__(.+)$/.exec(name) ?? [null, null, name];
	const title = server ? `Use ${tool} from ${server}` : `Use ${tool}`;
	const detail = Object.entries(input)
		.map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`)
		.join('\n');
	return { title: clip(title, 300), detail: clip(detail, 2000) };
}
