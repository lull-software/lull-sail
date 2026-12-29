import type { Status } from '../protocol.ts';
import { beatsOf, type Beat } from '../routines/beats.ts';
import { heardPhrase, type Phrase } from '../routines/phrase.ts';
import { languageOf } from '../spoken.ts';
import { TALK } from '../tools.ts';
import { cancel, drop } from './cancel.ts';
import { typed, withSource } from './capture.ts';
import {
	HALVES_MS,
	same,
	silenceBefore,
	type Ctx,
	type Effect,
	type Running,
	type State,
	type Steering,
	type Step
} from './state.ts';

// A routine under way: one beat after the other. What it says is a talk and what it asks is a
// turn, so a request the user makes meanwhile never overlaps it: the next beat waits.

/** Lull Music may have to start first, and then fetch the songs. */
const ACT_MS = 45_000;

/** The user's own phrase in what was heard, which started at `start`. */
export function phraseIn(state: State, text: string, start: number): Phrase | null {
	const { phase, lastHeard, settings } = state;
	const silenceMs = silenceBefore(state, start);
	let before = lastHeard && silenceMs <= HALVES_MS ? lastHeard.begun : null;
	if (phase.kind === 'capturing') {
		const { draft } = phase;
		if (draft.hasContent && !draft.begun) return null;
		before = draft.begun ?? {
			text: draft.utterances.map((u) => u.text).join(' '),
			silenceMs: 0
		};
	}
	const found = heardPhrase({ text, silenceMs, before }, settings.routines, settings.wake);
	if (!found) return null;
	const talking = phase.kind === 'talking' || phase.kind === 'thinking';
	const needsName = talking && settings.talkOver === 'name';
	return needsName && !('named' in found && found.named) ? null : found;
}

/** What goes on is the routine's own, so "stop" is about the routine. */
export function ownsPhase({ routine, phase }: State): boolean {
	if (!routine) return false;
	switch (phase.kind) {
		case 'listening':
			return true;
		case 'talking':
			return phase.id === routine.voice || phase.conversation?.id === routine.voice;
		case 'thinking':
			return phase.turn.conversationId === routine.voice;
		default:
			return false;
	}
}

export function startRoutine(state: State, name: string, unnamed: boolean, ctx: Ctx): Step {
	const routine = state.settings.routines[name];
	if (!routine) return same(state);
	const dropped = drop(state, ctx);
	const running: Running = {
		name,
		steps: routine.steps.length,
		beats: beatsOf(routine.steps),
		at: 0,
		doing: { kind: 'due' },
		voice: null,
		paused: false,
		unnamed
	};
	return {
		state: { ...dropped.state, routine: running },
		effects: [...dropped.effects, { type: 'clearTimer', timer: 'routine' }]
	};
}

export function stopRoutine(state: State, ctx: Ctx): Step {
	const owned = ownsPhase(state);
	const alone: State = { ...state, routine: null };
	const ended = owned ? cancel(alone, ctx) : same(alone);
	const waited: Effect[] =
		state.phase.kind === 'listening' ? [{ type: 'sound', sound: 'cancel' }] : [];
	return {
		state: ended.state,
		effects: [{ type: 'clearTimer', timer: 'routine' }, ...waited, ...ended.effects]
	};
}

const to = (state: State, at: number): State => ({
	...state,
	routine: { ...state.routine!, at, doing: { kind: 'due' }, voice: null }
});

/** The time of a beat is up. */
export function beatOver(state: State): Step {
	const { routine } = state;
	const timed = routine?.doing.kind === 'timer' || routine?.doing.kind === 'act';
	return same(timed ? to(state, routine.at + 1) : state);
}

export function acted(state: State, id: string): Step {
	const { routine } = state;
	if (routine?.doing.kind !== 'act' || routine.doing.id !== id) return same(state);
	return {
		state: to(state, routine.at + 1),
		effects: [{ type: 'clearTimer', timer: 'routine' }]
	};
}

export function steer(state: State, how: Steering, ctx: Ctx): Step {
	const { routine } = state;
	if (!routine) return same(state);
	switch (how) {
		case 'stop':
			return stopRoutine(state, ctx);
		case 'pause':
			return routine.paused ? same(state) : pause(state, routine, ctx);
		case 'resume': {
			if (!routine.paused) return same(state);
			const { doing } = routine;
			if (doing.kind !== 'timer') return same({ ...state, routine: { ...routine, paused: false } });
			const until = ctx.now + (doing.left ?? 0);
			return {
				state: {
					...state,
					routine: { ...routine, paused: false, doing: { kind: 'timer', until, left: null } }
				},
				effects: [{ type: 'timer', timer: 'routine', at: until }]
			};
		}
		case 'next':
			return jump(state, routine.at + 1, ctx);
		case 'back':
			return jump(state, before(routine), ctx);
	}
}

/** The beat to do again. What was opened or asked does not happen twice. */
function before({ beats, at }: Running): number {
	const again = (b: Beat) => b.do !== 'act' && b.do !== 'ask';
	const earlier = beats.findLastIndex((b, i) => i < at && again(b));
	return earlier < 0 ? at : earlier;
}

function jump(state: State, at: number, ctx: Ctx): Step {
	const quiet = ownsPhase(state) ? drop(state, ctx) : same(state);
	const moved = to(quiet.state, at);
	return {
		state: { ...moved, routine: { ...moved.routine!, paused: false } },
		effects: [...quiet.effects, { type: 'clearTimer', timer: 'routine' }]
	};
}

function pause(state: State, routine: Running, ctx: Ctx): Step {
	const talks = state.phase.kind === 'talking' && state.phase.id === routine.voice;
	const quiet = talks ? drop(state, ctx) : same(state);
	const { doing } = routine;
	const held: Running =
		doing.kind === 'timer'
			? { ...routine, doing: { ...doing, left: Math.max(0, doing.until - ctx.now) } }
			: // A sentence that was cut off is said again.
				doing.kind === 'voice' && talks
				? { ...routine, doing: { kind: 'due' } }
				: routine;
	const effects: Effect[] =
		doing.kind === 'timer' ? [{ type: 'clearTimer', timer: 'routine' }] : [];
	return {
		state: { ...quiet.state, routine: { ...held, paused: true } },
		effects: [...quiet.effects, ...effects]
	};
}

/** Begins the next beats for as long as nothing else goes on and none has to be waited for. */
export function goOn(state: State, ctx: Ctx): Step {
	const effects: Effect[] = [];
	for (;;) {
		const { routine, phase } = state;
		if (!routine || routine.paused || phase.kind !== 'listening') break;
		if (routine.doing.kind === 'voice') state = to(state, routine.at + 1);
		else if (routine.doing.kind !== 'due') break;
		const begun = begin(state, state.routine!, ctx);
		state = begun.state;
		effects.push(...begun.effects);
	}
	return { state, effects };
}

function begin(state: State, routine: Running, ctx: Ctx): Step {
	const beat = routine.beats[routine.at];
	const doing = (now: Running['doing']): State => ({
		...state,
		routine: { ...routine, doing: now }
	});
	if (!beat) {
		const said = routine.beats.at(-1)!.do === 'say';
		return {
			state: { ...state, routine: null },
			effects: said ? [] : [{ type: 'sound', sound: 'done' }]
		};
	}
	switch (beat.do) {
		case 'say':
			return say(doing({ kind: 'voice' }), beat.text, ctx);
		case 'act': {
			const id = ctx.newId();
			return {
				state: doing({ kind: 'act', id }),
				effects: [
					{ type: 'act', id, routine: routine.name, act: beat.act },
					{ type: 'timer', timer: 'routine', at: ctx.now + ACT_MS }
				]
			};
		}
		case 'ask': {
			// After the last step the answer is a conversation like any other, with a follow-up.
			const last = routine.at === routine.beats.length - 1;
			const asked = typed(
				state,
				{ type: 'typed', text: beat.request, route: 'ask', aloud: true },
				ctx
			);
			const { phase } = asked.state;
			if (phase.kind !== 'thinking') return { ...asked, state: to(state, routine.at + 1) };
			const read = routine.unnamed ? withSource(phase.read, TALK) : phase.read;
			const voice = phase.turn.conversationId;
			return {
				state: {
					...asked.state,
					phase: { ...phase, read },
					routine: last ? null : { ...routine, doing: { kind: 'voice' }, voice }
				},
				effects: asked.effects
			};
		}
		case 'wait': {
			const until = ctx.now + beat.seconds * 1000;
			const waits = doing({ kind: 'timer', until, left: null });
			const said = beat.say ? say(waits, beat.say, ctx) : same(waits);
			return {
				state: said.state,
				effects: [{ type: 'timer', timer: 'routine', at: until }, ...said.effects]
			};
		}
		case 'ready':
			return say(doing({ kind: 'user' }), beat.say, ctx);
	}
}

/** Says something of the routine's own, unless Sail has no voice now. */
function say(state: State, text: string, ctx: Ctx): Step {
	if (state.muted || !state.settings.speak) return same(state);
	const id = ctx.newId();
	return {
		state: {
			...state,
			routine: { ...state.routine!, voice: id },
			phase: { kind: 'talking', id, conversation: null, said: text, paused: false, misses: 0 }
		},
		effects: [{ type: 'speak', id, text, more: false, lang: languageOf(text) }]
	};
}

/** What clients see of it. */
export function shownRoutine({ routine }: State): Status['routine'] {
	if (!routine) return null;
	const { name, steps, beats, at, doing, paused } = routine;
	const beat = beats[Math.min(at, beats.length - 1)]!;
	return {
		name,
		step: beat.step + 1,
		steps,
		label: beat.label,
		endsAt: doing.kind === 'timer' && !paused ? doing.until : null,
		paused,
		waiting: doing.kind === 'user'
	};
}
