import { patience } from '../patience.ts';
import type { Begun } from '../routines/phrase.ts';
import { TALK } from '../tools.ts';
import type { RouteId, Turn, Utterance } from '../types.ts';
import { readingFor } from './reading.ts';
import {
	HALVES_MS,
	release,
	same,
	type Conversation,
	type Ctx,
	type Draft,
	type Early,
	type Effect,
	type Event,
	type State,
	type Step
} from './state.ts';

// Taking down a request, and handing it to the provider.

export function captureTimer(state: State, draft: Draft, ctx: Ctx): Effect {
	const { endSilenceMs, openerWaitMs } = state.settings;
	const said = draft.utterances.map((u) => u.text);
	const silence = endSilenceMs * patience(said, state.settings.wake);
	const wait = draft.begun ? HALVES_MS : draft.hasContent ? silence : openerWaitMs;
	const at = Math.min(ctx.now + wait, draft.startedAt + state.settings.maxCaptureMs);
	return { type: 'timer', timer: 'capture', at };
}

/**
 * The conversation a new turn joins, or null for a new one. A follow-up continues its own
 * conversation. A new question continues a recent one, so "how many people live there?" works
 * a minute later. A new idea is always a new note.
 */
export function conversationFor(state: State, route: RouteId, ctx: Ctx, wanted: string | null) {
	const current = state.conversations[route];
	if (!current || current.provider !== state.settings.provider) return null;
	if (current.id === wanted) return current;
	if (route === 'idea') return null;
	return ctx.now - current.lastAt <= state.settings.conversationMs ? current : null;
}

export function startCapture(
	state: State,
	route: RouteId,
	u: Utterance,
	complete: boolean,
	conversationId: string | null,
	ctx: Ctx,
	unnamed = false,
	begun: Begun | null = null
): Step {
	const conversation = conversationFor(state, route, ctx, conversationId);
	const draft: Draft = {
		id: ctx.newId(),
		conversationId: conversation?.id ?? ctx.newId(),
		route,
		utterances: [u],
		hasContent: complete,
		startedAt: ctx.now,
		early: null,
		unnamed,
		begun
	};
	const sent = sendEarly(state, draft, ctx);
	return {
		state: { ...state, phase: { kind: 'capturing', draft: sent.draft } },
		effects: [{ type: 'sound', sound: 'wake' }, captureTimer(state, draft, ctx), ...sent.effects]
	};
}

/**
 * Asks the provider while the user may still go on, so the answer is under way when the end
 * silence is over. More words start it again with the whole request. Ideas wait: they are long,
 * and nobody waits for one. So does what may be the first half of a routine's phrase.
 */
export function sendEarly(
	state: State,
	draft: Draft,
	ctx: Ctx
): { draft: Draft; effects: Effect[] } {
	if (draft.route !== 'ask' || !draft.hasContent || draft.begun) return { draft, effects: [] };
	const effects = dropEarly(draft, 'The user said more.');
	const turn = newTurn(state, draft, draft.early ? ctx.newId() : draft.id);
	const prior = continued(state, turn);
	effects.push({
		type: 'run',
		turn,
		utteranceIds: draft.utterances.map((u) => u.id),
		// The run that was stopped heard the start already, and its Claude Code is up.
		resume: draft.early?.sessionId ?? prior?.sessionId ?? null,
		unnamed: draft.unnamed
	});
	const run: Early = {
		turn,
		reply: '',
		sessionId: null,
		read: draft.unnamed ? withSource(prior?.read, TALK) : (prior?.read ?? []),
		prepared: 0,
		held: []
	};
	return { draft: { ...draft, early: run }, effects };
}

export function dropEarly(draft: Draft, reason: string): Effect[] {
	if (!draft.early) return [];
	const asks = draft.early.held.filter((e) => e.type === 'ask');
	return [
		{ type: 'abort', turnId: draft.early.turn.id },
		...asks.map((e): Effect => ({ type: 'answered', id: e.id, allow: false, reason }))
	];
}

function newTurn(state: State, draft: Draft, id: string): Turn {
	return {
		id,
		conversationId: draft.conversationId,
		route: draft.route,
		provider: state.settings.provider,
		heard: draft.utterances
			.map((u) => u.text.trim())
			.filter(Boolean)
			.join(' '),
		request: null,
		reply: '',
		status: 'transcribing',
		error: null,
		startedAt: draft.startedAt,
		endedAt: null,
		typed: false
	};
}

export function dispatch(state: State, draft: Draft, ctx: Ctx): Step {
	const turn = newTurn(state, draft, draft.early ? ctx.newId() : draft.id);
	const resume = draft.early?.sessionId ?? resumeFor(state, turn);
	const ids = draft.utterances.map((u) => u.id);
	return {
		state: {
			...state,
			phase: {
				kind: 'thinking',
				turn,
				question: null,
				reading: readingFor(state, turn),
				sessionId: null,
				read: draft.unnamed
					? withSource(continued(state, turn)?.read, TALK)
					: (continued(state, turn)?.read ?? [])
			},
			lastTurn: turn
		},
		effects: [
			...dropEarly(draft, 'The user said more.'),
			{ type: 'clearTimer', timer: 'capture' },
			{ type: 'run', turn, utteranceIds: ids, resume, unnamed: draft.unnamed },
			...release(ids)
		]
	};
}

export function continued(state: State, turn: Turn): Conversation | null {
	const conversation = state.conversations[turn.route];
	return conversation?.id === turn.conversationId ? conversation : null;
}

export function resumeFor(state: State, turn: Turn): string | null {
	return continued(state, turn)?.sessionId ?? null;
}

export const withSource = (read: string[] = [], source: string | null): string[] =>
	source === null || read.includes(source) ? read : [...read, source];

export function typed(state: State, event: Extract<Event, { type: 'typed' }>, ctx: Ctx): Step {
	const { phase } = state;
	const { route } = event;
	const request = event.text.trim();
	if (!request || phase.kind === 'thinking') return same(state);
	const effects: Effect[] = [];
	let conversationId: string | null = null;
	if (phase.kind === 'capturing') {
		effects.push(...dropEarly(phase.draft, 'The user typed a request.'));
		effects.push({ type: 'clearTimer', timer: 'capture' });
		effects.push(...release(phase.draft.utterances.map((u) => u.id)));
	} else if (phase.kind === 'followup') {
		effects.push({ type: 'clearTimer', timer: 'followup' });
		if (phase.route === route) conversationId = phase.conversationId;
	} else if (phase.kind === 'talking') {
		effects.push({ type: 'hush', id: phase.id });
		if (phase.conversation?.route === route) conversationId = phase.conversation.id;
	}
	const conversation = event.aloud ? null : conversationFor(state, route, ctx, conversationId);
	const turn: Turn = {
		id: ctx.newId(),
		conversationId: conversation?.id ?? ctx.newId(),
		route,
		provider: state.settings.provider,
		heard: request,
		request,
		reply: '',
		status: 'thinking',
		error: null,
		startedAt: ctx.now,
		endedAt: null,
		typed: !event.aloud
	};
	const resume = resumeFor(state, turn);
	effects.push({ type: 'run', turn, utteranceIds: [], resume, unnamed: false });
	return {
		state: {
			...state,
			phase: {
				kind: 'thinking',
				turn,
				question: null,
				reading: readingFor(state, turn),
				sessionId: null,
				read: continued(state, turn)?.read ?? []
			},
			lastTurn: turn
		},
		effects
	};
}
