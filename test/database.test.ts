import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { databaseDir, ideasDir } from '../src/engine/database.ts';

let home: string;
beforeEach(() => {
	home = fs.mkdtempSync(path.join(os.tmpdir(), 'lull-test-'));
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const computerConfig = (text: string) => {
	fs.mkdirSync(path.join(home, '.config', 'lull'), { recursive: true });
	fs.writeFileSync(path.join(home, '.config', 'lull', 'config.json'), text);
};
const database = (dir: string) => fs.mkdirSync(path.join(dir, '.lull'), { recursive: true });

describe('the Lull database', () => {
	it('is ~/lull until the user chooses a folder', () => {
		expect(databaseDir({ home, env: {} })).toEqual({ dir: path.join(home, 'lull'), chosen: false });
		computerConfig('{ "theme": "dark" }');
		expect(databaseDir({ home, env: {} }).dir).toBe(path.join(home, 'lull'));
	});

	it('is the folder in the computer config, and LULL_DATABASE goes before it', () => {
		computerConfig(JSON.stringify({ database: path.join(home, 'Notes') }));
		expect(databaseDir({ home, env: {} })).toEqual({ dir: path.join(home, 'Notes'), chosen: true });
		expect(databaseDir({ home, env: { LULL_DATABASE: '/srv/lull' } }).dir).toBe('/srv/lull');
	});

	it('reads the computer config from XDG_CONFIG_HOME', () => {
		const config = path.join(home, 'elsewhere');
		fs.mkdirSync(path.join(config, 'lull'), { recursive: true });
		fs.writeFileSync(path.join(config, 'lull', 'config.json'), '{ "database": "/srv/lull" }');
		expect(databaseDir({ home, env: { XDG_CONFIG_HOME: config } }).dir).toBe('/srv/lull');
	});

	it('refuses a computer config it cannot trust', () => {
		for (const text of ['not json', '[]', '{ "database": "Notes" }', '{ "database": 3 }']) {
			computerConfig(text);
			expect(() => databaseDir({ home, env: {} }), text).toThrow(/config\.json/);
		}
		expect(() => databaseDir({ home, env: { LULL_DATABASE: 'lull' } })).toThrow(/LULL_DATABASE/);
	});
});

describe('where ideas go', () => {
	it('starts a database in ~/lull when none was chosen', () => {
		expect(ideasDir({ home, env: {} })).toBe(path.join(home, 'lull', 'Ideas'));
		expect(fs.readFileSync(path.join(home, 'lull', '.lull', 'config.json'), 'utf8')).toBe(
			'{\n\t"version": 1\n}\n'
		);
	});

	it('leaves a database that is already there as it is', () => {
		database(path.join(home, 'lull'));
		fs.writeFileSync(path.join(home, 'lull', '.lull', 'config.json'), '{ "bots": {} }');
		ideasDir({ home, env: {} });
		ideasDir({ home, env: {} });
		expect(fs.readFileSync(path.join(home, 'lull', '.lull', 'config.json'), 'utf8')).toBe(
			'{ "bots": {} }'
		);
	});

	it('uses the chosen folder', () => {
		database(path.join(home, 'Notes'));
		computerConfig(JSON.stringify({ database: path.join(home, 'Notes') }));
		expect(ideasDir({ home, env: {} })).toBe(path.join(home, 'Notes', 'Ideas'));
		expect(fs.existsSync(path.join(home, 'lull'))).toBe(false);
	});

	it('never falls back when the chosen folder is missing', () => {
		computerConfig(JSON.stringify({ database: path.join(home, 'Notes') }));
		expect(() => ideasDir({ home, env: {} })).toThrow(/no Lull database in .*Notes/);
		expect(fs.existsSync(path.join(home, 'lull'))).toBe(false);
		expect(fs.existsSync(path.join(home, 'Notes'))).toBe(false);
	});
});
