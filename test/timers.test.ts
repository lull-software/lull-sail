import { describe, expect, it } from 'vitest';
import { parseConfig } from '../src/core/config.ts';
import type { MachineSettings } from '../src/core/machine/state.ts';
import { shown } from '../src/core/machine/shown.ts';
import { duration } from '../src/core/timers/countdown.ts';
import { timerOrder } from '../src/core/timers/order.ts';
import { timerPlan } from '../src/core/timers/plan.ts';
import { newTimer, parseTimers } from '../src/core/timers/timers.ts';
import { wakeWords } from '../src/core/wake-name.ts';
import { household } from './household.ts';

const wake = wakeWords(['sail']);
const { config } = parseConfig({
	routines: {
		workout: {
			phrases: ['start my workout'],
			steps: [{ do: 'exercise', name: 'Plank', sets: 2, seconds: 45, rest: 20 }]
		}
	}
});

function kitchen(settings: Partial<MachineSettings> = {}) {
	const r = household(config, settings);
	return {
		...r,
		set: (seconds: number, name: string | null = null) =>
			r.apply({ type: 'setTimer', seconds, name }),
		get timers() {
			return shown(r.state).timers;
		},
		get phase() {
			return r.state.phase.kind;
		},
		get routine() {
			return r.routine;
		}
	};
}

describe('a timer', () => {
	it('rings when its time is up, again until someone says stop', () => {
		const r = kitchen();
		r.set(600);
		expect(r.timers).toMatchObject([{ seconds: 600, ringing: false, left: null }]);
		r.pass(599);
		expect(r.did()).toEqual([]);
		r.pass(1);
		expect(r.did()).toEqual(['time up 600', 'ring']);
		expect(r.timers).toMatchObject([{ ringing: true }]);
		r.pass(6);
		expect(r.did()).toEqual(['ring', 'ring']);
		r.say('Stop.');
		expect(r.timers).toEqual([]);
		r.pass(60);
		expect(r.did()).toEqual([]);
	});

	it('that rings goes with the others on "stop all timers"', () => {
		const r = kitchen();
		r.set(5);
		r.set(600);
		r.pass(5);
		r.say('Stop.');
		expect(r.timers).toMatchObject([{ seconds: 600 }]);
		r.set(5);
		r.pass(5);
		r.say('Cancel all timers.');
		expect(r.timers).toEqual([]);
	});

	it('gives up after a minute', () => {
		const r = kitchen();
		r.set(5);
		r.pass(120);
		expect(r.did().filter((e) => e === 'ring')).toHaveLength(20);
		expect(r.timers).toEqual([]);
	});

	it('is called by its name once the first ring is over', () => {
		const r = kitchen();
		r.set(10, 'pasta');
		r.set(300);
		r.pass(13);
		expect(r.did()).toEqual(['time up 10', 'ring', 'say Time is up. Pasta.']);
		r.spoken();
		r.pass(3);
		expect(r.did()).toEqual(['ring']);
	});

	it('goes on while Sail is muted, and then only rings', () => {
		const r = kitchen();
		r.set(10, 'pasta');
		r.apply({ type: 'mute' });
		r.pass(13);
		expect(r.did()).toEqual(['time up 10', 'ring', 'ring']);
		r.apply({ type: 'cancel' });
		expect(r.timers).toEqual([]);
	});

	it('stands still while it is paused', () => {
		const r = kitchen();
		r.set(100);
		const { id } = r.timers[0]!;
		r.pass(40);
		r.apply({ type: 'steerTimer', do: 'pause', ids: [id] });
		r.pass(500);
		expect(r.timers).toMatchObject([{ left: 60_000, endsAt: null }]);
		r.apply({ type: 'steerTimer', do: 'resume', ids: [id] });
		r.pass(59);
		expect(r.did()).toEqual([]);
		r.pass(1);
		expect(r.did()).toEqual(['time up 100', 'ring']);
	});

	it('leaves the others alone when one ends', () => {
		const r = kitchen();
		r.set(10);
		r.set(20);
		r.set(30);
		r.pass(11);
		r.say('turn off the alarm');
		expect(r.timers.map((t) => t.seconds)).toEqual([20, 30]);
		r.did();
		r.pass(8);
		expect(r.did()).toEqual(['time up 20', 'ring']);
	});

	it('is not heard in what is said when nothing rings', () => {
		const r = kitchen();
		r.set(100);
		r.say('Stop.');
		r.say('Turn off the timer.');
		expect(r.timers).toHaveLength(1);
	});

	it('that rings in a workout takes the stop, and the workout goes on', () => {
		const r = kitchen();
		r.apply({ type: 'routine', name: 'workout' });
		r.spoken();
		r.set(10);
		r.pass(10);
		expect(r.did()).toContain('ring');
		const { endsAt } = r.routine!;
		r.say('Stop.');
		expect(r.timers).toEqual([]);
		expect(r.routine).toMatchObject({ endsAt, label: 'Plank', paused: false });
		r.say('Stop.');
		expect(r.routine).toBeNull();
	});

	it('rings over an answer, and stop ends both', () => {
		const r = kitchen();
		r.set(10);
		r.apply({ type: 'preview', text: 'A long story about tea.' });
		r.pass(10);
		r.say('Stop.');
		expect(r.timers).toEqual([]);
		expect(r.phase).toBe('listening');
	});

	it('takes the stop after "Hey Sail" and a pause', () => {
		const r = kitchen();
		r.set(10);
		r.pass(10);
		r.say('Hey Sail.');
		r.say('Stop.');
		expect(r.timers).toEqual([]);
		expect(r.phase).toBe('listening');
		expect(r.did().some((e) => e.startsWith('ask'))).toBe(false);
	});
});

describe('timers after the computer was off', () => {
	const saved = JSON.stringify([
		{ ...newTimer('a', { seconds: 60, name: 'tea' }, 0), ringing: { times: 3, next: 5 } }
	]);
	const later = (minutes: number) => {
		const r = household(config);
		const [tea] = parseTimers(JSON.parse(saved));
		r.apply({ type: 'setTimer', seconds: 60, name: 'tea' });
		r.state.timers[0] = { ...tea!, until: r.now - minutes * 60_000 };
		r.apply({ type: 'timeout', timer: 'timers' });
		return r;
	};

	it('rings one that has just ended', () => {
		expect(later(5).did()).toEqual(['time up 60', 'ring']);
	});

	it('only tells of one that ended long ago', () => {
		const r = later(30);
		expect(r.did()).toEqual(['time up 60']);
		expect(r.state.timers).toEqual([]);
	});

	it('reads nothing that is no timer', () => {
		expect(parseTimers('x')).toEqual([]);
		expect(parseTimers([null, { id: 'a' }, { id: 'b', name: 5, seconds: 1 }])).toEqual([]);
	});
});

describe('what is said about timers', () => {
	const read = (text: string) => timerOrder(`Hey Sail, ${text}`, wake);

	it.each([
		['Set a timer for twelve minutes.', 720, null],
		['set a 10-minute timer please', 600, null],
		['start a ten minute timer for the pasta', 600, 'pasta'],
		['Can you set an egg timer for 6 minutes?', 360, 'egg'],
		['set a timer called green tea for 3 minutes', 180, 'green tea'],
		['set a timer for an hour and a half', 5400, null],
		['set a timer for two minutes thirty', 150, null],
		['set a timer for one hundred and twenty seconds', 120, null],
		['set a past a timer for 8 minutes', 480, 'pasta'],
		['start counting down from ninety seconds', 90, null],
		['set a timer for one hour and twenty minutes', 4800, null],
		['set a timer for half an hour', 1800, null],
		['set a timer for two and a half minutes', 150, null],
		['Zet een timer van acht minuten.', 480, null],
		['zet een pastatimer van negen minuten', 540, 'pasta'],
		['zet een timer op anderhalf uur', 5400, null],
		['zet een timer van tweeënhalve minuut', 150, null],
		['zet een kookwekker van een kwartier', 900, null]
	])('%s', (text, seconds, name) => {
		expect(read(text)).toMatchObject({ do: 'set', seconds, name });
	});

	it.each([
		['Stop the timer.', 'stop'],
		['Zet de timer uit.', 'stop'],
		['turn the timer off', 'stop'],
		['Pause the timer.', 'pause'],
		['Zet de timer op pauze.', 'pause'],
		['resume my timer', 'resume'],
		// What the listening models write for "Hey Sail, resume the timer".
		['resumed the timer', 'resume'],
		['How much time is left on the timer?', 'left'],
		['Hoe lang duurt de timer nog?', 'left'],
		['How long left?', 'left']
	])('%s', (text, what) => {
		expect(read(text)).toMatchObject({ do: what, which: { name: null } });
	});

	it.each([
		'Stop the music and set a timer for ten minutes.',
		'Set a timer for the length of this song.',
		'set a timer for ten minutes tomorrow',
		'set a timer for ten minutes every day',
		'set a timer for 10 minutes, no, 15 minutes',
		'set a timer for 10 to 15 minutes',
		'set a timer for 2.5 minutes',
		'set two timers for ten minutes',
		'set a sleep timer for 30 minutes',
		"don't set a timer for ten minutes",
		'I set a timer for ten minutes',
		'add five minutes to the timer',
		'give the timer another five minutes',
		'geef de timer nog vijf minuten',
		'set the oven timer for 20 minutes',
		'pause the timer for five minutes',
		'start a timer for me',
		'set an alarm for 7',
		'set a timer for 48 hours',
		'how long is the movie'
	])('leaves "%s" to the provider', (text) => {
		expect(read(text)).toBeNull();
	});
});

describe('what Sail does with it', () => {
	const now = 61_000;
	const oven = newTimer('oven', { seconds: 600, name: null }, 0);
	const pasta = newTimer('pasta', { seconds: 480, name: 'pasta' }, 0);
	const rung = { ...oven, ringing: { times: 1, next: 0 } };
	const plan = (text: string, timers = [oven], silent = false) =>
		timerPlan(timerOrder(text, wake)!, timers, now, { silent });

	it('says the time back, so the user hears a wrong one', () => {
		expect(plan('set a pasta timer for 8 minutes')?.reply).toBe('Pasta, 8 minutes, starting now.');
		expect(plan('zet een timer van een uur')?.reply).toBe('1 uur, vanaf nu.');
		expect(plan('set a timer for a minute', [], true)?.reply).toContain('Sounds are off');
	});

	it('takes the one that is meant', () => {
		const stops = (text: string, timers: (typeof oven)[]) => plan(text, timers)?.change;
		expect(stops('stop the timer', [oven])).toMatchObject({ do: 'stop', ids: ['oven'] });
		expect(stops('stop the pasta timer', [oven, pasta])).toMatchObject({ ids: ['pasta'] });
		expect(stops('stop the 10 minute timer', [oven, pasta])).toMatchObject({ ids: ['oven'] });
		expect(stops('stop the timer', [rung, pasta])).toMatchObject({ ids: ['oven'] });
		expect(stops('cancel all timers', [rung, pasta])).toMatchObject({ ids: ['oven', 'pasta'] });
	});

	it('asks which one when it cannot tell', () => {
		expect(plan('stop the timer', [oven, pasta])).toMatchObject({
			change: null,
			reply:
				'Which one? The timer of 10 minutes, 8 minutes and 59 seconds left. ' +
				'Pasta, 6 minutes and 59 seconds left.'
		});
	});

	it('leaves a timer it does not have to the provider', () => {
		expect(plan('stop the timer', [])).toBeNull();
		expect(plan('stop the oven timer', [pasta])).toBeNull();
		expect(plan('turn off the alarm', [oven])).toBeNull();
		expect(plan('turn off the alarm', [rung])).toMatchObject({ change: { ids: ['oven'] } });
	});
});

it('says a length of time as people do', () => {
	expect([45, 60, 90, 120, 250, 3600, 5400, 3725].map((s) => duration(s))).toEqual([
		'45 seconds',
		'1 minute',
		'90 seconds',
		'2 minutes',
		'4 minutes and 10 seconds',
		'1 hour',
		'1 hour and 30 minutes',
		'1 hour, 2 minutes and 5 seconds'
	]);
});
