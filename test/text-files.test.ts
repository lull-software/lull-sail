import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, parseConfig } from '../src/core/config.ts';
import { allowedTools, runsUnasked, sourceOf, unaskedTools } from '../src/core/tools.ts';
import { fileTools, findFiles, networkMounts } from '../src/engine/files.ts';
import { claudeArgs } from '../src/engine/providers/claude.ts';

const own = unaskedTools(DEFAULT_CONFIG.tools);

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lull-home-'));
afterAll(() => fs.rmSync(home, { recursive: true, force: true }));

function put(file: string, text: string, changed: number) {
	const full = path.join(home, file);
	fs.mkdirSync(path.dirname(full), { recursive: true });
	fs.writeFileSync(full, text);
	fs.utimesSync(full, changed, changed);
	return full;
}

const todo = put('Notes/To-do.md', '- [ ] Call the plumber\n', 1000);
const older = put('Work/app/TODO.md', '- [ ] Fix the login\n', 500);
const list = put('Notes/Groceries list.txt', 'Milk', 1000);
const archive = put('Notes/todo archive.md', '', 9000);
put('Work/node_modules/x/todo.md', '', 9000);
put('.cache/todo.md', '', 9000);
const drive = put('Drive/todo.md', '', 9000);
const secret = put('.ssh/id_rsa', 'key', 1000);
const none = new Set<string>();

describe('finding a file the user names', () => {
	it('takes the words the user said, however the file spells them', () => {
		const skip = new Set([path.join(home, 'Drive')]);
		expect(findFiles('todo', home, skip)).toEqual([todo, older, archive]);
		expect(findFiles('to do.md', home, skip)).toEqual([todo, older, archive]);
		expect(findFiles('work todo', home, skip)).toEqual([older]);
		expect(findFiles('groceries', home, skip)).toEqual([list]);
		for (const nothing of ['Notes', 'taxes', '?'])
			expect(findFiles(nothing, home, skip)).toEqual([]);
	});

	it('takes a path, only to a Markdown or text file', () => {
		expect(findFiles('~/Work/app/TODO.md', home, none)).toEqual([older]);
		expect(findFiles(drive, home, none)).toEqual([drive]);
		expect(findFiles(secret, home, none)).toEqual([]);
		fs.symlinkSync(secret, path.join(home, 'link.md'));
		expect(findFiles('~/link.md', home, none)).toEqual([]);
		expect(findFiles('~/Notes', home, none)).toEqual([]);
	});

	it('knows network drives, which are too slow to search', () => {
		const info = [
			'29 1 0:26 /@ / rw shared:1 - btrfs /dev/mapper/root rw',
			'80 29 0:60 / /home/you/Google\\040Drive rw shared:9 - fuse.rclone drive: rw',
			'81 29 0:61 / /home/you/nas rw - nfs4 nas:/ rw'
		].join('\n');
		expect([...networkMounts(info)]).toEqual(['/home/you/Google Drive', '/home/you/nas']);
	});
});

describe('the files Claude may read', () => {
	const ALLOW = 'mcp__lull__allow_file';
	function setup(files: string[] = []) {
		const saved: string[][] = [];
		const access = {
			files: async () => files,
			save: async (next: string[]) => void saved.push((files = next))
		};
		const { tools, describe } = fileTools(access, home);
		const call = (name: string, args: Record<string, unknown>) =>
			tools.find((t) => t.name === name)!.call(args);
		return { saved, describe, call };
	}

	it('asks with the whole path, then opens that file and no other', async () => {
		const { saved, describe, call } = setup();
		await expect(call('allow_file', { name: 'groceries' })).rejects.toThrow('was not asked');
		expect(describe(ALLOW, { name: 'groceries' })?.title).toBe('Read ~/Notes/Groceries list.txt');
		// A better match that turns up while the user decides is not the one they said yes to.
		const late = put('groceries.md', '', 20_000);
		expect(await call('allow_file', { name: 'groceries' })).toContain('~/Notes/Groceries list.txt');
		expect(saved).toEqual([['~/Notes/Groceries list.txt']]);
		fs.rmSync(late);
		expect(() => describe(ALLOW, { name: 'taxes' })).toThrow('matches "taxes"');
		expect(describe('mcp__lull__read_file', {})).toBeNull();
	});

	it('lets the user pick when more than one file matches, and guesses nothing', async () => {
		const { saved, describe, call } = setup();
		const question = describe(ALLOW, { name: 'todo' })!;
		expect(question).toMatchObject({
			title: 'Read one of these files',
			choices: [
				'~/Drive/todo.md',
				'~/Notes/To-do.md',
				'~/Work/app/TODO.md',
				'~/Notes/todo archive.md'
			]
		});
		await expect(call('allow_file', { name: 'todo' })).rejects.toThrow('was not asked');
		question.picked!(2);
		expect(await call('allow_file', { name: 'todo' })).toContain('~/Work/app/TODO.md');
		expect(saved).toEqual([['~/Work/app/TODO.md']]);
	});

	it('says how many files it left out of a long list', () => {
		const many = Array.from({ length: 8 }, (_, i) => put(`Plans/plan ${i}.md`, '', 1000 + i));
		const { describe } = setup();
		const question = describe(ALLOW, { name: 'plan' })!;
		expect(question.choices).toHaveLength(6);
		expect(question.detail).toContain('2 more files match');
		for (const file of many) fs.rmSync(file);
	});

	it('reads only what is on the list', async () => {
		const { call } = setup([todo]);
		expect(await call('read_file', { path: todo })).toBe('- [ ] Call the plumber\n');
		for (const path of [older, secret, `${todo}/../../.ssh/id_rsa`])
			await expect(call('read_file', { path })).rejects.toThrow('does not let Sail read');
	});

	it('always asks for a new file, and counts what a file says as text from outside', () => {
		expect(runsUnasked(ALLOW, [], own)).toBe(false);
		expect(sourceOf('mcp__lull__read_file')).toBe('lull');
		const tools = parseConfig({ tools: { files: ['~/Notes/To-do.md'] } }).config.tools;
		expect(allowedTools(tools)).toEqual([
			'mcp__lull__read_file',
			'mcp__lull__list_commands',
			'mcp__lull__list_timers'
		]);
		const options = { command: 'claude', model: 'sonnet', tools: [] };
		const mcp = { ...tools, file: 'f', allowed: [] };
		const args = claudeArgs(options, { instructions: 'i', resume: null }, mcp);
		expect(args[args.indexOf('--append-system-prompt') + 1]).toContain(
			'lets you read: ~/Notes/To-do.md.'
		);
		expect(parseConfig({ tools: { files: ['todo.md'] } })).toMatchObject({
			problems: [expect.stringContaining('tools.files')],
			config: { tools: { files: [] } }
		});
	});
});
