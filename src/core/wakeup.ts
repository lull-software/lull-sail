import { normalize } from './text.ts';
import type { WakeWords } from './wake-name.ts';
import { BIAS, SCALE, WEIGHTS } from './wakeup-weights.ts';

// People also wake an assistant without its name, as in "wake up, daddy's home". Small language
// models cannot tell that from "wake up, sweetie, you'll be late", so this has two judges of its
// own (docs/benchmarks.md). A sentence made only of the parts below counts at any time. A small
// classifier takes the rest, and only after a quiet while, because it is wrong more often.

type Part = 'wake' | 'home' | 'there' | 'work' | 'greeting' | 'name' | 'filler';

const PARTS: [Part, string][] = [
	[
		'wake',
		'(?:its )?(?:time to )?(?:wake up|get up|boot up|power up|start up)|wakey(?: wakey)?|' +
			'rise and shine|look alive|systems? (?:up|online)|' +
			'(?:tijd om )?(?:wakker (?:te )?worden|op te staan)|word (?:eens |maar )?wakker|' +
			// Parakeet's spellings of "wakker worden".
			'wakker ?(?:wordt?|woord)|wakker|opstaan|sta op'
	],
	[
		'home',
		'(?:(?:im|i am|were|we are) |(?:daddy|dad|papa|mommy|mom|mama|the boss|your boss)(?:s| is) )' +
			'(?:finally |already )?(?:back home|home|back|here|in)(?: at my desk| from work)?(?: early)?(?: again| today| now)*|' +
			'(?:ik ben|we zijn|(?:papa|mama|de baas) is) (?:eindelijk |al |weer |terug )*' +
			'(?:thuisgekomen|thuis|terug|er|hier|daar)(?: weer| terug| van het werk)*'
	],
	[
		'there',
		'(?:are )?you (?:still |already )?(?:awake|there|up|alive)(?: in there)?(?: yet| already)?|' +
			'(?:is )?any(?:body|one) (?:there|home|awake)|did you miss me|' +
			'(?:ben|zijt|bent) (?:je|ge|gij|u) (?:(?:er|daar|al|nog|wakker)(?: |$)){1,3}|' +
			'is (?:daar|er) iemand(?: thuis)?|iemand (?:daar|thuis)|heb je me gemist'
	],
	[
		'work',
		'(?:its )?time (?:to|for) (?:get (?:back )?to )?(?:work|start|begin|get started|go)|' +
			'lets (?:get (?:back )?(?:to (?:work|it)|started|going)|go|start|begin)|get to work|' +
			'(?:we|i) ?(?:ve|have)? ?(?:got )?(?:a lot(?: of)?|some|lots of|a long day)? ?(?:work|things|stuff)?(?: to do| ahead)|' +
			'theres work to do|(?:are )?you ready|' +
			'(?:kom |we gaan |laten we |tijd om )?(?:er ?aan |te )?(?:beginnen|starten)|' +
			'(?:we hebben|er is) (?:veel |nog )*werk(?: te doen| aan de winkel)?|aan (?:het werk|de slag)|' +
			'(?:ben|zijt|bent) (?:je|ge|gij|u) (?:er )?klaar(?: voor)?'
	],
	[
		'filler',
		'hey|hi|hello|yo|okay|ok|alright|all right|now|then|please|again|and|so|come on|shall we|' +
			'honey|buddy|pal|my friend|old friend|' +
			'he|hallo|hoi|oke|komaan|kom op|allez|nu|en|maar|maatje|vriend|schat'
	],
	[
		'greeting',
		'good (?:morning|afternoon|evening|day)|morning|evening|dag|' +
			'(?:goei?en?|goede?n?) ?(?:morgen|middag|avond|dag)'
	]
];

const MATCHERS = PARTS.map(
	([part, words]) => [part, new RegExp(`(?:${words})(?= |$)`, 'y')] as const
);

/** The parts a sentence is made of, or null when it holds anything else. */
function partsOf(text: string, wake: WakeWords): Set<Part> | null {
	const n = normalize(text);
	const found = new Set<Part>();
	for (let i = 0; i < n.length;) {
		let longest = 0;
		let part: Part = 'filler';
		for (const [p, re] of MATCHERS) {
			re.lastIndex = i;
			const length = re.exec(n)?.[0].trimEnd().length ?? 0;
			if (length > longest) [longest, part] = [length, p];
		}
		if (!longest) {
			const word = /^[^ ]+/.exec(n.slice(i))![0];
			if (word !== 'sail' && word !== 'sale' && !wake.names.has(word)) return null;
			[longest, part] = [word.length, 'name'];
		}
		found.add(part);
		i += longest + 1;
	}
	return found;
}

const weights = Int8Array.from(atob(WEIGHTS), (c) => c.charCodeAt(0));

/** The words, word pairs, triples and letter groups of a sentence. Same as in bench/wakeup/train.py. */
function buckets(n: string): Set<number> {
	const w = n.split(' ');
	const marked = ['<', ...w, '>'];
	const found = [`n${Math.min(w.length, 14)}`];
	for (const k of [1, 2, 3]) {
		for (let i = 0; i + k <= marked.length; i++) found.push(`w${marked.slice(i, i + k).join(' ')}`);
	}
	for (const x of w) {
		for (const k of [3, 4]) {
			for (let i = 0; i + k <= x.length + 2; i++) found.push(`c${` ${x} `.slice(i, i + k)}`);
		}
	}
	return new Set(found.map(hash));
}

/** FNV-1a. */
function hash(text: string): number {
	let h = 2166136261;
	for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
	return (h >>> 0) % weights.length;
}

function soundsLikeACall(text: string): boolean {
	const n = normalize(text);
	if (!n) return false;
	const on = buckets(n);
	let sum = 0;
	for (const b of on) sum += weights[b]!;
	return (sum * SCALE) / Math.sqrt(on.size) + BIAS >= 0;
}

/** `quiet`: nobody has spoken for a while, as when someone walks in. */
export function isWakeUp(text: string, wake: WakeWords, quiet: boolean): boolean {
	const parts = partsOf(text, wake);
	const has = (...some: Part[]) => some.some((p) => parts?.has(p));
	if (has('name')) return has('wake', 'home', 'there', 'greeting');
	if (has('wake') && has('home', 'there', 'work')) return true;
	return quiet && (has('wake', 'home', 'there') || soundsLikeACall(text));
}
