import type { Status } from '../protocol.ts';
import {
	beatsOf,
	beatTitle,
	HOW_TO_GO_ON,
	isWorkout,
	type Beat,
	type Wait
} from '../routines/beats.ts';
import { heardPhrase, type Alike, type Phrase } from '../routines/phrase.ts';
import { guideWord, saidBySail, type Guide } from '../routines/steering.ts';
import { countdown, duration, held, msLeft } from '../timers/countdown.ts';
import { TALK } from '../tools.ts';
import { cancel, drop } from './cancel.ts';
import { talk } from './talk.ts';
import { typed, withSource } from './capture.ts';
import {
	HALVES_MS,
	same,
	silenceBefore,
	type Ctx,
	type Effect,
	type Running,
	type State,
	type Step
} from './state.ts';

// A routine under way: one beat after the other. What it says is a talk and what it asks is a
// turn, so a request the user makes meanwhile never overlaps it: the next beat waits.

/** Lull Music may have to start first, and then fetch the songs. */
const ACT_MS = 45_000;
/** Said in one go, since a word and the pause after it take the voice about a second. */
const COUNTDOWN = 'Three. Two. One.';
const COUNT_MS = 3_000;

/** The user's own phrase in what was heard, which started at `start`. */
export function phraseIn(state: State, text: string, start: number, alike?: Alike): Phrase | null {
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
	const found = heardPhrase({ text, silenceMs, before }, settings.routines, settings.wake, alike);
	if (!found) return null;
	const talking = phase.kind === 'talking' || phase.kind === 'thinking';
	const needsName = talking && settings.talkOver === 'pastEcho';
	return needsName && !('named' in found && found.named) ? null : found;
}

/** What a sentence means to the workout under way. Other routines only tell how long is left. */
export function guideIn(state: State, text: string): Guide | null {
	const { routine, phase, settings } = state;
	// After "Hey Sail" and a pause.
	const called = phase.kind === 'capturing' && !phase.draft.hasContent;
	if (!routine || !(called || ownsPhase(state))) return null;
	const said = guideWord(text, settings.wake);
	if (!said || (phase.kind === 'talking' && saidBySail(text, phase.said))) return null;
	const mine = isWorkout(routine.beats) || (said.guide === 'left' && (called || said.named));
	return mine ? said.guide : null;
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

/** Nobody can steer it by voice for now: a workout waits, and any other routine ends. */
export function holdRoutine(state: State, ctx: Ctx): Step {
	const { routine } = state;
	if (!routine) return same(state);
	if (isWorkout(routine.beats)) return steer(state, 'pause', ctx);
	return {
		state: { ...state, routine: null },
		effects: [{ type: 'clearTimer', timer: 'routine' }]
	};
}

const to = (state: State, at: number): State => ({
	...state,
	routine: { ...state.routine!, at, doing: { kind: 'due' }, voice: null }
});

/** The time of a beat is up, or nearly. */
export function beatOver(state: State, ctx: Ctx): Step {
	const { routine, phase } = state;
	if (!routine || routine.paused) return same(state);
	const { doing } = routine;
	if (doing.kind === 'timer' && ctx.now < doing.until) {
		const timer: Effect = { type: 'timer', timer: 'routine', at: alarm(routine, doing.until, ctx) };
		// The clock may ring a moment too soon.
		const due = timer.at === doing.until && doing.until - ctx.now > COUNT_MS / 2;
		const counted = due && phase.kind === 'listening' ? say(state, COUNTDOWN, ctx) : same(state);
		return { state: counted.state, effects: [timer, ...counted.effects] };
	}
	const timed = doing.kind === 'timer' || doing.kind === 'act';
	return same(timed ? to(state, routine.at + 1) : state);
}

/** When to look at the time again: at its end, or in time to count down to it. */
function alarm({ beats, at }: Running, until: number, ctx: Ctx): number {
	const beat = beats[at];
	const counts = beat?.do === 'wait' && beat.count && until - ctx.now > COUNT_MS;
	return counts ? until - COUNT_MS : until;
}

function startTime(state: State, ms: number, ctx: Ctx): Step {
	const routine = state.routine!;
	const time = countdown(ms, ctx.now);
	const { until } = time;
	const voiced = state.settings.speak && !state.muted;
	const at = alarm(routine, until, ctx);
	return {
		state: { ...state, routine: { ...routine, doing: { kind: 'timer', ...time } } },
		effects: [
			{ type: 'timer', timer: 'routine', at },
			...(voiced && at < until ? [{ type: 'prepare', text: COUNTDOWN, lang: 'en' } as const] : [])
		]
	};
}

export function acted(state: State, id: string): Step {
	const { routine } = state;
	if (routine?.doing.kind !== 'act' || routine.doing.id !== id) return same(state);
	return {
		state: to(state, routine.at + 1),
		effects: [{ type: 'clearTimer', timer: 'routine' }]
	};
}

/** `aloud`: the user said it, so Sail answers in words where nothing else shows that it heard. */
export function steer(state: State, how: Guide, ctx: Ctx, aloud = false): Step {
	const { routine } = state;
	if (!routine) return same(state);
	switch (how) {
		case 'stop':
			return stopRoutine(state, ctx);
		case 'pause':
			return routine.paused ? same(state) : pause(state, routine, ctx, aloud);
		case 'resume': {
			const { doing } = routine;
			// "Go on" after a set is one way to say that it is done.
			if (!routine.paused) {
				return aloud && doing.kind === 'user' ? jump(state, routine.at + 1, ctx) : same(state);
			}
			const on = { ...state, routine: { ...routine, paused: false } };
			if (doing.kind === 'user') return same(to(on, routine.at));
			if (doing.kind !== 'timer') return same(on);
			const started = startTime(on, doing.left ?? 0, ctx);
			return aloud ? then(started, (s) => tellLeft(s, ctx)) : started;
		}
		case 'next':
			return jump(state, routine.at + 1, ctx);
		case 'back':
			return jump(state, before(routine), ctx);
		case 'skip':
			return jump(
				state,
				after(routine, (b) => !isRest(b)),
				ctx
			);
		case 'leave': {
			const { step } = routine.beats[routine.at] ?? { step: 0 };
			return jump(
				state,
				after(routine, (b) => b.step > step),
				ctx
			);
		}
		case 'left':
			return tellLeft(state, ctx);
	}
}

const then = (first: Step, next: (state: State) => Step): Step => {
	const { state, effects } = next(first.state);
	return { state, effects: [...first.effects, ...effects] };
};

const isRest = (b: Beat) => b.do === 'wait' && b.rest === true;

/** The next beat like this, or the end. */
function after({ beats, at }: Running, like: (b: Beat) => boolean): number {
	const found = beats.findIndex((b, i) => i > at && like(b));
	return found < 0 ? beats.length : found;
}

function tellLeft(state: State, ctx: Ctx): Step {
	const { doing, beats, at, voice } = state.routine!;
	const talks = state.phase.kind === 'talking' && state.phase.id === voice;
	const quiet = talks && doing.kind !== 'intro' ? drop(state, ctx) : same(state);
	if (quiet.state.phase.kind !== 'listening') return same(state);
	if (doing.kind === 'timer') {
		const left = Math.ceil(msLeft(doing, ctx.now) / 1000);
		return left > 0 ? then(quiet, (s) => say(s, `${duration(left)} left.`, ctx)) : same(state);
	}
	if (doing.kind !== 'user') return same(state);
	const beat = beats[at]!;
	const each = beat.set ? ` ${beat.set.each}.` : '';
	return then(quiet, (s) => say(s, `${beatTitle(beat)}.${each} ${HOW_TO_GO_ON}`, ctx));
}

/** The beat to do again. What was opened or asked does not happen twice, and a rest is no goal. */
function before({ beats, at }: Running): number {
	const again = (b: Beat) => b.do !== 'act' && b.do !== 'ask' && !isRest(b);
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

function pause(state: State, routine: Running, ctx: Ctx, aloud: boolean): Step {
	const talks = state.phase.kind === 'talking' && state.phase.id === routine.voice;
	const quiet = talks ? drop(state, ctx) : same(state);
	const { doing } = routine;
	const stopped: Running =
		doing.kind === 'timer'
			? { ...routine, doing: { kind: 'timer', ...held(doing, ctx.now) } }
			: // A sentence that was cut off is said again.
				(doing.kind === 'voice' || doing.kind === 'intro') && talks
				? { ...routine, doing: { kind: 'due' } }
				: routine;
	const effects: Effect[] =
		doing.kind === 'timer' ? [{ type: 'clearTimer', timer: 'routine' }] : [];
	const paused: Step = {
		state: { ...quiet.state, routine: { ...stopped, paused: true } },
		effects: [...quiet.effects, ...effects]
	};
	const free = aloud && paused.state.phase.kind === 'listening';
	return free ? then(paused, (s) => say(s, 'Paused. Say "go on" to continue.', ctx)) : paused;
}

/** Begins the next beats for as long as nothing else goes on and none has to be waited for. */
export function goOn(state: State, ctx: Ctx): Step {
	const effects: Effect[] = [];
	for (;;) {
		const { routine, phase } = state;
		if (!routine || routine.paused || phase.kind !== 'listening') break;
		const beat = routine.beats[routine.at];
		if (routine.doing.kind === 'intro' && beat?.do === 'wait') {
			const started = startTime(state, beat.seconds * 1000, ctx);
			state = started.state;
			effects.push(...started.effects);
			break;
		}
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
		case 'wait':
			return wait(state, beat, ctx);
		case 'ready':
			return say(doing({ kind: 'user' }), beat.say, ctx);
	}
}

function wait(state: State, beat: Wait, ctx: Ctx): Step {
	if (beat.after && beat.say) {
		const intro: State = { ...state, routine: { ...state.routine!, doing: { kind: 'intro' } } };
		const said = say(intro, beat.say, ctx);
		if (said.effects.length) return said;
	}
	const started = startTime(state, beat.seconds * 1000, ctx);
	return beat.say ? then(started, (s) => say(s, beat.say!, ctx)) : started;
}

/** Says something of the routine's own, unless Sail has no voice now. */
function say(state: State, text: string, ctx: Ctx): Step {
	if (state.muted || !state.settings.speak) return same(state);
	const { id, state: talking, effects } = talk(state, text, ctx);
	return { state: { ...talking, routine: { ...state.routine!, voice: id } }, effects };
}

/** What clients see of it. */
export function shownRoutine({ routine }: State): Status['routine'] {
	if (!routine) return null;
	const { name, steps, beats, at, doing, paused } = routine;
	const beat = beats[Math.min(at, beats.length - 1)]!;
	const timer = doing.kind === 'timer' ? doing : null;
	const next = beats[at + 1];
	return {
		name,
		step: beat.step + 1,
		steps,
		label: beat.label,
		endsAt: timer && !paused ? timer.until : null,
		left: timer && paused ? timer.left : null,
		seconds: beat.do === 'wait' ? beat.seconds : null,
		paused,
		waiting: doing.kind === 'user',
		workout: isWorkout(beats),
		set: beat.set ?? null,
		next: next && next.label !== 'Done' ? beatTitle(next) : null
	};
}
