import { isObject, type Json } from '../json.ts';
import { isTaken, type ServerLaunch } from './server.ts';

// Reads what the page of an MCP server tells people to copy: a link, a command, or a piece of
// JSON for Claude, Cursor, VS Code and the like.

/** An environment variable, or a header for a server on the web. Mostly a key. */
export interface Field {
	key: string;
	/** Empty when the page left it for the user to fill in. */
	value: string;
	/** "Bearer " in front of the key in a header, so the user needs to paste only the key. */
	prefix: string;
}

export interface PastedServer {
	name: string;
	launch: ServerLaunch;
	fields: Field[];
	/** Parts of the command or the link that the user has to replace first, such as /path/to/folder. */
	blanks: string[];
}

const text = (v: unknown): v is string => typeof v === 'string';

/** The servers in a text, or none when it holds nothing Sail can read. */
export function readPasted(pasted: string): PastedServer[] {
	const source = pasted
		.replace(/^\s*```\w*\n?|```\s*$/g, '')
		.replace(/^\s*\$ /, '')
		.trim();
	if (!source) return [];
	if (/^["{[]/.test(source)) return fromJson(source);
	if (/^https?:\/\/\S+$/.test(source)) return found(null, { url: source });
	return fromCommand(source);
}

// ---- JSON ----

function fromJson(source: string): PastedServer[] {
	const loose = source.replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1');
	// A page may show only the part inside the braces.
	for (const json of [loose, `{${loose.replace(/,\s*$/, '')}}`]) {
		try {
			const value: unknown = JSON.parse(json);
			if (isObject(value)) return fromObject(value);
		} catch {}
	}
	return [];
}

const LISTS = ['mcpServers', 'servers', 'mcp', 'context_servers'];
const isServer = (v: Json) =>
	['command', 'url', 'serverUrl', 'httpUrl'].some((key) => text(v[key]) || Array.isArray(v[key]));

function fromObject(value: Json): PastedServer[] {
	if (isServer(value)) return found(text(value.name) ? value.name : null, value);
	const list = LISTS.map((key) => value[key]).find(isObject);
	if (list) return fromObject(list);
	return Object.entries(value).flatMap(([name, server]) =>
		isObject(server) && isServer(server) ? found(name, server) : []
	);
}

/** The servers under `mcpServers` in the settings of another app. */
export const readServers = (list: unknown): PastedServer[] =>
	(isObject(list) ? fromObject({ mcpServers: list }) : []).filter(
		({ launch }) => 'command' in launch || /^https?:\/\//.test(launch.url)
	);

// ---- commands ----

/** Splits a command as a shell does, without running anything. */
function shellWords(line: string): string[] {
	const words: string[] = [];
	for (const [, word] of line.matchAll(/((?:"(?:\\.|[^"\\])*"|'[^']*'|\\.|[^\s"'\\])+)/g)) {
		words.push(
			word!.replace(
				/"((?:\\.|[^"\\])*)"|'([^']*)'|\\(.)/g,
				(_, double?: string, single?: string, escaped?: string) =>
					double !== undefined ? double.replace(/\\(["\\$`])/g, '$1') : (single ?? escaped ?? '')
			)
		);
	}
	return words;
}

/** The options of `claude mcp add` and its likes that take a value. */
const TAKES = /^(-t|--transport|-s|--scope|-e|--env|-H|--header|--callback-port|--client-id)$/;

function fromCommand(source: string): PastedServer[] {
	const lines = source.replace(/\\\r?\n/g, ' ').split('\n');
	const words = shellWords(lines.find((l) => l.trim() && !l.trim().startsWith('#')) ?? '');
	const env: Record<string, string> = {};
	const setting = (word: string, at: RegExp, into: Record<string, string>) => {
		const [, key, value] = at.exec(word) ?? [];
		if (key) into[key] = value ?? '';
	};
	while (/^[A-Z_][A-Z0-9_]*=/.test(words[0] ?? '')) {
		setting(words.shift()!, /^([^=]+)=(.*)$/s, env);
	}
	const add = words.findIndex((w, i) => w === 'mcp' && /^add(-json)?$/.test(words[i + 1] ?? ''));
	if (add !== 1) {
		const [command, ...args] = words;
		return command ? found(null, { command, args, env }) : [];
	}
	const rest = words.slice(3);
	if (words[2] === 'add-json') {
		const json = rest.findIndex((w) => w.startsWith('{'));
		return fromJson(rest[json] ?? '').map((s) => ({
			...s,
			name: serverName(rest[json - 1] ?? s.name)
		}));
	}
	const headers: Record<string, string> = {};
	const plain: string[] = [];
	let type: string | undefined;
	while (rest.length) {
		const word = rest.shift()!;
		if (word === '--') {
			plain.push(...rest.splice(0));
		} else if (plain.length > 1) {
			plain.push(word, ...rest.splice(0));
		} else if (TAKES.test(word)) {
			const value = rest.shift() ?? '';
			if (/^(-t|--transport)$/.test(word)) type = value;
			if (/^(-e|--env)$/.test(word)) setting(value, /^([^=]+)=(.*)$/s, env);
			if (/^(-H|--header)$/.test(word)) setting(value, /^([^:]+):\s*(.*)$/s, headers);
		} else if (!word.startsWith('-')) plain.push(word);
	}
	const [name, target, ...args] = plain;
	if (!name || !target) return [];
	return /^https?:\/\//.test(target)
		? found(name, { url: target, type, headers })
		: found(name, { command: target, args, env });
}

// ---- both ----

const BLANK =
	/<[^<>]+>|\$\{[^}]*\}|\{\{[^}]*\}\}|\byour[-_ ]\w[\w-]*|\/path\/to\/[^\s"']*|\.\.\.|x{4,}/gi;
const isBlank = (value: string) => !value.trim() || value.search(BLANK) >= 0;

function fieldsOf(values: unknown): Field[] {
	if (!isObject(values)) return [];
	return Object.entries(values).map(([key, value]) => {
		const [, prefix = '', rest = ''] = /^((?:Bearer|Token|Basic)\s+)?(.*)$/is.exec(String(value))!;
		return { key, value: isBlank(rest) ? '' : rest, prefix };
	});
}

function found(name: string | null, s: Json): PastedServer[] {
	const url = [s.url, s.serverUrl, s.httpUrl].find(text);
	const words = [s.command, s.args].flat().filter(text);
	if (!url && !words.length) return [];
	const [command = '', ...args] = words;
	const launch: ServerLaunch = url
		? { type: s.type === 'sse' || /\/sse\/?$/.test(url) ? 'sse' : 'http', url, headers: {} }
		: { command, args, env: {} };
	const env = isObject(s.env) ? s.env : isObject(s.environment) ? s.environment : {};
	// `docker run -e KEY` hands KEY on from the environment, so the user has to give it.
	const handedOn = args.filter((a, i) => /^(-e|--env)$/.test(args[i - 1] ?? '') && /^\w+$/.test(a));
	const wanted = Object.fromEntries(handedOn.map((key) => [key, '']));
	return [
		{
			name: serverName(name ?? nameFrom(launch)),
			launch,
			fields: fieldsOf(url ? s.headers : { ...wanted, ...env }),
			blanks: [url ?? '', ...words].flatMap((w) => w.match(BLANK) ?? [])
		}
	];
}

/** The launch with what the user filled in. A field left empty is left out. */
export function withFields(launch: ServerLaunch, fields: Field[]): ServerLaunch {
	const values = Object.fromEntries(
		fields
			.filter((f) => f.key.trim() && f.value.trim())
			.map(({ key, value, prefix }) => {
				const own = value.trim();
				const has = own.toLowerCase().startsWith(prefix.toLowerCase());
				return [key.trim(), has ? own : prefix + own];
			})
	);
	return 'url' in launch ? { ...launch, headers: values } : { ...launch, env: values };
}

export function toFields(launch: ServerLaunch): Field[] {
	return Object.entries('url' in launch ? launch.headers : launch.env).map(([key, value]) => ({
		key,
		value,
		prefix: ''
	}));
}

// ---- names ----

export const serverName = (name: string): string => {
	const clean = name
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^[^a-z]+|-+$/g, '')
		.slice(0, 40)
		.replace(/-+$/, '');
	return !clean || isTaken(clean) ? `my-${clean || 'tool'}` : clean;
};

/** Words that say nothing about what the server is. */
const DULL =
	/^(mcp|server|servers|api|www|app|the|latest|index|main|dist|build|src|bin|run|local)$/;
const telling = (words: string) =>
	words.split(/[^A-Za-z0-9]+/).filter((w) => w && !DULL.test(w.toLowerCase()));

function nameFrom(launch: ServerLaunch): string {
	if ('url' in launch) {
		const host = URL.parse(launch.url)?.hostname ?? '';
		if (/^[\d.]+$|^\[|^localhost$/.test(host)) return 'my-tool';
		const labels = host.split('.').slice(0, -1).flatMap(telling);
		return labels.sort((a, b) => b.length - a.length)[0] ?? 'my-tool';
	}
	const { command, args } = launch;
	const words = args.filter((a) => !a.startsWith('-') && !/^(run|exec|dlx|x|tool|start)$/.test(a));
	const script = words.find((a) => /\.(m|c)?[jt]s$|\.py$/.test(a));
	// "@scope/name@1.2" is a package, and the last word of `docker run` with a slash an image.
	const pick =
		script ??
		(/docker|podman/.test(command) ? words.findLast((a) => /\//.test(a)) : words[0]) ??
		command;
	const parts = pick
		.replace(/(?<=.)[@:][\w.-]*$/, '')
		.replace(/\.\w+$/, '')
		.split('/')
		.map(telling);
	return parts.findLast((words) => words.length)?.join('-') ?? 'my-tool';
}
