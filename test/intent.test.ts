import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { INTENTS, isForSail, modelText, orderIn, type Intent } from '../src/core/intent.ts';
import { loadIntentModel, wordPieces, type IntentModel } from '../src/engine/intent.ts';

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
	const vocab = ['[UNK]', '[CLS]', '[SEP]', 'turn'];
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'lull-intent-'));
	let model: IntentModel;

	// Weights of zero, so the answer is the last layer's bias: it is only right when every part of
	// the file is where the engine looks for it.
	beforeAll(() => {
		const linear = (rows: number, width: number) => rows * 4 + rows * width + rows * 4;
		const norm = 2 * D * 4;
		const layer = 4 * linear(D, D) + 2 * norm + linear(4 * D, D) + linear(D, 4 * D);
		const size =
			vocab.length * (4 + D) + 40 * D * 4 + norm + 6 * layer + linear(D, D) + linear(LABELS, D);
		const weights = Buffer.alloc(size);
		INTENTS.forEach((_, i) => weights.writeFloatLE(Math.log(i + 1), size - 4 * (LABELS - i)));
		fs.writeFileSync(path.join(folder, 'weights.bin'), weights);
		fs.writeFileSync(path.join(folder, 'vocab.txt'), vocab.join('\n') + '\n');
		model = loadIntentModel(path.join(folder, 'weights.bin'), path.join(folder, 'vocab.txt'));
	});
	afterAll(() => fs.rmSync(folder, { recursive: true }));

	it.each(['turn', 'turn turn turn', 'turn '.repeat(60)])('reads the file it is given: %s', (t) => {
		const sum = (LABELS * (LABELS + 1)) / 2;
		model.judge(t).forEach((chance, i) => expect(chance).toBeCloseTo((i + 1) / sum, 5));
	});
});
