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
import { languageOf, quietReply, readable } from '../spoken.ts';
import { normalize, words } from '../text.ts';
import { sourceOf } from '../tools.ts';
import type { GateVerdict, RouteId, Turn, Utterance } from '../types.ts';
import { isWakeUp } from '../wakeup.ts';
import {
	captureTimer,
	continued,
	conversationFor,
	dispatch,
	dropEarly,
	resumeFor,
	sendEarly,
	startCapture,
	withSource
} from './capture.ts';
import { answer, ask, dropQuestion } from './question.ts';
import { hushReading, hushTalk, overable, readingFor, setOver } from './reading.ts';
import { afterTalk, remember, replyDelta, replyDone, replyFailed } from './reply.ts';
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
/** After this many pauses for its own voice, an answer no longer pauses: the echo is not removed. */
const MAX_MISSES = 2;

const RECALL_MS = 120_000;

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
			// Like a sound without words, but someone did talk: what follows did not break a silence.
			if (event.stranger) {
				const utterance = { ...event.utterance, text: '' };
				const next = heard(state, { type: 'heard', utterance, verdict: null }, ctx);
				return { ...next, state: { ...next.state, lastHeard: { at: utterance.at, call: '' } } };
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
			return answer(state, event.allow, event.allow ? '' : 'The user said no.', event.choice);
		case 'cancel':
			return cancel(state, ctx);
		case 'spoken':
			return spoken(state, event.id, ctx);
		case 'preview':
			return preview(state, event.text, ctx);
	}
}

function mic(on: boolean): Effect {
	return { type: 'mic', on };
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
	if (state.settings.talkOver === 'words' && over && !over.paused && over.misses < MAX_MISSES) {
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

function lastHeard(state: State, event: Extract<Event, { type: 'heard' }>): State['lastHeard'] {
	const { text, at } = event.utterance;
	if (!text.trim()) return state.lastHeard;
	const { wake, wakeUp } = state.settings;
	const half = wakeUp && event.verdict?.route === 'none' && isWakeUp(text, wake, true);
	return { at, call: half ? text : '' };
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
		ctx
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

/** A tool that needs no yes counts as read once it runs, or it would stop itself. */
const started = (read: string[], tool: string, { settings }: State): string[] =>
	tool in settings.unasked ? read : withSource(read, sourceOf(tool));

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

/** On speakers, and with follow-ups off, talking over Sail takes the name. */
function talkedOver(state: State, u: Utterance, verdict: GateVerdict | null, ctx: Ctx): Step {
	const over = overable(state)!;
	const { wake, followUpMs, talkOver } = state.settings;
	const text = u.text.trim();
	const named = verdict !== null && verdict.route !== 'none';
	const backchannel = isBackchannel(text, wake);
	// One word without the name is most often noise the speech model made a word of.
	const miss =
		!text || isEcho(text, over.said) || (!named && !backchannel && words(text).length < 2);
	const needsName = talkOver === 'name' || followUpMs <= 0;
	const ignore = miss || backchannel || (!named && needsName);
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
