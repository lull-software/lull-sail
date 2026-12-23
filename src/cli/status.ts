import { parseArgs } from 'node:util';
import type { ServerEvent } from '../core/protocol.ts';
import { connectOrFail, out, withClient } from './shell.ts';
import { describe, turnLine } from './show.ts';

// What Sail does now, live, and what it was asked before.

export async function statusCommand(args: string[]) {
	const { values } = parseArgs({
		args,
		options: { json: { type: 'boolean', default: false } }
	});
	await withClient(async (c) => {
		const s = await c.call('status');
		if (values.json) return out(JSON.stringify(s, null, 2));
		out(describe(s));
		out(`Provider: ${s.provider}`);
		out(
			`Speech: ${s.engines.listen}${s.engines.request ? `, requests: ${s.engines.request}` : ''}`
		);
		out(`Gate: ${s.engines.gate ?? 'wake word and idea phrases only'}`);
		const up = (Date.now() - s.stats.startedAt) / 1000;
		out(
			`Heard ${s.stats.utterances} utterances in ${Math.round(s.stats.audioSeconds)} s of audio; ` +
				`${s.stats.gated} were for Sail, ${s.stats.turns} requests sent.`
		);
		out(
			`CPU ${s.stats.cpuPercent}% of one core lately (${s.stats.cpuSeconds.toFixed(1)} s in ${Math.round(up)} s), memory ${s.stats.rssMb} MB.`
		);
		for (const p of s.problems) out(`Problem: ${p.message}`);
	});
}

export async function watchCommand(args: string[]) {
	const { values } = parseArgs({
		args,
		options: { json: { type: 'boolean', default: false } }
	});
	const client = await connectOrFail();
	let last = '';
	const show = (e: ServerEvent) => {
		if (values.json) return out(JSON.stringify(e));
		if (e.event === 'turn') return out(turnLine(e.data));
		const line = describe(e.data);
		if (line !== last) out(`${new Date().toLocaleTimeString()}  ${line}`);
		last = line;
	};
	client.onEvent(show);
	client.onClose(() => process.exit(0));
	show({ event: 'status', data: await client.call('subscribe') });
}

export async function historyCommand(args: string[]) {
	const { values } = parseArgs({
		args,
		options: {
			n: { type: 'string', short: 'n', default: '20' },
			json: { type: 'boolean', default: false }
		}
	});
	await withClient(async (c) => {
		const turns = await c.call('history', { limit: Number(values.n) || 20 });
		if (values.json) return out(JSON.stringify(turns, null, 2));
		if (!turns.length) return out('Nothing asked yet.');
		for (const t of turns) out(turnLine(t) + '\n');
	});
}
