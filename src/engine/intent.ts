import { INTENTS, modelText } from '../core/intent.ts';

// Runs Sail's own small model (bench/intent): a BERT encoder of six layers, 23 MB. The arithmetic
// is in intent.wasm, built from bench/intent/intent.c. Nothing here is Node's own, so that a phone
// can run it too. Node reads the files in intent-files.ts.

const MAX_TOKENS = 40;
const WIDTH = 384;
/** How many labels each model since intent-1 has, the newest first. */
const LABELS = [INTENTS.length, 11] as const;
const PAGE = 65_536;
const MAX_PHRASES = 1_000;

export interface IntentModel {
	/** How likely each of INTENTS is. A model from before intent-3 stops at `open_app`. */
	judge(text: string): number[];
	/**
	 * How likely each phrase means the same as the text, 0 to 1. A model from before intent-2
	 * cannot tell and says 0. SAME_COMMAND in src/core/intent.ts is how sure it must be.
	 */
	alike(text: string, phrases: readonly string[]): number[];
}

interface Kernel {
	__heap_base: { value: number };
	ids(): number;
	out(): number;
	mean(): number;
	run(weights: number, vocab: number, tokens: number, labels: number): number;
}

export function intentModel(
	wasm: Uint8Array<ArrayBuffer>,
	weights: Uint8Array,
	vocabulary: string
): IntentModel {
	const vocab = new Map(
		vocabulary
			.trimEnd()
			.split('\n')
			.map((piece, id) => [piece, id])
	);
	const memory = new WebAssembly.Memory({ initial: 32 });
	const kernel = new WebAssembly.Instance(new WebAssembly.Module(wasm), { env: { memory } })
		.exports as unknown as Kernel;
	const at = Math.ceil(kernel.__heap_base.value / 16) * 16;
	memory.grow(
		Math.max(0, Math.ceil((at + weights.length) / PAGE) - memory.buffer.byteLength / PAGE)
	);
	new Uint8Array(memory.buffer).set(weights, at);
	// The files do not say how many labels they hold, but only the right number uses them up. From
	// intent-2 on, two numbers for `alike` follow.
	const sizes = LABELS.map((labels) => {
		const end = kernel.run(at, vocab.size, 1, labels);
		return { labels, end, left: at + weights.length - end };
	});
	const size = sizes.find(({ left }) => left === 0 || left === 8);
	if (!size) throw new Error('This model does not fit the engine.');
	const { labels, end, left } = size;
	const line = left ? new Float32Array(memory.buffer.slice(end, end + 8)) : null;
	const ids = new Int32Array(memory.buffer, kernel.ids(), MAX_TOKENS);
	const scores = new Float32Array(memory.buffer, kernel.out(), labels);
	const direction = new Float32Array(memory.buffer, kernel.mean(), WIDTH);

	let inside: string | null = null;
	/** Leaves what the model makes of the text in `scores` and `direction`. */
	const read = (text: string) => {
		if (text === inside) return;
		const tokens = wordPieces(modelText(text), vocab);
		ids.set(tokens);
		kernel.run(at, vocab.size, tokens.length, labels);
		inside = text;
	};
	const saved = new Map<string, Float32Array>();
	const directionOf = (phrase: string): Float32Array => {
		let found = saved.get(phrase);
		if (!found) {
			read(phrase);
			found = direction.slice();
			if (saved.size >= MAX_PHRASES) saved.clear();
			saved.set(phrase, found);
		}
		return found;
	};

	return {
		judge(text) {
			read(text);
			return softmax(scores);
		},
		alike(text, phrases) {
			if (!line) return phrases.map(() => 0);
			const wanted = phrases.map(directionOf);
			read(text);
			return wanted.map((phrase) => {
				const cosine = phrase.reduce((sum, p, i) => sum + p * direction[i]!, 0);
				return 1 / (1 + Math.exp(-(line[0]! * cosine + line[1]!)));
			});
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
