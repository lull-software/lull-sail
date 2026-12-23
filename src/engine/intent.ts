import fs from 'node:fs';
import { modelText } from '../core/intent.ts';

// Runs Sail's own small model (bench/intent): a BERT encoder of six layers, 23 MB. The arithmetic
// is in intent.wasm, built from bench/intent/intent.c.

const MAX_TOKENS = 40;
const PAGE = 65_536;

export interface IntentModel {
	/** How likely each of INTENTS is. */
	judge(text: string): number[];
}

interface Kernel {
	__heap_base: { value: number };
	ids(): number;
	out(): number;
	run(weights: number, vocab: number, tokens: number): void;
}

export function loadIntentModel(weightsFile: string, vocabFile: string): IntentModel {
	const weights = fs.readFileSync(weightsFile);
	const vocab = new Map(
		fs
			.readFileSync(vocabFile, 'utf8')
			.trimEnd()
			.split('\n')
			.map((piece, id) => [piece, id])
	);
	const module = new WebAssembly.Module(fs.readFileSync(new URL('./intent.wasm', import.meta.url)));
	const memory = new WebAssembly.Memory({ initial: 32 });
	const kernel = new WebAssembly.Instance(module, { env: { memory } }).exports as unknown as Kernel;
	const at = Math.ceil(kernel.__heap_base.value / 16) * 16;
	memory.grow(
		Math.max(0, Math.ceil((at + weights.length) / PAGE) - memory.buffer.byteLength / PAGE)
	);
	new Uint8Array(memory.buffer).set(weights, at);
	const ids = new Int32Array(memory.buffer, kernel.ids(), MAX_TOKENS);

	return {
		judge(text) {
			const tokens = wordPieces(modelText(text), vocab);
			ids.set(tokens);
			kernel.run(at, vocab.size, tokens.length);
			return softmax(new Float32Array(memory.buffer, kernel.out(), 11));
		}
	};
}

/** BERT's tokens: the longest known piece first, and the rest of a word as "##" pieces. */
export function wordPieces(text: string, vocab: ReadonlyMap<string, number>): number[] {
	const found = [vocab.get('[CLS]')!];
	for (const word of text.split(' ').filter(Boolean)) {
		const pieces: number[] = [];
		for (let start = 0; start < word.length;) {
			const mark = start ? '##' : '';
			let end = word.length;
			while (end > start && !vocab.has(mark + word.slice(start, end))) end--;
			if (end === start) {
				pieces.splice(0, pieces.length, vocab.get('[UNK]')!);
				break;
			}
			pieces.push(vocab.get(mark + word.slice(start, end))!);
			start = end;
		}
		found.push(...pieces);
	}
	return [...found.slice(0, MAX_TOKENS - 1), vocab.get('[SEP]')!];
}

function softmax(scores: Float32Array): number[] {
	const top = Math.max(...scores);
	const e = Array.from(scores, (s) => Math.exp(s - top));
	const sum = e.reduce((a, b) => a + b);
	return e.map((s) => s / sum);
}
