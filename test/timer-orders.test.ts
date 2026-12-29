import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONFIG, machineSettings } from '../src/core/config.ts';
import { step } from '../src/core/machine/machine.ts';
import { shown } from '../src/core/machine/shown.ts';
import { initialState, type Event } from '../src/core/machine/state.ts';
import type { Status } from '../src/core/protocol.ts';
import { timerHeard } from '../src/core/timers/heard.ts';
import { wakeWords } from '../src/core/wake-name.ts';
import { timerOrder } from '../src/core/timers/order.ts';
import { timerPlan } from '../src/core/timers/plan.ts';
import { newTimer } from '../src/core/timers/timers.ts';
import { allowedTools, runsUnasked, sourceOf, unaskedTools } from '../src/core/tools.ts';
import { wallClock } from '../src/engine/clock.ts';
import { createOrders } from '../src/engine/orders.ts';
import { readTimers, saveTimers } from '../src/engine/timer-file.ts';
import { timerTools } from '../src/engine/timer-tools.ts';

/** Sail, as the daemon wires it, with what it hands to the provider. */
function sail() {
	let state = initialState(machineSettings(DEFAULT_CONFIG, false), false);
	let n = 0;
	const asked: string[] = [];
	const replies: string[] = [];
	const work: Promise<void>[] = [];
	const apply = (event: Event) => {
		const next = step(state, event, { now: 0, newId: () => `id${++n}` });
		state = next.state;
		for (const e of next.effects) {
			if (e.type === 'finished') {
				orders.ended(e.turn);
				replies.push(e.turn.reply!);
			}
			if (e.type !== 'run') continue;
			const { turn } = e;
			work.push(
				orders.carryOut(turn).then(({ done }) => {
					if (done) return;
					asked.push(turn.heard);
					apply({ type: 'replyDone', turnId: turn.id, text: 'Done.', sessionId: null });
				})
			);
		}
	};
	const orders = createOrders({
		tools: () => ({ ...DEFAULT_CONFIG.tools, music: false, desktop: false }),
		orderIn: () => null,
		called: () => false,
		isOne: () => false,
		lookUp: async () => null,
		timerIn(text) {
			const order = timerOrder(text, state.settings.wake);
			return order && timerPlan(order, state.timers, 0);
		},
		worksOn: (id) => state.phase.kind === 'thinking' && state.phase.turn.id === id,
		apply
	});
	return {
		asked,
		replies,
		untold: () => orders.untold(state.conversations.ask?.id ?? '').map((d) => d.note),
		timers: () => shown(state).timers,
		async type(text: string) {
			apply({ type: 'typed', text, route: 'ask' });
			const taken = state.phase.kind === 'thinking';
			await Promise.all(work);
			return taken;
		}
	};
}

describe('an order about a timer', () => {
	it('is carried out without the provider, which hears of it with the next request', async () => {
		const s = sail();
		await s.type('set a pasta timer for 8 minutes');
		expect(s.timers()).toMatchObject([{ name: 'pasta', seconds: 480, endsAt: 480_000 }]);
		await s.type('pause the timer');
		expect(s.timers()).toMatchObject([{ endsAt: null, left: 480_000 }]);
		expect(s.replies).toEqual(['Pasta, 8 minutes, starting now.', 'Timer paused.']);
		expect(s.asked).toEqual([]);
		expect(s.untold()).toEqual([
			'set a timer for 8 minutes called "pasta"',
			'paused the timer "Pasta"'
		]);
	});

	it('is a request before it is done, so that whoever typed it can follow it', async () => {
		expect(await sail().type('set a timer for 8 minutes')).toBe(true);
	});

	it('goes to the provider when there is more to it, or no such timer', async () => {
		const s = sail();
		await s.type('stop the music and set a timer for ten minutes');
		await s.type('stop the timer');
		expect(s.asked).toEqual(['stop the music and set a timer for ten minutes', 'stop the timer']);
	});
});

describe('the timers for Claude', () => {
	const name = (tool: string) => `mcp__lull__${tool}`;
	const { tools } = DEFAULT_CONFIG;

	it('never ask, and bring in nothing from outside', () => {
		const unasked = unaskedTools(tools);
		expect(allowedTools(tools)).toContain(name('list_timers'));
		// Not before the user is done talking, or a sentence that goes on would set two.
		expect(allowedTools(tools)).not.toContain(name('set_timer'));
		expect(runsUnasked(name('set_timer'), ['WebFetch'], unasked)).toBe(true);
		expect(runsUnasked(name('change_timer'), ['WebFetch'], unasked)).toBe(true);
		expect(sourceOf(name('list_timers'))).toBeNull();
	});

	it('answer with all timers', async () => {
		const status = {
			timers: [
				{ id: 'a', name: 'pasta', seconds: 480, endsAt: null, left: 61_000, ringing: false },
				{ id: 'b', name: null, seconds: 60, endsAt: 0, left: null, ringing: true }
			]
		} as unknown as Status;
		const set = vi.fn(async () => status);
		const [, setTimer] = timerTools({ status: set, set, steer: set });
		expect(await setTimer!.call({ seconds: 480, name: 'pasta' })).toBe(
			'a: Pasta, set to 8 minutes, paused with 61 seconds left\nb: 1 minute, set to 1 minute, rings now'
		);
		expect(set).toHaveBeenCalledWith({ seconds: 480, name: 'pasta' });
	});
});

describe('timers on this computer', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lull-timers-'));
	beforeEach(() => void vi.useFakeTimers({ now: 0 }));
	afterEach(() => {
		vi.useRealTimers();
		fs.rmSync(dir, { recursive: true, force: true });
	});

	it('are there again after a restart', () => {
		const file = path.join(dir, 'state', 'timers.json');
		const timers = [newTimer('a', { seconds: 60, name: 'tea' }, 0)];
		saveTimers(file, timers);
		expect(readTimers(file)).toEqual(timers);
		expect(fs.statSync(file).mode & 0o777).toBe(0o600);
		saveTimers(file, []);
		expect(fs.existsSync(file)).toBe(false);
		expect(readTimers(file)).toEqual([]);
	});

	it('ring soon after the computer slept through the end', () => {
		const ring = vi.fn();
		wallClock().set('timers', 600_000, ring);
		vi.advanceTimersByTime(20_000);
		// Asleep: the time goes on and the timeouts do not.
		vi.setSystemTime(900_000);
		expect(ring).not.toHaveBeenCalled();
		vi.advanceTimersByTime(15_000);
		expect(ring).toHaveBeenCalledOnce();
	});
});

describe('a timer the model hears', () => {
	const heard = (text: string) => {
		const order = timerHeard(text, wakeWords(['sail']));
		return order?.do === 'set' ? [order.seconds, order.name] : null;
	};

	it.each([
		['Noodles just went in, shout in eight minutes', 480, 'noodles'],
		["Tea's in, four minutes", 240, 'tea'],
		['remind me in twenty minutes to take out the trash', 1200, 'trash'],
		['Hey Sail, give me a nudge in half an hour', 1800, null],
		['two minutes for the hair mask, then tell me', 120, 'hair mask']
	])('reads "%s"', (text, seconds, name) => expect(heard(text)).toEqual([seconds, name]));

	it.each([
		'set a timer for nine minutes, actually make that seven',
		'give me three more minutes, then beep',
		'go back thirty seconds',
		"i'm lying down, get me up in an hour",
		'remind me in ten minutes to turn it off',
		'remind me in ten minutes to email the landlord about the rent',
		'ping me if she calls in ten minutes'
	])('leaves "%s" to the provider', (text) => expect(heard(text)).toBeNull());
});
