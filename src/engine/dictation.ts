import { SAMPLE_RATE } from './audio.ts';
import { BadRequest } from './lines.ts';

// Writes down one press of the button on a phone. The sound comes in parts, because a line on the
// socket has a limit, and is dropped as soon as it is written down.

export const MAX_DICTATION_S = 60;
const MAX_BYTES = MAX_DICTATION_S * SAMPLE_RATE * 2;
/** Parts that nobody finishes are dropped after this long. */
const UNFINISHED_MS = 30_000;

export interface Dictation {
	/** Null while more is to come, then the words. */
	add(audio: unknown, more: boolean): Promise<string | null>;
	drop(): void;
}

export function createDictation(transcribe: (samples: Float32Array) => Promise<string>): Dictation {
	let parts: Buffer[] = [];
	let bytes = 0;
	let busy = false;
	let forget: NodeJS.Timeout | undefined;
	const drop = () => {
		clearTimeout(forget);
		parts = [];
		bytes = 0;
	};
	const refuse = (code: string, message: string) => {
		drop();
		return new BadRequest(code, message);
	};
	return {
		drop,
		async add(audio, more) {
			if (busy) throw refuse('busy', 'Sail is still writing down the last one.');
			if (typeof audio !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(audio))
				throw refuse('bad_request', 'audio must be base64.');
			const part = Buffer.from(audio, 'base64');
			if (part.length % 2) throw refuse('bad_request', 'audio must be 16-bit samples.');
			bytes += part.length;
			if (bytes > MAX_BYTES)
				throw refuse('too_long', `At most ${MAX_DICTATION_S} seconds of sound.`);
			parts.push(part);
			clearTimeout(forget);
			if (more) {
				forget = setTimeout(drop, UNFINISHED_MS).unref();
				return null;
			}
			const samples = toFloat(Buffer.concat(parts));
			drop();
			if (!samples.length) return '';
			busy = true;
			try {
				return await transcribe(samples);
			} finally {
				busy = false;
			}
		}
	};
}

function toFloat(pcm: Buffer): Float32Array {
	const samples = new Float32Array(pcm.length / 2);
	for (let i = 0; i < samples.length; i++) samples[i] = pcm.readInt16LE(i * 2) / 32_768;
	return samples;
}
