import { parseArgs } from 'node:util';
import type { Client } from '../client.ts';
import type { RouteId } from '../core/types.ts';
import { connectOrFail, fail, out, withClient } from './shell.ts';
import { describe, listed, turnLine } from './show.ts';

// What the user tells Sail from the terminal: a request, an answer, a switch.

export async function sayCommand(args: string[]) {
	const { values, positionals } = parseArgs({
		args,
		allowPositionals: true,
		options: { idea: { type: 'boolean', default: false } }
	});
	const text = positionals.join(' ').trim();
	if (!text) fail('Usage: lull-sail say [--idea] <text>');
	const route: RouteId = values.idea ? 'idea' : 'ask';
	await showAnswer((c) => c.call('say', { text, route }));
}

export const welcomeCommand = () => showAnswer((c) => c.call('welcome'));

async function showAnswer(start: (c: Client) => Promise<{ turnId: string }>) {
	const client = await connectOrFail();
	let turnId: string | null = null;
	client.onEvent((e) => {
		if (e.event !== 'turn' || e.data.id !== turnId) return;
		out(e.data.status === 'done' ? e.data.reply : turnLine(e.data));
		if (e.data.note) out(`\nSaved to ${e.data.note}`);
		client.close();
		process.exitCode = e.data.status === 'done' ? 0 : 1;
	});
	await client.call('subscribe');
	try {
		({ turnId } = await start(client));
	} catch (e) {
		fail((e as Error).message);
	}
}

export async function answerCommand(allow: boolean, args: string[]) {
	await withClient(async (c) => {
		const s = await c.call('status');
		if (!s.question) return fail('Sail is not asking anything.');
		const { title, choices } = s.question;
		const choice = allow && choices ? Number(args[0]) : undefined;
		if (choices && allow && !choices[choice! - 1]) return fail(`${title}\n${listed(choices)}`);
		await c.call('answer', { allow, choice });
		out(`${allow ? 'Allowed' : 'Denied'}: ${choice ? choices![choice - 1] : title}`);
	});
}

export async function switchCommand(method: 'mute' | 'unmute' | 'toggle' | 'cancel') {
	await withClient(async (c) => out(describe(await c.call(method))));
}
