import { SPOKEN_NUMBERS } from '../orders/percent.ts';

// Lengths of time in normalized words: "ten minutes", "an hour and a half", "anderhalf uur".

const NUMBERS = new Map<string, number>([
	...SPOKEN_NUMBERS,
	...Object.entries({
		...{ a: 1, an: 1, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, sixteen: 16 },
		...{ seventeen: 17, eighteen: 18, nineteen: 19 },
		...{ elf: 11, twaalf: 12, dertien: 13, veertien: 14, zestien: 16, zeventien: 17 },
		...{ achttien: 18, negentien: 19 }
	})
]);
const HOUR = 'hours?|hrs?|uur|uren|uurtjes?';
const MINUTE = 'minutes?|mins?|minuut|minuten|minuutjes?';
const SECOND = 'seconds?|secs?|seconden?|secondes|secondjes';
const UNIT = `(${HOUR}|${MINUTE}|${SECOND})(?= |$)`;
const secondsIn = (unit: string) =>
	new RegExp(`^(?:${HOUR})$`).test(unit) ? 3600 : new RegExp(`^(?:${MINUTE})$`).test(unit) ? 60 : 1;

const HUNDRED = '(?:a |one |een )?(?:hundred|honderd)(?: and | en | )?';
const NUMBER = `(\\d{1,4}|${[...NUMBERS.keys()].sort((a, b) => b.length - a.length).join('|')})`;
const numberOf = (word: string) => NUMBERS.get(word) ?? Number(word);
export const isNumber = (word: string): boolean => NUMBERS.has(word);

/** One part of a length, and its seconds. What fits most words comes first. */
const PARTS: [RegExp, (hit: RegExpExecArray) => number][] = [
	[/^(?:(?:a|one) )?quarter (?:of )?(?:an )?hour/, () => 900],
	[/^three quarters of an hour/, () => 2700],
	[/^(?:een )?halfuur(?:tje)?/, () => 1800],
	[/^(?:een )?kwartier(?:tje)?/, () => 900],
	[/^(?:drie kwartier|driekwartier)/, () => 2700],
	[new RegExp(`^(?:half (?:an?|een) |(?:an? |een )?half )${UNIT}`), (m) => secondsIn(m[1]!) / 2],
	[new RegExp(`^(?:anderhalf|anderhalve|one and a half) ${UNIT}`), (m) => secondsIn(m[1]!) * 1.5],
	[
		new RegExp(`^${NUMBER}(?: and a half| en (?:een )?(?:half|halve)| ?enhalve| ?enhalf) ${UNIT}`),
		(m) => (numberOf(m[1]!) + 0.5) * secondsIn(m[2]!)
	],
	[new RegExp(`^${NUMBER} ${UNIT} and a half`), (m) => (numberOf(m[1]!) + 0.5) * secondsIn(m[2]!)],
	[new RegExp(`^${HUNDRED}${NUMBER} ${UNIT}`), (m) => (100 + numberOf(m[1]!)) * secondsIn(m[2]!)],
	[new RegExp(`^${NUMBER} ${UNIT}`), (m) => numberOf(m[1]!) * secondsIn(m[2]!)]
];

function partAt(n: string): { seconds: number; length: number } | null {
	for (const [re, seconds] of PARTS) {
		const hit = re.exec(n);
		const length = hit?.[0].length ?? 0;
		if (hit && (n.length === length || n[length] === ' ')) return { seconds: seconds(hit), length };
	}
	return null;
}

/**
 * The one length of time in a sentence, and the sentence with `#` in its place. Null when it holds
 * none, or more than one.
 */
export function timeIn(n: string): { seconds: number; rest: string } | null {
	const words = n.split(' ');
	const rest: string[] = [];
	let found: number | null = null;
	for (let i = 0; i < words.length;) {
		let seconds = 0;
		let at = i;
		for (;;) {
			const and = at > i && /^(?:and|en)$/.test(words[at] ?? '') ? 1 : 0;
			const part = partAt(words.slice(at + and).join(' '));
			if (!part) break;
			seconds += part.seconds;
			const used = words
				.slice(at + and)
				.join(' ')
				.slice(0, part.length);
			at += and + used.split(' ').length;
		}
		// "Two minutes thirty": the unit of the last part is left out.
		const more = seconds % 3600 ? 1 : 60;
		const last = new RegExp(`^${NUMBER}(?= (?:timer|countdown)|$)`).exec(words.slice(at).join(' '));
		const bare = last ? numberOf(last[1]!) : 0;
		if (at > i && seconds % 60 === 0 && bare >= 10 && bare < 60) {
			seconds += bare * more;
			at += last![1]!.split(' ').length;
		}
		if (at === i) {
			rest.push(words[i++]!);
			continue;
		}
		if (found !== null) return null;
		found = seconds;
		rest.push('#');
		i = at;
	}
	return found === null ? null : { seconds: found, rest: rest.join(' ') };
}
