import fs from 'node:fs';
import path from 'node:path';
import { parseConfig, type Config } from '../core/config.ts';
import { paths } from './paths.ts';

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);

/** The config file holds only what the user changed; everything else comes from the defaults. */
export function readConfig(file = paths.config): { raw: Json; config: Config; problems: string[] } {
	let raw: unknown = {};
	const problems: string[] = [];
	try {
		raw = JSON.parse(fs.readFileSync(file, 'utf8'));
	} catch (e) {
		const err = e as NodeJS.ErrnoException;
		if (err.code !== 'ENOENT') problems.push(`${file}: ${err.message}`);
	}
	const parsed = parseConfig(isObject(raw) ? raw : {});
	return {
		raw: isObject(raw) ? raw : {},
		config: parsed.config,
		problems: [...problems, ...parsed.problems]
	};
}

/**
 * Lays a patch over the file's own settings: objects merge, anything else replaces. An MCP server
 * is replaced as a whole, or its old address would stay next to a new command. Null removes it.
 */
export function mergePatch(base: Json, patch: Json, at = ''): Json {
	const out: Json = { ...base };
	for (const [key, value] of Object.entries(patch)) {
		if (at === 'tools.servers') {
			if (value === null) delete out[key];
			else out[key] = value;
			continue;
		}
		const old = isObject(base[key]) ? base[key] : {};
		out[key] = isObject(value) ? mergePatch(old, value, at ? `${at}.${key}` : key) : value;
	}
	return out;
}

/** Writes settings, refusing any that do not parse. */
export function writeConfig(
	patch: Json,
	file = paths.config
): { config: Config; problems: string[] } {
	const current = readConfig(file);
	const next = mergePatch(current.raw, patch);
	const parsed = parseConfig(next);
	const fresh = parsed.problems.filter((p) => !current.problems.includes(p));
	if (fresh.length) throw new Error(fresh.join('; '));
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const tmp = `${file}.tmp`;
	fs.writeFileSync(tmp, JSON.stringify(next, null, '\t') + '\n', { mode: 0o600 });
	fs.renameSync(tmp, file);
	return parsed;
}
