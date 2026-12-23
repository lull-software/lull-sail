import { findLaterWake, findWake, type WakeWords } from '../wake-name.ts';
import { normalize } from '../text.ts';
import type { Lang } from '../spoken.ts';

// Short orders that Sail carries out itself instead of asking the provider: the volume, the music,
// opening an app. This is what one looks like, and what was said to Sail without its name.

export type Amount = 'bit' | 'normal' | 'lot';

export type QuickCommand = (
	| { do: 'volume_up' | 'volume_down'; amount: Amount }
	| { do: 'volume_set'; percent: number }
	| { do: 'pause' | 'resume' | 'next' | 'previous' | 'song' }
) & {
	lang: Lang;
	/** It names Sail or the music. "Louder" alone, after an answer, may be about Sail's voice. */
	sure: boolean;
};

/** The clauses of what was said to Sail, without its name. */
export function spokenTo(text: string, wake: WakeWords): { clauses: string[]; called: boolean } {
	const spelled = text.replace(/%/g, ' percent');
	const said = findLaterWake(spelled, wake)?.said ?? spelled;
	const clauses = said
		.split(/[.,;:!?]+/)
		.map((c) => findWake(c, wake)?.rest.join(' ') ?? normalize(c))
		.filter(Boolean);
	return { clauses, called: findWake(said, wake) !== null };
}

/** What was said to Sail, for the intent model. */
export const withoutTheName = (text: string, wake: WakeWords): string =>
	join(spokenTo(text, wake).clauses);

/** Speech models write a stammer down: "turn turn up the, the volume". */
export const join = (clauses: string[]) =>
	clauses.join(' ').replace(/\b(\w+(?: \w+)?)(?: \1\b)+/g, '$1');

export type Command = QuickCommand extends infer C
	? C extends unknown
		? Omit<C, 'lang' | 'sure'>
		: never
	: never;
