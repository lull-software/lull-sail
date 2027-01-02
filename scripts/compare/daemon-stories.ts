// What clients do to both daemons in scripts/compare/daemon.ts.
import type { Status } from '../../src/core/protocol.ts';

export interface Player {
	/** The last status that came as an event. */
	readonly status: Status;
	/** A port that is free. */
	readonly port: number;
	/** Asks for something, notes the answer and gives it, or null when there was an error. */
	call(method: string, params?: unknown): Promise<any>;
	/** The same, without waiting for the answer. */
	later(method: string, params?: unknown): void;
	until(what: string, holds: (s: Status) => boolean): Promise<void>;
	wait(ms: number): Promise<void>;
	/** Somebody says this part of the recording, in seconds. */
	hear(from: number, to: number): void;
	write(file: string, what: string): void;
	/** Notes how many of this program run now. */
	count(program: string): void;
}
interface Story {
	/** What is there when the daemon starts, from the folder of its world. Without it, only `config()`. */
	files?: Record<string, unknown>;
	/** It needs the recording. */
	speaks?: boolean;
	run(d: Player): Promise<void>;
}

const idle = (s: Status) => s.phase === 'listening';
const over = (d: Player) => d.until('idle again', idle);
/** Types something, and waits until the answer is there and Sail is idle. */
async function say(d: Player, text: string, more: object = {}) {
	const turn = await d.call('say', { text, route: 'ask', ...more });
	await d.until(`over with "${text}"`, (s) => s.turn?.id === turn?.turnId && idle(s));
}
/** With a short wait for a follow-up, which would be most of the time a story takes. */
export const config = (all: object = {}) => ({
	'config/lull-sail/config.json': { timing: { followUpMs: 500 }, ...all }
});
const ROUTINES = {
	Morning: {
		enabled: true,
		phrases: ['start my morning now'],
		steps: [
			{ do: 'say', text: 'Good morning.' },
			{ do: 'open', app: 'No such app' },
			{ do: 'ask', request: 'What is new today?' },
			{ do: 'wait', seconds: 1 }
		]
	},
	Workout: {
		enabled: true,
		phrases: ['start my workout please'],
		steps: [
			{ do: 'exercise', name: 'Squats', sets: 2, reps: 5, rest: 2 },
			{ do: 'exercise', name: 'Plank', sets: 1, seconds: 2, rest: 0 }
		]
	},
	Off: { enabled: false, phrases: ['this one is off'], steps: [{ do: 'say', text: 'Off.' }] }
};

export const STORIES: Record<string, Story> = {
	typed: {
		async run(d) {
			await d.call('status');
			await d.call('say', { text: 'What is the capital of Australia?', route: 'ask' });
			await d.call('say', { text: 'And this?', route: 'ask' });
			await over(d);
			await say(d, 'And of New Zealand?');
			await say(d, 'A lamp that dims by itself', { route: 'idea' });
			for (const text of ['This has to fail', 'This is over the limit']) {
				await d.call('say', { text, route: 'ask' });
				await over(d);
			}
			await d.call('say', { text: 'This one is slow', route: 'ask' });
			await d.wait(500);
			await d.call('cancel');
			await over(d);
			await say(d, 'After the slow one');
			await d.call('history', { limit: 3 });
			await d.call('clearHistory');
			await d.call('history', { limit: 3 });
			await d.call('nothing');
			await d.call('say', { text: '' });
		}
	},
	providers: {
		async run(d) {
			for (const provider of ['codex', 'antigravity', 'claude']) {
				await d.call('configure', { patch: { provider } });
				await say(d, 'What now?');
				await say(d, 'And then?');
				await d.call('models');
			}
			await d.call('configure', { patch: { providers: { claude: { command: 'not-there' } } } });
			await say(d, 'Anybody?');
		}
	},
	aloud: {
		async run(d) {
			await d.call('say', { text: 'What is the capital of Australia?', route: 'ask', aloud: true });
			await d.until('a follow-up', (s) => s.phase === 'followup');
			await over(d);
			await d.call('say', { text: 'And again?', route: 'ask', aloud: true });
			await d.until('talking', (s) => s.phase === 'talking');
			await d.call('cancel');
			await over(d);
			await d.call('say', { text: 'Say it slow', route: 'ask', aloud: true });
			await d.wait(300);
			d.count('pw-record');
			for (const method of ['mute', 'unmute', 'toggle', 'toggle']) {
				await d.call(method);
				d.count('pw-record');
			}
			await d.call('previewSound');
			await d.call('previewVoice');
			await over(d);
			await d.call('welcome');
			await d.call('configure', { patch: { welcome: { items: ['The weather in Antwerp'] } } });
			await d.call('welcome');
			await over(d);
		}
	},
	questions: {
		async run(d) {
			const ask = (title: string, more = {}) =>
				d.later('ask', { title, detail: 'All of it.', tool: 'mcp__x__send', ...more });
			const asked = (title: string) =>
				d.until(`asked ${title}`, (s) => s.question?.title === title);
			await d.call('ask', { title: 'Nobody asked', detail: '' });
			await d.call('recent');
			await d.call('say', { text: 'A slow, slow one with questions', route: 'ask' });
			ask('First');
			await asked('First');
			await d.call('ask', { title: 'Second', detail: 'At once' });
			await d.call('answer', { allow: true, question: 'another' });
			await d.call('answer', { allow: true });
			ask('Pick', { choices: ['One', 'Two'] });
			await asked('Pick');
			await d.call('answer', { allow: true });
			await d.call('answer', { allow: true, choice: 2 });
			ask('No');
			await asked('No');
			await d.call('answer', { allow: false });
			await d.call('recent');
			ask('Too late');
			await asked('Too late');
			await d.call('cancel');
			await over(d);
			// Sail stops while this one is open.
			await d.call('say', { text: 'Another slow one', route: 'ask' });
			ask('Open');
			await asked('Open');
		}
	},
	timers: {
		files: {
			...config(),
			'state/lull-sail/timers.json': [
				{ id: 'old', name: 'tea', seconds: 600, endsAt: 4e12, left: null },
				{ id: 'held', name: null, seconds: 60, endsAt: null, left: 30000 }
			]
		},
		async run(d) {
			await d.call('status');
			await d.call('setTimer', { seconds: 90, name: 'Pasta' });
			await d.call('setTimer', { seconds: 1 });
			await d.until('ringing', (s) => s.timers.some((t) => t.ringing));
			await d.call('steerTimer', { do: 'stop', id: d.status.timers.find((t) => t.ringing)?.id });
			await d.call('steerTimer', { do: 'pause' });
			await d.call('steerTimer', { do: 'resume', id: 'held' });
			await d.call('steerTimer', { do: 'stop', id: 'old' });
			await d.call('setTimer', { seconds: 0 });
			for (let i = d.status.timers.length; i < 21; i++)
				await d.call('setTimer', { seconds: 500 + i });
			await d.call('steerTimer', { do: 'stop' });
			await d.call('setTimer', { seconds: 300 });
		}
	},
	routines: {
		files: config({ routines: ROUTINES, speak: { speed: 1.5 } }),
		async run(d) {
			const done = () => d.until('done', (s) => !s.routine && idle(s));
			await d.call('commands');
			await d.call('whichCommand', { text: 'Hey Sail, start my morning now' });
			await d.call('whichCommand', { text: 'What is the time?' });
			await d.call('runRoutine', { name: 'Nobody' });
			await d.call('runRoutine', { name: 'Morning' });
			await done();
			await d.call('runRoutine', { name: 'Workout' });
			await d.until('ready for a set', (s) => s.routine?.waiting === true);
			await d.call('steerRoutine', { do: 'pause' });
			await d.call('steerRoutine', { do: 'resume' });
			await d.call('steerRoutine', { do: 'next' });
			await d.call('steerRoutine', { do: 'back' });
			await d.call('steerRoutine', { do: 'dance' });
			for (let i = 0; i < 3; i++) await d.call('steerRoutine', { do: 'next' });
			await d.until('at the plank', (s) => s.routine?.label === 'Plank');
			await d.call('steerRoutine', { do: 'stop' });
			await done();
			await d.call('say', { text: 'A slow one', route: 'ask' });
			await d.call('runRoutine', { name: 'Off' });
			await d.call('cancel');
			await over(d);
			await d.call('runRoutine', { name: 'Off' });
			await done();
		}
	},
	settings: {
		async run(d) {
			const set = (patch: unknown) => d.call('configure', { patch });
			await d.call('config');
			for (const patch of [
				{ wakeWords: ['jarvis', 'sail'] },
				{ wakeUp: false },
				{ withoutName: false },
				{ withoutName: true },
				{ request: { engine: 'parakeet-v3', threads: 2 } },
				{ request: null },
				{ listen: { engine: 'parakeet-v3', threads: 2 } },
				{ listen: { engine: 'moonshine-tiny-en', threads: 1 } },
				{ gate: { model: 'small' } },
				{ gate: { model: null } },
				{ historySize: 2 },
				{ timing: { followUpMs: 600, endSilenceMs: 900 } },
				{ sounds: false, soundVolume: 20 },
				{ notifications: false },
				{ speak: { voice: 'M2', speed: 1.2 } },
				{ speak: { enabled: false } },
				{ speak: { enabled: true, talkOver: false } },
				{ microphone: 'a-microphone' },
				{ microphone: null },
				{ speakers: ['box'] },
				{ tools: { music: true, desktop: true } },
				{ speakers: ['box', 'gone'] },
				{ tools: { music: false, t3: true, recall: true, files: ['~/a.md'] } },
				{ tools: { t3: false } },
				{ tools: { servers: { mail: { type: 'http', url: 'https://mail.example/mcp' } } } },
				{ tools: { servers: { mail: { type: 'http', url: 'https://other.example/mcp' } } } },
				{ tools: { servers: { mail: null } } },
				{ tools: { servers: { mail: { type: 'http', url: 'https://other.example/mcp' } } } },
				{ tools: { servers: { mail: { command: 'mail-mcp', args: [] } } } },
				{ tools: { servers: { mail: null } } },
				{ startMuted: true },
				{ routines: ROUTINES },
				{ routines: { Off: null } },
				{ nothing: 1 },
				{ sounds: 'loud' },
				{ timing: { endSilenceMs: -1 } }
			]) {
				await set(patch);
				await d.call('status');
			}
			d.write('config/lull-sail/config.json', '{ "sounds": "loud", "provider": "codex" }');
			await d.call('reload');
			d.write('config/lull-sail/config.json', '{ not json');
			await d.call('reload');
			await d.call('status');
			await set({ sounds: true });
			d.write('config/lull-sail/config.json', '{}');
			await d.call('reload');
			await d.call('status');
		}
	},
	phones: {
		async run(d) {
			await d.call('phones');
			await d.call('pairPhone');
			await d.call('removePhone', { id: 'nobody' });
			const phone = { enabled: true, port: d.port, host: '127.0.0.1' };
			await d.call('configure', { patch: { phone } });
			await d.call('status');
			await d.call('configure', { patch: { phone: { host: '203.0.113.7' } } });
			await d.call('status');
			await d.call('configure', { patch: { phone: { enabled: false } } });
			await d.call('status');
		}
	},
	others: {
		files: config({ tools: { servers: { mail: { type: 'http', url: 'https://x.example/mcp' } } } }),
		async run(d) {
			await d.call('speakers');
			await d.call('threads');
			await d.call('checkServers', { servers: {} });
			await d.call('checkServers', { servers: { a: { command: 'not-there', args: [] } } });
			await d.call('signOut', { name: 'mail' });
			await d.call('signIn', {
				name: 'mail',
				server: { type: 'http', url: 'https://x.example/mcp' }
			});
			await d.call('modelFile', { model: 'intent-3', file: 'vocab.txt', from: 200000 });
			await d.call('modelFile', { model: 'intent-3', file: 'weights.bin', from: 22800000 });
			await d.call('modelFile', { model: 'intent-1', file: 'vocab.txt', from: 0 });
			await d.call('transcribe', { audio: Buffer.alloc(32000).toString('base64') });
			await d.call('mute');
			await d.call('teachVoice', { who: 'me' });
			await d.call('forgetVoice');
		}
	},
	broken: {
		files: {
			'config/lull-sail/config.json': '{ "provider": "nobody", ',
			// Nothing can be written where a folder is, or into what is no folder.
			'state/lull-sail/timers.json/x': '',
			'state/lull-sail/history.jsonl/x': '',
			'data/lull-sail/voiceprint.json': '{ damaged',
			'H/lull': 'This is no folder.'
		},
		async run(d) {
			await d.call('status');
			await d.call('setTimer', { seconds: 100 });
			await say(d, 'An idea that cannot be saved', { route: 'idea' });
			await d.call('history', { limit: 5 });
			await d.call('status');
		}
	},
	heard: {
		speaks: true,
		files: config({
			timing: { followUpMs: 3000 },
			request: { engine: 'parakeet-v3', threads: 4 },
			tools: { recall: true }
		}),
		async run(d) {
			await d.wait(500);
			d.hear(28.2, 32.5);
			await d.until('a follow-up', (s) => s.phase === 'followup');
			await d.call('recent');
			d.hear(33.4, 36.5);
			await d.until('at the second answer', (s) => /New Zealand/.test(s.turn?.heard ?? ''));
			await d.until('a follow-up', (s) => s.phase === 'followup');
			await over(d);
			d.hear(46.5, 49.5);
			await d.wait(4000);
			await d.call('history', { limit: 5 });
			d.hear(28.2, 32.5);
			await d.until('somebody talking', (s) => s.speaking);
			await d.call('mute');
			await d.wait(3000);
			await d.call('unmute');
			await d.wait(1000);
			await d.call('status');
		}
	}
};
