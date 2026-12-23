import { normalize, type WakeWords } from './phrases.ts';
import { commandFor, quickCommand, withoutTheName, type QuickCommand } from './quick.ts';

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

const SURE_ORDER = 0.95;
/** Without the name and while people talk. Only counts while music plays. */
const SURE_IN_TALK = 0.98;

type Order = QuickCommand['do'] | 'open_app';

/** The short order a sentence for Sail holds, or null when it is for the provider. */
export function orderIn(chances: readonly number[]): Order | null {
	const forSail = 1 - chances[INTENTS.indexOf('other')]!;
	const found = INTENTS.find(
		(intent, i) => intent !== 'other' && chances[i]! >= SURE_ORDER * forSail
	);
	return found === undefined || found === 'other' || found === 'claude' ? null : found;
}

/** What Sail can do at once: by the rules of quick.ts, or else by what the model hears in it. */
export function shortOrder(
	text: string,
	wake: WakeWords,
	judge?: (text: string) => number[]
): QuickCommand | 'open_app' | null {
	const command = quickCommand(text, wake);
	if (command || !judge) return command;
	const order = orderIn(judge(withoutTheName(text, wake)));
	return order === null || order === 'open_app' ? order : commandFor(order, text, wake);
}

/** "Turn it down a bit", said between other talk: for Sail, as long as its music plays. */
export function steersMusic(chances: readonly number[], text: string): boolean {
	const order = orderIn(chances);
	return (
		order !== null &&
		order !== 'song' &&
		order !== 'open_app' &&
		chances[INTENTS.indexOf(order)]! >= SURE_IN_TALK &&
		normalize(text).includes(' ')
	);
}
