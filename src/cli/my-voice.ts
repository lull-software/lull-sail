import { parseArgs } from 'node:util';
import type { Speaking, Status } from '../core/protocol.ts';
import { connectOrFail, fail, out, withClient } from './shell.ts';

const SENTENCES = [
	'Hey Sail, what is the weather going to be like tomorrow?',
	'Put on some quiet music and turn it down a little.',
	'I have an idea for a small game about a lighthouse.',
	'Hey Sail, remind me what I still have to do today.',
	'Yes, go ahead and send that message to my friend.',
	'The train leaves at a quarter past nine from platform four.',
	'Stop, that is not what I meant, please try it again.',
	'Hey Sail, open the browser and look up a good recipe.'
];

export async function myVoiceCommand(args: string[]) {
	const { values, positionals } = parseArgs({
		args,
		allowPositionals: true,
		options: { other: { type: 'boolean', default: false } }
	});
	const action = positionals[0] ?? 'status';
	if (action === 'teach') return teachVoice(values.other ? 'other' : 'me');
	if (action === 'test') return testVoice();
	await withClient(async (c) => {
		const { myVoice } = await c.call('status');
		if (action === 'on' || action === 'off') {
			if (action === 'on' && !myVoice.taught)
				fail('Teach Sail your voice: lull-sail my-voice teach');
			await c.call('configure', { patch: { myVoice: { only: action === 'on' } } });
		} else if (action === 'forget') await c.call('forgetVoice');
		else if (action !== 'status')
			fail('Usage: lull-sail my-voice [teach [--other] | test | on | off | forget]');
		const now = (await c.call('status')).myVoice;
		out(now.only ? 'Sail answers only your voice.' : 'Sail answers everyone.');
		out(
			`Your voice: ${now.taught ? 'known' : 'not known. Teach it with: lull-sail my-voice teach'}`
		);
		if (now.taught)
			out(
				`A voice like yours: ${now.other ? 'known, and never answered' : 'none. Add one with: lull-sail my-voice teach --other'}`
			);
	});
}

async function teachVoice(who: Speaking) {
	const client = await connectOrFail();
	out(
		who === 'me'
			? 'Read these out where you usually talk to Sail, in your normal voice, with nobody else talking.'
			: 'Let the other person read these out, where they usually sit. Ask them first: Sail keeps numbers that describe their voice, on this computer only.'
	);
	out('Sail saves no sound. Ctrl+C stops.\n');
	let shown = -1;
	const show = (s: Status) => {
		const { teaching } = s.myVoice;
		if (!teaching || teaching.done === shown || teaching.done === teaching.total) return;
		shown = teaching.done;
		out(`${shown + 1}/${teaching.total}  ${SENTENCES[shown % SENTENCES.length]}`);
	};
	client.onEvent((e) => e.event === 'status' && show(e.data));
	process.on('SIGINT', () => void client.call('cancel'));
	try {
		await client.call('subscribe');
		await client.call('teachVoice', { who });
	} catch (e) {
		fail(`\n${(e as Error).message}`);
	}
	out(
		who === 'me'
			? '\nDone. Sail now answers only your voice. Check it with: lull-sail my-voice test'
			: '\nDone. Sail never answers that voice. Let both of you check it with: lull-sail my-voice test'
	);
	client.close();
}

async function testVoice() {
	const client = await connectOrFail();
	const { myVoice } = await client.call('subscribe');
	if (!myVoice.only || !myVoice.taught)
		fail('Teach Sail your voice first: lull-sail my-voice teach');
	const { match } = (await client.call('config')).config.myVoice;
	let last = myVoice.last?.at;
	out(
		`Talk, and let others talk. From ${match} up counts as you. Sail still answers. Ctrl+C stops.\n`
	);
	client.onEvent((e) => {
		const heard = e.event === 'status' ? e.data.myVoice.last : null;
		if (!heard || heard.at === last) return;
		last = heard.at;
		out(`${heard.score.toFixed(2)}  ${heard.match ? 'you' : 'not you, ignored'}`);
	});
	client.onClose(() => process.exit(0));
}
