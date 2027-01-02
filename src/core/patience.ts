import { words } from './text.ts';
import { GREETINGS, withoutName, type WakeWords } from './wake-name.ts';

// How long Sail waits for more after somebody paused.

/**
 * What somebody opens with who tells something. Who wants something opens with a question word or
 * a verb.
 */
const TELLING = new Set(
	(
		'i im ive ill my we weve our it its he hes she shes they theyre there theres this that thats ' +
		'the because and but also then today yesterday ' +
		'ik mijn wij ons onze het hij zij ze er de dit dus want en maar ook toen vandaag gisteren'
	).split(' ')
);
/** No sentence ends in these. */
const UNFINISHED = new Set(
	(
		'a an the to of from with and or but if because so um uh er my your our their ' +
		'een de van met en of als want maar omdat dus uh um euh eh mijn'
	).split(' ')
);

/** How many times the usual silence has to pass before a request with these words counts as whole. */
export function patience(said: string[], wake: WakeWords): number {
	const opening = (text: string) => withoutName(text, wake).find((w) => !GREETINGS.has(w));
	const parts = said.filter(opening);
	const last = parts.at(-1);
	if (!last || last.trim().endsWith('?')) return 1;
	if (UNFINISHED.has(words(last).at(-1) ?? '')) return 3;
	// Who paused and went on once does it again.
	if (parts.length > 1) return 2;
	return TELLING.has(opening(last)!) ? 2 : 1;
}
