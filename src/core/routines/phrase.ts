import { SAME_COMMAND } from '../intent.ts';
import { quickCommand } from '../orders/rules.ts';
import { languageOf } from '../spoken.ts';
import {
	findLaterWake,
	findWake,
	GREETINGS,
	isName,
	nameWords,
	type WakeWords
} from '../wake-name.ts';
import { plainPhrase, type Routines } from './routine.ts';

// Whether what was heard is one of the user's own phrases, whole or cut in two by a pause, or
// means the same as one.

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

/** How likely each phrase means the same as the text: the intent model's `alike`. */
export type Alike = (text: string, phrases: readonly string[]) => number[];

/**
 * The routine that a whole sentence to Sail means. For a phone, where holding the button takes the
 * place of the name and letting go says that nothing follows.
 */
export function meantPhrase(
	text: string,
	routines: Routines,
	wake: WakeWords,
	alike?: Alike
): string | null {
	const phrases = phrasesOf(routines);
	const said = [...new Set([plainPhrase(text), ...spokenTo(text, wake)])].filter(Boolean);
	const exact = phrases.find((p) => said.includes(p.plain));
	if (exact) return exact.routine;
	if (!phrases.length || !alike || !modelKnows(text, wake)) return null;
	for (const words of said) {
		const found = closest(words, phrases, alike);
		if (found) return found.routine;
	}
	return null;
}

const phrasesOf = (routines: Routines) =>
	Object.entries(routines).flatMap(([routine, r]) =>
		r.enabled ? r.phrases.map((p) => ({ routine, plain: plainPhrase(p) })) : []
	);

/** The model learned English only, and a short order for the music means just that. */
const modelKnows = (text: string, wake: WakeWords) =>
	languageOf(text) !== 'nl' && !quickCommand(text, wake);

/** The routine a sentence starts, or the phrase it may be the beginning of. */
export function heardPhrase(
	said: Said,
	routines: Routines,
	wake: WakeWords,
	alike?: Alike
): Phrase | null {
	const phrases = phrasesOf(routines);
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
	const start = heard.find(({ plain, toSail }) =>
		[plain, ...toSail].some((s) => s && phrases.some((p) => p.plain.startsWith(`${s} `)))
	);
	if (start) return { begun: { text: start.text, silenceMs: start.silenceMs } };
	if (!alike) return null;
	const long = phrases.filter((p) => !needsName(p.plain));
	for (const { text, plain, toSail, silenceMs } of heard) {
		if (!modelKnows(text, wake)) continue;
		for (const words of new Set(toSail.filter(Boolean))) {
			const called = closest(words, phrases, alike);
			if (called) return { routine: called.routine, named: true };
		}
		const hit = standsAlone(plain, silenceMs) && closest(plain, long, alike);
		if (hit) return { routine: hit.routine, named: false };
	}
	return null;
}

function closest<P extends { plain: string }>(text: string, phrases: P[], alike: Alike): P | null {
	const chances = alike(
		text,
		phrases.map((p) => p.plain)
	);
	const best = Math.max(...chances);
	return best >= SAME_COMMAND ? phrases[chances.indexOf(best)]! : null;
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
