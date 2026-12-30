import type { Begun } from './routines/phrase.ts';
import type { Guide } from './routines/steering.ts';

/** What the microphone hears of Sail's voice: nothing on headphones, or what the canceller leaves. */
export type Echo = 'none' | 'removed' | 'heard';

export const ROUTES = ['ask', 'idea'] as const;
export type RouteId = (typeof ROUTES)[number];

export const PROVIDERS = ['claude', 'codex', 'antigravity'] as const;
export type ProviderId = (typeof PROVIDERS)[number];

/** One stretch of speech the voice activity detector cut out and the listening model transcribed. */
export interface Utterance {
	id: number;
	text: string;
	/** Wall-clock time the speech ended, in ms. */
	at: number;
}

/** Which tier of the gate decided: the wake word, a fixed opener phrase, a call such as "wake up, daddy's home", the intent model for a sentence without the name, the local model, a phrase of the user's own, or nothing matched. */
export type GateSource = 'routine' | 'wake' | 'phrase' | 'wakeup' | 'intent' | 'model' | 'none';

/** What the room was like just before an utterance. */
export interface Room {
	/** Nobody has spoken for a while. */
	quiet: boolean;
	/** A call that did not count by itself, seconds ago: the "wake up" before "daddy's home". */
	before: string;
}

export interface GateVerdict {
	route: RouteId | 'none';
	/** True when the utterance already holds the request, false when it only opens one ("hey Sail"). */
	complete: boolean;
	by: GateSource;
	/** The name came after other talk, which is not part of the request. */
	call?: { before: string; said: string };
	/** One of the user's own phrases. */
	routine?: { routine: string; named: boolean };
	/** What it means to the workout that is under way. */
	steer?: Guide;
	/** It may be the first half of such a phrase. */
	begun?: Begun;
}

export interface TurnError {
	code: string;
	message: string;
}

export type TurnStatus = 'transcribing' | 'thinking' | 'done' | 'failed' | 'cancelled';

export interface Turn {
	id: string;
	conversationId: string;
	route: RouteId;
	provider: ProviderId;
	/** What the listening model heard, joined. */
	heard: string;
	/** The text sent to the provider, after the accurate transcription. Null until known. */
	request: string | null;
	/** The reply so far. */
	reply: string;
	status: TurnStatus;
	error: TurnError | null;
	startedAt: number;
	endedAt: number | null;
	/** True when typed in the app or the CLI instead of spoken. */
	typed: boolean;
}

/** A tool call that changes something, waiting for the user's yes. The turn waits with it. */
export interface Question {
	id: string;
	title: string;
	detail: string;
	/** What to pick from. A plain yes does not answer a question with choices. */
	choices?: string[];
	askedAt: number;
}

/** A finished turn as the history keeps it. */
export interface TurnRecord extends Turn {
	/** The idea note this turn wrote, if any. */
	note: string | null;
}
