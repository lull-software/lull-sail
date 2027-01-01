// What both versions get: the sentences of bench/ and test/, and made-up values.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { INTENTS } from '../../src/core/intent.ts';
import type { SentenceInput } from './sentences.ts';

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

const LIMIT = Number(process.env.LIMIT ?? 0);
const ROOT = join(import.meta.dirname, '../..');

function files(folder: string): string[] {
	return readdirSync(join(ROOT, folder), { recursive: true, withFileTypes: true })
		.filter((f) => f.isFile() && /\.(json|txt|ts)$/.test(f.name))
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
			return words.map((w, i) => (i === at ? dice.pick(['the', 'two', '20', 'é', 'music', 'not', 'timer']) : w)).join(' ');
	}
}

/** One list of sentences. What an exam holds stays unread: of those only the number of differences is shown. */
export function sentences(exam: boolean): SentenceInput[] {
	const dice = new Dice(exam ? 2 : 1);
	const all = new Set<string>();
	// In TypeScript the word "constructor" finds a function of JavaScript in the list of short forms.
	const fine = (text: string) => text.trim() && text.length < 400 && !/constructor/i.test(text);
	for (const file of [...files('bench'), ...files('test')]) {
		if (/exam/.test(file) !== exam || /node_modules|servers\.json/.test(file)) continue;
		for (const text of textsOf(file)) if (fine(text)) all.add(text.normalize('NFC'));
	}
	const list = [...all].filter(() => !LIMIT || dice.chance(LIMIT));
	return [...list, ...list.map((s) => changed(s, dice))].map((text) => ({
		text,
		before: dice.pick(list),
		names: dice.chance(0.6) ? NAMES[0]! : dice.pick(NAMES),
		chances: chances(dice),
		silence: dice.pick([0, 500, 2999, 3000, 9999, 10_000, 400_000]),
		begun: dice.chance(0.3),
		routines: ROUTINES
	}));
}
