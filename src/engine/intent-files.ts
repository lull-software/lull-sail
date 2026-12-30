import fs from 'node:fs';
import { intentModel, type IntentModel } from './intent.ts';

export function loadIntentModel(weightsFile: string, vocabFile: string): IntentModel {
	return intentModel(
		fs.readFileSync(new URL('./intent.wasm', import.meta.url)),
		fs.readFileSync(weightsFile),
		fs.readFileSync(vocabFile, 'utf8')
	);
}
