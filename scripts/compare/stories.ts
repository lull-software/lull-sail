// What is said in a room, and what happens to Sail meanwhile, for scripts/compare/engine.ts.
import type { Dice } from './inputs.ts';

export type Op = { do: string; words?: string; frames?: number; on?: boolean; config?: object };
export interface Story {
	config: object;
	/** Lull Music plays. */
	music: boolean;
	/** What the stand-in for the intent model hears in a sentence with this in it. */
	labels: Record<string, string>;
	story: Op[];
}

export const ROUTINES = {
	work: {
		phrases: ["Wake up! Let's get to work", 'focus time'],
		steps: [{ do: 'say', text: 'Good luck today.' }]
	},
	workout: {
		phrases: ['start my workout'],
		steps: [
			{ do: 'exercise', name: 'Squats', sets: 2, reps: 10, rest: 60 },
			{ do: 'exercise', name: 'Plank', sets: 1, seconds: 30, rest: 20 }
		]
	}
};
const LABELS = {
	louder: 'volume_up',
	'down a bit': 'volume_down',
	firefox: 'open_app',
	why: 'claude',
	skip: 'next'
};
const CONFIGS = [
	{},
	{ tools: { music: true, recall: true }, routines: ROUTINES },
	{ wakeWords: ['jarvis', 'sail'], withoutName: false, routines: ROUTINES },
	{ speak: { enabled: false }, timing: { followUpMs: 0 }, tools: { music: true } },
	{ wakeUp: false, speak: { talkOver: false } }
];
const SAID = [
	'Hey Sail, what is the tallest mountain in Europe',
	'Hey Sail',
	'We were at the market. Hey Sail, how late is it in Tokyo',
	'Hey Jarvis, pause the music',
	'Hey Sail, pause the music',
	'Hey Sail, make it louder',
	'and make it louder',
	'and open Firefox',
	'Turn it down a bit',
	'skip this one',
	'Why is the sky blue',
	'The train was late again',
	'I left a note at the shop',
	'the broken note',
	'I got an idea, a lamp that dims when the kids sleep',
	'Wake up',
	"let's get to work",
	"Wake up! Let's get to work",
	'start my workout',
	"daddy's home",
	'done',
	'next',
	'stop',
	'never mind',
	'thanks',
	'yes',
	'that is all, send',
	''
];

const say = (words: string, frames = 20): Op => ({ do: 'say', words, frames });
const quiet = (frames = 40): Op => ({ do: 'quiet', frames });
const plain = (story: Op[], config: object = {}): Story => ({
	config,
	music: false,
	labels: LABELS,
	story: [quiet(), ...story]
});
const [ASK, LAKE] = [SAID[0]!, 'Hey Sail, what is the deepest lake in Europe'];
const HOLD: Op = { do: 'hold' };
const FREE: Op = { do: 'free' };
/** The ones where the order matters most. */
export const STORIES: Story[] = [
	plain([
		HOLD,
		say('The train was late again'),
		quiet(),
		say(ASK),
		quiet(),
		say('And Asia'),
		quiet(),
		{ do: 'go' },
		{ do: 'go' },
		FREE
	]),
	plain([
		HOLD,
		say(ASK),
		quiet(),
		say(LAKE),
		{ do: 'mute' },
		say(ASK),
		FREE,
		{ do: 'unmute' },
		say(LAKE),
		quiet()
	]),
	plain([HOLD, say(ASK), quiet(), { do: 'mute' }, { do: 'unmute' }, FREE, quiet()]),
	plain([HOLD, say(ASK), quiet(6), say('if you look from space'), { do: 'go' }, quiet(), FREE]),
	plain([
		HOLD,
		say('Hey Sail, pause the music'),
		quiet(6),
		{ do: 'go' },
		say('and open Firefox'),
		quiet(),
		FREE
	]),
	plain([
		HOLD,
		say('Hey Sail, pause the music'),
		quiet(6),
		{ do: 'mute' },
		FREE,
		{ do: 'unmute' },
		quiet()
	]),
	plain([
		say('Hey Sail, pause the music'),
		quiet(6),
		say('and open Firefox'),
		quiet(6),
		say('and make it louder'),
		quiet()
	]),
	plain([
		HOLD,
		say('Hey Jarvis, what is the tallest mountain'),
		quiet(),
		{ do: 'settings', config: CONFIGS[2]! },
		FREE
	]),
	plain([HOLD, say(ASK), quiet(), say(LAKE), { do: 'over' }, FREE, quiet(), say(ASK), quiet(100)]),
	plain([
		{ do: 'strangers', on: true },
		say(ASK),
		quiet(),
		{ do: 'strangers', on: false },
		say(LAKE),
		quiet()
	]),
	plain([
		{ do: 'learns', on: true },
		say('The quick brown fox', 60),
		quiet(),
		say('jumps', 20),
		quiet(),
		{ do: 'learns', on: false }
	]),
	plain([{ do: 'fail' }, say(ASK), quiet(), say(LAKE), quiet()]),
	plain(
		[
			say('start my workout'),
			quiet(30),
			{ do: 'spoken' },
			say('done', 6),
			quiet(100),
			{ do: 'mute' },
			{ do: 'unmute' },
			say('go on', 9),
			quiet()
		],
		CONFIGS[1]
	)
];

export function story(dice: Dice): Story {
	const ops = [...Array(4 + dice.below(14)).keys()].flatMap((): Op[] =>
		dice.pick([
			() => [say(dice.pick(SAID), 3 + dice.below(30)), quiet(dice.pick([2, 6, 6, 20, 40]))],
			() => [say(dice.pick(SAID), 20), quiet(40)],
			() => [say(dice.pick(SAID), 20), quiet(dice.pick([40, 130, 400]))],
			() => [
				say(dice.pick(SAID), 20),
				quiet(6),
				say(dice.pick(SAID), 12),
				quiet(dice.pick([6, 40]))
			],
			() => [dice.pick<Op>([HOLD, { do: 'go' }, FREE])],
			() => [dice.pick<Op>([{ do: 'mute' }, { do: 'unmute' }, { do: 'unmute' }])],
			() => [dice.pick<Op>([{ do: 'over' }, { do: 'fail' }, { do: 'routine', words: 'workout' }])],
			() => [{ do: dice.pick(['strangers', 'talks', 'learns']), on: dice.chance(0.3) }],
			() => [{ do: 'settings', config: dice.pick(CONFIGS) }],
			() => [
				{ do: 'reply', words: dice.pick(['It is **Canberra**. It was chosen in 1908.', '✓ Done.']) }
			],
			() => [{ do: 'spoken' }]
		])()
	);
	return {
		config: dice.pick(CONFIGS),
		music: dice.chance(0.5),
		labels: LABELS,
		story: [quiet(), ...ops]
	};
}
