import { describe, expect, it } from 'vitest';
import { machineSettings, parseConfig } from '../src/core/config.ts';
import type { MachineSettings } from '../src/core/machine/state.ts';
import { EXAMPLES } from '../src/core/routines/examples.ts';
import { guideWord } from '../src/core/routines/steering.ts';
import { household } from './household.ts';

const S = 1000;
const { config } = parseConfig({
	routines: {
		workout: {
			phrases: ['start my workout'],
			steps: [
				{ do: 'exercise', name: 'Squats', sets: 2, reps: 12, rest: 60 },
				{ do: 'exercise', name: 'Plank', sets: 2, seconds: 45, rest: 20 }
			]
		},
		tea: { phrases: ['the tea is on now'], steps: [{ do: 'wait', seconds: 240 }] },
		example: { ...EXAMPLES.Workout, phrases: [] }
	}
});

type Gym = ReturnType<typeof household>;
/** A workout that said its first words. */
function gym(settings: Partial<MachineSettings> = {}, name = 'workout'): Gym {
	const r = household(config, settings);
	r.apply({ type: 'routine', name });
	r.spoken();
	return r;
}
/** Says it, and lets Sail finish what it says back. */
const say = (r: Gym, text: string) => {
	r.did();
	r.say(text);
	const did = r.did();
	r.spoken();
	return did;
};
const COUNT = 'say Three. Two. One.';

describe('a workout', () => {
	it('leads through every set and rest, and counts the last seconds down', () => {
		const r = household(config);
		r.apply({ type: 'routine', name: 'workout' });
		expect(r.did()).toEqual(['say Squats, set 1 of 2. 12 reps. Say "next" when you are done.']);
		r.spoken();
		// However long the set takes.
		r.pass(300);
		expect(r.did()).toEqual([]);
		expect(r.routine).toMatchObject({
			workout: true,
			waiting: true,
			label: 'Squats',
			set: { at: 1, of: 2, each: '12 reps' },
			next: 'Rest'
		});

		expect(say(r, 'Done.')).toEqual(['say Rest for 1 minute. Then Squats, set 2 of 2.']);
		// The rest runs while Sail announces it.
		const until = r.routine!.endsAt!;
		expect(until - r.now).toBe(60 * S);
		r.pass(56.9);
		expect(r.did()).toEqual([]);
		r.pass(0.1);
		expect(r.did()).toEqual([COUNT]);
		r.spoken();
		r.pass(2.9);
		expect(r.did()).toEqual([]);
		r.pass(0.1);
		expect(r.did()).toEqual(['say Squats, set 2 of 2. 12 reps.']);
		r.spoken();

		expect(say(r, 'Next!')).toEqual(['say Rest for 1 minute. Then Plank, set 1 of 2.']);
		r.pass(60);
		r.did();
		r.spoken();
		// Its time starts after "Go!".
		expect(r.did()).toEqual(['say Plank, set 1 of 2. 45 seconds. Go!']);
		expect(r.routine).toMatchObject({ endsAt: null, seconds: 45 });
		r.pass(4);
		r.spoken();
		expect(r.routine!.endsAt! - r.now).toBe(45 * S);
		r.pass(42);
		expect(r.did()).toEqual([COUNT]);
		r.spoken();
		r.pass(3);
		expect(r.did()).toEqual(['say Rest for 20 seconds. Then Plank, set 2 of 2.']);
		r.spoken();
		r.pass(20);
		r.spoken();
		r.did();
		expect(r.routine).toMatchObject({ set: { at: 2, of: 2 }, next: null });
		r.spoken();
		r.pass(45);
		r.spoken();
		expect(r.did()).toEqual([COUNT, 'say That was the last one. Well done.']);
		r.spoken();
		expect(r.routine).toBeNull();
	});

	it('uses the last words of the user, right after the last set', () => {
		const r = gym({}, 'example');
		const did: string[] = [];
		while (r.routine) did.push(...say(r, 'next'));
		expect(did.at(-1)).toBe('say Well done. Drink some water.');
		expect(did.filter((d) => d.startsWith('say Rest'))).toHaveLength(7);
	});

	it('pauses and goes on, and tells how long is left', () => {
		const r = gym();
		say(r, 'next');
		r.pass(20);
		expect(say(r, 'How long left?')).toEqual(['say 39 seconds left.']);
		expect(say(r, 'Pause.')).toEqual(['say Paused. Say "go on" to continue.']);
		expect(r.routine).toMatchObject({ paused: true, endsAt: null, left: 38 * S });
		r.pass(600);
		expect(say(r, 'how much longer')).toEqual(['say 38 seconds left.']);
		expect(say(r, 'Go on')).toEqual(['say 38 seconds left.']);
		expect(r.routine!.endsAt! - r.now).toBe(38 * S);
		r.pass(35);
		expect(r.did()).toEqual([COUNT]);
	});

	it('pauses when Sail is muted, and goes on once asked to', () => {
		const r = gym();
		say(r, 'Next.');
		r.pass(20);
		const { left } = (r.apply({ type: 'steer', do: 'pause' }), r.routine!);
		r.apply({ type: 'steer', do: 'resume' });
		r.did();

		r.apply({ type: 'mute' });
		expect(r.routine).toMatchObject({ paused: true, label: 'Rest', left });
		expect(r.state.muted).toBe(true);
		r.pass(600);
		r.apply({ type: 'unmute' });
		r.pass(600);
		expect(r.did()).toEqual([]);
		expect(r.routine).toMatchObject({ paused: true, left });

		say(r, 'Go on.');
		expect(r.routine).toMatchObject({ paused: false, label: 'Rest' });
	});

	it('says again what mute cut off, and stays paused when it was', () => {
		const r = household(config);
		r.apply({ type: 'routine', name: 'workout' });
		const [first] = r.did();
		r.apply({ type: 'mute' });
		expect(r.state.phase.kind).toBe('listening');
		r.apply({ type: 'unmute' });
		r.apply({ type: 'steer', do: 'resume' });
		expect(r.did()).toEqual([first]);
		r.spoken();
		r.apply({ type: 'steer', do: 'pause' });
		r.apply({ type: 'mute' });
		expect(r.routine).toMatchObject({ paused: true });
	});

	it('pauses a set of reps, and says it again after', () => {
		const r = gym();
		say(r, 'hold on');
		expect(say(r, 'okay, go on')).toEqual([
			'say Squats, set 1 of 2. 12 reps. Say "next" when you are done.'
		]);
		expect(say(r, 'how long left')).toEqual([
			'say Squats, set 1 of 2. 12 reps. Say "next" when you are done.'
		]);
		expect(say(r, 'go on')).toEqual(['say Rest for 1 minute. Then Squats, set 2 of 2.']);
	});

	it('skips a set with its rest, a rest, or a whole exercise, and goes back a set', () => {
		const r = gym();
		expect(say(r, 'Skip.')).toEqual(['say Squats, set 2 of 2. 12 reps.']);
		expect(say(r, 'back')).toEqual([
			'say Squats, set 1 of 2. 12 reps. Say "next" when you are done.'
		]);
		say(r, 'done');
		expect(r.routine).toMatchObject({ label: 'Rest' });
		expect(say(r, 'Hey Sail, skip')).toEqual(['say Squats, set 2 of 2. 12 reps.']);
		say(r, 'back');
		expect(say(r, 'skip this exercise')).toEqual(['say Plank, set 1 of 2. 45 seconds. Go!']);
		say(r, 'skip this exercise');
		expect(r.routine).toBeNull();
	});

	it('hears "Hey Sail", a pause, and then the word', () => {
		const r = gym();
		r.say('Hey Sail');
		expect(r.state.phase.kind).toBe('capturing');
		expect(say(r, 'next')).toEqual(['say Rest for 1 minute. Then Squats, set 2 of 2.']);
	});

	it('hears the words while it talks, but not the ones it says itself', () => {
		const r = household(config);
		r.apply({ type: 'routine', name: 'workout' });
		r.did();
		r.say('Skip');
		expect(r.did()).toEqual(['say Squats, set 2 of 2. 12 reps.']);
		r.say('Pause');
		expect(r.routine).toMatchObject({ paused: true });
		r.spoken();
		say(r, 'skip this exercise');
		r.say('back');
		r.apply({ type: 'steer', do: 'stop' });
		r.apply({ type: 'routine', name: 'workout' });
		r.say('Say next when you are done.');
		expect(r.routine).toMatchObject({ step: 1, set: { at: 1 } });
	});

	it('knows the words as the listening models write them, and in Dutch', () => {
		const wake = machineSettings(config, true).wake;
		const said = (text: string) => guideWord(text, wake)?.guide;
		expect(said('Next, next, next, next.')).toBe('next');
		expect(said('I am done.')).toBe('next');
		expect(said('How long less?')).toBe('left');
		expect(said('Wait a moment.')).toBe('pause');
		expect(said('Sla deze oefening over.')).toBe('leave');
		expect(said('Hoe lang nog?')).toBe('left');
	});

	it('leaves all other talk alone', () => {
		for (const talkOver of [null, 'words', 'pastEcho'] as const) {
			const r = gym({ talkOver });
			for (const text of [
				'Are you done with that?',
				'The next one is hard',
				'Wait for me at the door',
				'I want to go back home',
				'Can you skip this song for me?'
			]) {
				expect(say(r, text), text).toEqual([]);
			}
			expect(r.routine).toMatchObject({ waiting: true, set: { at: 1 } });
			say(r, 'next');
			r.apply({ type: 'steer', do: 'next' });
			// Said over the voice of the workout, and to somebody else.
			r.did();
			r.say('That was a hard one, was it not?');
			expect(r.did()).toEqual([]);
		}
	});

	it('answers a question in between, while the time runs on', () => {
		const r = gym();
		say(r, 'done');
		r.say('Hey Sail, how far is the moon?');
		r.pass(10);
		const { phase } = r.state;
		const turnId = phase.kind === 'thinking' ? phase.turn.id : '';
		r.apply({ type: 'replyDone', turnId, text: 'Far away.', sessionId: 's' });
		r.spoken();
		r.did();
		r.pass(8);
		r.pass(38);
		expect(r.did()).toEqual([COUNT]);
	});

	it('takes its words right after an answer too, and not as a follow-up', () => {
		const r = gym();
		r.say('Hey Sail, how far is the moon?');
		r.pass(5);
		const { phase } = r.state;
		const turnId = phase.kind === 'thinking' ? phase.turn.id : '';
		r.apply({ type: 'replyDone', turnId, text: 'Far away.', sessionId: 's' });
		r.spoken();
		expect(say(r, 'Done')).toEqual(['say Rest for 1 minute. Then Squats, set 2 of 2.']);
	});

	it('talks on after a word over its voice that changes nothing', () => {
		const r = household(config, { talkOver: 'words' });
		r.apply({ type: 'routine', name: 'workout' });
		r.apply({ type: 'steer', do: 'next' });
		r.say('go on');
		expect(r.state.phase).toMatchObject({ kind: 'talking', paused: false });
	});

	it('stops', () => {
		for (const text of ['Stop.', 'Stop the workout', 'Hey Sail, stop the workout']) {
			const r = gym();
			say(r, 'done');
			say(r, text);
			expect(r.routine).toBeNull();
			r.pass(100);
			expect(r.did()).toEqual([]);
		}
	});

	it('goes on without a voice', () => {
		const r = household(config, { speak: false });
		r.apply({ type: 'routine', name: 'workout' });
		r.apply({ type: 'steer', do: 'next' });
		r.pass(60);
		r.apply({ type: 'steer', do: 'next' });
		r.pass(60);
		expect(r.routine!.endsAt! - r.now).toBe(45 * S);
		expect(r.did()).toEqual([]);
	});
});

describe('a routine without an exercise', () => {
	it('takes no words without the name, and tells how long is left with it', () => {
		const r = gym({}, 'tea');
		r.pass(30);
		for (const text of ['pause', 'next', 'how long left']) expect(say(r, text)).toEqual([]);
		expect(say(r, 'Hey Sail, how long left?')).toEqual(['say 3 minutes and 26 seconds left.']);
		r.pass(200);
		expect(r.did()).toEqual([]);
	});
});
