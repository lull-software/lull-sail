import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, machineSettings } from '../src/core/config.ts';
import { ruleGate } from '../src/core/gate.ts';
import { initialState, room, type Event, type State } from '../src/core/machine/state.ts';
import { step } from '../src/core/machine/machine.ts';
import { instructionsFor } from '../src/core/prompts.ts';

const settings = machineSettings(DEFAULT_CONFIG, false);
const MINUTE = 60_000;

/** Hears each sentence at its time in ms and tells which ones woke Sail. */
function woke(talk: [number, string][], start: State = initialState(settings, false)): string[] {
	let state = start;
	let id = 0;
	const heard: string[] = [];
	for (const [at, text] of talk) {
		const verdict = ruleGate(text, state.settings.wake, false, room(state, at));
		if (verdict === 'model') throw new Error('no model here');
		if (verdict.route !== 'none') heard.push(text);
		const event: Event = { type: 'heard', utterance: { id: ++id, text, at }, verdict };
		state = step(state, event, { now: at, newId: () => `t${++id}` }).state;
	}
	return heard;
}

const CHAT: [number, string] = [0, 'Did you feed the cat this morning'];

describe('waking Sail without its name', () => {
	it('hears "wake up, daddy\'s home" at any time, as a whole request', () => {
		for (const text of [
			"Wake up, daddy's home.",
			'Wake up, Daddy is home!',
			"Wake up, we've got work to do.",
			'Wakker worden, ik ben thuis.',
			'Wakkerwoord ik ben thuis.',
			'Wakker wordt, ik ben thuis.',
			'Good morning, Sail.',
			'Wake up, sale.'
		]) {
			expect(woke([CHAT, [5000, text]]), text).toEqual([text]);
			expect(ruleGate(text, settings.wake, true, { quiet: false, before: '' }), text).toEqual({
				route: 'ask',
				complete: true,
				by: 'wakeup'
			});
		}
		expect(woke([CHAT, [5000, "Wake up, Sail, what's the weather?"]])).toHaveLength(1);
	});

	it('hears the two halves with a pause between them', () => {
		expect(woke([CHAT, [5000, 'Wake up.'], [7000, "Daddy's home."]])).toEqual(["Daddy's home."]);
		expect(woke([CHAT, [5000, 'Wake up.'], [30_000, "Daddy's home."]])).toEqual([]);
	});

	it('takes looser words only when nobody has spoken for five minutes', () => {
		for (const text of [
			"I'm back.",
			'Are you there?',
			'Rise and shine.',
			'Systems on, I am at my desk',
			'Ben je daar nog?'
		]) {
			expect(woke([CHAT, [MINUTE, text]]), text).toEqual([]);
			expect(woke([CHAT, [5 * MINUTE, text]]), text).toEqual([text]);
			expect(woke([[0, text]]), text).toEqual([text]);
		}
	});

	it('leaves people to each other, also after a quiet while', () => {
		for (const text of [
			"Wake up, sweetie, you'll be late for school.",
			"Daddy's home, kids!",
			'Wake up, Neo.',
			'Hello?',
			'Good morning.',
			"I'm in sales.",
			'Wake me up at seven tomorrow.',
			'Is papa al thuis?'
		]) {
			expect(woke([[0, text]]), text).toEqual([]);
		}
	});

	it('is off with wakeUp false, and keeps no text of talk that was not a call', () => {
		const off = machineSettings({ ...DEFAULT_CONFIG, wakeUp: false }, false);
		expect(woke([[0, "Wake up, daddy's home."]], initialState(off, false))).toEqual([]);
		const { state } = step(
			initialState(settings, false),
			{
				type: 'heard',
				utterance: { id: 1, text: CHAT[1], at: 0 },
				verdict: { route: 'none', complete: false, by: 'none' }
			},
			{ now: 0, newId: () => 't' }
		);
		expect(JSON.stringify({ ...state, settings: null })).not.toContain('cat');
	});

	it('tells the provider how to answer a call', () => {
		expect(instructionsFor('ask', ['sail'])).toContain("wake up, daddy's home");
		expect(instructionsFor('ask', ['sail'])).not.toContain('only wakes you');
		expect(instructionsFor('ask', ['sail'], ['The weather'])).toContain('only wakes you');
	});
});
