import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { hasFolder, withoutFolder } from '../src/core/servers/folder.ts';

const initialize = (capabilities: object) =>
	JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { capabilities } });

describe('a server the user gave a folder', () => {
	it('is one with a path among its arguments', () => {
		const args = (...list: string[]) => hasFolder({ command: 'npx', args: list, env: {} });
		expect(args('-y', '@modelcontextprotocol/server-filesystem', '/home/me/Notes')).toBe(true);
		expect(args('-y', 'files', '~/Notes')).toBe(true);
		expect(args('-y', '@modelcontextprotocol/server-memory')).toBe(false);
		expect(hasFolder({ type: 'http', url: 'https://x.example/mcp', headers: {} })).toBe(false);
	});

	it('is not offered the folder of Claude Code, and gets every other message unchanged', () => {
		expect(withoutFolder(initialize({ roots: { listChanged: true }, elicitation: {} }))).toBe(
			initialize({ elicitation: {} })
		);
		for (const line of [
			initialize({ elicitation: {} }),
			'{"method": "tools/call", "params": {"text": "\\"roots\\""}}',
			'{"method": "tools/call", "params": {"roots": 1}}',
			'not "roots" JSON'
		]) {
			expect(withoutFolder(line)).toBe(line);
		}
	});

	it('runs, answers and stops as it would without Sail in between', async () => {
		const echo = `process.stdin.on('data', (d) => process.stdout.write(d)).on('end', () => process.exit(3))`;
		const run = fileURLToPath(new URL('../src/mcp-run.ts', import.meta.url));
		const proc = spawn(process.execPath, [run, process.execPath, '-e', echo, '--', '/notes']);
		const lines = createInterface({ input: proc.stdout })[Symbol.asyncIterator]();
		proc.stdin.write(initialize({ roots: {} }) + '\n');
		expect((await lines.next()).value).toBe(initialize({}));
		proc.stdin.write('{"method":"tools/list"}\n');
		expect((await lines.next()).value).toBe('{"method":"tools/list"}');
		proc.stdin.end();
		expect((await once(proc, 'exit'))[0]).toBe(3);
	});
});
