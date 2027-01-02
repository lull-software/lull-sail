import type { Beat, Act } from '../routines/beats.ts';
import type { Begun } from '../routines/phrase.ts';
import type { Routines } from '../routines/routine.ts';
import type { Lang } from '../spoken.ts';
import type { Countdown } from '../timers/countdown.ts';
import type { TimerChange } from '../timers/plan.ts';
import type { Timer } from '../timers/timers.ts';
import type { Unasked } from '../tools.ts';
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
} from '../types.ts';
import type { WakeWords } from '../wake-name.ts';

// What the state machine knows, what can happen to it and what it asks for.

export interface MachineSettings {
	/** The assistant's names, which may come before any reply ("Sail, stop"). */
	wake: WakeWords;
	provider: ProviderId;
	/** Read the answer to a spoken request aloud. */
	speak: boolean;
	/**
	 * What cuts the voice short besides "stop". Speech pauses it, and a request said over it is the
	 * next one. On headphones any words do. With its echo removed on speakers, some of the voice
	 * still reaches the microphone and is misheard as other words. That ends when the voice pauses,
	 * so without the name only speech that goes on after that counts.
	 */
	talkOver: 'words' | 'pastEcho' | null;
	/** Keep what was said around Sail for two minutes, for a request such as "do this". */
	recall: boolean;
	unasked: Unasked;
	/** Wake on "wake up, daddy's home" and the like, without the name. */
	wakeUp: boolean;
	routines: Routines;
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

/** After this long without speech, someone who speaks may have just walked in. */
const QUIET_MS = 5 * 60_000;
/** "Wake up" and "daddy's home" belong together when they end this close to each other. */
export const HALVES_MS = 4_000;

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
	/** What was said may go on into a routine's phrase after a pause: "Wake up! ... let's go". */
	begun: Begun | null;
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
	pausedAt: number;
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
			/**
			 * The request as it was taken down, while the user may still go on with it. Null once a
			 * tool did something for it.
			 */
			draft?: Draft | null;
			sentAt?: number;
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
			pausedAt: number;
			misses: number;
	  };

/** A routine under way. */
export interface Running {
	name: string;
	steps: number;
	beats: Beat[];
	at: number;
	/** What the beat waits for. `due`: it has yet to begin. */
	doing:
		| { kind: 'due' }
		| { kind: 'voice' }
		/** Sail says what the time is for. The time starts after it. */
		| { kind: 'intro' }
		| { kind: 'act'; id: string }
		| ({ kind: 'timer' } & Countdown)
		| { kind: 'user' };
	/** What the routine says, or the conversation of what it asks. */
	voice: string | null;
	paused: boolean;
	/** Started without the name, so tools that change something ask first. */
	unnamed: boolean;
}

export const STEERING = ['pause', 'resume', 'next', 'back', 'stop'] as const;
export type Steering = (typeof STEERING)[number];

export interface State {
	muted: boolean;
	phase: Phase;
	/** The latest conversation per route; resumed while fresh. */
	conversations: Partial<Record<RouteId, Conversation>>;
	lastTurn: Turn | null;
	/** With `recall`: what was said in the last two minutes and was not for Sail. */
	recent: Utterance[];
	/** When someone last spoke. `call` and `begun` hold words only if they may be half of a call. */
	lastHeard: { at: number; call: string; begun: Begun | null } | null;
	/** The utterances of the phase's `draft` while thinking, which the daemon keeps the sound of. */
	kept: number[];
	/** The routine under way. It only takes a step while the phase is `listening`. */
	routine: Running | null;
	/** The user's own timers. They go on whatever the phase is. */
	timers: Timer[];
	settings: MachineSettings;
}

export type TimerName =
	'capture' | 'followup' | 'question' | 'resume' | 'recall' | 'routine' | 'timers';
export type Sound = 'wake' | 'done' | 'error' | 'cancel' | 'ring';

export type Event =
	| { type: 'mute' }
	| { type: 'unmute' }
	| { type: 'toggle' }
	| { type: 'settings'; settings: MachineSettings }
	| { type: 'speechStart' }
	/** `stranger`: someone else than the user said it, while Sail answers only the user. */
	| { type: 'heard'; utterance: Utterance; verdict: GateVerdict | null; stranger?: boolean }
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
	/**
	 * `choice` counts from 1. `question` is the id of the one the user saw: when another waits by
	 * now, the answer changes nothing.
	 */
	| { type: 'answer'; allow: boolean; choice?: number; question?: string }
	| { type: 'cancel' }
	/** Start a routine, as if its phrase was said. */
	| { type: 'routine'; name: string }
	| { type: 'steer'; do: Steering }
	| TimerChange
	/** A step the daemon carried out is over, also when it failed. */
	| { type: 'acted'; id: string }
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
	/** Carry out a step of a routine, then send `acted` with the id. */
	| { type: 'act'; id: string; routine: string; act: Act }
	/** A turn ended (done, failed or cancelled): record it, save the note, notify. */
	| { type: 'finished'; turn: Turn }
	/** The time of a timer is up: tell the user. Its ring is a sound. */
	| { type: 'timeUp'; timer: Timer }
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

export function initialState(
	settings: MachineSettings,
	muted: boolean,
	timers: Timer[] = []
): State {
	return {
		muted,
		phase: { kind: 'listening' },
		conversations: {},
		lastTurn: null,
		recent: [],
		lastHeard: null,
		kept: [],
		routine: null,
		timers,
		settings
	};
}

export function same(state: State): Step {
	return { state, effects: [] };
}

export function release(ids: number[]): Effect[] {
	return ids.length ? [{ type: 'release', utteranceIds: ids }] : [];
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

export function workingOn(state: State): Turn | null {
	const { phase } = state;
	if (phase.kind === 'thinking') return phase.turn;
	if (phase.kind === 'capturing') return phase.draft.early?.turn ?? null;
	return null;
}

export function finish(turn: Turn, status: TurnStatus, ctx: Ctx, patch: Partial<Turn>) {
	return { ...turn, ...patch, status, endedAt: ctx.now };
}
