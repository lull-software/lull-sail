import { normalize } from './text.ts';

// What Sail's own small model says about a sentence: is it for Sail, and if so, is it a short
// order Sail can carry out itself, or about something it knows where to find. src/engine/intent.ts
// runs it.

/** The model's labels, in the order it was trained with. An older model lacks the last ones. */
export const INTENTS = [
	'other',
	'claude',
	'volume_up',
	'volume_down',
	'volume_set',
	'pause',
	'resume',
	'next',
	'previous',
	'song',
	'open_app',
	'time',
	'weather',
	'tasks',
	'email',
	'calendar',
	'timer'
] as const;
export type Intent = (typeof INTENTS)[number];

/** What a request asks to look up, each in a place of its own. */
export const SUBJECTS = ['time', 'weather', 'tasks', 'email', 'calendar'] as const;
export type Subject = (typeof SUBJECTS)[number];

/** The text as the model saw it in training. */
export function modelText(text: string): string {
	return normalize(text.replace(/%/g, ' percent'));
}

/**
 * How sure the model must be that a sentence without the name is for Sail. While people talk, no
 * model can tell "how is grape seed oil different from olive oil?" to a friend from a question to
 * Sail, so the name is needed then. The longer nobody spoke before, the likelier it is for Sail.
 */
const SURE_AFTER: [silenceMs: number, sure: number][] = [
	[10_000, 0.97],
	[3_000, 0.992]
];

export function isForSail(chances: readonly number[], silenceMs: number): boolean {
	const sure = SURE_AFTER.find(([silence]) => silenceMs >= silence)?.[1];
	return sure !== undefined && 1 - chances[INTENTS.indexOf('other')]! >= sure;
}

/** How sure the model must be of what a request is, given that it is for Sail. */
export const SURE_REQUEST = 0.95;

/** The one label that says what a request is, or null when the model is not sure. */
export function requestIn(chances: readonly number[]): Exclude<Intent, 'other'> | null {
	const forSail = 1 - chances[INTENTS.indexOf('other')]!;
	const found = INTENTS.find(
		(intent, i) => intent !== 'other' && (chances[i] ?? 0) >= SURE_REQUEST * forSail
	);
	return found && found !== 'other' ? found : null;
}

/**
 * How sure the model must be that a sentence means the same as a phrase the user saved for a
 * command of their own (`alike` in src/engine/intent.ts). bench/intent/score.ts picks it.
 */
export const SAME_COMMAND = 0.87;
