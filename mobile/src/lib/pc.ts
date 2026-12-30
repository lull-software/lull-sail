import type { PhoneMethod } from '../../../src/core/phones.ts';
import type { Methods, ServerEvent } from '../../../src/core/protocol.ts';
import { SailLink } from './native.ts';

// Requests to the PC and its answers, as lines of JSON on the native connection.

const ANSWER_MS = 8000;
/** The PC may have to load its speech model first. */
const TRANSCRIBE_MS = 60_000;
/** Base64 in one line. A multiple of 8, so each part holds whole 16-bit samples. */
const PART = 240_000;

export class PcError extends Error {
	readonly code: string;
	constructor(code: string, message: string) {
		super(message);
		this.code = code;
	}
}

interface Waiting {
	resolve(value: unknown): void;
	reject(error: Error): void;
	timer: ReturnType<typeof setTimeout>;
}
const waiting = new Map<number, Waiting>();
let lastId = 0;

export async function listen(opts: { onEvent(event: ServerEvent): void; onClosed(): void }) {
	await SailLink.addListener('line', ({ line }) => {
		const message = JSON.parse(line) as Record<string, unknown>;
		if ('event' in message) return opts.onEvent(message as unknown as ServerEvent);
		const waiter = waiting.get(message.id as number);
		if (!waiter) return;
		settle(message.id as number);
		const error = message.error as { code: string; message: string } | undefined;
		if (error) waiter.reject(new PcError(error.code, error.message));
		else waiter.resolve(message.result);
	});
	await SailLink.addListener('closed', () => {
		dropAll();
		opts.onClosed();
	});
}

function settle(id: number) {
	clearTimeout(waiting.get(id)?.timer);
	waiting.delete(id);
}

export function dropAll() {
	for (const [id, w] of [...waiting]) {
		settle(id);
		w.reject(new PcError('unreachable', 'The PC is not reachable.'));
	}
}

export function call<M extends PhoneMethod>(
	method: M,
	params?: Methods[M]['params'],
	answerMs = ANSWER_MS
): Promise<Methods[M]['result']> {
	const id = ++lastId;
	return new Promise((resolve, reject) => {
		const fail = (message: string) => {
			settle(id);
			reject(new PcError('unreachable', message));
		};
		const timer = setTimeout(() => fail('The PC does not answer.'), answerMs);
		waiting.set(id, { resolve: resolve as (value: unknown) => void, reject, timer });
		SailLink.send({ line: JSON.stringify({ id, method, params }) }).catch((e: Error) =>
			fail(e.message)
		);
	});
}

/** Has the PC write down one press of the button. */
export async function transcribe(audio: string): Promise<string> {
	let from = 0;
	for (; audio.length - from > PART; from += PART)
		await call('transcribe', { audio: audio.slice(from, from + PART), more: true });
	const { text } = await call('transcribe', { audio: audio.slice(from) }, TRANSCRIBE_MS);
	return text ?? '';
}
