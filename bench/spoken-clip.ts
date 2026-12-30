import { FRAME, SAMPLE_RATE } from '../src/engine/audio.ts';
import { createListener } from '../src/engine/listener.ts';
import { modelFile } from '../src/engine/models.ts';
import { STEPS, loadVoice } from '../src/engine/voice.ts';

// A sentence in one of Sail's voices, and what the daemon's listener cuts out of it.

let tts: ReturnType<typeof loadVoice> | null = null;

/** A fixed seed, so every run hears the same room. */
let seed = 1;
const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 6e-4;

/** The sentence at 16 kHz with a second of quiet room before and after it. */
export async function clip(text: string, lang: string, sid: number): Promise<Float32Array> {
	const generationConfig = { sid, speed: 1, numSteps: STEPS, extra: { lang } };
	// Dutch voices read "Sail" and "timer" by Dutch spelling rules, as in bench/stt/clips.py.
	const spoken =
		lang === 'nl' ? text.replaceAll('Sail', 'Seel').replaceAll('timer', 'taaimer') : text;
	const said = await (
		await (tts ??= loadVoice(4))
	).generateAsync({ text: spoken, sid, speed: 1, generationConfig });
	const step = said.sampleRate / SAMPLE_RATE;
	const length = Math.floor(said.samples.length / step);
	const out = new Float32Array(length + 2 * SAMPLE_RATE).map(noise);
	for (let i = 0; i < length; i++) {
		const at = Math.floor(i * step);
		const part = i * step - at;
		const sample = said.samples[at]! * (1 - part) + (said.samples[at + 1] ?? 0) * part;
		out[SAMPLE_RATE + i]! += sample * 0.4;
	}
	return out;
}

/** `words`: as while a workout runs. */
export function segments(samples: Float32Array, words = false): Float32Array[] {
	const found: Float32Array[] = [];
	const listener = createListener({
		vadModel: modelFile('silero-vad', 'silero_vad.onnx'),
		onSpeechStart: () => {},
		onSegment: (s) => found.push(s)
	});
	listener.forWords(words);
	for (let i = 0; i + FRAME <= samples.length; i += FRAME) {
		listener.push(samples.slice(i, i + FRAME));
	}
	listener.flush();
	return found;
}
