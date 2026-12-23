import { fail, out, withClient } from './shell.ts';

export async function speakersCommand(args: string[]) {
	await withClient(async (c) => {
		let list = await c.call('speakers');
		if (args.length) {
			const reset = args.join() === 'default';
			const picked = args.map((arg) => list[Number(arg) - 1]?.name);
			if (!reset && !picked.every(Boolean))
				fail(`Pick numbers from 1 to ${list.length}, or default.`);
			await c.call('configure', { patch: { speakers: reset ? [] : picked } });
			list = await c.call('speakers');
		}
		const chosen = (await c.call('config')).config.speakers;
		list.forEach((s, i) => {
			const on = chosen.length ? chosen.includes(s.name) : s.default;
			const notes = [s.default && 'default', !s.connected && 'not connected'].filter(Boolean);
			out(
				`${on ? '*' : ' '} ${i + 1}  ${s.description}${notes.length ? ` (${notes.join(', ')})` : ''}`
			);
		});
		out();
		out(
			chosen.length
				? 'Sail talks on the ones marked *, all at once, or on the default output when none of them is connected.'
				: "Sail talks on the system's default output."
		);
		out('Pick with: lull-sail speakers 1 3, or: lull-sail speakers default');
	});
}
