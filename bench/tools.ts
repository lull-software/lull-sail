import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseConfig } from '../src/core/config.ts';
import { instructionsFor } from '../src/core/prompts.ts';
import { claudeArgs, claudeParser, type ClaudeMcp } from '../src/engine/providers/claude.ts';
import { startClaude } from '../src/engine/providers/claude-process.ts';
import { onPath } from '../src/engine/proc.ts';

// Which server Claude reaches for first, and how soon, with and without the note that says what
// each server is for. Nine stand-in servers, 36 requests, each in a new conversation that ends at
// the first tool. Needs a signed-in Claude Code. Usage: node bench/tools.ts [rounds]

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (name: string) => JSON.parse(fs.readFileSync(path.join(here, 'tools', name), 'utf8'));
const rounds = Number(process.argv[2] ?? 1);
const AT_ONCE = 8;

type Sample = { category: string; about: string; tools: Record<string, string> };
const samples = read('servers.json') as Record<string, Sample>;
const requests = read('requests.json') as Record<string, string[]>;
const servers = Object.fromEntries(
	Object.entries(samples).map(([name, { category, about, tools }]) => [
		name,
		{
			command: process.execPath,
			args: [path.join(here, 'tools/server.mjs')],
			env: { TOOLS: JSON.stringify(tools) },
			category,
			about
		}
	])
);
const { config, problems } = parseConfig({ tools: { servers } });
if (problems.length) throw new Error(problems.join('\n'));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lull-tools-'));
const file = path.join(dir, 'mcp.json');
const mcpServers = Object.fromEntries(
	Object.entries(servers).map(([name, { command, args, env }]) => [name, { command, args, env }])
);
fs.writeFileSync(file, JSON.stringify({ mcpServers }));
const claude = onPath('claude');
if (!claude) throw new Error('Claude Code is not installed.');

const all = Object.keys(servers).map((name) => `mcp__${name}`);
const options = { command: 'claude', model: 'sonnet', tools: ['WebSearch', 'WebFetch'] };
const instructions = instructionsFor('ask', ['sail']);

/** The first tool Claude calls, or "no tool", and the time from the question. */
async function first(request: string, noted: boolean): Promise<{ tool: string; ms: number }> {
	const mcp: ClaudeMcp = {
		file,
		allowed: all,
		servers: noted ? config.tools.servers : {},
		files: [],
		t3: false,
		desktop: false,
		music: false,
		recall: false
	};
	const args = claudeArgs(options, { instructions, resume: null }, mcp);
	args.splice(args.indexOf('--permission-prompt-tool'), 2);
	const running = startClaude(claude!, args, dir, null);
	// Claude Code and its servers are up before the question, as Sail's spare is.
	await new Promise((resolve) => setTimeout(resolve, 3000));
	const asked = performance.now();
	return new Promise((resolve, reject) => {
		const done = (tool: string) => {
			resolve({ tool, ms: performance.now() - asked });
			running.close();
			run.abort();
		};
		const run = running.ask(request, claudeParser(null, done), () => {});
		run.done.then(
			() => done('no tool'),
			(e) => (e.code === 'aborted' ? null : reject(e))
		);
	});
}

const jobs = Array.from({ length: rounds }, () =>
	Object.entries(requests).flatMap(([server, list]) =>
		list.flatMap((request) => [true, false].map((noted) => ({ server, request, noted })))
	)
).flat();
const results: { noted: boolean; right: boolean; ms: number }[] = [];
await Promise.all(
	Array.from({ length: AT_ONCE }, async () => {
		for (let job = jobs.shift(); job; job = jobs.shift()) {
			const { tool, ms } = await first(job.request, job.noted);
			const right = tool.startsWith(`mcp__${job.server}__`);
			results.push({ noted: job.noted, right, ms });
			if (!right) console.log(`${job.noted ? 'with   ' : 'without'}  ${job.request}  ${tool}`);
		}
	})
);
for (const noted of [false, true]) {
	const mine = results.filter((r) => r.noted === noted);
	const right = mine.filter((r) => r.right);
	const ms = right.map((r) => r.ms).sort((a, b) => a - b);
	console.log(
		`${noted ? 'with the note   ' : 'without the note'}  ${right.length} of ${mine.length} right, ` +
			`first tool after ${Math.round(ms[ms.length >> 1])} ms (median)`
	);
}
fs.rmSync(dir, { recursive: true });
process.exit(0);
