import { renderUnicodeCompact } from 'uqr';
import type { Client } from '../client.ts';
import type { Phone } from '../core/protocol.ts';
import { fail, out, withClient } from './shell.ts';

const USAGE = 'Usage: lull-sail phone [list | remove <number> | on | off]';

export async function phoneCommand([action = 'pair', ...rest]: string[]) {
	await withClient(async (c) => {
		switch (action) {
			case 'pair':
				return pair(c);
			case 'list':
				return list(await c.call('phones'));
			case 'remove': {
				const phones = await c.call('phones');
				const phone = phones[Number(rest[0]) - 1];
				if (!phone) return fail(`Pick a number from: lull-sail phone list`);
				await c.call('removePhone', { id: phone.id });
				return out(`Removed ${phone.name}. It cannot reach Sail any more.`);
			}
			case 'on':
			case 'off':
				await c.call('configure', { patch: { phone: { enabled: action === 'on' } } });
				return out(
					action === 'on' ? 'Paired phones can reach Sail.' : 'Off. No phone can reach Sail.'
				);
			default:
				fail(USAGE);
		}
	});
}

function list(phones: Phone[]) {
	if (!phones.length) return out('No phone yet. Pair one with: lull-sail phone');
	phones.forEach((p, i) =>
		out(
			`${i + 1}  ${p.name}, since ${new Date(p.addedAt).toLocaleDateString()}${p.connected ? ', connected' : ''}`
		)
	);
}

async function pair(c: Client) {
	const before = new Set((await c.call('phones')).map((p) => p.id));
	await c.call('configure', { patch: { phone: { enabled: true } } });
	const invite = await c.call('pairPhone').catch(async (e: Error) => {
		const problem = (await c.call('status')).problems.find((p) => p.code === 'phones');
		return fail(problem?.message ?? e.message);
	});
	out(renderUnicodeCompact(invite.qr));
	out('\nScan this with the Lull Sail app on your phone. Or type it there:');
	out(`  PC    ${invite.hosts.map((h) => `${h}:${invite.port}`).join(' or ')}`);
	out(`  Code  ${invite.code}`);
	if (invite.firewall) out(`\nYour firewall may keep the phone out. Open it: ${invite.firewall}`);
	out('\nThe code works once, for five minutes. Ctrl+C stops waiting.');
	while (Date.now() < invite.expiresAt) {
		await new Promise((r) => setTimeout(r, 1000));
		const added = (await c.call('phones')).find((p) => !before.has(p.id));
		if (added) return out(`\nPaired with ${added.name}. Turn phones off with: lull-sail phone off`);
	}
	fail('\nThe code is no longer valid. Run this again for a new one.');
}
