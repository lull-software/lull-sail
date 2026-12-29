import {
	findLaterWake,
	findWake,
	GREETINGS,
	isName,
	nameWords,
	type WakeWords
} from '../wake-name.ts';
import { plainPhrase, type Routines } from './routine.ts';

// Whether what was heard is one of the user's own phrases, whole or cut in two by a pause.

/**
 * Without the name, a phrase needs this many words, and this much silence before it. Measured on
 * 49 hours of dinner talk (docs/benchmarks.md, "Your own commands").
 */
const WITHOUT_NAME: [words: number, silenceMs: number][] = [
	[4, 0],
	[3, 3_000]
];

/** Too short to count without the name. */
export const needsName = (phrase: string): boolean =>
	plainPhrase(phrase).split(' ').length < Math.min(...WITHOUT_NAME.map(([words]) => words));

/** The first words of a phrase, of which the rest may follow after a pause. */
export interface Begun {
	text: string;
	/** How long nobody had spoken before them. */
	silenceMs: number;
}

export interface Said extends Begun {
	/** What was said just before and may belong to it: "Hey Sail", or the start of a phrase. */
	before: Begun | null;
}

/** `named`: it was said to Sail by its name. */
export type Phrase = { routine: string; named: boolean } | { begun: Begun };

/** The routine a sentence starts, or the phrase it may be the beginning of. */
export function heardPhrase(said: Said, routines: Routines, wake: WakeWords): Phrase | null {
	const phrases = Object.entries(routines).flatMap(([routine, r]) =>
		r.enabled ? r.phrases.map((p) => ({ routine, plain: plainPhrase(p) })) : []
	);
	if (!phrases.length) return null;
	const { before } = said;
	const joined = before && { ...before, text: `${before.text} ${said.text}` };
	const heard = [...(joined ? [joined] : []), said].map(({ text, silenceMs }) => ({
		text,
		silenceMs,
		plain: plainPhrase(text),
		toSail: spokenTo(text, wake)
	}));
	for (const { plain, toSail, silenceMs } of heard) {
		const called = phrases.find((p) => toSail.includes(p.plain));
		if (called) return { routine: called.routine, named: true };
		const hit = standsAlone(plain, silenceMs) && phrases.find((p) => p.plain === plain);
		if (hit) return { routine: hit.routine, named: false };
	}
	// Other wording than the user's own: here the intent model's `alike` scores can add a match.
	const start = heard.find(({ plain, toSail }) =>
		[plain, ...toSail].some((s) => s && phrases.some((p) => p.plain.startsWith(`${s} `)))
	);
	return start ? { begun: { text: start.text, silenceMs: start.silenceMs } } : null;
}

const standsAlone = (plain: string, silenceMs: number) =>
	WITHOUT_NAME.some(([words, ms]) => plain.split(' ').length >= words && silenceMs >= ms);

/** What was said to Sail by its name, also without a "please" around it. */
function spokenTo(text: string, wake: WakeWords): string[] {
	const all = nameWords(text);
	const found = [findWake(text, wake)?.rest, findLaterWake(text, wake)?.rest];
	// "Sail, wake up" and "let's get to work, Sail": next to a whole phrase any spelling will do.
	const first = all.findIndex((w) => !GREETINGS.has(w));
	for (let n = wake.longest; n >= 1 && first >= 0; n--) {
		if (isName(all.slice(first, first + n).join(' '), wake)) found.push(all.slice(first + n));
		if (isName(all.slice(-n).join(' '), wake)) found.push(all.slice(0, -n));
	}
	return found.flatMap((rest) => {
		const plain = rest?.join(' ') ?? '';
		return [plain, plain.replace(/^(?:please|now|and) | (?:please|now)$/g, '')];
	});
}
