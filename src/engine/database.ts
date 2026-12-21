import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const STARTER = '{\n\t"version": 1\n}\n';

interface Computer {
	home?: string;
	env?: NodeJS.ProcessEnv;
}

/**
 * The Lull database's folder, found in the order every Lull app uses (lull-app's
 * docs/database-spec.md). `chosen` is false for the default, `~/lull`.
 */
export function databaseDir({ home = os.homedir(), env = process.env }: Computer = {}): {
	dir: string;
	chosen: boolean;
} {
	const fromEnv = env.LULL_DATABASE;
	if (fromEnv) return { dir: absolute(fromEnv, 'LULL_DATABASE'), chosen: true };

	const file = path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'lull', 'config.json');
	let text: string;
	try {
		text = fs.readFileSync(file, 'utf8');
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
		return { dir: path.join(home, 'lull'), chosen: false };
	}
	let config: unknown;
	try {
		config = JSON.parse(text);
	} catch {
		config = null;
	}
	if (!config || typeof config !== 'object' || Array.isArray(config)) {
		throw new Error(`${file} is not a JSON object`);
	}
	const database = (config as Record<string, unknown>).database;
	if (database === undefined) return { dir: path.join(home, 'lull'), chosen: false };
	return { dir: absolute(database, `"database" in ${file}`), chosen: true };
}

function absolute(value: unknown, name: string): string {
	if (typeof value !== 'string' || !path.isAbsolute(value)) {
		throw new Error(`${name} must be an absolute path`);
	}
	return value;
}

/**
 * Where idea notes go. Starts a new database in `~/lull` when the user chose no folder and none
 * is there yet, so a spoken idea is saved before Lull was ever opened. A chosen folder that is
 * missing throws instead: another folder would split the database over two places.
 */
export function ideasDir(computer: Computer = {}): string {
	const { dir, chosen } = databaseDir(computer);
	const marker = path.join(dir, '.lull');
	if (!fs.existsSync(marker)) {
		if (chosen) throw new Error(`there is no Lull database in ${dir}`);
		fs.mkdirSync(marker, { recursive: true });
		try {
			fs.writeFileSync(path.join(marker, 'config.json'), STARTER, { flag: 'wx' });
		} catch (e) {
			if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
		}
	}
	return path.join(dir, 'Ideas');
}
