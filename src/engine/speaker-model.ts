import sherpa from 'sherpa-onnx-node';
import { unit } from '../core/voiceprint.ts';
import { SAMPLE_RATE } from './audio.ts';
import { modelFile, MODELS } from './models.ts';

export const SPEAKER_MODEL = 'campplus-1';

const PART = 2 * SAMPLE_RATE;

/** Cuts speech in parts of two seconds. The last one reaches back to be as long. */
export function partsOf(samples: Float32Array): Float32Array[] {
	const parts: Float32Array[] = [];
	for (let at = 0; at + PART < samples.length; at += PART) parts.push(samples.slice(at, at + PART));
	parts.push(samples.slice(-PART));
	return parts;
}

/** Turns speech into a vector per part. Null for speech too short to say anything about. */
export type SpeakerModel = (samples: Float32Array) => Promise<number[][] | null>;

export function loadSpeakerModel(
	file = modelFile(SPEAKER_MODEL, MODELS[SPEAKER_MODEL].files[0].name)
): SpeakerModel {
	const extractor = new sherpa.SpeakerEmbeddingExtractor({
		model: file,
		numThreads: 1,
		provider: 'cpu',
		debug: false
	});
	return async (samples) => {
		const vectors: number[][] = [];
		for (const part of partsOf(samples)) {
			const stream = extractor.createStream();
			stream.acceptWaveform({ samples: part, sampleRate: SAMPLE_RATE });
			stream.inputFinished();
			if (!extractor.isReady(stream)) return null;
			vectors.push(unit(extractor.compute(stream, false)));
			// The model blocks for about 30 ms a part, and the microphone goes on.
			await new Promise((resolve) => setImmediate(resolve));
		}
		return vectors;
	};
}
