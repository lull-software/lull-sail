// Plays a story through the state machine in TypeScript: a row of events, each at its time. machine.fret does the same in Fret. The
// stories are made by playing them, so that an answer is for the request that Sail works on.
import { machineSettings, parseConfig } from '../../src/core/config.ts';
import { NONE, ruleGate } from '../../src/core/gate.ts';
import { startEffects, step } from '../../src/core/machine/machine.ts';
import { guideIn, phraseIn } from '../../src/core/machine/routine.ts';
import { shown } from '../../src/core/machine/shown.ts';
import {
	initialState,
	recentSpeech,
	room,
	workingOn,
	type Effect,
	type Event,
	type MachineSettings,
	type Phase,
	type Running,
	type State
} from '../../src/core/machine/state.ts';
import { beatTitle } from '../../src/core/routines/beats.ts';
import { parseTimers } from '../../src/core/timers/timers.ts';
import type { Echo, GateVerdict } from '../../src/core/types.ts';
import { Dice, sentences, type Choice } from './inputs.ts';
import { alike } from './sentences.ts';

interface Chosen {
	written: unknown;
	canSpeak: boolean;
	echo: Echo;
}
type Said = { type: 'say'; id: number; text: string; start: number; model: boolean };
type Told = Exclude<Event, { type: 'settings' }> | ({ type: 'settings' } & Chosen) | Said;
interface Story {
	settings: Chosen;
	muted: boolean;
	timers: unknown[];
	events: (Told & { now: number })[];
}

const settingsOf = ({ written, canSpeak, echo }: Chosen): MachineSettings =>
	machineSettings(parseConfig(written).config, canSpeak, echo);

class Play {
	state: State;
	#ids = 0;
	constructor({ settings, muted, timers }: Omit<Story, 'events'>) {
		this.state = initialState(settingsOf(settings), muted, parseTimers(timers));
	}
	#step(event: Event, now: number): Effect[] {
		const next = step(this.state, event, { now, newId: () => `id${++this.#ids}` });
		this.state = next.state;
		return next.effects;
	}
	tell(event: Told & { now: number }): Effect[] {
		const { now } = event;
		if (event.type === 'settings')
			return this.#step({ type: 'settings', settings: settingsOf(event) }, now);
		if (event.type !== 'say') return this.#step(event, now);
		const { text, start, id, model } = event;
		const effects = this.#step({ type: 'speechStart' }, start);
		const found = phraseIn(this.state, text, start, model ? alike : undefined);
		const { phase, settings } = this.state;
		const gated = phase.kind === 'listening' || phase.kind === 'followup';
		const rule = gated
			? (ruleGate(text, settings.wake, false, room(this.state, now)) as GateVerdict)
			: null;
		const guide = guideIn(this.state, text);
		let verdict = rule;
		if (guide) verdict = { route: 'ask', complete: true, by: 'routine', steer: guide };
		else if (found && 'routine' in found)
			verdict = { route: 'ask', complete: true, by: 'routine', routine: found };
		else if (found) verdict = { ...(rule ?? NONE), begun: found.begun };
		return [
			...effects,
			...this.#step({ type: 'heard', utterance: { id, text, at: now }, verdict }, now)
		];
	}
}

// ---- how it stands ----

const effectOf = (e: Effect): unknown => (e.type === 'hush' ? { ...e, over: !!e.over } : e);
function phaseOf(phase: Phase): unknown {
	if (phase.kind === 'thinking') {
		const { draft, sentAt = 0, noFollowUp, ...rest } = phase;
		return { ...rest, sentAt, draft: !!draft, noFollowUp: !!noFollowUp };
	}
	if (phase.kind !== 'capturing' || !phase.draft.early) return phase;
	const { early } = phase.draft;
	return { ...phase, draft: { ...phase.draft, early: { ...early, held: early.held.length } } };
}
const routineOf = (r: Running | null): unknown =>
	r && {
		...r,
		beats: r.beats.map((b) => ({
			...b,
			title: beatTitle(b),
			...(b.do === 'wait' ? { after: !!b.after, count: !!b.count, rest: !!b.rest } : {})
		}))
	};
function stateOf(state: State): unknown {
	const { settings: _, ...rest } = state;
	return {
		...rest,
		phase: phaseOf(state.phase),
		routine: routineOf(state.routine),
		working: workingOn(state)?.id,
		recentSpeech: recentSpeech(state)
	};
}

export function story(input: Story): unknown {
	const play = new Play(input);
	const first = { effects: startEffects(play.state), state: stateOf(play.state) };
	const rest = input.events.map((event) => {
		const effects = play.tell(event).map(effectOf);
		return { effects, shown: shown(play.state), state: stateOf(play.state) };
	});
	return { steps: [first, ...rest] };
}

// ---- making one ----

const ROUTINES = {
	work: {
		phrases: ["Wake up, let's get to work", 'get to work'],
		steps: [
			{ do: 'open', app: 'Firefox' },
			{ do: 'music', play: 'Focus' },
			{ do: 'say', text: 'Good luck today.' }
		]
	},
	workout: {
		phrases: ['start my workout'],
		steps: [
			{ do: 'say', text: "Let's go." },
			{ do: 'exercise', name: 'Squats', sets: 2, reps: 12, rest: 20 },
			{ do: 'exercise', name: 'Plank', sets: 2, seconds: 30, rest: 2 },
			{ do: 'say', text: 'Well done. Drink some water.' }
		]
	},
	short: {
		phrases: ['do a short set now'],
		steps: [
			{ do: 'exercise', name: 'Plank', sets: 1, seconds: 3, rest: 0 },
			{ do: 'wait', seconds: 2 }
		]
	},
	break: {
		phrases: ['I am taking a break'],
		steps: [
			{ do: 'music', play: 'pause' },
			{ do: 'wait', seconds: 60 },
			{ do: 'say', text: 'Your break is over.' }
		]
	},
	night: {
		phrases: ['good night, see you tomorrow'],
		steps: [
			{ do: 'ask', request: 'What is in my calendar tomorrow?' },
			{ do: 'volume', percent: 20 }
		]
	},
	off: { enabled: false, phrases: ['this one is off now'], steps: [{ do: 'say', text: 'x' }] }
};
const WORDS = [
	'Hey Sail',
	'Sail',
	'Hey Sail, what time is it in Tokyo?',
	'Sail, stop',
	'stop',
	'stop it',
	'yes',
	'no',
	'yes please',
	'Nee',
	'the second one',
	'one',
	'cancel',
	'never mind',
	'thanks',
	'thank you Sail',
	'send it',
	'and put it on my list, send it',
	'mhm',
	'okay',
	'right',
	'I got an idea',
	'I got an idea for the garden with a lot of water',
	'Sail, write that down',
	'Sail, note',
	'wake up',
	"daddy's home",
	'Wake up!',
	"let's get to work",
	"Wake up, let's get to work",
	'start my workout',
	'Sail, start my workout',
	'do a short set now',
	'get to',
	'good night,',
	'see you tomorrow',
	'good night, see you tomorrow',
	'I am taking a break',
	'next',
	'done',
	'skip it',
	'skip this exercise',
	'back',
	'pause',
	'go on',
	'how long left',
	'stop the workout',
	'We went to the market. Hey Sail, how far is it?',
	'what about tomorrow then',
	'and in Paris?',
	'stop the timer',
	'stop all timers',
	'Sail, stop the pasta timer',
	'yeah',
	'',
	' ',
	'Hallo Sail, hoe laat is het in Gent?',
	'en morgen dan',
	'dankjewel',
	'remember this',
	'let us do the thing',
	'Sail, do this',
	'Good luck today',
	'rest',
	'Squats'
];
const REPLIES = [
	'It is four in the afternoon. That is late. Go home now.',
	'✓ Music paused.',
	'✓ Started a thread in app.',
	'# A title\n\nThe idea is this.\n\n- what\n- who',
	'✗',
	'Het is vier uur. Dat is laat.',
	'Here it is:\n\n```\ncode here\n```\n\nIt is done. Ask me more.',
	'Yes.',
	'',
	'One moment. '.repeat(90)
];
const NAMES = [
	'mcp__lull__t3_start_thread',
	'mcp__lull__set_volume',
	'WebFetch',
	'mcp__mail__read',
	'mcp__ha__turn_on',
	'mcp__lull__read_file'
];

function chosen(dice: Dice): Chosen {
	return {
		canSpeak: dice.chance(0.85),
		echo: dice.pick(['none', 'removed', 'heard']),
		written: {
			wakeWords: dice.pick([['Sail'], ['Sail'], ['Jarvis', 'Sail']]),
			wakeUp: dice.chance(0.8),
			provider: dice.pick(['claude', 'claude', 'claude', 'codex']),
			speak: { enabled: dice.chance(0.85), talkOver: dice.chance(0.8) },
			timing: {
				followUpMs: dice.pick([8000, 8000, 0]),
				conversationMs: dice.pick([300_000, 20_000])
			},
			routines: Object.fromEntries(
				Object.entries(ROUTINES).map(([name, r]) => [name, { enabled: true, ...r }])
			),
			tools: {
				recall: dice.chance(0.5),
				t3: dice.chance(0.5),
				desktop: dice.chance(0.5),
				servers: dice.chance(0.5)
					? { ha: { command: 'ha', unasked: ['turn_on'], category: 'home' } }
					: {}
			}
		}
	};
}

function oneStory(dice: Dice, said: string[]): Story {
	const start = 1_800_000_000_000;
	const timer = (i: number) => ({
		id: `t${i}`,
		name: dice.pick([null, 'pasta']),
		seconds: 60,
		until: start + dice.pick([-700_000, -5, 4000, 90_000]),
		left: dice.pick([null, null, 9000])
	});
	const first = {
		settings: chosen(dice),
		muted: dice.chance(0.05),
		timers: dice.chance(0.2)
			? Array.from({ length: dice.pick([1, 2, 2, 20]) }, (_, i) => timer(i))
			: []
	};
	const play = new Play(first);
	const events: Story['events'] = [];
	const due = new Map<string, number>();
	let now = start;
	let utterance = 0;
	let reply = '';
	let talks: string[] = [];
	let acts: string[] = [];
	const told = (effects: Effect[]) => {
		for (const e of effects) {
			if (e.type === 'timer') due.set(e.timer, e.at);
			if (e.type === 'clearTimer') due.delete(e.timer);
			if (e.type === 'speak' && !e.more) talks.push(e.id);
			if (e.type === 'act') acts.push(e.id);
			if (e.type === 'run') reply = '';
		}
	};
	const tell = (event: Told) => {
		events.push({ ...event, now });
		told(play.tell(events.at(-1)!));
	};
	told(startEffects(play.state));

	const say = () => {
		const { phase } = play.state;
		const own =
			phase.kind === 'talking'
				? phase.said
				: phase.kind === 'thinking'
					? (phase.reading?.said.join(' ') ?? '')
					: '';
		const from = now;
		now += dice.pick([300, 1000, 2500]);
		const text =
			own && dice.chance(0.2)
				? dice.pick([own, `${own} stop`, own.split(' ').slice(1, 5).join(' ')])
				: dice.chance(0.75)
					? dice.pick(WORDS)
					: dice.pick(said);
		tell({ type: 'say', id: ++utterance, text, start: from, model: dice.chance(0.2) });
	};
	const heard = () => {
		const route = dice.pick(['ask', 'idea', 'none'] as const);
		const text = dice.pick(WORDS);
		const verdict: GateVerdict = {
			route,
			complete: route !== 'none' && dice.chance(0.6),
			by: route === 'none' ? 'none' : dice.pick(['intent', 'intent', 'wake', 'model', 'phrase']),
			...(route !== 'none' && dice.chance(0.2)
				? { call: { before: 'I told them so.', said: text } }
				: {}),
			...(dice.chance(0.1) ? { begun: { text, silenceMs: 4000 } } : {})
		};
		const stranger = dice.chance(0.15);
		tell({
			type: 'heard',
			utterance: { id: ++utterance, text, at: now },
			verdict: stranger ? null : verdict,
			stranger
		});
	};
	const alarm = () => {
		const [next] = [...due].sort((a, b) => a[1] - b[1]);
		if (!next) return void (now += dice.pick([1000, 400_000]));
		due.delete(next[0]);
		now = Math.max(now, next[1]);
		tell({ type: 'timeout', timer: next[0] as never });
	};
	const provider = () => {
		const working = workingOn(play.state)?.id;
		if (!working) return dice.chance(0.5) ? alarm() : say();
		const turnId = dice.chance(0.97) ? working : 'id1';
		const sessionId = dice.pick([null, 's1']);
		const whole = dice.pick(REPLIES);
		now += dice.below(1500);
		const does = dice.below(12);
		if (does < 2) return tell({ type: 'transcribed', turnId, text: dice.pick(said) });
		if (does < 6) {
			reply = dice.chance(0.1)
				? 'Something else. Now.'
				: reply || whole.slice(0, 1 + dice.below(whole.length));
			if (dice.chance(0.6))
				reply += dice.pick([' And more. ', 'x', '. Then we go home.\n\n', ' Yes']);
			return tell({
				type: 'replyDelta',
				turnId,
				text: reply,
				...(dice.chance(0.7) ? { sessionId } : {})
			});
		}
		if (does < 8)
			return tell({
				type: 'replyDone',
				turnId,
				text: dice.chance(0.5) && reply ? `${reply} The end.` : whole,
				sessionId
			});
		if (does === 8)
			return tell({
				type: 'replyFailed',
				turnId,
				error: { code: dice.pick(['timeout', 'session_lost', 'failed']), message: 'It broke.' }
			});
		if (does === 9) return tell({ type: 'toolUsed', turnId, name: dice.pick(NAMES) });
		if (does === 10 && dice.chance(0.4)) return tell({ type: 'quick', turnId });
		tell({
			type: 'ask',
			id: `q${events.length}`,
			title: dice.pick(['Use x from y', 'Start a thread']),
			detail: 'the detail',
			...(dice.chance(0.8) ? { tool: dice.pick(NAMES) } : {}),
			...(dice.chance(0.3) ? { choices: ['a.md', 'b.md'] } : {})
		});
	};
	const rare: (() => void)[] = [
		() => tell({ type: dice.pick(['mute', 'unmute', 'unmute', 'toggle']) }),
		() => tell({ type: 'settings', ...chosen(dice) }),
		() => tell({ type: 'speechStart' }),
		() =>
			tell({
				type: 'typed',
				text: dice.pick(said),
				route: dice.pick(['ask', 'ask', 'idea']),
				...(dice.chance(0.4) ? { aloud: true } : {})
			}),
		() => tell({ type: 'cancel' }),
		() => tell({ type: 'routine', name: dice.pick([...Object.keys(ROUTINES), 'nope']) }),
		() => tell({ type: 'steer', do: dice.pick(['pause', 'resume', 'next', 'back', 'stop']) }),
		() =>
			tell({
				type: 'setTimer',
				seconds: dice.pick([1, 5, 60]),
				name: dice.pick([null, 'pasta', 'eggs'])
			}),
		() =>
			tell({
				type: 'steerTimer',
				do: dice.pick(['pause', 'resume', 'stop']),
				ids: play.state.timers.filter(() => dice.chance(0.6)).map((t) => t.id)
			}),
		() => tell({ type: 'preview', text: dice.pick(['How I sound.', ' ']) }),
		() =>
			tell({
				type: 'timeout',
				timer: dice.pick([
					'capture',
					'followup',
					'question',
					'resume',
					'recall',
					'routine',
					'timers'
				])
			}),
		() => tell({ type: 'acted', id: 'id2' })
	];
	const answer = () => {
		const { phase } = play.state;
		if (phase.kind !== 'thinking' || !phase.question) return provider();
		const question = dice.pick([undefined, phase.question.id, 'q0']);
		const choice = dice.pick([undefined, 1, 2, 5]);
		tell({
			type: 'answer',
			allow: dice.chance(0.7),
			...(question ? { question } : {}),
			...(choice ? { choice } : {})
		});
	};
	const voice = () => {
		const id = talks.shift();
		const act = acts.shift();
		if (act) tell({ type: 'acted', id: act });
		if (id) tell({ type: 'spoken', id });
		else if (!act) provider();
	};
	const length = 20 + dice.below(100);
	while (events.length < length) {
		now += dice.pick([0, 50, 700, 1600, 5000]);
		const r = dice.next();
		if (r < 0.34) say();
		else if (r < 0.38) heard();
		else if (r < 0.55) alarm();
		else if (r < 0.75) provider();
		else if (r < 0.88) voice();
		else if (r < 0.92) answer();
		else dice.pick(rare)();
	}
	return { ...first, events };
}

export function stories(choice: Choice): Story[] {
	const dice = new Dice(choice.seed * 10 + 4);
	const said = sentences(false, choice).map((s) => s.text);
	return Array.from({ length: 3000 }, () => oneStory(dice, said));
}
