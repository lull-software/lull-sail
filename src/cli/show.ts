import type { Status } from '../core/protocol.ts';
import type { TurnRecord } from '../core/types.ts';

// How the terminal shows what Sail does.

export function describe(s: Status): string {
	if (s.question?.choices) return `Asks: ${s.question.title}\n${listed(s.question.choices)}`;
	if (s.question) return `Asks: ${s.question.title}. Answer with: lull-sail allow | deny`;
	if (s.muted) return 'Muted';
	switch (s.phase) {
		case 'listening':
			return s.speaking ? 'Listening, someone is talking' : 'Listening';
		case 'capturing':
			return `Taking down ${s.route === 'idea' ? 'an idea' : 'a request'}: "${s.draft?.text ?? ''}"`;
		case 'thinking':
			return `Asking ${s.provider}`;
		case 'followup':
			return 'Listening for a follow-up';
		case 'talking':
			return 'Reading the answer aloud';
	}
}

export const listed = (choices: string[]) =>
	[
		...choices.map((c, i) => `  ${i + 1}. ${c}`),
		'Answer with: lull-sail allow <number> | deny'
	].join('\n');

export function turnLine(t: TurnRecord): string {
	const time = new Date(t.endedAt ?? t.startedAt).toLocaleTimeString();
	const said = t.request ?? t.heard;
	const head = `${time}  ${t.route === 'idea' ? 'idea' : 'ask '}  ${said}`;
	if (t.status === 'done') {
		return `${head}\n    ${t.reply.replace(/\n+/g, '\n    ')}${t.note ? `\n    saved to ${t.note}` : ''}`;
	}
	if (t.status === 'failed') return `${head}\n    failed: ${t.error?.message ?? 'unknown error'}`;
	return `${head}\n    ${t.status}`;
}
