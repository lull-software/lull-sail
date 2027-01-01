// Plays a story of stories.ts in the room of the TypeScript, and gives all that happened in it, in order.
import { parseConfig } from '../../src/core/config.ts';
import { INTENTS } from '../../src/core/intent.ts';
import type { RouteId } from '../../src/core/types.ts';
import { workingOn } from '../../src/core/machine/state.ts';
import { createRoom } from './room.ts';
import type { Story } from './stories.ts';

const config = (written: object) => parseConfig(written).config;
const last = (t: string) => t.toLowerCase().split(' ').at(-1)!.replace('.', '');

export async function hear({ config: written, labels, story }: Story): Promise<object[]> {
	const out: object[] = [];
	const logs: string[] = [];
	const room = createRoom({
		config: config(written),
		told: (entry) => void ('log' in entry ? logs.push(entry.log as string) : out.push(entry)),
		meanings: {
			judge(text) {
				const word = Object.keys(labels).find((w) => text.toLowerCase().includes(w));
				const label = word ? labels[word] : 'other';
				return INTENTS.map((name) => (name === label ? 0.999 : 0.00001));
			},
			alike: (text, phrases) => phrases.map((p) => (last(p) === last(text) ? 0.95 : 0.05))
		},
		gate(text) {
			if (text.includes('broken')) throw new Error('no answer');
			return {
				route: text.includes('note') ? ('idea' as RouteId) : 'none',
				complete: text.includes('note'),
				by: 'model'
			};
		}
	});
	for (const op of story) {
		const words = op.words ?? '';
		if (op.do === 'say') await room.say(words, op.frames!);
		if (op.do === 'quiet') await room.quiet(op.frames!);
		if (op.do === 'hold') room.holds = true;
		if (op.do === 'go') room.letGo();
		if (op.do === 'free') await room.letAllGo();
		if (op.do === 'mute' || op.do === 'unmute') room.apply({ type: op.do });
		if (op.do === 'over') room.hearing.forgetOwnVoice();
		if (op.do === 'settings') room.change(config(op.config!));
		if (op.do === 'strangers' || op.do === 'talks' || op.do === 'learns') room[op.do] = op.on!;
		if (op.do === 'fail') room.fails = true;
		if (op.do === 'routine') room.apply({ type: 'routine', name: words });
		if (op.do === 'reply') {
			const turn = workingOn(room.state());
			if (turn) room.apply({ type: 'replyDone', turnId: turn.id, text: words, sessionId: 's' });
		}
		if (op.do === 'spoken') {
			const { phase } = room.state();
			const id =
				phase.kind === 'talking'
					? phase.id
					: phase.kind === 'thinking'
						? phase.reading?.talk
						: null;
			if (id) room.apply({ type: 'spoken', id });
		}
		await room.settle();
	}
	await room.letAllGo();
	const { stats } = room;
	out.push({
		utterances: stats.utterances,
		seconds: Math.round(stats.speechSeconds * 1000),
		gated: stats.gated,
		asked: stats.modelCalls,
		kept: [...Array(39).keys()].map((i) => room.recorded([i + 1])),
		log: logs
	});
	return out;
}
