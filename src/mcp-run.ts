import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { withoutFolder } from './core/servers/folder.ts';

// Runs an MCP server between Claude Code and itself: node mcp-run.ts <command> [<argument>...].
// Everything passes unchanged, except Claude Code's offer of its own folder. See core/servers/folder.ts.

const [command = '', ...args] = process.argv.slice(2);
const server = spawn(command, args, { stdio: ['pipe', 'inherit', 'inherit'] });
server.on('error', (e) => {
	console.error(e.message);
	process.exit(1);
});
server.on('exit', (code) => process.exit(code ?? 1));
server.stdin.on('error', () => {});
for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP'] as const) {
	process.on(signal, () => server.kill(signal));
}
createInterface({ input: process.stdin })
	.on('line', (line) => server.stdin.write(withoutFolder(line) + '\n'))
	.on('close', () => server.stdin.end());
