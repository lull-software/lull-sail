import { languageOf, readable } from '../spoken.ts';
import type { Turn } from '../types.ts';
import {
	release,
	type Ctx,
	type Effect,
	type Phase,
	type Reading,
	type State,
	type Step
} from './state.ts';

// Reading an answer aloud while it streams in, and what stops or pauses that.

type Thinking = Extract<Phase, { kind: 'thinking' }>;

/** A spoken question has its answer read aloud as it streams in. */
export function readingFor(state: State, turn: Turn): Reading | null {
	return state.settings.speak && !turn.typed && !state.muted && turn.route === 'ask'
		? { said: [], talk: null, hushed: false, paused: false, pausedAt: 0, misses: 0 }
		: null;
}

const startsWith = (all: string[], start: string[]) => start.every((s, i) => all[i] === s);

/**
 * Hands the voice the sentences of the reply that are ready. A reply that does not go on from
 * the text before it is the provider's next message, after a tool call, so the end of the one
 * before is ready too.
 */
export function readOn(
	state: State,
	phase: Thinking,
	reply: string,
	done: boolean,
	ctx: Ctx
): { reading: Reading | null; effects: Effect[] } {
	const { reading } = phase;
	if (!reading || reading.hushed) return { reading, effects: [] };
	if (state.muted || !state.settings.speak) return { reading: null, effects: hushTalk(phase) };
	const before = phase.turn.reply;
	const now = readable(reply, done);
	const nextMessage = !done
		? !reply.startsWith(before)
		: reading.said.length
			? !startsWith(now, reading.said)
			: !reply.trim().startsWith(before.trim());
	const tail = nextMessage ? readable(before, true).slice(reading.said.length) : [];
	const said = nextMessage ? [] : reading.said;
	const words = [...tail, ...now.slice(said.length)];
	const kept = now.length >= said.length ? now : said;
	if (!words.length && !(done && reading.talk))
		return { reading: { ...reading, said: kept }, effects: [] };
	const talk = reading.talk ?? ctx.newId();
	const lang = languageOf(reply, languageOf(phase.turn.request ?? phase.turn.heard));
	return {
		reading: { ...reading, said: kept, talk },
		effects: [{ type: 'speak', id: talk, text: words.join(' '), more: !done, lang }]
	};
}

export function hushTalk(phase: Phase): Effect[] {
	return phase.kind === 'thinking' && phase.reading?.talk
		? [{ type: 'hush', id: phase.reading.talk }]
		: [];
}

/** The user stopped the voice while the answer streams in: the turn goes on without it. */
export function hushReading(state: State, phase: Thinking, released: number[]): Step {
	return {
		state: {
			...state,
			phase: { ...phase, reading: { ...phase.reading!, talk: null, hushed: true, paused: false } }
		},
		effects: [...hushTalk(phase), ...release(released)]
	};
}

interface Over {
	id: string;
	paused: boolean;
	pausedAt: number;
	misses: number;
	said: string;
}

export function overable(state: State): Over | null {
	const { phase } = state;
	if (!state.settings.talkOver || state.muted) return null;
	if (phase.kind === 'talking') return phase;
	if (phase.kind === 'thinking' && phase.reading?.talk && !phase.question) {
		const { talk, paused, pausedAt, misses, said } = phase.reading;
		return { id: talk, paused, pausedAt, misses, said: said.join(' ') };
	}
	return null;
}

export function setOver(
	state: State,
	change: Partial<Pick<Over, 'paused' | 'pausedAt' | 'misses'>>
): State {
	const { phase } = state;
	if (phase.kind === 'talking') return { ...state, phase: { ...phase, ...change } };
	if (phase.kind === 'thinking' && phase.reading) {
		return { ...state, phase: { ...phase, reading: { ...phase.reading, ...change } } };
	}
	return state;
}
