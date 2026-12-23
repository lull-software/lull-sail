import { callDaemon } from '../client.ts';
import type { RecentSpeech } from '../core/machine/state.ts';
import type { Tool } from './mcp.ts';

export function recallTool(
	recent: () => Promise<RecentSpeech[]> = () => callDaemon('recent')
): Tool {
	return {
		name: 'recent_speech',
		description:
			'What was said near the microphone in the two minutes before the request, written down by ' +
			'a speech recognizer.',
		inputSchema: { type: 'object', properties: {} },
		annotations: { readOnlyHint: true },
		async call() {
			const said = await recent();
			if (!said.length) return 'Sail heard nothing in the two minutes before the request.';
			return said.map((s) => `${s.secondsBefore} s before the request: ${s.text}`).join('\n');
		}
	};
}
