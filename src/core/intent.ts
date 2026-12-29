import { normalize } from './text.ts';

// What Sail's own small model says about a sentence: is it for Sail, and if so, is it a short
// order Sail can carry out itself. src/engine/intent.ts runs it.

/** The model's labels, in the order it was trained with. */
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
	'open_app'
] as const;
export type Intent = (typeof INTENTS)[number];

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
	[3_000, 0.99]
];

export function isForSail(chances: readonly number[], silenceMs: number): boolean {
	const sure = SURE_AFTER.find(([silence]) => silenceMs >= silence)?.[1];
	return sure !== undefined && 1 - chances[INTENTS.indexOf('other')]! >= sure;
}

/**
 * How sure the model must be that a sentence means the same as a phrase the user saved for a
 * command of their own (`alike` in src/engine/intent.ts). bench/intent/score.ts picks it.
 */
export const SAME_COMMAND = 0.66;
