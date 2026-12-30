import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../src/core/config.ts';
import type { Event } from '../src/core/machine/state.ts';
import { partsOfRequest, together } from '../src/core/orders/parts.ts';
import type { Turn } from '../src/core/types.ts';
import { createOrders } from '../src/engine/orders.ts';

describe('the parts of a request', () => {
	it.each([
		[
			'set a timer for ten minutes and check my email',
			['set a timer for ten minutes', 'check my email']
		],
		['Pause the music, then tell me the time.', ['Pause the music', 'tell me the time.']],
		["What's the weather? And what are my tasks?", ["What's the weather", 'what are my tasks?']],
		['And the weather in Dublin?', ['the weather in Dublin?']],
		['what time is it', ['what time is it']],
		['Okay, so. Pause the music and, uh, skip it', ['Pause the music', 'uh, skip it']],
		['Will it rain in Dublin, and what time is it there?', null],
		['If it rains, set a timer and stop the music', null],
		['a and b and c and d and e', ['a and b and c and d and e']]
	])('takes "%s" apart', (text, parts) => expect(partsOfRequest(text)).toEqual(parts ?? [text]));

	it('takes a list apart at its commas only when asked to', () => {
		const text = 'What time is it, the weather, and my tasks?';
		expect(partsOfRequest(text)).toHaveLength(2);
		expect(partsOfRequest(text, true)).toEqual(['What time is it', 'the weather', 'my tasks?']);
		const waits = 'Pause the music, wait ten minutes and then play it';
		expect(partsOfRequest(waits, true)).toEqual([waits]);
	});

	it('puts the answers together', () => {
		expect(together(['✓ Paused.', '✓ Opened Firefox.'])).toBe('✓ Paused. Opened Firefox.');
		expect(together(['✓ Paused.', "It's 14:05."])).toBe("Paused.\nIt's 14:05.");
		expect(together(["It's 14:05."])).toBe("It's 14:05.");
	});
});

const turn = (heard: string) =>
	({ id: 't', conversationId: 'c', route: 'ask', provider: 'claude', heard }) as Turn;

/** Sail that knows the time, the tasks and one timer, and can look up a hard question about tasks. */
function sail() {
	const events: Event[] = [];
	const orders = createOrders({
		tools: () => ({ ...DEFAULT_CONFIG.tools, desktop: true }),
		orderIn: (text) =>
			text === 'pause the music' ? { do: 'pause', lang: 'en', sure: true } : null,
		called: () => false,
		isOne: () => false,
		timerIn: (text) =>
			/^set a timer/.test(text)
				? {
						change: { type: 'setTimer', seconds: 600, name: null },
						reply: '10 minutes, starting now.',
						note: 'set a timer for 10 minutes'
					}
				: null,
		async lookUp(text) {
			if (/^what time is it$/.test(text))
				return { reply: "It's 14:05.", note: 'told them the time', read: null };
			if (!/tasks$/.test(text)) return null;
			const reply = /urgent/.test(text) ? null : 'Nothing is open.';
			return { reply, note: 'the tasks', read: 'mcp__lull__read_file' };
		},
		worksOn: () => true,
		apply: (event) => void events.push(event)
	});
	const did = (type: Event['type']) => events.filter((e) => e.type === type);
	return { orders, did, untold: () => orders.untold('c').map((d) => d.note) };
}

describe('two things at once', () => {
	it('does both when it knows both, with one answer', async () => {
		const s = sail();
		const done = await s.orders.carryOut(turn('what time is it and set a timer for ten minutes'));
		expect(done).toEqual({ done: true });
		expect(s.did('setTimer')).toHaveLength(1);
		expect(s.did('quick')).toHaveLength(1);
		expect(s.did('replyDone')).toMatchObject([{ text: "It's 14:05.\n10 minutes, starting now." }]);
		expect(s.untold()).toEqual(['told them the time, and set a timer for 10 minutes']);
	});

	it('does nothing by itself when it does not know a part, and gives what it found', async () => {
		const s = sail();
		const result = await s.orders.carryOut(turn('what time is it and write a poem'));
		expect(result).toEqual({ done: false, found: `The answer to "what time is it": It's 14:05.` });
		const other = sail();
		expect(await other.orders.carryOut(turn('write a poem and set a timer'))).toEqual({
			done: false
		});
		expect(other.did('setTimer')).toEqual([]);
	});

	it('leaves it to the provider when two parts come down to the same answer', async () => {
		const s = sail();
		const result = await s.orders.carryOut(turn('what are my tasks and read my tasks'));
		expect(result).toEqual({
			done: false,
			found: 'The answer to "what are my tasks": Nothing is open.'
		});
		expect(s.did('replyDone')).toHaveLength(0);
	});

	it('leaves the rest to the provider when a part fails, and says what is done', async () => {
		// No music plays here, so nothing can be paused.
		const s = sail();
		const result = await s.orders.carryOut(turn('set a timer and pause the music'));
		expect(result).toEqual({ done: false });
		expect(s.did('replyDone')).toEqual([]);
		expect(s.untold()).toEqual(['set a timer for 10 minutes']);
	});

	it('marks the conversation once it read a file', async () => {
		const s = sail();
		await s.orders.carryOut(turn('what are my urgent tasks and what time is it'));
		expect(s.did('toolUsed')).toMatchObject([{ name: 'mcp__lull__read_file' }]);
		expect(s.did('replyDone')).toEqual([]);
	});

	it('does not do half of what it was asked', async () => {
		// The model hears a timer in the whole sentence.
		const s = sail();
		expect(await s.orders.carryOut(turn('set a timer and remember this one'))).toEqual({
			done: false
		});
		expect(s.did('setTimer')).toEqual([]);
	});

	it('leaves one thing with "and" in it whole', async () => {
		const s = sail();
		const result = await s.orders.carryOut(turn('find a recipe with salt and pepper'));
		expect(result).toEqual({ done: false });
	});
});
