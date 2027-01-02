import {
	endsInHush,
	endsWithSendPhrase,
	isBackchannel,
	isCancel,
	isCloser,
	isEcho,
	isHush,
	isNo,
	isYes,
	pickedChoice
} from '../phrases.ts';
import { isWorkout } from '../routines/beats.ts';
import { languageOf, quietReply, readable } from '../spoken.ts';
import { normalize, words } from '../text.ts';
import { sourceOf } from '../tools.ts';
import type { GateVerdict, RouteId, Turn, Utterance } from '../types.ts';
import { isWakeUp } from '../wakeup.ts';
import { cancel, drop } from './cancel.ts';
import {
	captureTimer,
	dispatch,
	dropEarly,
	sendEarly,
	startCapture,
	typed,
	withSource
} from './capture.ts';
import { answer, ask, isWaiting } from './question.ts';
import { hushReading, overable, readingFor, setOver } from './reading.ts';
import { afterTalk, remember, replyDelta, replyDone, replyFailed } from './reply.ts';
import { alarm, hushRing, ring, rings, setTimer, steerTimer, stopRing } from './timers.ts';
import { talk } from './talk.ts';
import {
	acted,
	beatOver,
	goOn,
	holdRoutine,
	ownsPhase,
	startRoutine,
	steer,
	stopRoutine
} from './routine.ts';
import {
	finish,
	release,
	same,
	type Ctx,
	type Draft,
	type Early,
	type Effect,
	type Event,
	type Phase,
	type State,
	type Step,
	type TimerName
} from './state.ts';

// The assistant as a pure state machine: step(state, event) returns the next state and the
// effects the daemon must carry out (open the mic, play a sound, run a provider, ...).
// Nothing in here touches audio, processes, files or clocks.

/** Speech that started gets this long to be transcribed before a timer may end the capture. */
const HEARD_WAIT_MS = 20_000;
/** Who starts to speak again this soon after a request went out goes on with it. */
const SECOND_THOUGHTS_MS = 4_000;
/** After this many pauses for its own voice, an answer no longer pauses: the echo is not removed. */
const MAX_MISSES = 2;
/**
 * On speakers, this many words that end this long after the voice paused are the user's. It counts
 * the half second without speech that ends an utterance. In `bench/own-voice.ts` a hard room made
 * its own voice last up to 1.5 s, and then it was one word.
 */
const OWN_ECHO_MS = 900;
export const OWN_WORDS = 3;

const RECALL_MS = 120_000;

/** Effects that bring the outside world in line with a freshly started state. */
export function startEffects(state: State): Effect[] {
	return [{ type: 'mic', on: !state.muted }, ...(state.timers.length ? [alarm(state)] : [])];
}

export function step(state: State, event: Event, ctx: Ctx): Step {
	const next = handle(state, event, ctx);
	const on = next.state.routine ? goOn(next.state, ctx) : same(next.state);
	const effects = [...next.effects, ...on.effects];
	if (next.state.timers !== state.timers) effects.push(alarm(next.state));
	const { phase, kept } = on.state;
	if (!kept.length || (phase.kind === 'thinking' && phase.draft)) {
		return { state: on.state, effects };
	}
	return { state: { ...on.state, kept: [] }, effects: [...effects, ...release(kept)] };
}

function handle(state: State, event: Event, ctx: Ctx): Step {
	const held = early(state, event, ctx);
	if (held) return held;
	switch (event.type) {
		case 'mute':
			return mute(state, ctx);
		case 'unmute':
			return state.muted
				? { state: { ...state, muted: false }, effects: [mic(true)] }
				: same(state);
		case 'toggle':
			return state.muted ? step(state, { type: 'unmute' }, ctx) : mute(state, ctx);
		case 'settings':
			return same({
				...state,
				settings: event.settings,
				recent: event.settings.recall ? state.recent : []
			});
		case 'speechStart':
			return speechStart(state, ctx);
		case 'heard': {
			// Like a sound without words, but someone did talk: what follows did not break a silence.
			if (event.stranger) {
				const utterance = { ...event.utterance, text: '' };
				const next = heard(state, { type: 'heard', utterance, verdict: null }, ctx);
				return {
					...next,
					state: { ...next.state, lastHeard: { at: utterance.at, call: '', begun: null } }
				};
			}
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
			if (event.question !== undefined && !isWaiting(state, event.question)) return same(state);
			return answer(state, event.allow, event.allow ? '' : 'The user said no.', event.choice);
		case 'cancel':
			if (rings(state) && state.phase.kind === 'listening') return same(stopRing(state));
			return ownsPhase(state) ? stopRoutine(state, ctx) : cancel(state, ctx);
		case 'routine':
			return startRoutine(state, event.name, false, ctx);
		case 'steer':
			return steer(state, event.do, ctx);
		case 'setTimer':
			return setTimer(state, event, ctx);
		case 'steerTimer':
			return steerTimer(state, event, ctx);
		case 'acted':
			return acted(state, event.id);
		case 'spoken':
			return spoken(state, event.id, ctx);
		case 'preview':
			return preview(state, event.text, ctx);
	}
}

function mic(on: boolean): Effect {
	return { type: 'mic', on };
}

function mute(state: State, ctx: Ctx): Step {
	if (state.muted) return same(state);
	// With the microphone closed nobody can say "next" or "stop".
	const held = holdRoutine(state, ctx);
	const { phase } = held.state;
	const effects: Effect[] = [mic(false), ...held.effects];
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
	return {
		state: { ...held.state, muted: true, recent: [], lastHeard: null, phase: next },
		effects
	};
}

/** Holds off sending while the user is still talking, but never past the capture limit. */
function holdOff(state: State, draft: Draft, ctx: Ctx): Effect {
	const at = Math.min(ctx.now + HEARD_WAIT_MS, draft.startedAt + state.settings.maxCaptureMs);
	return { type: 'timer', timer: 'capture', at };
}

/**
 * The user was not done after all. The answer goes on meanwhile, and it counts when nothing more
 * is said.
 */
function takeBack(state: State, phase: Extract<Phase, { kind: 'thinking' }>, ctx: Ctx): Step {
	const { draft, turn, sentAt = 0 } = phase;
	const late = ctx.now - sentAt > SECOND_THOUGHTS_MS;
	if (!draft?.early || phase.reading?.talk || late) return same(state);
	const { sessionId, read } = phase;
	const early: Early = { ...draft.early, turn, reply: turn.reply, sessionId, read, held: [] };
	return {
		state: { ...state, kept: [], phase: { kind: 'capturing', draft: { ...draft, early } } },
		effects: [holdOff(state, draft, ctx)]
	};
}

/** What a routine says is no conversation, so talk over it is only for Sail with the name. */
const alone = ({ phase }: State) => phase.kind === 'talking' && !phase.conversation;
/**
 * A single word may be for Sail now: "stop" while it rings or talks on speakers, and "next" in a
 * workout.
 */
export const listensForWords = (state: State): boolean =>
	rings(state) ||
	(state.routine !== null && isWorkout(state.routine.beats)) ||
	mayHearItself(state);
/** It talks on speakers, and some of its voice gets past the echo canceller. */
export const mayHearItself = (state: State): boolean =>
	state.settings.talkOver === 'pastEcho' && overable(state) !== null;
const pausesForSpeech = (state: State) =>
	state.settings.talkOver === 'words' || (state.settings.talkOver === 'pastEcho' && !alone(state));

function speechStart(state: State, ctx: Ctx): Step {
	const { phase } = state;
	const over = overable(state);
	if (over && pausesForSpeech(state) && !over.paused && over.misses < MAX_MISSES) {
		return {
			state: setOver(state, { paused: true, pausedAt: ctx.now }),
			effects: [
				{ type: 'pause', id: over.id },
				{ type: 'timer', timer: 'resume', at: ctx.now + HEARD_WAIT_MS }
			]
		};
	}
	if (phase.kind === 'capturing') {
		return { state, effects: [holdOff(state, phase.draft, ctx)] };
	}
	if (phase.kind === 'thinking') return takeBack(state, phase, ctx);
	if (phase.kind === 'followup') {
		const until = Math.max(phase.until, ctx.now + HEARD_WAIT_MS);
		return {
			state: { ...state, phase: { ...phase, until } },
			effects: [{ type: 'timer', timer: 'followup', at: until }]
		};
	}
	return same(state);
}

function lastHeard(state: State, event: Extract<Event, { type: 'heard' }>): State['lastHeard'] {
	const { text, at } = event.utterance;
	if (!text.trim()) return state.lastHeard;
	const { wake, wakeUp } = state.settings;
	const passed = event.verdict?.route === 'none';
	const half = passed && wakeUp && isWakeUp(text, wake, true);
	return { at, call: half ? text : '', begun: (passed && event.verdict?.begun) || null };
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
	const hushed = hushRing(state, text, ctx);
	if (hushed) return { ...hushed, effects: [...hushed.effects, ...release([u.id])] };
	if (verdict?.routine) {
		const { routine, named } = verdict.routine;
		const started = startRoutine(state, routine, !named, ctx);
		return {
			state: started.state,
			effects: [{ type: 'sound', sound: 'wake' }, ...started.effects, ...release([u.id])]
		};
	}
	if (verdict?.steer) {
		// "Hey Sail" was a request that had yet to come.
		const free = phase.kind === 'capturing' ? drop(state, ctx) : same(state);
		const steered = steer(free.state, verdict.steer, ctx, true);
		const on = talkOn(steered.state);
		return {
			state: on.state,
			effects: [...free.effects, ...steered.effects, ...on.effects, ...release([u.id])]
		};
	}
	if (
		ownsPhase(state) &&
		(isHush(text, wake) || (phase.kind === 'talking' && hushedOver(state, text, phase.said)))
	) {
		const stopped = stopRoutine(state, ctx);
		return { state: stopped.state, effects: [...stopped.effects, ...release([u.id])] };
	}

	if (phase.kind === 'listening') {
		if (!verdict || verdict.route === 'none') return { state, effects: release([u.id]) };
		const complete = verdict.complete || pointsBack(state, u);
		const unnamed = verdict.by === 'intent';
		return startCapture(state, verdict.route, u, complete, null, ctx, unnamed, verdict.begun);
	}

	if (phase.kind === 'capturing') {
		const { draft } = phase;
		if (!text) return { state, effects: [captureTimer(state, draft, ctx), ...release([u.id])] };
		if (isCancel(text, wake)) return cancel(state, ctx, [u.id]);
		const grown: Draft = {
			...draft,
			utterances: [...draft.utterances, u],
			hasContent: true,
			begun: verdict?.begun ?? null
		};
		if (endsWithSendPhrase(text)) return dispatch(state, grown, ctx);
		const sent = sendEarly(state, grown, ctx);
		return {
			state: { ...state, phase: { kind: 'capturing', draft: sent.draft } },
			effects: [captureTimer(state, grown, ctx), ...sent.effects]
		};
	}

	if (phase.kind === 'talking') {
		if (isHush(text, wake) || hushedOver(state, text, phase.said)) {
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
		// On speakers Sail may hear itself ask, and what is left of its voice can sound like "yeah".
		const mayAnswer = !phase.reading?.talk || state.settings.talkOver === 'words';
		if (phase.question && mayAnswer && (choice || isYes(text, wake) || isNo(text, wake))) {
			const allow = !isNo(text, wake);
			const answered = answer(state, allow, allow ? '' : 'The user said no.', choice);
			return { state: answered.state, effects: [...answered.effects, ...release([u.id])] };
		}
		if (phase.reading?.talk) {
			if (isHush(text, wake) || hushedOver(state, text, phase.reading.said.join(' ')))
				return hushReading(state, phase, [u.id]);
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
		ctx,
		false,
		verdict?.begun
	);
	return {
		state: started.state,
		effects: [{ type: 'clearTimer', timer: 'followup' }, ...started.effects]
	};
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
			return commit(state, phase.draft, run, ctx, true);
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

function commit(state: State, draft: Draft, run: Early, ctx: Ctx, quick = false): Step {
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
			noFollowUp: quick && draft.unnamed,
			// Without the name, what is said next may well be for someone else.
			...(quick || draft.unnamed ? {} : { draft, sentAt: ctx.now })
		},
		kept: draft.utterances.map((u) => u.id),
		lastTurn: turn
	};
	const effects: Effect[] = [{ type: 'clearTimer', timer: 'capture' }];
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
	if (timer === 'routine') return beatOver(state, ctx);
	if (timer === 'timers') return ring(state, ctx);
	if (timer === 'resume') return talkOn(state);
	return same(state);
}

/** The voice that paused for the user goes on. */
function talkOn(state: State): Step {
	const over = overable(state);
	if (!over?.paused) return same(state);
	return {
		state: setOver(state, { paused: false }),
		effects: [{ type: 'resume', id: over.id }]
	};
}

function updateTurn(state: State, turnId: string, change: (t: Turn) => Turn): Step {
	const { phase } = state;
	if (phase.kind !== 'thinking' || phase.turn.id !== turnId) return same(state);
	const turn = change(phase.turn);
	return same({ ...state, phase: { ...phase, turn }, lastTurn: turn });
}

/** A tool that needs no yes counts as read once it runs, or it would stop itself. */
const started = (read: string[], tool: string, { settings }: State): string[] =>
	tool in settings.unasked ? read : withSource(read, sourceOf(tool));

function preview(state: State, text: string, ctx: Ctx): Step {
	const { phase } = state;
	if (!text.trim() || phase.kind === 'capturing' || phase.kind === 'thinking') return same(state);
	const effects: Effect[] = [];
	if (phase.kind === 'followup') effects.push({ type: 'clearTimer', timer: 'followup' });
	if (phase.kind === 'talking') effects.push({ type: 'hush', id: phase.id });
	const said = talk(state, text, ctx);
	return { state: said.state, effects: [...effects, ...said.effects] };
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

const hushedOver = (state: State, text: string, said: string) =>
	state.settings.talkOver !== 'words' && endsInHush(text, said);

/** With follow-ups off, and for what may be Sail's own voice, talking over Sail takes the name. */
function talkedOver(state: State, u: Utterance, verdict: GateVerdict | null, ctx: Ctx): Step {
	const over = overable(state)!;
	const { wake, followUpMs, talkOver } = state.settings;
	const text = u.text.trim();
	const named = verdict !== null && verdict.route !== 'none';
	const backchannel = isBackchannel(text, wake);
	const leaks = talkOver === 'pastEcho';
	const goesOn =
		leaks && over.paused && u.at - over.pausedAt >= OWN_ECHO_MS && words(text).length >= OWN_WORDS;
	// One word without the name is most often noise the speech model made a word of.
	const noise =
		!text ||
		(!goesOn && isEcho(text, over.said)) ||
		(!named && !backchannel && words(text).length < 2);
	const needsName = (leaks && !goesOn) || followUpMs <= 0 || alone(state);
	const ignore = noise || backchannel || (!named && needsName);
	const unpause: Effect[] = over.paused
		? [
				{ type: 'clearTimer', timer: 'resume' },
				{ type: 'resume', id: over.id }
			]
		: [];
	if (ignore) {
		// Past the echo canceller, its own voice most often sounds like "yeah".
		const misses = over.misses + (over.paused && (noise || leaks) ? 1 : 0);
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
