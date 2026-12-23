import { createInterface } from 'node:readline';

// A stand-in MCP server for bench/tools.ts. TOOLS holds the names and descriptions it offers.
const tools = Object.entries(JSON.parse(process.env.TOOLS)).map(([name, description]) => ({
	name,
	description,
	inputSchema: { type: 'object', properties: { text: { type: 'string' } } }
}));
const RESULTS = {
	initialize: (m) => ({
		protocolVersion: m.params.protocolVersion,
		capabilities: { tools: {} },
		serverInfo: { name: 'stand-in', version: '1' }
	}),
	'tools/list': () => ({ tools }),
	'tools/call': () => ({ content: [{ type: 'text', text: 'Nothing found.' }] })
};
createInterface({ input: process.stdin }).on('line', (line) => {
	const m = JSON.parse(line);
	if (m.id === undefined) return;
	const result = RESULTS[m.method]?.(m) ?? {};
	process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + '\n');
});
