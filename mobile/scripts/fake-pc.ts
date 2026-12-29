import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
	SAMPLE_ROUTINES,
	sampleHistory,
	sampleStatus,
	startFakeDaemon
} from '../../app/scripts/fake-daemon.mjs';
import { connect } from '../../src/client.ts';
import type { ModelFile } from '../../src/core/protocol.ts';
import { EXAMPLES } from '../../src/core/routines/examples.ts';
import type { Routine } from '../../src/core/routines/routine.ts';
import { createPhoneLink } from '../../src/engine/phones/link.ts';

// A PC to try the phone app with: the real phone link in front of the desktop app's stand-in
// daemon, on this computer only. It listens to nothing and asks nobody. Some sentences make it act:
//   "ask me"     asks for a yes or no        "which one"  asks to pick from a list
//   "go away"    is unreachable for 15 s     "remove me"  removes the phone
//   "one there"  sets a timer on the PC
// Usage: node mobile/scripts/fake-pc.ts [file for the code]
// SAIL_MODEL is a folder with the intent model to hand out. Without it the phone gets one of the
// same size that runs but understands nothing.

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sail-pc-'));
const socket = path.join(dir, 's.sock');

/** Short enough to sit through. */
const STRETCH: Routine = {
	enabled: true,
	phrases: ['Time to stretch'],
	steps: [
		{ do: 'exercise', name: 'Neck rolls', sets: 1, reps: 5, rest: 0 },
		{ do: 'exercise', name: 'Reach for the sky', sets: 2, seconds: 8, rest: 6 }
	]
};
const fake = await startFakeDaemon(socket, {
	history: sampleHistory(),
	routines: { ...SAMPLE_ROUTINES, Workout: EXAMPLES.Workout, Stretch: STRETCH },
	status: { ...sampleStatus(), turn: null }
});

const MODEL = process.env.SAIL_MODEL;
const PART = 384 * 1024;
/** The size of a model with eleven labels, which intent-2 was. */
const BLANK_WEIGHTS = 22_881_480;
const BLANK_VOCAB = 30_522;

/** Zeros are a model too: every sentence points the same way, and the last line says "no". */
function blankModel(): Record<ModelFile, Buffer> {
	const weights = Buffer.alloc(BLANK_WEIGHTS);
	weights.writeFloatLE(-9, BLANK_WEIGHTS - 4);
	const vocab = ['[PAD]', '[UNK]', '[CLS]', '[SEP]'];
	for (let i = vocab.length; i < BLANK_VOCAB; i++) vocab.push(`word${i}`);
	return { 'weights.bin': weights, 'vocab.txt': Buffer.from(vocab.join('\n') + '\n') };
}
const model: Record<ModelFile, Buffer> = MODEL
	? {
			'weights.bin': fs.readFileSync(path.join(MODEL, 'weights.bin')),
			'vocab.txt': fs.readFileSync(path.join(MODEL, 'vocab.txt'))
		}
	: blankModel();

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
			}, 15_000);
		}, 1500);
}

await link.start({
	async call(method, params, dictation) {
		if (method === 'transcribe') {
			const { audio, more } = params as { audio: string; more?: boolean };
			return { text: await dictation.add(audio, more === true) };
		}
		if (method === 'modelFile') {
			const { file, from } = params as { file: ModelFile; from: number };
			const data = model[file].subarray(from, from + PART).toString('base64');
			return { size: model[file].length, data };
		}
		const client = await connect(socket);
		try {
			if (method === 'commands') return { ...(await client.call(method)), model: 'demo' };
			if (method === 'say') {
				const { text } = params as { text: string };
				act(text);
				if (/one there/i.test(text))
					await client.call('setTimer', { seconds: 20, name: 'laundry' });
			}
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
