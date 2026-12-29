// Sail answers by itself only when it knows every word of a question. One word more may change
// what is asked, as in "is it warmer than yesterday", and then the provider answers.

export const list = (words: string): ReadonlySet<string> => new Set(words.trim().split(/\s+/));

const COMMON = list(`
	a an the my our your me i you we it its he is are was were be been am do does did have has had got get gotta
	can could will would should shall may might must let lets im ive id ill youre were weve
	please just so um uh er erm hmm ah oh okay ok hey hi well now then again really quick quickly real
	actually maybe perhaps probably like look looking looks see tell show read give say check know need want
	wonder wondering curious if whether of on in at to for with about from by and or but not dont
	what whats which how hows when whens where wheres there theres here this that thats these those
	any anything some something all everything still yet already right exactly currently moment today thanks
	thank cheers mate quite very much too bit little think out up down go going gonna wait sorry remind hear
	find me us one before leave leaving head heading later moment sure honestly even also today
`);

export const knows =
	(...more: ReadonlySet<string>[]) =>
	(word: string): boolean =>
		COMMON.has(word) || more.some((m) => m.has(word));

/**
 * The words Sail does not know, when they stand together: a name. `before` is the word in front.
 * Null when they are spread over the sentence, or more than `most` of them.
 */
export function nameIn(
	words: readonly string[],
	known: (word: string) => boolean,
	most: number
): { name: string; before: string } | null {
	const from = words.findIndex((w) => !known(w));
	const to = words.findLastIndex((w) => !known(w)) + 1;
	if (from < 0 || to - from > most) return null;
	const name = words.slice(from, to);
	return name.every((w) => !known(w))
		? { name: name.join(' '), before: words[from - 1] ?? '' }
		: null;
}

export const DAYS = 'sunday monday tuesday wednesday thursday friday saturday'.split(' ');
export const MONTHS =
	'january february march april may june july august september october november december'.split(
		' '
	);

/** "3 in the afternoon". */
export function hourOf(hour: number): string {
	if (hour === 0) return 'midnight';
	if (hour === 12) return 'noon';
	if (hour < 12) return `${hour} in the morning`;
	return `${hour - 12} in the ${hour < 18 ? 'afternoon' : 'evening'}`;
}
