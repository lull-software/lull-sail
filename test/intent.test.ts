import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { INTENTS, isForSail, modelText, type Intent } from '../src/core/intent.ts';
import { orderIn, shortOrder, steersMusic } from '../src/core/orders/heard.ts';
import { appIn } from '../src/core/orders/open-app.ts';
import { wakeWords } from '../src/core/wake-name.ts';
import { loadIntentModel } from '../src/engine/intent-files.ts';
import { wordPieces, type IntentModel } from '../src/engine/intent.ts';

const chances = (some: Partial<Record<Intent, number>>) => INTENTS.map((i) => some[i] ?? 0);

describe('what the intent model decides', () => {
	it('needs more certainty the sooner someone spoke before, and the name while people talk', () => {
		const likely = chances({ other: 0.02, claude: 0.98 });
		expect(isForSail(likely, Infinity)).toBe(true);
		expect(isForSail(likely, 10_000)).toBe(true);
		expect(isForSail(likely, 9_000)).toBe(false);
		const certain = chances({ other: 0.005, claude: 0.995 });
		expect(isForSail(certain, 3_000)).toBe(true);
		expect(isForSail(certain, 2_000)).toBe(false);
		expect(isForSail(chances({ other: 0.5, claude: 0.5 }), Infinity)).toBe(false);
	});

	it('picks an order only when it is sure which one', () => {
		expect(orderIn(chances({ other: 0.6, next: 0.4 }))).toBe('next');
		expect(orderIn(chances({ claude: 0.1, next: 0.9 }))).toBeNull();
		expect(orderIn(chances({ claude: 1 }))).toBeNull();
	});
});

describe('a short order the model hears', () => {
	const order = (text: string, intent: Intent) =>
		shortOrder(`Hey Sail, ${text}`, wakeWords(['sail']), () => chances({ [intent]: 1 }));

	it.each<[string, Intent, object]>([
		['my ears hurt, bring it down a touch', 'volume_down', { do: 'volume_down', amount: 'bit' }],
		['this deserves way more', 'volume_up', { do: 'volume_up', amount: 'lot' }],
		['this deserves more', 'volume_up', { do: 'volume_up', amount: 'normal' }],
		["let's have it at about forty five", 'volume_set', { do: 'volume_set', percent: 45 }],
		['somewhere around half would be nice', 'volume_set', { do: 'volume_set', percent: 50 }],
		['give it three quarters', 'volume_set', { do: 'volume_set', percent: 75 }],
		['not feeling this one, move along', 'next', { do: 'next' }],
		['could you hush it if you can', 'pause', { do: 'pause' }]
	])('%s', (text, intent, want) => expect(order(text, intent)).toMatchObject(want));

	it.each<[string, Intent]>([
		['a level somewhere in between', 'volume_set'],
		['from thirty to sixty', 'volume_set'],
		['hush it when the film starts', 'pause'],
		['hush it in ten minutes', 'pause'],
		['move along three songs', 'next'],
		["what's the next one", 'next'],
		['speak up a little', 'volume_up'],
		['dat mag wel wat minder voor mij', 'volume_down']
	])('leaves "%s" to the provider', (text, intent) => expect(order(text, intent)).toBeNull());

	it('does not ask the model when the rules know it', () => {
		const never = () => {
			throw new Error('asked');
		};
		expect(shortOrder('Hey Sail, turn it up', wakeWords(['sail']), never)).toMatchObject({
			do: 'volume_up'
		});
	});

	it('steers the music between other talk only with two words or more, and when very sure', () => {
		const down = chances({ other: 0.01, volume_down: 0.99 });
		expect(steersMusic(down, 'turn that down')).toBe(true);
		expect(steersMusic(down, 'Quieter.')).toBe(false);
		expect(steersMusic(chances({ other: 0.04, volume_down: 0.96 }), 'turn that down')).toBe(false);
		expect(steersMusic(chances({ song: 1 }), 'who sings this')).toBe(false);
		expect(steersMusic(chances({ open_app: 1 }), 'open Steam')).toBe(false);
		expect(steersMusic(chances({ claude: 1 }), 'how far is the moon')).toBe(false);
	});
});

describe('the app a sentence names', () => {
	const apps = [
		'Zen Browser',
		'Steam',
		'Notion',
		'Notion Calendar',
		'Files',
		'KeePassXC',
		'Mail',
		'Mail'
	];
	const named = (text: string) =>
		appIn(
			apps.map((name) => ({ name })),
			text
		)?.name ?? null;

	it.each([
		['Back to Steam, please.', 'Steam'],
		['open up my Notion Calendar', 'Notion Calendar'],
		['open Notion', 'Notion'],
		['open the calendar app please', 'Notion Calendar'],
		['launch zen', 'Zen Browser'],
		['Open Kee Pass XC.', 'KeePassXC'],
		['open Steam and Files', null],
		['open Mail', null],
		['open Photoshop', null],
		['I need the browser', null]
	])('%s: %s', (text, want) => expect(named(text)).toBe(want));
});

describe('the text the intent model reads', () => {
	it('is plain lower case, with percent as a word', () => {
		expect(modelText('Set it to 30%, café!')).toBe('set it to 30 percent cafe');
		expect(modelText("I'm here.")).toBe('im here');
	});

	it('becomes the longest known pieces, at most forty', () => {
		const vocab = new Map(
			['[UNK]', '[CLS]', '[SEP]', 'turn', 'fire', '##fox', '##f', 'a'].map((p, i) => [p, i])
		);
		expect(wordPieces('turn firefox', vocab)).toEqual([1, 3, 4, 5, 2]);
		expect(wordPieces('turn firecat a', vocab)).toEqual([1, 3, 0, 7, 2]);
		expect(wordPieces('', vocab)).toEqual([1, 2]);
		const long = wordPieces('a '.repeat(60), vocab);
		expect(long).toHaveLength(40);
		expect(long.at(-1)).toBe(2);
	});
});

describe('the engine of the intent model', () => {
	const D = 384;
	const LABELS = INTENTS.length;
	const vocab = ['[UNK]', '[CLS]', '[SEP]', 'turn', 'fire'];
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'lull-intent-'));
	const load = (name: string) =>
		loadIntentModel(path.join(folder, name), path.join(folder, 'vocab.txt'));
	let model: IntentModel;
	let older: IntentModel;

	// Weights of zero, so the labels are the last layer's bias and a sentence is the mean of its
	// words: both are only right when every part of the file is where the engine looks for it.
	beforeAll(() => {
		const linear = (rows: number, width: number) => rows * 4 + rows * width + rows * 4;
		const norm = 2 * D * 4;
		const attention = 4 * linear(D, D);
		const forward = linear(4 * D, D) + linear(D, 4 * D);
		const layer = attention + forward + 2 * norm;
		const words = vocab.length * (4 + D);
		const encoder = words + 40 * D * 4 + norm + 6 * layer;
		const size = encoder + linear(D, D) + linear(LABELS, D);
		const weights = Buffer.alloc(size + 8);
		vocab.forEach((_, id) => weights.writeFloatLE(1, id * 4));
		for (let i = 0; i < D; i++) {
			weights.writeInt8(i % 2 ? 1 : -1, vocab.length * 4 + 3 * D + i);
			weights.writeInt8(i % 4 < 2 ? 1 : -1, vocab.length * 4 + 4 * D + i);
		}
		const first = words + 40 * D * 4;
		const norms = [first];
		for (let l = 0; l < 6; l++) {
			const start = first + norm + l * layer;
			norms.push(start + attention, start + layer - norm);
		}
		for (const at of norms) for (let i = 0; i < D; i++) weights.writeFloatLE(1, at + i * 4);
		INTENTS.forEach((_, i) => weights.writeFloatLE(Math.log(i + 1), size - 4 * (LABELS - i)));
		weights.writeFloatLE(4, size);
		weights.writeFloatLE(-2, size + 4);
		fs.writeFileSync(path.join(folder, 'weights.bin'), weights);
		fs.writeFileSync(path.join(folder, 'older.bin'), weights.subarray(0, size));
		fs.writeFileSync(path.join(folder, 'vocab.txt'), vocab.join('\n') + '\n');
		model = load('weights.bin');
		older = load('older.bin');
	});
	afterAll(() => fs.rmSync(folder, { recursive: true }));

	it.each(['turn', 'turn turn turn', 'turn '.repeat(60)])('reads the file it is given: %s', (t) => {
		const sum = (LABELS * (LABELS + 1)) / 2;
		for (const m of [model, older])
			m.judge(t).forEach((chance, i) => expect(chance).toBeCloseTo((i + 1) / sum, 5));
	});

	it('tells how close a sentence is to each saved phrase', () => {
		const chance = (cosine: number) => 1 / (1 + Math.exp(2 - 4 * cosine));
		const near = (found: number[], cosines: number[]) =>
			found.forEach((c, i) => expect(c).toBeCloseTo(chance(cosines[i]!), 4));
		near(model.alike('Turn!', ['turn', 'fire', 'fire turn']), [1, 0, Math.SQRT1_2]);
		// Also once the phrases are known, and after another sentence.
		model.judge('fire fire');
		near(model.alike('fire', ['turn', 'fire', 'fire turn']), [0, 1, Math.SQRT1_2]);
		expect(model.alike('turn', [])).toEqual([]);
	});

	it('finds nothing alike with a model that never learned it', () => {
		expect(older.alike('turn', ['turn', 'fire'])).toEqual([0, 0]);
	});
});
