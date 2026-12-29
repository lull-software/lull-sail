import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sampleHistory, sampleStatus, startFakeDaemon } from '../../app/scripts/fake-daemon.mjs';
import { connect } from '../../src/client.ts';
import { createPhoneLink } from '../../src/engine/phones/link.ts';

// A PC to try the phone app with: the real phone link in front of the desktop app's stand-in
// daemon, on this computer only. It listens to nothing and asks nobody. Some sentences make it act:
//   "ask me"     asks for a yes or no        "which one"  asks to pick from a list
//   "go away"    is unreachable for 8 s      "remove me"  removes the phone
// Usage: node mobile/scripts/fake-pc.ts [file for the code]

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sail-pc-'));
const socket = path.join(dir, 's.sock');
const fake = await startFakeDaemon(socket, {
	history: sampleHistory(),
	status: { ...sampleStatus(), turn: null }
});

let enabled = true;
const link = createPhoneLink({
	settings: () => ({ enabled, port: 47_800, host: '127.0.0.1' }),
	file: path.join(dir, 'phones.json'),
	setProblem: (message) => message && console.error(message),
	changed: () => console.log('phones', JSON.stringify(link.count()))
});

const question = (fields: { title: string; detail: string; choices?: string[] }) =>
	setTimeout(
		() => fake.set({ phase: 'thinking', question: { id: 'q', askedAt: Date.now(), ...fields } }),
		300
	);

function act(text: string) {
	if (/ask me/i.test(text))
		question({
			title: 'Use create_event from calendar',
			detail: 'title: Dentist\nstart: Friday 10:00\nlength: 30 minutes'
		});
	if (/which one/i.test(text))
		question({
			title: 'Read one of these files',
			detail: '',
			choices: ['~/Notes/todo.md', '~/Work/todo website.md']
		});
	if (/remove me/i.test(text))
		setTimeout(() => link.list().forEach((p) => link.remove(p.id)), 1500);
	if (/go away/i.test(text))
		setTimeout(async () => {
			enabled = false;
			await link.refresh();
			setTimeout(() => {
				enabled = true;
				void link.refresh();
			}, 8000);
		}, 1500);
}

await link.start({
	async call(method, params, dictation) {
		if (method === 'transcribe') {
			const { audio, more } = params as { audio: string; more?: boolean };
			return { text: await dictation.add(audio, more === true) };
		}
		const client = await connect(socket);
		try {
			if (method === 'say') act((params as { text: string }).text);
			return await client.call(method === 'subscribe' ? 'status' : method, params as never);
		} finally {
			client.close();
		}
	},
	subscribe(send) {
		const client = connect(socket).then(async (c) => {
			c.onEvent(send);
			await c.call('subscribe');
			return c;
		});
		return () => void client.then((c) => c.close());
	},
	transcribe: async (samples) => {
		console.log('sound', (samples.length / 16_000).toFixed(1), 's');
		return 'How far away is the moon?';
	}
});

const { code } = await link.pair();
if (process.argv[2]) fs.writeFileSync(process.argv[2], code);
console.log(`Pair with 127.0.0.1 (10.0.2.2 in the Android emulator) and ${code}`);
