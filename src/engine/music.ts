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
/** It fetches the songs of a vibe or a playlist first, and gives up after 15 seconds. */
const PLAY_WITHIN_MS = 16_000;
const START_WITHIN_MS = 15_000;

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

const NOT_RUNNING = new Set(['ENOENT', 'ECONNREFUSED']);

/**
 * Plays a vibe or a playlist by its name, or pauses or resumes. `open` starts Lull Music when it
 * is not running yet.
 */
export async function playNamed(play: string, open: () => Promise<unknown>): Promise<void> {
	const ready = await call('now_playing', {}, LOOK_WITHIN_MS).catch((e) => {
		if (!NOT_RUNNING.has((e as NodeJS.ErrnoException).code ?? '')) throw e;
		return null;
	});
	if (ready === null) {
		// Nothing plays, so there is nothing to pause.
		if (play === 'pause') return;
		await open();
		await answers();
	}
	if (play === 'pause' || play === 'resume') return void (await call(play, {}, ACT_WITHIN_MS));
	const isVibe = (await call('list_vibes', {}, ACT_WITHIN_MS))
		.split('\n')
		.some((line) => line.toLowerCase().startsWith(`- ${play.toLowerCase()} (id `));
	await (isVibe
		? call('play_vibe', { vibe: play }, PLAY_WITHIN_MS)
		: call('play_playlist', { playlist: play }, PLAY_WITHIN_MS));
}

/** Resolves once Lull Music, which was just started, answers. */
async function answers(): Promise<void> {
	const until = Date.now() + START_WITHIN_MS;
	for (;;) {
		try {
			return void (await call('now_playing', {}, LOOK_WITHIN_MS));
		} catch {
			if (Date.now() > until) throw new Error('Lull Music did not start.');
			await new Promise((r) => setTimeout(r, 300));
		}
	}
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
