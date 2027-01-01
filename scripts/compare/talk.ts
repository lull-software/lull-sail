// Talks read aloud in the TypeScript, in the room of room.ts: a stand-in model, a stand-in player that takes as long as the sound is, and somebody who
// may speak meanwhile. What comes out is all that happened, in order, without the time.
import { parseConfig } from '../../src/core/config.ts';
import type { Echo } from '../../src/core/types.ts';
import { createTalking } from '../../src/engine/talking.ts';
import { createVoice, type Engine } from '../../src/engine/voice.ts';
import { createRoom } from './room.ts';

/** `at` is in ms from the start of the talk. They are well apart from what happens by itself, so a busy computer changes nothing. */
interface Op {
	at: number;
	do:
		| 'say'
		| 'hush'
		| 'pause'
		| 'resume'
		| 'stop'
		| 'hold'
		| 'free'
		| 'hears'
		| 'noise'
		| 'quiet'
		| 'faint';
	id?: string;
	words?: string;
	/** For a hush: the user talked over it. */
	over?: boolean;
	more?: boolean;
}
export interface Talk {
	cancels?: boolean;
	echo?: Echo;
	tail?: number;
	voice?: 'none' | 'broken' | 'file';
	ops: Op[];
}
const say = (at: number, id: string, words: string, more = false): Op => ({
	at,
	do: 'say',
	id,
	words,
	more
});
const op = (at: number, what: Op['do'], more: Partial<Op> = {}): Op => ({ at, do: what, ...more });
const [THREE, ASK] = ['One. Two. Three.', 'Hey Sail, what is the tallest mountain in Europe'];

// A sentence takes half a second, and there is 0.6 s between two of them.
export const TALKS: Talk[] = [
	{ ops: [say(0, 'a', 'One.')] },
	{
		ops: [say(0, 'a', 'One.', true), say(250, 'a', 'Two.', true), say(800, 'a', 'Three.')],
		tail: 0
	},
	{ ops: [say(0, 'a', 'One.', true), say(1400, 'a', '')] },
	{
		ops: [
			say(0, 'a', THREE),
			op(300, 'hush', { id: 'b' }),
			op(800, 'hush', { id: 'a' }),
			say(1000, 'b', 'One.')
		]
	},
	{
		ops: [
			say(0, 'a', THREE),
			op(300, 'hush', { id: 'a', over: true }),
			say(380, 'b', 'Two.'),
			op(600, 'hush', { id: 'a' })
		]
	},
	{
		ops: [
			say(0, 'a', 'One.'),
			say(200, 'b', 'Two.'),
			op(250, 'hush', { id: 'a' }),
			op(300, 'pause', { id: 'a' })
		]
	},
	{
		ops: [
			say(0, 'a', 'One. Two.'),
			op(250, 'pause', { id: 'a' }),
			op(1700, 'faint'),
			op(2200, 'resume', { id: 'a' })
		]
	},
	{
		ops: [
			say(0, 'a', 'One.'),
			op(200, 'pause', { id: 'a' }),
			op(1500, 'hush', { id: 'a', over: true }),
			say(1700, 'b', 'Two.')
		]
	},
	{
		ops: [
			op(0, 'pause', { id: 'a' }),
			say(50, 'a', 'One.'),
			op(200, 'pause', { id: 'b' }),
			op(300, 'resume', { id: 'a' })
		]
	},
	{
		ops: [
			op(0, 'stop'),
			say(50, 'a', THREE),
			op(700, 'stop'),
			op(900, 'stop'),
			say(1000, 'a', 'One.')
		]
	},
	{ voice: 'none', ops: [say(0, 'a', THREE, true), say(600, 'b', 'One.')] },
	{
		voice: 'broken',
		ops: [say(0, 'a', THREE, true), say(100, 'a', 'One.'), say(700, 'b', 'One.')]
	},
	{
		voice: 'file',
		tail: 0,
		ops: [say(0, 'a', THREE), say(400, 'b', 'One.', true), say(700, 'b', '')]
	},
	// What the microphone hears of a talk.
	{
		echo: 'none',
		ops: [say(0, 'a', 'One.'), op(100, 'hears', { words: ASK }), op(1500, 'hears', { words: ASK })]
	},
	{
		ops: [op(0, 'hold'), say(50, 'a', 'One.'), op(200, 'hears', { words: ASK }), op(1500, 'free')]
	},
	{
		ops: [
			op(0, 'hold'),
			say(50, 'a', THREE),
			op(300, 'hears', { words: ASK }),
			op(500, 'hush', { id: 'a' }),
			op(1100, 'free')
		]
	},
	{
		ops: [
			op(0, 'hold'),
			say(50, 'a', THREE),
			op(300, 'hears', { words: ASK }),
			op(500, 'hush', { id: 'a', over: true }),
			op(1100, 'free')
		]
	},
	{
		ops: [
			op(0, 'hold'),
			say(50, 'a', 'One.'),
			op(200, 'noise'),
			op(1500, 'quiet'),
			op(1600, 'free')
		]
	},
	// With the echo cancelled, faint sound does not open the gate until a second after the talk.
	{
		cancels: true,
		echo: 'removed',
		ops: [
			op(0, 'faint'),
			say(50, 'a', 'One.'),
			op(300, 'faint'),
			op(1300, 'faint'),
			op(2400, 'faint')
		]
	},
	{
		cancels: true,
		echo: 'removed',
		ops: [
			say(0, 'a', 'One.'),
			op(1300, 'faint'),
			say(1400, 'b', 'Two.'),
			op(2100, 'faint'),
			op(3800, 'faint')
		]
	},
	{
		cancels: true,
		ops: [say(0, 'a', 'One.'), op(200, 'noise'), op(1300, 'faint'), op(3200, 'faint')]
	},
	{
		cancels: true,
		ops: [
			op(0, 'hold'),
			say(50, 'a', 'One.'),
			op(200, 'noise'),
			op(1200, 'quiet'),
			op(1600, 'faint'),
			op(1700, 'free')
		]
	},
	{
		cancels: true,
		ops: [say(0, 'a', 'One.'), op(200, 'noise'), op(1200, 'hush', { id: 'a' }), op(1500, 'faint')]
	}
];

/** Gets 32-bit samples. The program of talk.fret gets 16-bit ones, and is the same for the rest. */
const PLAYER = `PATH=/usr/bin; from=$(date +%s%3N); left=$((from + $(wc -c) / 4 - $(date +%s%3N)))
[ $left -le 0 ] || sleep "$(printf '%d.%03d' $((left / 1000)) $((left % 1000)))"`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function talk(
	{ cancels = false, echo = 'heard', tail = 300, voice: kind, ops }: Talk,
	folder: string
): Promise<string[]> {
	const out: string[] = [];
	const { config } = parseConfig({});
	const room = createRoom({
		config,
		told: (entry) => {
			const { event } = entry as { event?: { type?: string; utterance?: { text: string } } };
			if (event?.type === 'heard') out.push(`heard ${event.utterance!.text}`);
		},
		meanings: null,
		gate: () => ({ route: 'none', complete: false, by: 'model' })
	});
	const engine = {
		sampleRate: 1000,
		async generateAsync({ text }: { text: string }) {
			// As the model it takes some time, so what the microphone hears is known first.
			await sleep(30);
			out.push(`made ${text}`);
			if (kind === 'broken') throw new Error('out of memory');
			return { samples: new Float32Array(500).fill(0.5), sampleRate: 1000 };
		}
	} as unknown as Engine;
	const voice = createVoice(
		() => config.speak,
		kind === 'file'
			? { kind: 'file', file: `${folder}/said.wav` }
			: { kind: 'speakers', speakers: () => [] },
		60_000,
		{
			engine,
			player: () => ['/bin/sh', ['-c', PLAYER]],
			outputs: async () => ({ targets: [null], echo })
		}
	);
	const talking = createTalking({
		voice: kind === 'none' ? null : voice,
		hearing: room.hearing,
		cancelsEcho: () => cancels,
		onEcho: (e) => out.push(`echo ${e}`),
		tailMs: tail,
		spoken(id) {
			out.push(`spoken ${id}`);
			room.talks = talking.busy;
		},
		setProblem: (why) => out.push(`problem ${why}`)
	});
	await room.quiet(40);
	const from = performance.now();
	for (const { at, do: what, id = '', words = '', over = false, more = false } of ops) {
		await sleep(Math.max(0, from + at - performance.now()));
		out.push(`${what} ${id}`);
		if (what === 'say') void talking.say({ type: 'speak', id, text: words, more, lang: 'en' });
		if (what === 'hush') talking.hush(id, over);
		if (what === 'pause' || what === 'resume') talking[what](id);
		if (what === 'stop') talking.stop();
		room.talks = talking.busy;
		if (what === 'hold') room.holds = true;
		if (what === 'free') await room.letAllGo();
		if (what === 'hears') {
			await room.say(words, 20);
			await room.quiet(40);
		}
		if (what === 'noise') await room.say('la la la', 20);
		if (what === 'quiet') await room.quiet(40);
		if (what === 'faint') out.push(`opens the gate: ${room.faint()}`);
		// The talk may end at any moment after this one.
		if (what !== 'quiet') out.push(`busy ${talking.busy}`);
	}
	await sleep(3500);
	out.push(`busy ${talking.busy}`);
	voice.close();
	return out;
}
