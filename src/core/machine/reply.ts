import { isNotForSail, languageOf, quietReply, spokenAnswer } from '../spoken.ts';
import type { RouteId, Turn, TurnError } from '../types.ts';
import { dropQuestion } from './question.ts';
import { hushTalk, readOn } from './reading.ts';
import {
	finish,
	same,
	type Conversation,
	type Ctx,
	type Effect,
	type State,
	type Step
} from './state.ts';

// The provider's answer, and what comes after it.

/** A request done sooner than this after the wake chime gets no second chime on top of it. */
const CHIME_GAP_MS = 1_000;

export function replyDone(
	state: State,
	turnId: string,
	text: string,
	sessionId: string | null,
	ctx: Ctx
): Step {
	const { phase } = state;
	if (phase.kind !== 'thinking' || phase.turn.id !== turnId) return same(state);
	// Not a turn after all: what was said stays out of the history, like any other talk.
	if (isNotForSail(text)) {
		return {
			state: { ...state, phase: { kind: 'listening' }, lastTurn: null },
			effects: dropQuestion(phase, false, 'The request ended.')
		};
	}
	const quiet = quietReply(text);
	const turn = finish(phase.turn, 'done', ctx, { reply: quiet ?? text });
	const conversations = remember(state, turn, sessionId ?? phase.sessionId, ctx);
	const effects: Effect[] = [
		...dropQuestion(phase, false, 'The request ended.'),
		{ type: 'finished', turn }
	];
	const next = { ...state, conversations, lastTurn: turn };
	const talked = { id: turn.conversationId, route: turn.route };
	const { reading } = phase;
	if (reading?.hushed) return { state: { ...next, phase: { kind: 'listening' } }, effects };
	if (quiet !== null) {
		if (reading?.talk) effects.push(...readOn(state, phase, phase.turn.reply, true, ctx).effects);
	} else if (reading) {
		const read = readOn(state, phase, text, true, ctx);
		const talk = read.reading?.talk;
		if (talk) {
			return {
				state: {
					...next,
					phase: {
						kind: 'talking',
						id: talk,
						conversation: talked,
						said: read.reading!.said.join(' '),
						paused: read.reading!.paused,
						pausedAt: read.reading!.pausedAt,
						misses: read.reading!.misses
					}
				},
				effects: [...effects, ...read.effects]
			};
		}
		effects.push(...read.effects);
	} else {
		const words = state.settings.speak && !turn.typed && !state.muted ? spokenAnswer(turn) : '';
		if (words) {
			const id = ctx.newId();
			const lang = languageOf(words, languageOf(turn.request ?? turn.heard));
			return {
				state: {
					...next,
					phase: {
						kind: 'talking',
						id,
						conversation: talked,
						said: words,
						paused: false,
						pausedAt: 0,
						misses: 0
					}
				},
				effects: [...effects, { type: 'speak', id, text: words, more: false, lang }]
			};
		}
	}
	const opened = phase.noFollowUp
		? same({ ...next, phase: { kind: 'listening' } })
		: openFollowUp(next, talked, ctx);
	const chimed = !turn.typed && ctx.now - turn.startedAt < CHIME_GAP_MS;
	return {
		state: opened.state,
		effects: [
			...effects,
			...(chimed ? [] : [{ type: 'sound', sound: 'done' } as const]),
			...opened.effects
		]
	};
}

/** The conversation goes on from this turn: the next request resumes its session. */
export function remember(state: State, turn: Turn, sessionId: string | null, ctx: Ctx) {
	const previous = state.conversations[turn.route];
	const continuing = previous?.id === turn.conversationId ? previous : null;
	const conversation: Conversation = {
		id: turn.conversationId,
		route: turn.route,
		provider: turn.provider,
		sessionId: sessionId ?? continuing?.sessionId ?? null,
		lastAt: ctx.now,
		turns: (continuing?.turns ?? 0) + 1,
		read: [
			...new Set([
				...(continuing?.read ?? []),
				...(state.phase.kind === 'thinking' ? state.phase.read : [])
			])
		]
	};
	return { ...state.conversations, [turn.route]: conversation };
}

function openFollowUp(state: State, conversation: { id: string; route: RouteId }, ctx: Ctx): Step {
	const { followUpMs } = state.settings;
	if (followUpMs <= 0 || state.muted || state.routine)
		return same({ ...state, phase: { kind: 'listening' } });
	const until = ctx.now + followUpMs;
	return {
		state: {
			...state,
			phase: { kind: 'followup', conversationId: conversation.id, route: conversation.route, until }
		},
		effects: [{ type: 'timer', timer: 'followup', at: until }]
	};
}

export function afterTalk(state: State, ctx: Ctx): Step {
	const { phase } = state;
	if (phase.kind !== 'talking' || !phase.conversation) {
		return same({ ...state, phase: { kind: 'listening' } });
	}
	return openFollowUp(state, phase.conversation, ctx);
}

export function replyFailed(state: State, turnId: string, error: TurnError, ctx: Ctx): Step {
	const { phase } = state;
	if (phase.kind !== 'thinking' || phase.turn.id !== turnId) return same(state);
	const turn = finish(phase.turn, 'failed', ctx, { error });
	const conversations = { ...state.conversations };
	// A session the provider no longer knows must not be resumed again.
	if (error.code === 'session_lost' && conversations[turn.route]?.id === turn.conversationId) {
		delete conversations[turn.route];
	}
	return {
		state: { ...state, conversations, lastTurn: turn, phase: { kind: 'listening' } },
		effects: [
			...hushTalk(phase),
			...dropQuestion(phase, false, 'The request ended.'),
			{ type: 'finished', turn },
			{ type: 'sound', sound: 'error' }
		]
	};
}

export function replyDelta(
	state: State,
	turnId: string,
	text: string,
	sessionId: string | null,
	ctx: Ctx
): Step {
	const { phase } = state;
	if (phase.kind !== 'thinking' || phase.turn.id !== turnId) return same(state);
	const quiet = quietReply(text);
	const turn = { ...phase.turn, reply: quiet ?? text };
	// A message before the quiet one may be read still: it ends with its own sentences.
	const read =
		quiet === null
			? readOn(state, phase, text, false, ctx)
			: {
					reading: null,
					effects: phase.reading?.talk
						? readOn(state, phase, phase.turn.reply, true, ctx).effects
						: []
				};
	const session = sessionId ?? phase.sessionId;
	return {
		state: {
			...state,
			phase: { ...phase, turn, reading: read.reading, sessionId: session },
			lastTurn: turn
		},
		effects: read.effects
	};
}
