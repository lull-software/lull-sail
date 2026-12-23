import { connect } from 'node:net';
import path from 'node:path';
import { quickPlan } from '../core/orders/plan.ts';
import type { QuickCommand } from '../core/orders/command.ts';

// Sail's direct line to Lull Music, for the orders it carries out itself. Lull Music answers here
// for its own MCP server, `lull-music-mcp`: one call per connection, a line of JSON each way. If it
// ever answers differently, the request goes to the provider, which uses that server.

const SOCKET = path.join(process.env.XDG_RUNTIME_DIR ?? '/nonexistent', 'lull-music.sock');
const LOOK_WITHIN_MS = 500;
/** Lull Music gives a song five seconds to load. */
const ACT_WITHIN_MS = 6_000;

function call(tool: string, args: Record<string, unknown>, within: number): Promise<string> {
	return new Promise((resolve, reject) => {
		const socket = connect(SOCKET);
		const timer = setTimeout(() => socket.destroy(new Error('no answer in time')), within);
		let answer = '';
		socket.setEncoding('utf8');
		socket.on('connect', () => socket.write(`${JSON.stringify({ tool, arguments: args })}\n`));
		socket.on('data', (chunk: string) => (answer += chunk));
		socket.on('error', reject);
		socket.on('close', () => {
			clearTimeout(timer);
			try {
				const { text, error } = JSON.parse(answer) as { text: string; error: boolean };
				if (error || typeof text !== 'string') throw new Error(String(text));
				resolve(text);
			} catch (e) {
				reject(e as Error);
			}
		});
	});
}

/** Whether Lull Music plays right now. */
export const musicPlays = (): Promise<boolean> =>
	call('now_playing', {}, LOOK_WITHIN_MS).then(
		(now) => /^(?:Playing|Starting) "/m.test(now),
		() => false
	);

/**
 * Carries out a command. Null when it is for the provider after all. `start` is asked just before it
 * happens, and can still call it off. Without a `reply` it may or may not have happened.
 */
export async function runQuick(
	command: QuickCommand,
	start: () => boolean
): Promise<{ reply: string | null; note: string } | null> {
	const plan = await call('now_playing', {}, LOOK_WITHIN_MS).then(
		(now) => quickPlan(command, now),
		() => null
	);
	if (!plan || !start()) return null;
	try {
		for (const [tool, args] of plan.calls) await call(tool, args, ACT_WITHIN_MS);
		return plan;
	} catch {
		const tried = plan.calls.map(([tool]) => tool).join(', ');
		return {
			reply: null,
			note: `already called ${tried}, but Lull Music did not confirm it: look at now_playing before you do it again`
		};
	}
}
