import { findIdeaOpener } from './ideas.ts';
import { normalize, words } from './text.ts';

// The assistant's names in what was heard, also the way speech models misspell them.

/** Words that may come before the wake word: "hey Sail", "okay Sail", "hé Sail". */
export const GREETINGS = new Set([
	'hey',
	'hi',
	'hello',
	'hallo',
	'okay',
	'ok',
	'oke',
	'zeg',
	'ho',
	'oh',
	'yo',
	'so',
	'he',
	'hee',
	'hoi',
	'hoy',
	'ay',
	'eh',
	'hay',
	'a'
]);

/**
 * What speech models write for "Sail": sale, sell, cell, syle, sales, sailed (docs/benchmarks.md).
 * Most are everyday words, "sail" included, so one counts as the name only after a greeting or
 * in front of a request.
 */
const SAIL = /^(?:s|c(?=[eiy])|z(?=[ae]i|ee))[aeiouy]{1,4}l(?:l|e|le)?(?:s|ed)?$/;

/** Greetings nobody puts before the everyday words. "So, sale prices ..." and "he sailed" are talk. */
const CALLS = new Set([
	'hey',
	'hay',
	'hi',
	'hoi',
	'hoy',
	'hello',
	'hallo',
	'okay',
	'ok',
	'oke',
	'zeg'
]);

/** Words a request starts with. "Is" is not one: "sale is until Friday". */
const REQUESTS = new Set(
	(
		'what whats how hows who whos where wheres when why which can could would will do does did should ' +
		'tell give show find search look check read open close start stop play pause resume skip next ' +
		'turn set put make add create write translate summarize summarise explain remind remember note ' +
		'call send mail email text book list help calculate convert mute unmute launch go run please lets ' +
		'i im id ive ' +
		'wat hoe hoeveel wie waar wanneer waarom welke welk kan kun kunt zou wil doe vertel geef toon ' +
		'zoek kijk lees open sluit start stop speel pauzeer zet maak voeg schrijf vertaal leg herinner ' +
		'onthoud noteer bel stuur laat help reken stel ik'
	).split(' ')
);

/** Short forms that speech models write for spoken words, so "Mr. AI" is mister AI. */
const SHORT_FORMS: Record<string, string> = {
	mr: 'mister',
	mrs: 'missus',
	ms: 'miss',
	dr: 'doctor'
};

export function nameWords(text: string): string[] {
	const out: string[] = [];
	let spelling = false;
	for (const raw of words(text)) {
		const plain = raw.replace(/([a-z])\1{2,}/g, '$1');
		const w = SHORT_FORMS[plain] ?? plain;
		const letter = /^[a-z]$/.test(w);
		if (letter && spelling) out[out.length - 1] += w;
		else out.push(w);
		spelling = letter;
	}
	return out;
}

export interface WakeWords {
	/** Names, as words joined by spaces. They count at the start of a sentence. */
	names: Set<string>;
	/** Names of five letters or more, without spaces. A spelling close to one makes the model look. */
	near: string[];
	/** "Sail" is one of the names. */
	sail: boolean;
	longest: number;
}

export function wakeWords(configured: string[]): WakeWords {
	const names = new Set<string>();
	const near: string[] = [];
	let sail = false;
	for (const raw of configured) {
		const w = nameWords(raw);
		while (w.length > 1 && GREETINGS.has(w[0]!)) w.shift();
		const name = w.join(' ');
		if (name === 'sail') sail = true;
		else if (name) {
			names.add(name);
			if (w.join('').length >= 5) near.push(w.join(''));
		}
	}
	const longest = Math.max(1, ...[...names].map((s) => s.split(' ').length));
	return { names, near, sail, longest };
}

export function spokenNames(configured: string[]): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const raw of configured) {
		const typed = raw.trim().split(/\s+/);
		while (typed.length > 1 && GREETINGS.has(normalize(typed[0]!))) typed.shift();
		const key = nameWords(typed.join(' ')).join(' ');
		if (!key || seen.has(key)) continue;
		seen.add(key);
		out.push(key === 'sail' ? 'Sail' : typed.join(' '));
	}
	return out;
}

export function displayName(configured: string[]): string {
	return spokenNames(configured)[0] ?? 'Sail';
}

export interface WakeHit {
	/** The words after the wake word. */
	rest: string[];
}

export function findWake(text: string, wake: WakeWords): WakeHit | null {
	const w = unglue(nameWords(text), wake);
	for (let i = 0; i < Math.min(w.length, 3); i++) {
		for (let n = wake.longest; n >= 1; n--) {
			if (wake.names.has(w.slice(i, i + n).join(' '))) return { rest: w.slice(i + n) };
		}
		const rest = w.slice(i + 1);
		if (wake.sail && meansSail(w[i]!, w[i - 1], rest)) return { rest };
		if (!GREETINGS.has(w[i]!)) return null;
	}
	return null;
}

/** "Hey" as people call someone. "Okay" and "hello" turn up inside talk. */
const HAIL = /^(?:hey|hay|hé|hee|hoi|hoy)[,.!]*$/i;

/**
 * The name after other talk in the same breath: "... to the market first, and hey Sail, how far
 * is it?" It counts after "hey", and at the start of a sentence in front of a request. `said`
 * runs from there to the end.
 */
export function findLaterWake(
	text: string,
	wake: WakeWords
): (WakeHit & { before: string; said: string }) | null {
	const spoken = text.normalize('NFC').trim().split(/\s+/);
	for (let i = 1; i < spoken.length; i++) {
		const word = spoken[i]!;
		const hailed = HAIL.test(word) || unglue(nameWords(word), wake).length > 1;
		if (!hailed && !/[.!?]$/.test(spoken[i - 1]!)) continue;
		const said = spoken.slice(i).join(' ');
		const hit = findWake(said, wake);
		if (!hit || !(hailed || REQUESTS.has(hit.rest[0]!))) continue;
		return { ...hit, before: spoken.slice(0, i).join(' '), said };
	}
	return null;
}

function meansSail(word: string, before: string | undefined, rest: string[]): boolean {
	if (!SAIL.test(word)) return false;
	if (REQUESTS.has(rest[0]!) || findIdeaOpener(rest)) return true;
	const sure = word === 'sail' || word === 'sale';
	// "Okay, sell it" is talk, and "hey cell" with nothing after it is a call.
	return before ? CALLS.has(before) && (sure || !rest.length) : sure && !rest.length;
}

/** "HeySale, what is ...": speech models write a greeting and the name as one word. */
function unglue(w: string[], wake: WakeWords): string[] {
	const name = /^(?:hey|hay|hee|he|hoi|hooi|hoy|hi|hallo|hello|okay)([a-z]{3,})$/.exec(
		w[0] ?? ''
	)?.[1];
	const glued = name && (wake.names.has(name) || (wake.sail && SAIL.test(name)));
	return glued ? ['hey', name, ...w.slice(1)] : w;
}

const VOWELS = new Set('aeiouy');

/**
 * Edits from one spelling to the other, where one vowel standing for another is free. Speech
 * models swap vowels in names they do not know ("Jorvis", "Mr. Aye").
 */
function soundsApart(a: string, b: string): number {
	let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
	for (let i = 1; i <= a.length; i++) {
		const row = [i];
		for (let j = 1; j <= b.length; j++) {
			const x = a[i - 1]!;
			const y = b[j - 1]!;
			const swap = x === y || (VOWELS.has(x) && VOWELS.has(y)) ? 0 : 1;
			row[j] = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + swap);
		}
		prev = row;
	}
	return prev[b.length]!;
}

function nearName(spelling: string, name: string): boolean {
	const allowed = name.length >= 10 ? 2 : 1;
	return (
		Math.abs(spelling.length - name.length) <= allowed && soundsApart(spelling, name) <= allowed
	);
}

/** Words that make an utterance worth a look from the local model. */
const HINTS = new Set([
	'idea',
	'ideas',
	'idee',
	'note',
	'notes',
	'noteer',
	'remember',
	'remind',
	'onthoud',
	'onthouden',
	'notitie',
	'write',
	'schrijf',
	'assistant',
	'assistent'
]);

export function hasHint(text: string, wake: WakeWords): boolean {
	if (words(text).some((x) => HINTS.has(x))) return true;
	const n = nameWords(text);
	for (let i = 0; i < Math.min(n.length, 3); i++) {
		for (let k = 1; k <= wake.longest + 1 && i + k <= n.length; k++) {
			const run = n.slice(i, i + k);
			if (wake.names.has(run.join(' '))) return true;
			if (wake.near.some((name) => nearName(run.join(''), name))) return true;
		}
	}
	return false;
}

export const isName = (run: string, wake: WakeWords) =>
	wake.names.has(run) || (wake.sail && SAIL.test(run));

/** The words of an utterance without the assistant's name, so "Sail, stop" reads as "stop". */
export function withoutName(text: string, wake: WakeWords): string[] {
	const w = nameWords(text);
	const out: string[] = [];
	for (let i = 0; i < w.length;) {
		let n = wake.longest;
		while (n > 0 && !isName(w.slice(i, i + n).join(' '), wake)) n--;
		if (!n) out.push(w[i]!);
		i += n || 1;
	}
	return out;
}
