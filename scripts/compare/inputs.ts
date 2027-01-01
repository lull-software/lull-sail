// What both versions get: the sentences of bench/ and test/, and made-up values.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { INTENTS } from '../../src/core/intent.ts';
import type { SentenceInput } from './sentences.ts';

/** How much to compare: a part of the sentences, and which made-up values. */
export interface Choice {
	share: number;
	seed: number;
}

/** The same row of numbers for the same seed, so every run compares the same. */
export class Dice {
	#state: number;
	constructor(seed: number) {
		this.#state = seed;
	}
	next(): number {
		this.#state = (this.#state + 0x6d2b79f5) | 0;
		let t = Math.imul(this.#state ^ (this.#state >>> 15), 1 | this.#state);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	}
	below(n: number): number {
		return Math.floor(this.next() * n);
	}
	chance(p: number): boolean {
		return this.next() < p;
	}
	pick<T>(all: readonly T[]): T {
		return all[this.below(all.length)]!;
	}
}

const ROOT = join(import.meta.dirname, '../..');

function files(folder: string): string[] {
	return readdirSync(join(ROOT, folder), { recursive: true, withFileTypes: true })
		.filter((f) => f.isFile() && /\.(json|txt|ts|fret)$/.test(f.name))
		.map((f) => join(f.parentPath, f.name))
		.sort();
}

function textsIn(value: unknown): string[] {
	if (typeof value === 'string') return [value];
	if (Array.isArray(value)) return value.flatMap(textsIn);
	return value && typeof value === 'object' ? Object.values(value).flatMap(textsIn) : [];
}

function textsOf(file: string): string[] {
	const all = readFileSync(file, 'utf8');
	if (file.endsWith('.json')) return textsIn(JSON.parse(all));
	if (file.endsWith('.txt')) return all.split('\n');
	return [...all.matchAll(/'((?:\\.|[^'\\\n])+)'|"((?:\\.|[^"\\\n])+)"|`((?:\\.|[^`\\$])+)`/g)].map(
		([, a, b, c]) => (a ?? b ?? c)!.replace(/\\n/g, '\n').replace(/\\(.)/g, '$1')
	);
}

/** The entries of every list of words in the two versions, so that one that is missing from either of them shows. */
function listed(): string[] {
	const all = new Set<string>();
	for (const file of [...files('src/core'), ...files('core')]) {
		if (/weights/.test(file)) continue;
		for (const text of textsOf(file)) {
			for (const part of text.split(/[^\p{L}\p{N}' ]+/u)) {
				const phrase = part.trim();
				const words = phrase.split(/ +/);
				if (phrase.length < 2 || phrase.length > 60) continue;
				if (words.length < 6) all.add(phrase);
				for (const word of words) if (word.length > 1) all.add(word);
			}
		}
	}
	return [...all];
}

/** What the sentences of bench/ and test/ leave out. */
const MORE = [
	'It is 14:30 now',
	'at 9:30',
	'at 09:30',
	'0:00',
	'around 0:15',
	'at 05:07',
	'before 9:00',
	'at 12:00',
	'21:05 or so',
	'meet me at 3:15 pm',
	'at 11:45 a.m. then',
	'score 16:9',
	'it took 1:20:45',
	'{"route":"ask","complete":true}',
	'{"route":"idea"}',
	'{"route":"none","complete":true}',
	'{"route":"ask","complete":"yes"}',
	'[1]',
	'null',
	'3',
	'hey sail',
	'Sail!',
	'SAIL',
	'set a timer for three quarters of an hour',
	'zet een timer van drie kwartier',
	'timer for two hours and a half',
	'a timer for five minutes and a half',
	'remind me to in ten minutes',
	'remind me in ten minutes to turn it off',
	'set a laundry timer for 55 minutes',
	'timer, laundry, 55 minutes',
	'new timer, eggs',
	'stop the one of ten minutes',
	'the timer of 5 minutes',
	'set a timer for a hundred and twenty minutes',
	'timer for 2.5 minutes',
	'set a timer for one minute thirty',
	'timer for an hour twenty',
	'timer for two minutes 30',
	'will it rain today or tomorrow',
	'weather on monday and tuesday',
	'is it warm this weekend in the morning',
	'open the files',
	'open the gimp',
	'open files manager',
	'open firefox and lull music',
	'launch my gimp please',
	'open lull',
	'start vs',
	'play, it is cold here',
	'speel, ik heb het koud',
	'my ears hurt, turn the music down',
	'crank up the volume',
	'the volume is up',
	'turn it up, it is too quiet',
	'reduce the volume',
	'verlaag het volume',
	'raise the volume a lot',
	'skip the next song',
	'sla over',
	'sla hem',
	'✓ Done.',
	'✓ Klaar',
	'✗',
	'✗ not for me',
	'| a | b |\n|---|---|\n| 1 | 2 |',
	'1. one\n2. two\n   - three',
	'Visit https://example.com/a_b?c=d or [the page](https://x.y).',
	'**Bold** and _thin_ and `code`.',
	'<b>hi</b> &amp; x',
	'It costs €1.250,50 or $12.99',
	'5 km/h, 20 °C and 50%',
	'e.g. Dr. Smith vs. Mr. X. Then more.',
	'👩‍💻 wow 🎉🎉',
	'# Title\n\ntext'
];
const NAMES = [['Sail'], ['sail', 'Mister Sail'], ['Jarvis'], ['Sarah', 'Hey Computer'], ['Anna']];
const ROUTINES = {
	work: {
		enabled: true,
		phrases: ["Wake up, let's get to work", 'get to work'],
		steps: [{ do: 'say', text: 'Hi' }]
	},
	workout: {
		enabled: true,
		phrases: ['start my workout', "Okay, let's do my workout"],
		steps: [{ do: 'wait', seconds: 3 }]
	},
	off: { enabled: false, phrases: ['turn the music up'], steps: [{ do: 'wait', seconds: 3 }] },
	night: {
		enabled: true,
		phrases: ['good night everyone', 'slaap lekker allemaal'],
		steps: [{ do: 'music', play: 'pause' }]
	}
};

function chances(dice: Dice): number[] {
	const top = dice.below(INTENTS.length);
	const sure = dice.chance(0.5) ? 1 - dice.next() * 0.03 : dice.next();
	return INTENTS.map((_, i) => (i === top ? sure : (1 - sure) / (INTENTS.length - 1)));
}

/** The sentence as another one might say it, or as a speech model might write it down. */
function changed(s: string, dice: Dice): string {
	const words = s.split(' ');
	const at = dice.below(words.length);
	switch (dice.below(9)) {
		case 0:
			return `Hey Sail, ${s}`;
		case 1:
			return s.toUpperCase();
		case 2:
			return [...words.slice(0, at), ...words.slice(at + 1)].join(' ');
		case 3:
			return [...words.slice(0, at + 1), ...words.slice(at)].join(' ');
		case 4:
			return `We went to the market. Hey Sail, ${s}`;
		case 5:
			return s.replace(/[.,!?]/g, '');
		case 6:
			return `${s} ${dice.pick(['Stop.', 'Send it.', 'please', 'and then pause the music', 'Sail', '50%'])}`;
		case 7:
			return `${dice.pick(['Jarvis', 'Sale', 'okay', 'Cell', 'wake up', 'Set a timer for ten minutes, and'])}, ${s}`;
		default:
			return words
				.map((w, i) =>
					i === at ? dice.pick(['the', 'two', '20', 'é', 'music', 'not', 'timer']) : w
				)
				.join(' ');
	}
}

/** One list of sentences. What an exam holds stays unread: of those only the number of differences is shown. */
export function sentences(exam: boolean, { share, seed }: Choice): SentenceInput[] {
	const dice = new Dice(seed * 10 + (exam ? 2 : 1));
	const all = new Set<string>();
	// In TypeScript the word "constructor" finds a function of JavaScript in the list of short forms.
	const fine = (text: string) => text.trim() && text.length < 400 && !/constructor/i.test(text);
	for (const file of [...files('bench'), ...files('test')]) {
		if (/exam/.test(file) !== exam || /node_modules|servers\.json/.test(file)) continue;
		for (const text of textsOf(file)) if (fine(text)) all.add(text.normalize('NFC'));
	}
	const list = [...all].filter(() => dice.chance(share));
	const entries = exam ? [] : listed().filter(fine);
	const more = exam ? [] : [...MORE, ...MORE, ...MORE, ...entries];
	return [...more, ...list, ...list.map((s) => changed(s, dice))].map((text) => ({
		text,
		before: dice.chance(0.05) ? dice.pick(MORE) : dice.pick(list),
		names: dice.chance(0.6) ? NAMES[0]! : dice.pick(NAMES),
		chances: chances(dice),
		silence: dice.pick([0, 500, 2999, 3000, 9999, 10_000, 400_000]),
		begun: dice.chance(0.3),
		routines: dice.chance(0.05) ? {} : ROUTINES
	}));
}
