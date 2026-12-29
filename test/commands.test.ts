import { describe, expect, it } from 'vitest';
import { duration } from '../src/core/routines/beats.ts';
import { EXAMPLES } from '../src/core/routines/examples.ts';
import { parseRoutines, type Routines } from '../src/core/routines/routine.ts';
import { DEFAULT_CONFIG } from '../src/core/config.ts';
import { allowedTools, runsUnasked, sourceOf, unaskedTools } from '../src/core/tools.ts';
import { commandTools, describeCommand } from '../src/engine/commands.ts';

const SET = 'mcp__lull__set_command';
const saved: Routines = { Workout: EXAMPLES.Workout! };
const load = async () => saved;

function tool() {
	const patches: object[] = [];
	const [list, set] = commandTools(async (patch) => void patches.push(patch), load);
	return { patches, list: list!, set: set! };
}

const morning = {
	name: 'Morning',
	phrases: ["Wake up, let's get to work", 'work time'],
	steps: [
		{ do: 'open', app: 'Firefox' },
		{ do: 'exercise', name: 'Squats', sets: 3, reps: 12, rest: 90 },
		{ do: 'ask', request: 'What is in my calendar today?' }
	]
};

describe('set_command', () => {
	it('always asks, with every phrase and every step in full', async () => {
		const unasked = unaskedTools(DEFAULT_CONFIG.tools);
		expect(runsUnasked(SET, [], unasked)).toBe(false);
		expect(allowedTools(DEFAULT_CONFIG.tools)).not.toContain(SET);
		expect(sourceOf(SET)).toBeNull();
		expect(await describeCommand(load)(SET, morning)).toEqual({
			title: 'Save your command "Morning"',
			detail:
				'When you say:\n"Wake up, let\'s get to work"\n"work time" (after "Hey Sail", because it is short)\n\n' +
				'Sail does this:\n1. Open Firefox\n2. Squats, 3 sets of 12 reps, 90 seconds of rest\n' +
				'3. Ask "What is in my calendar today?"'
		});
		expect(await describeCommand(load)('mcp__lull__set_welcome', {})).toBeNull();
	});

	it('saves what the question showed', async () => {
		const { patches, set } = tool();
		expect(await set.call(morning)).toContain("Wake up, let's get to work");
		const { name: _, ...rest } = morning;
		expect(patches).toEqual([{ routines: { Morning: { enabled: true, ...rest } } }]);
	});

	it('changes, turns off and removes one that is there, and keeps the rest of it', async () => {
		const { patches, set } = tool();
		await set.call({ name: 'workout', enabled: false });
		await set.call({ name: 'Workout', remove: true });
		expect(patches).toEqual([
			{ routines: { Workout: { ...saved.Workout, enabled: false } } },
			{ routines: { Workout: null } }
		]);
		const describe = describeCommand(load);
		const off = await describe(SET, { name: 'workout', enabled: false });
		expect(off?.title).toBe('Change your command "Workout"');
		expect(off?.detail).toContain('It is turned off.');
		expect((await describe(SET, { name: 'Workout', remove: true }))?.title).toBe(
			'Remove your command "Workout"'
		);
	});

	it('refuses what is wrong before it asks, and what a question cannot show whole', async () => {
		const describe = describeCommand(load);
		const shell = { ...morning, steps: [{ do: 'run', command: 'rm -rf ~' }] };
		await expect(describe(SET, shell)).rejects.toThrow('step 1');
		await expect(describe(SET, { name: 'Morning' })).rejects.toThrow('needs phrases and steps');
		await expect(describe(SET, { ...morning, phrases: ['start my workout'] })).rejects.toThrow(
			'already belongs to "Workout"'
		);
		await expect(describe(SET, { name: 'Nothing', remove: true })).rejects.toThrow('no command');
		const long = Array.from({ length: 20 }, () => ({ do: 'say', text: 'x'.repeat(400) }));
		await expect(describe(SET, { ...morning, steps: long })).rejects.toThrow('too long');
	});

	it('lists what is saved', async () => {
		expect(JSON.parse(await tool().list.call({}))).toEqual(saved);
	});
});

describe('the examples', () => {
	it('are commands that can be saved as they are', () => {
		const problems: string[] = [];
		expect(parseRoutines(structuredClone(EXAMPLES), problems)).toEqual(EXAMPLES);
		expect(problems).toEqual([]);
	});

	it('say how long a step takes', () => {
		expect([1, 45, 60, 90, 150, 600].map(duration)).toEqual([
			'1 second',
			'45 seconds',
			'1 minute',
			'90 seconds',
			'2 minutes and 30 seconds',
			'10 minutes'
		]);
	});
});
