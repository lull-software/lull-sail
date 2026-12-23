import { spawnSync } from 'node:child_process';
import { readConfig } from '../engine/config-file.ts';
import { installModel, isInstalled, MODELS } from '../engine/models.ts';
import { onPath } from '../engine/proc.ts';
import { ollamaHas, wantedModels } from './needs.ts';
import { fail, out } from './shell.ts';

export async function setupCommand() {
	const { config } = readConfig();
	for (const id of wantedModels(config)) {
		if (isInstalled(id)) {
			out(`ok    ${MODELS[id].label}`);
			continue;
		}
		out(`get   ${MODELS[id].label}`);
		let shown = -1;
		try {
			await installModel(id, (done, total) => {
				const pct = total ? Math.floor((100 * done) / total) : 0;
				if (pct !== shown && pct % 10 === 0) {
					shown = pct;
					process.stdout.write(`      ${pct}%\r`);
				}
			});
			out(`ok    ${MODELS[id].label}, checksum verified`);
		} catch (e) {
			fail(`Could not install ${MODELS[id].label}: ${(e as Error).message}`);
		}
	}
	if (config.gate.model && config.gate.api === 'ollama') {
		const has = await ollamaHas(config);
		if (has === null) {
			out(
				`skip  Ollama is not running at ${config.gate.url}. Without it only "hey Sail" and idea phrases trigger.`
			);
		} else if (has) {
			out(`ok    Local model ${config.gate.model}`);
		} else if (onPath('ollama')) {
			out(`get   Local model ${config.gate.model} (ollama pull)`);
			const r = spawnSync('ollama', ['pull', config.gate.model], { stdio: 'inherit' });
			if (r.status !== 0) fail(`ollama pull ${config.gate.model} failed.`);
		} else {
			out(`fix   Pull the local model: ollama pull ${config.gate.model}`);
		}
	}
	out('\nDone. Check the rest with: lull-sail doctor');
}
