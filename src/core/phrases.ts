import { normalize, words } from './text.ts';
import { GREETINGS, isName, nameWords, withoutName, type WakeWords } from './wake-name.ts';

// What short replies to Sail mean: stop, yes, no, thanks. Fixed phrases, without asking a model.

const CANCEL = [
	'never mind',
	'nevermind',
	'cancel',
	'cancel that',
	'stop',
	'forget it',
	'forget that',
	'laat maar',
	'laat maar zitten',
	'stop maar',
	'vergeet het',
	'vergeet het maar',
	'annuleer',
	'annuleren'
];

/** A short utterance that only says "never mind". */
export function isCancel(text: string, wake: WakeWords): boolean {
	const w = withoutName(text, wake).filter((x) => !GREETINGS.has(x));
	const n = w.join(' ');
	return w.length <= 4 && CANCEL.some((c) => n === c || n.startsWith(c + ' '));
}

const HUSH = new Set([
	'stop',
	'stop it',
	'stop please',
	'please stop',
	'stop talking',
	'quiet',
	'be quiet',
	'hush',
	'shh',
	'shush',
	'enough',
	'thats enough',
	'that is enough',
	'shut up',
	'cancel',
	'never mind',
	'nevermind',
	'stop maar',
	'hou op',
	'hou maar op',
	'stil',
	'wees stil',
	'genoeg',
	'zo is het genoeg',
	'laat maar',
	'ophouden',
	'zwijg'
]);

/**
 * "Stop" while Sail reads an answer aloud. The microphone hears Sail too, so the whole utterance
 * must say stop, or end with the name and stop ("... Sail, stop"): an answer that merely
 * contains the word must not cut itself off.
 */
export function isHush(text: string, wake: WakeWords): boolean {
	const plain = once(withoutName(text, wake).filter((x) => !GREETINGS.has(x)));
	if (HUSH.has(plain.join(' '))) return true;
	const w = nameWords(text);
	const name = w.findLastIndex((x) => isName(x, wake));
	return name >= 0 && HUSH.has(once(w.slice(name + 1)).join(' '));
}

/** "Stop stop stop" is one stop. */
const once = (all: string[]) => all.filter((w, i) => w !== all[i - 1]);

/** A "stop" that came with a piece of Sail's own voice: the last words, and Sail did not say them. */
export function endsInHush(text: string, said: string): boolean {
	const heard = once(words(text));
	const own = ` ${words(said).join(' ')} `;
	return heard.some((_, i) => {
		const end = heard.slice(i).join(' ');
		return HUSH.has(end) && !own.includes(` ${end} `);
	});
}

/** Sounds a listener makes without asking anything. "Yes" and "no" are left out: they may answer. */
const BACKCHANNEL = new Set([
	'uh huh',
	'aha',
	'yeah',
	'yep',
	'ok',
	'okay',
	'right',
	'sure',
	'i see',
	'got it',
	'ja',
	'jaja',
	'oke',
	'okee',
	'nou',
	'goed'
]);

/** A hum, however the speech model spells it: "Mhm" comes back as "M Hm." too. */
const HUM = /^(?:[mh]+|h?u+h*|u+m+|a+h+|o+h+|e+r*m*)$/;

export function isBackchannel(text: string, wake: WakeWords): boolean {
	let rest = withoutName(text, wake)
		.filter((w) => !HUM.test(w))
		.join(' ');
	for (let more = true; more && rest;) {
		more = false;
		for (const b of BACKCHANNEL) {
			if (rest === b || rest.startsWith(b + ' ')) {
				rest = rest.slice(b.length).trim();
				more = true;
				break;
			}
		}
	}
	return !rest;
}

export function isEcho(text: string, said: string): boolean {
	const heard = words(text);
	const own = new Set(words(said));
	return heard.filter((w) => own.has(w)).length >= 0.7 * heard.length;
}

const CLOSERS = new Set([
	'thanks',
	'thank you',
	'thanks a lot',
	'thank you very much',
	'cool',
	'great',
	'perfect',
	'okay',
	'ok',
	'nice',
	'awesome',
	'got it',
	'all right',
	'alright',
	'oke',
	'dank je',
	'dank je wel',
	'dankjewel',
	'dank u',
	'dank u wel',
	'bedankt',
	'bedankt hoor',
	'top',
	'super',
	'prima',
	'mooi zo'
]);

/** "Thanks" after an answer: the conversation is over, nothing goes to the provider. */
export function isCloser(text: string, wake: WakeWords): boolean {
	return CLOSERS.has(withoutName(text, wake).join(' '));
}

// The whole utterance must be the answer. A "yes" inside other talk does not approve anything,
// and neither does a bare "okay" or "sure", which people say to each other all the time.
const YES = new Set([
	'yes',
	'yeah',
	'yep',
	'yes please',
	'yes do it',
	'yeah do it',
	'do it',
	'go ahead',
	'go for it',
	'allow it',
	'approve',
	'confirm',
	'start it',
	'send it',
	'ja',
	'ja graag',
	'ja hoor',
	'ja zeker',
	'ja doe maar',
	'ja doe het maar',
	'ja ga je gang',
	'ja dat mag',
	'ja is goed',
	'doe maar',
	'doe het maar',
	'ga je gang',
	'akkoord'
]);

const NO = new Set([
	'no',
	'nope',
	'none',
	'none of them',
	'none of these',
	'geen',
	'geen van die',
	'geen van allemaal',
	'nah',
	'no thanks',
	'no thank you',
	'dont',
	'dont do it',
	'do not',
	'deny',
	'not now',
	'nee',
	'ne',
	'nein',
	'nee hoor',
	'nee dank je',
	'nee bedankt',
	'nee niet doen',
	'nee laat maar',
	'nee liever niet',
	'niet doen',
	'liever niet'
]);

export function isYes(text: string, wake: WakeWords): boolean {
	return YES.has(withoutName(text, wake).join(' '));
}

export function isNo(text: string, wake: WakeWords): boolean {
	return NO.has(withoutName(text, wake).join(' '));
}

const CHOICES = [
	['1', 'one', 'first', '1st', 'een', 'eerste'],
	['2', 'two', 'second', '2nd', 'twee', 'tweede'],
	['3', 'three', 'third', '3rd', 'drie', 'derde'],
	['4', 'four', 'fourth', '4th', 'vier', 'vierde'],
	['5', 'five', 'fifth', '5th', 'vijf', 'vijfde'],
	['6', 'six', 'sixth', '6th', 'zes', 'zesde']
];

/** Which of the listed choices "the second one" or "number two" picks, from 1. */
export function pickedChoice(text: string, wake: WakeWords): number | null {
	const said = withoutName(text, wake)
		.join(' ')
		.replace(/^(yes|yeah|ja) /, '')
		.replace(/^(the|this|that|de|het|die|dat) /, '')
		.replace(/^(number|option|file|nummer|optie|bestand) /, '')
		.replace(/ (please|graag)$/, '')
		.replace(/ (one|file|option|bestand|optie)$/, '');
	const at = CHOICES.findIndex((names) => names.includes(said));
	return at < 0 ? null : at + 1;
}

const SEND = [
	"that's it",
	'thats it',
	'that is it',
	'send it',
	'send',
	'over',
	'dat was het',
	'dat is het',
	'verstuur',
	'verstuur maar'
];

/** An utterance that ends with "that's it": send the request now instead of waiting. */
export function endsWithSendPhrase(text: string): boolean {
	const n = normalize(text);
	return SEND.some((s) => {
		const p = normalize(s);
		return n === p || n.endsWith(' ' + p);
	});
}
