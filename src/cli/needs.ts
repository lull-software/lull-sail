import { INTENT_MODEL, usesIntent, VOICE_MODEL, type Config } from '../core/config.ts';
import type { ModelId } from '../engine/models.ts';
import { SPEAKER_MODEL } from '../engine/speaker-model.ts';
import { speechModelId } from '../engine/speech.ts';

// What the config needs on this computer. `setup` gets it, `doctor` checks it.

export function wantedModels(config: Config): ModelId[] {
	const ids: ModelId[] = ['silero-vad', speechModelId(config.listen)];
	if (config.request) ids.push(speechModelId(config.request));
	if (usesIntent(config)) ids.push(INTENT_MODEL);
	if (config.myVoice.only) ids.push(SPEAKER_MODEL);
	if (config.speak.enabled) ids.push(VOICE_MODEL);
	return [...new Set(ids)];
}

/** Whether Ollama has the second local model. Null when it does not answer. */
export async function ollamaHas(config: Config): Promise<boolean | null> {
	try {
		const res = await fetch(`${config.gate.url.replace(/\/+$/, '')}/api/tags`, {
			signal: AbortSignal.timeout(3000)
		});
		const body = (await res.json()) as { models?: { name: string }[] };
		const want = config.gate.model!.includes(':')
			? config.gate.model!
			: `${config.gate.model}:latest`;
		return (body.models ?? []).some((m) => m.name === want);
	} catch {
		return null;
	}
}
