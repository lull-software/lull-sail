import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, machineSettings } from '../src/core/config.ts';
import {
	initialState,
	recentSpeech,
	type Effect,
	type Event,
	type State
} from '../src/core/machine/state.ts';
import { step } from '../src/core/machine/machine.ts';
import { ruleGate } from '../src/core/gate.ts';
import { allowedTools, sourceOf } from '../src/core/tools.ts';
import { recallTool } from '../src/engine/recall.ts';
import { claudeArgs, mcpConfig } from '../src/engine/providers/claude.ts';

const config = { ...DEFAULT_CONFIG, tools: { ...DEFAULT_CONFIG.tools, recall: true } };
const settings = machineSettings(config, false);
const S = 1000;

/** Hears each sentence at its second, judged by the real rules. */
function hear(talk: [number, string][], start: State = initialState(settings, false)) {
	let state = start;
	let id = 0;
	const effects: Effect[] = [];
	const apply = (now: number, event: Event) => {
		const next = step(state, event, { now, newId: () => `t${++id}` });
		state = next.state;
		effects.push(...next.effects);
	};
	for (const [second, text] of talk) {
		const verdict = ruleGate(text, settings.wake, false);
		if (verdict === 'model') throw new Error('no model here');
		apply(second * S, { type: 'heard', utterance: { id: ++id, text, at: second * S }, verdict });
	}
	return { state: () => state, effects, apply };
}

describe('what was said just before a request', () => {
	it('is there for the request, without what is older than two minutes', () => {
		const { state } = hear([
			[0, 'Did you feed the cat this morning'],
			[100, 'The settings page needs a dark mode'],
			[150, 'With a toggle at the top. Hey Sail, do this'],
			[151, 'and make it quick']
		]);
		expect(recentSpeech(state())).toEqual([
			{ secondsBefore: 50, text: 'The settings page needs a dark mode' },
			{ secondsBefore: 0, text: 'With a toggle at the top.' }
		]);
	});

	it('is out of reach while nobody asked Sail anything', () => {
		const { state } = hear([[0, 'The settings page needs a dark mode']]);
		expect(recentSpeech(state())).toBeNull();
	});

	it('is gone after a mute, and is not kept with the setting off or for another provider', () => {
		const talk: [number, string][] = [[0, 'The settings page needs a dark mode']];
		const ask: Event = { type: 'typed', text: 'do this', route: 'ask' };
		const { state, apply } = hear(talk);
		apply(S, { type: 'mute' });
		apply(2 * S, ask);
		expect(recentSpeech(state())).toEqual([]);

		for (const off of [
			machineSettings(DEFAULT_CONFIG, false),
			machineSettings({ ...config, provider: 'codex' }, false)
		]) {
			const other = hear(talk, initialState(off, false));
			expect(other.state().recent).toEqual([]);
			const later = hear(talk);
			later.apply(S, { type: 'settings', settings: off });
			expect(later.state().recent).toEqual([]);
		}
	});

	it('is forgotten after two minutes, also when nobody speaks again', () => {
		const { state, effects, apply } = hear([
			[0, 'The settings page needs a dark mode'],
			[30, 'With a toggle at the top']
		]);
		const due = () => effects.filter((e) => e.type === 'timer' && e.timer === 'recall').at(-1);
		expect(due()).toMatchObject({ at: 120 * S });
		apply(120 * S, { type: 'timeout', timer: 'recall' });
		expect(state().recent.map((u) => u.text)).toEqual(['With a toggle at the top']);
		expect(due()).toMatchObject({ at: 150 * S });
		apply(150 * S, { type: 'timeout', timer: 'recall' });
		expect(state().recent).toEqual([]);
	});

	it('makes "write that down" a whole idea after other talk, and an opener without it', () => {
		const after = hear([
			[0, 'We could dim the lights when the kids sleep'],
			[5, 'Hey Sail, write that down']
		]);
		after.apply(5 * S + settings.endSilenceMs, { type: 'timeout', timer: 'capture' });
		expect(after.state().phase.kind).toBe('thinking');

		const bare = hear([[5, 'Hey Sail, write that down']]);
		bare.apply(5 * S + settings.endSilenceMs, { type: 'timeout', timer: 'capture' });
		expect(bare.state().phase.kind).toBe('listening');
	});
});

describe('the recent_speech tool', () => {
	it('is there only with tools.recall, runs without asking and counts as outside text', () => {
		const prompt = (recall: boolean) => {
			const tools = { ...config.tools, recall };
			return {
				env: mcpConfig(tools, '/run/x/daemon.sock').mcpServers.lull?.env.LULL_RECALL,
				allowed: allowedTools(tools).includes('mcp__lull__recent_speech'),
				told: claudeArgs(
					DEFAULT_CONFIG.providers.claude,
					{ instructions: '', resume: null },
					{ ...tools, file: 'f', allowed: [] }
				)
					.join(' ')
					.includes('recent_speech')
			};
		};
		expect(prompt(true)).toEqual({ env: '1', allowed: true, told: true });
		expect(prompt(false)).toEqual({ env: undefined, allowed: false, told: false });
		expect(sourceOf('mcp__lull__recent_speech')).toBe('lull');
	});

	it('tells Claude what was said, oldest first', async () => {
		const tool = recallTool(async () => [
			{ secondsBefore: 50, text: 'The settings page needs a dark mode' },
			{ secondsBefore: 0, text: 'With a toggle at the top.' }
		]);
		expect(await tool.call({})).toBe(
			'50 s before the request: The settings page needs a dark mode\n' +
				'0 s before the request: With a toggle at the top.'
		);
		expect(await recallTool(async () => []).call({})).toMatch(/nothing/i);
	});
});
