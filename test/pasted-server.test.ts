import { describe, expect, it } from 'vitest';
import { readPasted, toFields, withFields } from '../src/core/servers/pasted.ts';

const one = (text: string) => {
	const all = readPasted(text);
	expect(all, text).toHaveLength(1);
	return all[0]!;
};

describe('what people copy from the page of a tool', () => {
	it('reads a link', () => {
		expect(one('https://mcp.notion.com/mcp')).toEqual({
			name: 'notion',
			launch: { type: 'http', url: 'https://mcp.notion.com/mcp', headers: {} },
			fields: [],
			blanks: []
		});
		expect(one(' https://mcp.linear.app/sse\n').launch).toMatchObject({ type: 'sse' });
		expect(one('http://homeassistant.local:8123/mcp_server/sse').name).toBe('homeassistant');
		expect(one('http://127.0.0.1:3845/mcp').name).toBe('my-tool');
	});

	it('reads the JSON for Claude, Cursor and VS Code, whole or in part', () => {
		const inner =
			'"github": { "command": "docker", "args": ["run", "-i", "--rm", "-e", "GITHUB_TOKEN", "ghcr.io/github/github-mcp-server"], "env": { "GITHUB_TOKEN": "<YOUR_TOKEN>" }, }';
		const forms = [
			`{ "mcpServers": { ${inner} } }`,
			`\`\`\`json\n{ "servers": { ${inner} } }\n\`\`\``,
			`{ "mcp": { "servers": { ${inner} } } }`,
			`"mcpServers": { ${inner} }`,
			`{ ${inner} }`,
			`${inner},`,
			`{\n// your token goes here\n${inner} }`
		];
		for (const form of forms) {
			const server = one(form);
			expect(server.name).toBe('github');
			expect(server.launch).toMatchObject({ command: 'docker' });
			expect(server.fields).toEqual([{ key: 'GITHUB_TOKEN', value: '', prefix: '' }]);
			expect(server.blanks).toEqual([]);
		}
		const bare = one('{ "command": ["npx", "-y", "@playwright/mcp@latest"], "environment": {} }');
		expect(bare).toMatchObject({
			name: 'playwright',
			launch: { command: 'npx', args: ['-y', '@playwright/mcp@latest'] }
		});
		expect(one('{ "docs": { "serverUrl": "https://docs.example.com/mcp" } }').name).toBe('docs');
	});

	it('reads every server of a list', () => {
		const list = '{"mcpServers": {"a": {"command": "x"}, "b": {"url": "https://b.example/mcp"}}}';
		expect(readPasted(list).map((s) => s.name)).toEqual(['a', 'b']);
	});

	it('reads the command to add it to Claude Code', () => {
		expect(one('claude mcp add --transport http sentry https://mcp.sentry.dev/mcp')).toMatchObject({
			name: 'sentry',
			launch: { type: 'http', url: 'https://mcp.sentry.dev/mcp' }
		});
		expect(
			one('claude mcp add airtable -e AIRTABLE_API_KEY=YOUR_KEY -- npx -y airtable-mcp-server')
		).toMatchObject({
			name: 'airtable',
			launch: { command: 'npx', args: ['-y', 'airtable-mcp-server'] },
			fields: [{ key: 'AIRTABLE_API_KEY', value: '' }]
		});
		expect(
			one(
				'claude mcp add -t http github https://api.githubcopilot.com/mcp \\\n  -H "Authorization: Bearer YOUR_GITHUB_PAT"'
			)
		).toMatchObject({
			name: 'github',
			launch: { url: 'https://api.githubcopilot.com/mcp' }
		});
		expect(
			one(`claude mcp add-json weather '{"type":"http","url":"https://weather.example/mcp"}'`)
		).toMatchObject({ name: 'weather', launch: { url: 'https://weather.example/mcp' } });
	});

	it('reads a plain command and finds a name in it', () => {
		const names: [string, string][] = [
			['npx -y @modelcontextprotocol/server-filesystem /home/me/Notes', 'filesystem'],
			['$ npx -y @upstash/context7-mcp@latest', 'context7'],
			['npx -y @notionhq/notion-mcp-server', 'notion'],
			['uvx mcp-server-git', 'git'],
			['docker run -i --rm mcp/brave-search', 'brave-search'],
			['uv run --script /home/me/thunderbird-mcp/server.py', 'thunderbird'],
			['node "/home/me/my tools/dist/index.js"', 'my-tools'],
			['lull-music-mcp', 'my-lull-music'],
			['# install it first\nspotify-mcp --stdio', 'spotify']
		];
		for (const [command, name] of names) expect(one(command).name, command).toBe(name);
		expect(one('API_KEY=abc FOO="a b" npx -y some-mcp').fields).toEqual([
			{ key: 'API_KEY', value: 'abc', prefix: '' },
			{ key: 'FOO', value: 'a b', prefix: '' }
		]);
	});

	it('says what the user still has to replace', () => {
		expect(one('npx -y @modelcontextprotocol/server-filesystem /path/to/folder').blanks).toEqual([
			'/path/to/folder'
		]);
		expect(one('https://<your-site>.example.com/mcp').blanks).toEqual(['<your-site>']);
		expect(one('npx -y tool --key ${API_KEY}').blanks).toEqual(['${API_KEY}']);
	});

	it('finds nothing in an empty box or in broken JSON', () => {
		for (const text of ['', '  \n', '{ "mcpServers": ', '{ "theme": "dark" }', '[]'])
			expect(readPasted(text), text).toEqual([]);
	});
});

describe('the keys of a tool', () => {
	it('puts Bearer in front of a key once', () => {
		const { launch, fields } = one(
			'{ "a": { "url": "https://a.example/mcp", "headers": { "Authorization": "Bearer <token>" } } }'
		);
		expect(fields).toEqual([{ key: 'Authorization', value: '', prefix: 'Bearer ' }]);
		const headers = (value: string) =>
			(withFields(launch, [{ ...fields[0]!, value }]) as { headers: object }).headers;
		expect(headers(' abc ')).toEqual({ Authorization: 'Bearer abc' });
		expect(headers('Bearer abc')).toEqual({ Authorization: 'Bearer abc' });
	});

	it('comes back the same when a saved server is opened again', () => {
		const launch = { command: 'npx', args: ['x'], env: { A: '1', B: 'Bearer 2' } };
		expect(withFields(launch, toFields(launch))).toEqual(launch);
	});
});
