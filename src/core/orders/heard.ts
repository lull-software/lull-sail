import { INTENTS } from '../intent.ts';
import { normalize } from '../text.ts';
import type { WakeWords } from '../wake-name.ts';
import { languageOf } from '../spoken.ts';
import { join, spokenTo, withoutTheName, type Amount, type QuickCommand } from './command.ts';
import { percentIn } from './percent.ts';
import { quickCommand } from './rules.ts';
import { ABOUT_MUSIC } from './song.ts';

// Reads an order from what Sail's own model hears in a sentence, for the ones the rules miss.

/** What the intent model's label does not say: a condition, a time, a count, or Sail's own voice. */
const MORE = new RegExp(
	'(?:^| )(?:when|if(?! (?:you|possible|thats|its))|until|till|unless|once(?! more)|later|tonight|tomorrow|every|do not|never|' +
		'minutes|hours?|seconds|in a (?:minute|second|moment|bit|while)|by(?! accident)|speak|talk|say (?:it|that|this))(?: |$)|' +
		'^(?:what|whats|which|who|whos|how|why) '
);
const COUNT = /(?:^| )(?:two|three|four|five|\d+)(?: |$)/;
const LITTLE = /(?:^| )(?:bit|little|touch|tad|notch|slightly|smidge|hair)(?: |$)/;
const LOT = /(?:^| )(?:lot|way|much|loads|crank|blast)(?: |$)/;

/** The order the intent model heard, with the details its words hold. Null when they do not fit. */
function commandFor(order: QuickCommand['do'], text: string, wake: WakeWords): QuickCommand | null {
	const { clauses, called } = spokenTo(text, wake);
	const whole = join(clauses);
	const lang = languageOf(whole);
	if (lang === 'nl') return null;
	const rest = { lang, sure: called || ABOUT_MUSIC.test(whole) };
	if (order === 'song') return { do: order, ...rest };
	if (MORE.test(whole)) return null;
	const percent = percentIn(whole);
	if (order === 'volume_set') return percent === null ? null : { do: order, percent, ...rest };
	if (percent !== null || COUNT.test(whole)) return null;
	if (order === 'volume_up' || order === 'volume_down') {
		const amount: Amount = LOT.test(whole) ? 'lot' : LITTLE.test(whole) ? 'bit' : 'normal';
		return { do: order, amount, ...rest };
	}
	return { do: order, ...rest };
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

/** What Sail can do at once: by the rules, or else by what the model hears in it. */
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
