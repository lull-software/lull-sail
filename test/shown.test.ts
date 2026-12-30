import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, machineSettings } from '../src/core/config.ts';
import { step } from '../src/core/machine/machine.ts';
import { shown } from '../src/core/machine/shown.ts';
import { initialState, type Event, type State } from '../src/core/machine/state.ts';

const start = initialState(machineSettings(DEFAULT_CONFIG, true), false);

/** The state after these events, a tenth of a second apart. */
function after(...events: Event[]): State {
	let n = 0;
	return events.reduce(
		(state, event, i) => step(state, event, { now: i * 100, newId: () => `id${++n}` }).state,
		start
	);
}

const typed: Event = { type: 'typed', text: 'how far is the moon?', route: 'ask', aloud: true };
const reply = (text: string): Event => {
	const { phase } = after(typed);
	const turnId = phase.kind === 'thinking' ? phase.turn.id : '';
	return { type: 'replyDelta', turnId, text, sessionId: null };
};

describe('what clients see', () => {
	it('is quiet while Sail listens', () => {
		expect(shown(start)).toEqual({
			muted: false,
			phase: 'listening',
			route: null,
			provider: 'claude',
			draft: null,
			turn: null,
			question: null,
			routine: null,
			timers: []
		});
	});

	it('shows the words of a request that is still coming in', () => {
		const heard = (id: number, text: string): Event => ({
			type: 'heard',
			utterance: { id, text, at: 0 },
			verdict: { route: 'idea', complete: false, by: 'phrase' }
		});
		const state = after(heard(1, 'I got an idea.'), heard(2, 'A lamp that sings.'));
		expect(shown(state)).toMatchObject({
			phase: 'capturing',
			route: 'idea',
			draft: { route: 'idea', text: 'I got an idea. A lamp that sings.' }
		});
	});

	it('shows an answer that is read aloud while it streams in as talking', () => {
		expect(shown(after(typed)).phase).toBe('thinking');
		const state = after(typed, reply('About 384,000 kilometres. That is far. And'));
		expect(state.phase.kind).toBe('thinking');
		expect(shown(state)).toMatchObject({
			phase: 'talking',
			turn: { heard: 'how far is the moon?' }
		});
	});

	it('shows a tool question as waiting, also while Sail asks it aloud', () => {
		const ask: Event = { type: 'ask', id: 'q', title: 'Send the message', detail: 'To Ann' };
		const state = after(typed, reply('One moment. I will send it. And'), ask);
		expect(shown(state)).toMatchObject({ phase: 'thinking', question: { id: 'q' } });
	});
});
