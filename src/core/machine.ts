import {
	isBackchannel,
	isCancel,
	isCloser,
	isEcho,
	isHush,
	isNo,
	isYes,
	pickedChoice,
	endsWithSendPhrase
} from './phrases.ts';
import { normalize, words } from './text.ts';
import type { WakeWords } from './wake-name.ts';
import {
	isNotForSail,
	languageOf,
	quietReply,
	readable,
	spokenAnswer,
	spokenQuestion,
	type Lang
} from './spoken.ts';
import { runsUnasked, sourceOf, TALK, type Unasked } from './tools.ts';
import type {
	GateVerdict,
	ProviderId,
	Question,
	Room,
	RouteId,
	Turn,
	TurnError,
	TurnStatus,
	Utterance
} from './types.ts';
import { isWakeUp } from './wakeup.ts';

// The assistant as a pure state machine: step(state, event) returns the next state and the
// effects the daemon must carry out (open the mic, play a sound, run a provider, ...).
// Nothing in here touches audio, processes, files or clocks.

export interface MachineSettings {
	/** The assistant's names, which may come before any reply ("Sail, stop"). */
	wake: WakeWords;
	provider: ProviderId;
	/** Read the answer to a spoken request aloud. */
	speak: boolean;
	/**
	 * Speech pauses the voice, and a request said over it is the next one. Only where the voice
	 * does not reach the microphone.
	 */
	talkOver: boolean;
	/** Keep what was said around Sail for two minutes, for a request such as "do this". */
	recall: boolean;
	unasked: Unasked;
	/** Wake on "wake up, daddy's home" and the like, without the name. */
	wakeUp: boolean;
	/** Silence after the last speech before a captured request is sent. */
	endSilenceMs: number;
	/** How long to wait for the request after an opener such as "hey Sail". */
	openerWaitMs: number;
	/** The longest one capture may run. */
	maxCaptureMs: number;
	/** How long after a reply speech counts as a follow-up without the wake word. 0 turns it off. */
	followUpMs: number;
	/** How long after its last turn a conversation's provider session is resumed. */
	conversationMs: number;
}

/** Speech that started gets this long to be transcribed before a timer may end the capture. */
const HEARD_WAIT_MS = 20_000;
/** After this many pauses for its own voice, an answer no longer pauses: the echo is not removed. */
const MAX_MISSES = 2;
/** A request done sooner than this after the wake chime gets no second chime on top of it. */
const CHIME_GAP_MS = 1_000;
const RECALL_MS = 120_000;
/** After this long without speech, someone who speaks may have just walked in. */
const QUIET_MS = 5 * 60_000;
/** "Wake up" and "daddy's home" belong together when they end this close to each other. */
const HALVES_MS = 4_000;
/** How long a question waits for the user's answer before it counts as no. */
export const QUESTION_MS = 60_000;

export interface Conversation {
	id: string;
	route: RouteId;
	provider: ProviderId;
	sessionId: string | null;
	lastAt: number;
	turns: number;
	/** Where its tools brought in words from. Tools that change something may then ask again. */
	read: string[];
}

export interface Draft {
	id: string;
	conversationId: string;
	route: RouteId;
	utterances: Utterance[];
	/** False while only an opener ("I got an idea") was heard. */
	hasContent: boolean;
	startedAt: number;
	/** A question goes to the provider at the first pause. Its answer waits for the end silence. */
	early: Early | null;
	/** Heard without the name, so it may not be for Sail: tools that change something ask first. */
	unnamed: boolean;
}

export interface Early {
	turn: Turn;
	reply: string;
	sessionId: string | null;
	read: string[];
	/** Whole sentences of the reply handed to the voice to make ahead. */
	prepared: number;
	/** Tool questions and the end of the answer, applied once the user is done. */
	held: Event[];
}

export interface Reading {
	/** The sentences of the provider's current message that Sail has said. */
	said: string[];
	talk: string | null;
	/** The user stopped the voice: the rest of the answer is only shown. */
	hushed: boolean;
	/** The user started talking over the voice. */
	paused: boolean;
	/** Pauses that were Sail's own voice or noise. */
	misses: number;
}

export type Phase =
	| { kind: 'listening' }
	| { kind: 'capturing'; draft: Draft }
	| {
			kind: 'thinking';
			turn: Turn;
			question: Question | null;
			reading: Reading | null;
			/** The provider's session as soon as it tells, so a turn cut short can be resumed. */
			sessionId: string | null;
			read: string[];
			/** A short order without the name. What is said next may well be for someone else. */
			noFollowUp?: boolean;
	  }
	| { kind: 'followup'; conversationId: string; route: RouteId; until: number }
	/** After an answer, the follow-up opens once Sail is done. `conversation` is null for a sample. */
	| {
			kind: 'talking';
			id: string;
			conversation: { id: string; route: RouteId } | null;
			/** What Sail says, to tell its own voice in the microphone from the user. */
			said: string;
			paused: boolean;
			misses: number;
	  };

export interface State {
	muted: boolean;
	phase: Phase;
	/** The latest conversation per route; resumed while fresh. */
	conversations: Partial<Record<RouteId, Conversation>>;
	lastTurn: Turn | null;
	/** With `recall`: what was said in the last two minutes and was not for Sail. */
	recent: Utterance[];
	/** When someone last spoke. `call` holds the words only if they may be half of a call. */
	lastHeard: { at: number; call: string } | null;
	settings: MachineSettings;
}

export type TimerName = 'capture' | 'followup' | 'question' | 'resume' | 'recall';
export type Sound = 'wake' | 'done' | 'error' | 'cancel';

export type Event =
	| { type: 'mute' }
	| { type: 'unmute' }
	| { type: 'toggle' }
	| { type: 'settings'; settings: MachineSettings }
	| { type: 'speechStart' }
	| { type: 'heard'; utterance: Utterance; verdict: GateVerdict | null }
	/** `aloud`: start a conversation with it as if it was spoken, read aloud and with a follow-up. */
	| { type: 'typed'; text: string; route: RouteId; aloud?: boolean }
	| { type: 'timeout'; timer: TimerName }
	| { type: 'transcribed'; turnId: string; text: string }
	/** Sail carries this request out itself, so it does not wait for the user to say more. */
	| { type: 'quick'; turnId: string }
	| { type: 'replyDelta'; turnId: string; text: string; sessionId?: string | null }
	| { type: 'replyDone'; turnId: string; text: string; sessionId: string | null }
	| { type: 'replyFailed'; turnId: string; error: TurnError }
	| { type: 'ask'; id: string; title: string; detail: string; tool?: string; choices?: string[] }
	| { type: 'toolUsed'; turnId: string; name: string }
	/** `choice` counts from 1. */
	| { type: 'answer'; allow: boolean; choice?: number }
	| { type: 'cancel' }
	/** Sail finished saying something, or could not say it. */
	| { type: 'spoken'; id: string }
	| { type: 'preview'; text: string };

export type Effect =
	| { type: 'mic'; on: boolean }
	| { type: 'sound'; sound: Sound }
	| { type: 'timer'; timer: TimerName; at: number }
	| { type: 'clearTimer'; timer: TimerName }
	/** Transcribe the utterances again with the accurate model (unless typed), then ask the provider. */
	| {
			type: 'run';
			turn: Turn;
			utteranceIds: number[];
			resume: string | null;
			/** Heard without the name: the provider may say it was not for Sail. */
			unnamed: boolean;
	  }
	| { type: 'abort'; turnId: string }
	/** A turn ended (done, failed or cancelled): record it, save the note, notify. */
	| { type: 'finished'; turn: Turn }
	/** The daemon may drop the audio of these utterances. */
	| { type: 'release'; utteranceIds: number[] }
	| { type: 'asked'; question: Question }
	| { type: 'answered'; id: string; allow: boolean; reason: string; choice?: number }
	/**
	 * Say this aloud. While `more`, more text for the same talk follows. Once the last of it was
	 * said, send `spoken` with the id. `lang` is for sentences that do not show their language.
	 */
	| { type: 'speak'; id: string; text: string; more: boolean; lang: Lang }
	/** `over`: the user talked over it, so what the microphone hears now is the user. */
	| { type: 'hush'; id: string; over?: boolean }
	/** Go quiet now. On resume, say again the sentence that was cut off. */
	| { type: 'pause'; id: string }
	| { type: 'resume'; id: string }
	/** Make these sentences now: a `speak` with them soon after plays them without the wait. */
	| { type: 'prepare'; text: string; lang: Lang };

export interface Ctx {
	now: number;
	newId: () => string;
}

export interface Step {
	state: State;
	effects: Effect[];
}

export function initialState(settings: MachineSettings, muted: boolean): State {
	return {
		muted,
		phase: { kind: 'listening' },
		conversations: {},
		lastTurn: null,
		recent: [],
		lastHeard: null,
		settings
	};
}

/** Effects that bring the outside world in line with a freshly started state. */
export function startEffects(state: State): Effect[] {
	return [{ type: 'mic', on: !state.muted }];
}

export function step(state: State, event: Event, ctx: Ctx): Step {
	const held = early(state, event, ctx);
	if (held) return held;
	switch (event.type) {
		case 'mute':
			return mute(state);
		case 'unmute':
			return state.muted
				? { state: { ...state, muted: false }, effects: [mic(true)] }
				: same(state);
		case 'toggle':
			return state.muted ? step(state, { type: 'unmute' }, ctx) : mute(state);
		case 'settings':
			return same({
				...state,
				settings: event.settings,
				recent: event.settings.recall ? state.recent : []
			});
		case 'speechStart':
			return speechStart(state, ctx);
		case 'heard': {
			const next = overhear(state, event, ctx);
			return { ...next, state: { ...next.state, lastHeard: lastHeard(state, event) } };
		}
		case 'typed':
			return typed(state, event, ctx);
		case 'timeout':
			return timeout(state, event.timer, ctx);
		case 'transcribed':
			return updateTurn(state, event.turnId, (t) => ({
				...t,
				request: event.text,
				status: 'thinking'
			}));
		case 'quick':
			return same(state);
		case 'replyDelta':
			return replyDelta(state, event.turnId, event.text, event.sessionId ?? null, ctx);
		case 'replyDone':
			return replyDone(state, event.turnId, event.text, event.sessionId, ctx);
		case 'replyFailed':
			return replyFailed(state, event.turnId, event.error, ctx);
		case 'ask':
			return ask(state, event, ctx);
		case 'toolUsed': {
			const { phase } = state;
			if (phase.kind !== 'thinking' || phase.turn.id !== event.turnId) return same(state);
			return same({ ...state, phase: { ...phase, read: started(phase.read, event.name, state) } });
		}
		case 'answer':
			return answer(state, event.allow, event.allow ? '' : 'The user said no.', event.choice);
		case 'cancel':
			return cancel(state, ctx);
		case 'spoken':
			return spoken(state, event.id, ctx);
		case 'preview':
			return preview(state, event.text, ctx);
	}
}

function same(state: State): Step {
	return { state, effects: [] };
}

function mic(on: boolean): Effect {
	return { type: 'mic', on };
}

function release(ids: number[]): Effect[] {
	return ids.length ? [{ type: 'release', utteranceIds: ids }] : [];
}

function mute(state: State): Step {
	if (state.muted) return same(state);
	const { phase } = state;
	const effects: Effect[] = [mic(false)];
	let next: Phase = phase;
	if (phase.kind === 'capturing') {
		effects.push(...dropEarly(phase.draft, 'Sail was muted.'));
		effects.push({ type: 'clearTimer', timer: 'capture' });
		effects.push(...release(phase.draft.utterances.map((u) => u.id)));
		next = { kind: 'listening' };
	} else if (phase.kind === 'followup') {
		effects.push({ type: 'clearTimer', timer: 'followup' });
		next = { kind: 'listening' };
	} else if (phase.kind === 'talking') {
		effects.push({ type: 'hush', id: phase.id });
		next = { kind: 'listening' };
	} else if (phase.kind === 'thinking' && phase.reading) {
		if (phase.reading.talk) effects.push({ type: 'hush', id: phase.reading.talk });
		next = { ...phase, reading: null };
	}
	// A turn that is thinking keeps running: muting closes the mic, it does not drop the answer.
	return { state: { ...state, muted: true, recent: [], lastHeard: null, phase: next }, effects };
}

function speechStart(state: State, ctx: Ctx): Step {
	const { phase } = state;
	const over = overable(state);
	if (over && !over.paused && over.misses < MAX_MISSES) {
		return {
			state: setOver(state, { paused: true }),
			effects: [
				{ type: 'pause', id: over.id },
				{ type: 'timer', timer: 'resume', at: ctx.now + HEARD_WAIT_MS }
			]
		};
	}
	if (phase.kind === 'capturing') {
		// Hold off sending while the user is still talking, but never past the capture limit.
		const at = Math.min(
			ctx.now + HEARD_WAIT_MS,
			phase.draft.startedAt + state.settings.maxCaptureMs
		);
		return { state, effects: [{ type: 'timer', timer: 'capture', at }] };
	}
	if (phase.kind === 'followup') {
		const until = Math.max(phase.until, ctx.now + HEARD_WAIT_MS);
		return {
			state: { ...state, phase: { ...phase, until } },
			effects: [{ type: 'timer', timer: 'followup', at: until }]
		};
	}
	return same(state);
}

export function room(state: State, at: number): Room | null {
	if (!state.settings.wakeUp) return null;
	const { lastHeard } = state;
	if (!lastHeard) return { quiet: true, before: '' };
	const ago = at - lastHeard.at;
	return { quiet: ago >= QUIET_MS, before: ago <= HALVES_MS ? lastHeard.call : '' };
}

/** How long nobody had spoken when someone started to at `start`. */
export function silenceBefore(state: State, start: number): number {
	return state.lastHeard ? start - state.lastHeard.at : Infinity;
}

function lastHeard(state: State, event: Extract<Event, { type: 'heard' }>): State['lastHeard'] {
	const { text, at } = event.utterance;
	if (!text.trim()) return state.lastHeard;
	const { wake, wakeUp } = state.settings;
	const half = wakeUp && event.verdict?.route === 'none' && isWakeUp(text, wake, true);
	return { at, call: half ? text : '' };
}

export interface RecentSpeech {
	secondsBefore: number;
	text: string;
}

/** What was said before the request Sail works on, or null while it works on none. */
export function recentSpeech(state: State): RecentSpeech[] | null {
	const asked = workingOn(state)?.startedAt;
	if (asked === undefined) return null;
	return state.recent
		.filter((u) => u.at <= asked)
		.map((u) => ({ secondsBefore: Math.round((asked - u.at) / 1000), text: u.text }));
}

function overhear(state: State, event: Extract<Event, { type: 'heard' }>, ctx: Ctx): Step {
	const { phase } = state;
	const { utterance, verdict } = event;
	if (!state.settings.recall || state.muted) return heard(state, event, ctx);
	// While Sail talks, the microphone may hear it.
	const aside = phase.kind === 'listening' || (phase.kind === 'thinking' && !phase.reading?.talk);
	const forSail = verdict !== null && verdict.route !== 'none';
	const text = verdict?.call?.before ?? (aside && !forSail ? utterance.text.trim() : '');
	if (!text) return heard(state, event, ctx);
	const kept = forget({ ...state, recent: [...state.recent, { ...utterance, text }] }, ctx);
	const next = heard(kept.state, event, ctx);
	return { state: next.state, effects: [...next.effects, ...kept.effects] };
}

/** Drops what was said over two minutes ago, and comes back when the next words are that old. */
function forget(state: State, ctx: Ctx): Step {
	const recent = state.recent.filter((u) => u.at > ctx.now - RECALL_MS);
	return {
		state: { ...state, recent },
		effects: recent.length
			? [{ type: 'timer', timer: 'recall', at: recent[0]!.at + RECALL_MS }]
			: []
	};
}

/** "Write that down" is the whole request when there is something to write down. */
function pointsBack(state: State, u: Utterance): boolean {
	return (
		state.recent.length > 0 &&
		/\b(?:this|that|it|dit|dat|het)(?: down| op)?$/.test(normalize(u.text))
	);
}

function heard(state: State, event: Extract<Event, { type: 'heard' }>, ctx: Ctx): Step {
	const { verdict } = event;
	const u = verdict?.call ? { ...event.utterance, text: verdict.call.said } : event.utterance;
	const { phase } = state;
	const { wake } = state.settings;
	const text = u.text.trim();
	if (state.muted) return { state, effects: release([u.id]) };

	if (phase.kind === 'listening') {
		if (!verdict || verdict.route === 'none') return { state, effects: release([u.id]) };
		const complete = verdict.complete || pointsBack(state, u);
		const unnamed = verdict.by === 'intent';
		return startCapture(state, verdict.route, u, complete, null, ctx, unnamed);
	}

	if (phase.kind === 'capturing') {
		const { draft } = phase;
		if (!text) return { state, effects: [captureTimer(state, draft, ctx), ...release([u.id])] };
		if (isCancel(text, wake)) return cancel(state, ctx, [u.id]);
		const grown: Draft = { ...draft, utterances: [...draft.utterances, u], hasContent: true };
		if (endsWithSendPhrase(text)) return dispatch(state, grown, ctx);
		const sent = sendEarly(state, grown, ctx);
		return {
			state: { ...state, phase: { kind: 'capturing', draft: sent.draft } },
			effects: [captureTimer(state, grown, ctx), ...sent.effects]
		};
	}

	if (phase.kind === 'talking') {
		if (isHush(text, wake)) {
			return {
				state: { ...state, phase: { kind: 'listening' } },
				effects: [{ type: 'hush', id: phase.id }, ...release([u.id])]
			};
		}
		// Without talking over, Sail hears itself while it talks, and only "stop" counts.
		if (overable(state)) return talkedOver(state, u, verdict, ctx);
		return { state, effects: release([u.id]) };
	}

	if (phase.kind === 'thinking') {
		const choice = pickedChoice(text, wake) ?? undefined;
		// With talking over off, Sail may hear itself ask.
		const mayAnswer = !phase.reading?.talk || state.settings.talkOver;
		if (phase.question && mayAnswer && (choice || isYes(text, wake) || isNo(text, wake))) {
			const allow = !isNo(text, wake);
			const answered = answer(state, allow, allow ? '' : 'The user said no.', choice);
			return { state: answered.state, effects: [...answered.effects, ...release([u.id])] };
		}
		if (phase.reading?.talk) {
			if (isHush(text, wake)) return hushReading(state, phase, [u.id]);
			if (overable(state)) return talkedOver(state, u, verdict, ctx);
			return { state, effects: release([u.id]) };
		}
		if (text && isCancel(text, wake)) return cancel(state, ctx, [u.id]);
		return { state, effects: release([u.id]) };
	}

	// Follow-up window: speech continues the conversation without the wake word, unless the gate
	// heard a trigger for the other route, or the user just says thanks.
	if (!text) return { state, effects: release([u.id]) };
	if (isCloser(text, wake) || isCancel(text, wake)) {
		return {
			state: { ...state, phase: { kind: 'listening' } },
			effects: [{ type: 'clearTimer', timer: 'followup' }, ...release([u.id])]
		};
	}
	const otherRoute = verdict && verdict.route !== 'none' && verdict.route !== phase.route;
	const route = otherRoute ? (verdict.route as RouteId) : phase.route;
	const conversationId = otherRoute ? null : phase.conversationId;
	const started = startCapture(
		state,
		route,
		u,
		otherRoute ? verdict.complete : true,
		conversationId,
		ctx
	);
	return {
		state: started.state,
		effects: [{ type: 'clearTimer', timer: 'followup' }, ...started.effects]
	};
}

function captureTimer(state: State, draft: Draft, ctx: Ctx): Effect {
	const wait = draft.hasContent ? state.settings.endSilenceMs : state.settings.openerWaitMs;
	const at = Math.min(ctx.now + wait, draft.startedAt + state.settings.maxCaptureMs);
	return { type: 'timer', timer: 'capture', at };
}

/**
 * The conversation a new turn joins, or null for a new one. A follow-up continues its own
 * conversation. A new question continues a recent one, so "how many people live there?" works
 * a minute later. A new idea is always a new note.
 */
function conversationFor(state: State, route: RouteId, ctx: Ctx, wanted: string | null) {
	const current = state.conversations[route];
	if (!current || current.provider !== state.settings.provider) return null;
	if (current.id === wanted) return current;
	if (route === 'idea') return null;
	return ctx.now - current.lastAt <= state.settings.conversationMs ? current : null;
}

function startCapture(
	state: State,
	route: RouteId,
	u: Utterance,
	complete: boolean,
	conversationId: string | null,
	ctx: Ctx,
	unnamed = false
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
		unnamed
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
 * and nobody waits for one.
 */
function sendEarly(state: State, draft: Draft, ctx: Ctx): { draft: Draft; effects: Effect[] } {
	if (draft.route !== 'ask' || !draft.hasContent) return { draft, effects: [] };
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

function dropEarly(draft: Draft, reason: string): Effect[] {
	if (!draft.early) return [];
	const asks = draft.early.held.filter((e) => e.type === 'ask');
	return [
		{ type: 'abort', turnId: draft.early.turn.id },
		...asks.map((e): Effect => ({ type: 'answered', id: e.id, allow: false, reason }))
	];
}

export function workingOn(state: State): Turn | null {
	const { phase } = state;
	if (phase.kind === 'thinking') return phase.turn;
	if (phase.kind === 'capturing') return phase.draft.early?.turn ?? null;
	return null;
}

function early(state: State, event: Event, ctx: Ctx): Step | null {
	const { phase } = state;
	if (phase.kind !== 'capturing' || !phase.draft.early) return null;
	const run = phase.draft.early;
	const keep = (change: Partial<Early>, effects: Effect[] = []): Step => ({
		state: {
			...state,
			phase: { ...phase, draft: { ...phase.draft, early: { ...run, ...change } } }
		},
		effects
	});
	if (event.type === 'ask') return keep({ held: [...run.held, event] });
	if (!('turnId' in event) || event.turnId !== run.turn.id) return null;
	switch (event.type) {
		case 'transcribed':
			return keep({ turn: { ...run.turn, request: event.text, status: 'thinking' } });
		case 'quick':
			return commit(state, phase.draft, run, ctx, phase.draft.unnamed);
		case 'toolUsed':
			return keep({ read: started(run.read, event.name, state) });
		case 'replyDone':
		case 'replyFailed':
			return keep({ held: [...run.held, event] });
		case 'replyDelta': {
			const sessionId = event.sessionId ?? run.sessionId;
			const fresh = !event.text.startsWith(run.reply);
			const prepared = fresh ? 0 : run.prepared;
			const ready = quietReply(event.text) === null ? readable(event.text, false) : [];
			if (!readingFor(state, run.turn) || ready.length <= prepared) {
				return keep({ reply: event.text, sessionId, prepared });
			}
			const lang = languageOf(event.text, languageOf(run.turn.request ?? run.turn.heard));
			const text = ready.slice(prepared).join(' ');
			return keep({ reply: event.text, sessionId, prepared: ready.length }, [
				{ type: 'prepare', text, lang }
			]);
		}
	}
	return null;
}

function commit(state: State, draft: Draft, run: Early, ctx: Ctx, noFollowUp = false): Step {
	const { turn } = run;
	let next: State = {
		...state,
		phase: {
			kind: 'thinking',
			turn,
			question: null,
			reading: readingFor(state, turn),
			sessionId: run.sessionId,
			read: run.read,
			noFollowUp
		},
		lastTurn: turn
	};
	const effects: Effect[] = [
		{ type: 'clearTimer', timer: 'capture' },
		...release(draft.utterances.map((u) => u.id))
	];
	const replay = (event: Event) => {
		const result = step(next, event, ctx);
		next = result.state;
		effects.push(...result.effects);
	};
	if (run.reply) {
		replay({ type: 'replyDelta', turnId: turn.id, text: run.reply, sessionId: run.sessionId });
	}
	for (const event of run.held) replay(event);
	return { state: next, effects };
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

function dispatch(state: State, draft: Draft, ctx: Ctx): Step {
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

function continued(state: State, turn: Turn): Conversation | null {
	const conversation = state.conversations[turn.route];
	return conversation?.id === turn.conversationId ? conversation : null;
}

function resumeFor(state: State, turn: Turn): string | null {
	return continued(state, turn)?.sessionId ?? null;
}

function typed(state: State, event: Extract<Event, { type: 'typed' }>, ctx: Ctx): Step {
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

function timeout(state: State, timer: TimerName, ctx: Ctx): Step {
	const { phase } = state;
	if (timer === 'capture' && phase.kind === 'capturing') {
		const { draft } = phase;
		if (draft.early) return commit(state, draft, draft.early, ctx);
		if (draft.hasContent) return dispatch(state, draft, ctx);
		// Only an opener was heard and nothing followed.
		return {
			state: { ...state, phase: { kind: 'listening' } },
			effects: [
				{ type: 'sound', sound: 'cancel' },
				...release(phase.draft.utterances.map((u) => u.id))
			]
		};
	}
	if (timer === 'followup' && phase.kind === 'followup') {
		return same({ ...state, phase: { kind: 'listening' } });
	}
	if (timer === 'question') return answer(state, false, 'The user did not answer in time.');
	if (timer === 'recall') return forget(state, ctx);
	if (timer === 'resume') {
		const over = overable(state);
		if (over?.paused)
			return {
				state: setOver(state, { paused: false }),
				effects: [{ type: 'resume', id: over.id }]
			};
	}
	return same(state);
}

function updateTurn(state: State, turnId: string, change: (t: Turn) => Turn): Step {
	const { phase } = state;
	if (phase.kind !== 'thinking' || phase.turn.id !== turnId) return same(state);
	const turn = change(phase.turn);
	return same({ ...state, phase: { ...phase, turn }, lastTurn: turn });
}

const withSource = (read: string[] = [], source: string | null): string[] =>
	source === null || read.includes(source) ? read : [...read, source];

/** A tool that needs no yes counts as read once it runs, or it would stop itself. */
const started = (read: string[], tool: string, { settings }: State): string[] =>
	tool in settings.unasked ? read : withSource(read, sourceOf(tool));

function ask(before: State, event: Extract<Event, { type: 'ask' }>, ctx: Ctx): Step {
	const { phase } = before;
	const refuse = (reason: string): Step => ({
		state: before,
		effects: [{ type: 'answered', id: event.id, allow: false, reason }]
	});
	if (phase.kind !== 'thinking') return refuse('Sail is not working on a request.');
	const { unasked } = before.settings;
	const read =
		event.tool && event.tool in unasked ? withSource(phase.read, sourceOf(event.tool)) : phase.read;
	const state: State = { ...before, phase: { ...phase, read } };
	if (event.tool && runsUnasked(event.tool, phase.read, unasked)) {
		return { state, effects: [{ type: 'answered', id: event.id, allow: true, reason: '' }] };
	}
	if (phase.question) {
		return refuse('Another question is waiting for the user. Ask again once it is answered.');
	}
	const question: Question = {
		id: event.id,
		title: event.title,
		detail: event.detail,
		...(event.choices ? { choices: event.choices } : {}),
		askedAt: ctx.now
	};
	// Asked out loud, Sail asks out loud, instead of the rest of what it was saying.
	const talk = phase.reading?.talk;
	const aloud = phase.reading && !phase.reading.hushed ? ctx.newId() : null;
	const reading = phase.reading && { ...phase.reading, talk: aloud, paused: false };
	return {
		state: { ...state, phase: { ...phase, read, question, reading } },
		effects: [
			...(talk ? [{ type: 'hush', id: talk } as const] : []),
			{ type: 'asked', question },
			{ type: 'sound', sound: 'wake' },
			...(aloud
				? [
						{
							type: 'speak',
							id: aloud,
							text: spokenQuestion(question),
							more: false,
							lang: 'en'
						} as const
					]
				: []),
			{ type: 'timer', timer: 'question', at: ctx.now + QUESTION_MS }
		]
	};
}

function answer(state: State, allow: boolean, reason: string, choice?: number): Step {
	const { phase } = state;
	if (phase.kind !== 'thinking' || !phase.question) return same(state);
	// "Yes" does not say which one, and "the first one" says nothing about a yes or no question.
	const { choices } = phase.question;
	if (allow && (choices ? !choices[(choice ?? 0) - 1] : choice)) return same(state);
	return {
		state: {
			...state,
			phase: {
				...phase,
				question: null,
				reading: phase.reading && { ...phase.reading, talk: null }
			}
		},
		effects: [...hushTalk(phase), ...dropQuestion(phase, allow, reason, choice)]
	};
}

function dropQuestion(phase: Phase, allow: boolean, reason: string, choice?: number): Effect[] {
	if (phase.kind !== 'thinking' || !phase.question) return [];
	return [
		{ type: 'clearTimer', timer: 'question' },
		{
			type: 'answered',
			id: phase.question.id,
			allow,
			reason,
			...(allow && choice ? { choice } : {})
		}
	];
}

function finish(turn: Turn, status: TurnStatus, ctx: Ctx, patch: Partial<Turn>) {
	return { ...turn, ...patch, status, endedAt: ctx.now };
}

function replyDone(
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
function remember(state: State, turn: Turn, sessionId: string | null, ctx: Ctx) {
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
	if (followUpMs <= 0 || state.muted) return same({ ...state, phase: { kind: 'listening' } });
	const until = ctx.now + followUpMs;
	return {
		state: {
			...state,
			phase: { kind: 'followup', conversationId: conversation.id, route: conversation.route, until }
		},
		effects: [{ type: 'timer', timer: 'followup', at: until }]
	};
}

function afterTalk(state: State, ctx: Ctx): Step {
	const { phase } = state;
	if (phase.kind !== 'talking' || !phase.conversation) {
		return same({ ...state, phase: { kind: 'listening' } });
	}
	return openFollowUp(state, phase.conversation, ctx);
}

function preview(state: State, text: string, ctx: Ctx): Step {
	const { phase } = state;
	if (!text.trim() || phase.kind === 'capturing' || phase.kind === 'thinking') return same(state);
	const effects: Effect[] = [];
	if (phase.kind === 'followup') effects.push({ type: 'clearTimer', timer: 'followup' });
	if (phase.kind === 'talking') effects.push({ type: 'hush', id: phase.id });
	const id = ctx.newId();
	effects.push({ type: 'speak', id, text, more: false, lang: languageOf(text) });
	return {
		state: {
			...state,
			phase: { kind: 'talking', id, conversation: null, said: text, paused: false, misses: 0 }
		},
		effects
	};
}

function replyFailed(state: State, turnId: string, error: TurnError, ctx: Ctx): Step {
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

function cancel(state: State, ctx: Ctx, alsoRelease: number[] = []): Step {
	const { phase } = state;
	if (phase.kind === 'capturing') {
		return {
			state: { ...state, phase: { kind: 'listening' } },
			effects: [
				...dropEarly(phase.draft, 'The user cancelled the request.'),
				{ type: 'clearTimer', timer: 'capture' },
				{ type: 'sound', sound: 'cancel' },
				...release([...phase.draft.utterances.map((u) => u.id), ...alsoRelease])
			]
		};
	}
	if (phase.kind === 'thinking') {
		// While Sail reads the answer, cancel stops the voice, like Stop in the app.
		if (phase.reading?.talk && !phase.question) return hushReading(state, phase, alsoRelease);
		const turn = finish(phase.turn, 'cancelled', ctx, {});
		return {
			state: { ...state, lastTurn: turn, phase: { kind: 'listening' } },
			effects: [
				...hushTalk(phase),
				...dropQuestion(phase, false, 'The user cancelled the request.'),
				{ type: 'abort', turnId: turn.id },
				{ type: 'finished', turn },
				{ type: 'sound', sound: 'cancel' },
				...release(alsoRelease)
			]
		};
	}
	if (phase.kind === 'followup') {
		return {
			state: { ...state, phase: { kind: 'listening' } },
			effects: [{ type: 'clearTimer', timer: 'followup' }, ...release(alsoRelease)]
		};
	}
	if (phase.kind === 'talking') {
		return {
			state: { ...state, phase: { kind: 'listening' } },
			effects: [{ type: 'hush', id: phase.id }, ...release(alsoRelease)]
		};
	}
	return { state, effects: release(alsoRelease) };
}

type Thinking = Extract<Phase, { kind: 'thinking' }>;

/** A spoken question has its answer read aloud as it streams in. */
function readingFor(state: State, turn: Turn): Reading | null {
	return state.settings.speak && !turn.typed && !state.muted && turn.route === 'ask'
		? { said: [], talk: null, hushed: false, paused: false, misses: 0 }
		: null;
}

function replyDelta(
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

const startsWith = (all: string[], start: string[]) => start.every((s, i) => all[i] === s);

/**
 * Hands the voice the sentences of the reply that are ready. A reply that does not go on from
 * the text before it is the provider's next message, after a tool call, so the end of the one
 * before is ready too.
 */
function readOn(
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

function hushTalk(phase: Phase): Effect[] {
	return phase.kind === 'thinking' && phase.reading?.talk
		? [{ type: 'hush', id: phase.reading.talk }]
		: [];
}

/** The user stopped the voice while the answer streams in: the turn goes on without it. */
function hushReading(state: State, phase: Thinking, released: number[]): Step {
	return {
		state: {
			...state,
			phase: { ...phase, reading: { ...phase.reading!, talk: null, hushed: true, paused: false } }
		},
		effects: [...hushTalk(phase), ...release(released)]
	};
}

function spoken(state: State, id: string, ctx: Ctx): Step {
	const { phase } = state;
	if (phase.kind === 'talking' && phase.id === id) return afterTalk(state, ctx);
	if (phase.kind === 'thinking' && phase.reading?.talk === id) {
		return same({
			...state,
			phase: { ...phase, reading: { ...phase.reading, talk: null, paused: false } }
		});
	}
	return same(state);
}

interface Over {
	id: string;
	paused: boolean;
	misses: number;
	said: string;
}

function overable(state: State): Over | null {
	const { phase } = state;
	if (!state.settings.talkOver || state.muted) return null;
	if (phase.kind === 'talking') return phase;
	if (phase.kind === 'thinking' && phase.reading?.talk && !phase.question) {
		const { talk, paused, misses, said } = phase.reading;
		return { id: talk, paused, misses, said: said.join(' ') };
	}
	return null;
}

function setOver(state: State, change: Partial<Pick<Over, 'paused' | 'misses'>>): State {
	const { phase } = state;
	if (phase.kind === 'talking') return { ...state, phase: { ...phase, ...change } };
	if (phase.kind === 'thinking' && phase.reading) {
		return { ...state, phase: { ...phase, reading: { ...phase.reading, ...change } } };
	}
	return state;
}

/** With follow-ups off, talking over Sail takes the name. */
function talkedOver(state: State, u: Utterance, verdict: GateVerdict | null, ctx: Ctx): Step {
	const over = overable(state)!;
	const { wake, followUpMs } = state.settings;
	const text = u.text.trim();
	const named = verdict !== null && verdict.route !== 'none';
	const backchannel = isBackchannel(text, wake);
	// One word without the name is most often noise the speech model made a word of.
	const miss =
		!text || isEcho(text, over.said) || (!named && !backchannel && words(text).length < 2);
	const ignore = miss || backchannel || (!named && followUpMs <= 0);
	const unpause: Effect[] = over.paused
		? [
				{ type: 'clearTimer', timer: 'resume' },
				{ type: 'resume', id: over.id }
			]
		: [];
	if (ignore) {
		const misses = over.misses + (miss && over.paused ? 1 : 0);
		return {
			state: setOver(state, { paused: false, misses }),
			effects: [...unpause, ...release([u.id])]
		};
	}

	const { phase } = state;
	const stopped: Effect[] = [
		{ type: 'clearTimer', timer: 'resume' },
		{ type: 'hush', id: over.id, over: true }
	];
	let next = state;
	let from: { id: string; route: RouteId } | null = null;
	if (phase.kind === 'talking') {
		from = phase.conversation;
	} else if (phase.kind === 'thinking') {
		// The answer is cut short: the turn ends with what came, and its session goes on.
		const turn = finish(phase.turn, 'cancelled', ctx, {});
		next = {
			...state,
			conversations: remember(state, turn, phase.sessionId, ctx),
			lastTurn: turn
		};
		from = { id: turn.conversationId, route: turn.route };
		stopped.push({ type: 'abort', turnId: turn.id }, { type: 'finished', turn });
	}
	const route = named ? (verdict.route as RouteId) : (from?.route ?? 'ask');
	const started = startCapture(
		next,
		route,
		u,
		named ? verdict.complete : true,
		from?.route === route ? from.id : null,
		ctx
	);
	return { state: started.state, effects: [...stopped, ...started.effects] };
}
