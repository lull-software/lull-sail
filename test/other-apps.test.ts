import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { otherServers } from '../src/engine/other-apps.ts';
import { paths } from '../src/engine/paths.ts';

let home: string;
const write = (file: string, content: unknown) => {
	const at = path.join(home, file);
	fs.mkdirSync(path.dirname(at), { recursive: true });
	fs.writeFileSync(at, typeof content === 'string' ? content : JSON.stringify(content));
};
const notion = { type: 'http', url: 'https://mcp.notion.com/mcp' };

beforeEach(() => {
	home = fs.mkdtempSync(path.join(os.tmpdir(), 'lull-other-apps-'));
	vi.stubEnv('CLAUDE_CONFIG_DIR', '');
});
afterEach(() => {
	vi.unstubAllEnvs();
	fs.rmSync(home, { recursive: true, force: true });
});

it('finds the servers of each app, with their keys, and nothing else', () => {
	write('.claude.json', {
		oauthAccount: { emailAddress: 'someone@example.com' },
		mcpServers: { notion },
		projects: {
			'/home/you/app': {
				mcpServers: { db: { command: 'npx', args: ['db-mcp'], env: { DB_KEY: 'made-up' } } }
			},
			'/home/you/empty': {}
		}
	});
	write('.gemini/settings.json', {
		theme: 'dark',
		mcpServers: { notion, git: { httpUrl: 'https://git.example/mcp' } }
	});
	const found = otherServers(home);
	expect(found.map((s) => [s.name, s.from])).toEqual([
		['notion', ['Claude Code', 'Gemini CLI']],
		['db', ['Claude Code']],
		['git', ['Gemini CLI']]
	]);
	expect(found[1]!.fields).toEqual([{ key: 'DB_KEY', value: 'made-up', prefix: '' }]);
	expect(JSON.stringify(found)).not.toContain('someone@example.com');
});

it('leaves out what Sail added itself for a sign-in, and what Claude Code cannot reach', () => {
	write('.claude.json', {
		projects: { [paths.workspace]: { mcpServers: { notion } } },
		mcpServers: { socket: { type: 'ws', url: 'wss://x.example/mcp' }, inside: { type: 'sdk' } }
	});
	expect(otherServers(home)).toEqual([]);
});

it('asks for a key that is only a name in the other app', () => {
	write('.claude.json', {
		mcpServers: { pages: { ...notion, headers: { Authorization: 'Bearer ${PAGES_KEY}' } } }
	});
	const [pages] = otherServers(home);
	expect(pages!.fields).toEqual([{ key: 'Authorization', value: '', prefix: 'Bearer ' }]);
});

it('finds none without those apps, or in a file it cannot read', () => {
	write('.claude.json', '{ "mcpServers": ');
	expect(otherServers(home)).toEqual([]);
});
