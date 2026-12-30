import type { Status } from '../protocol.ts';
import { isHush } from '../phrases.ts';
import { timerOrder } from '../timers/order.ts';
import { timerTitle } from '../timers/plan.ts';
import { MAX_TIMERS, newTimer, nextAlarm, ringDue, steerTimers } from '../timers/timers.ts';
import type { WakeWords } from '../wake-name.ts';
import { cancel, drop } from './cancel.ts';
import { same, type Ctx, type Effect, type Event, type State, type Step } from './state.ts';
import { talk } from './talk.ts';

// The user's timers in the machine. They go on whatever else Sail does, also while it is muted.

type Of<T extends Event['type']> = Extract<Event, { type: T }>;

export function setTimer(state: State, { seconds, name }: Of<'setTimer'>, ctx: Ctx): Step {
	if (state.timers.length >= MAX_TIMERS) return same(state);
	const timer = newTimer(ctx.newId(), { seconds, name }, ctx.now);
	return same({ ...state, timers: [...state.timers, timer] });
}

export const steerTimer = (state: State, event: Of<'steerTimer'>, ctx: Ctx): Step =>
	same({ ...state, timers: steerTimers(state.timers, event.ids, event.do, ctx.now) });

/** Brings the one alarm in line with the timers. */
export function alarm({ timers }: State): Effect {
	const at = nextAlarm(timers);
	return at === null
		? { type: 'clearTimer', timer: 'timers' }
		: { type: 'timer', timer: 'timers', at };
}

export function ring(state: State, ctx: Ctx): Step {
	const { timers, up, again, missed } = ringDue(state.timers, ctx.now);
	const told = [...up, ...missed].map((timer): Effect => ({ type: 'timeUp', timer }));
	const next: State = { ...state, timers };
	// With a name there may be more than one, so Sail says which in place of the second ring.
	const named = again.filter((t) => t.name && t.ringing!.times === 2);
	const free = state.phase.kind === 'listening' && state.settings.speak && !state.muted;
	if (named.length && free) {
		const said = talk(next, `Time is up. ${named.map((t) => timerTitle(t)).join('. ')}.`, ctx);
		return { state: said.state, effects: [...told, ...said.effects] };
	}
	const sound: Effect[] = up.length || again.length ? [{ type: 'sound', sound: 'ring' }] : [];
	return { state: next, effects: [...told, ...sound] };
}

export const rings = ({ timers }: State): boolean => timers.some((t) => t.ringing);

/** What "stop", "stop the timer" or "stop all timers" ends while one rings. */
export function stopsRing(text: string, wake: WakeWords): 'ringing' | 'all' | null {
	const order = timerOrder(text, wake);
	if (order?.do === 'stop' && order.which.all) return 'all';
	const plain = order?.do === 'stop' && !order.which.name && !order.which.seconds;
	return plain || isHush(text, wake) ? 'ringing' : null;
}

/** "Stop" while a timer rings, also without the name. Null when it is about something else. */
export function hushRing(state: State, text: string, ctx: Ctx): Step | null {
	const { phase, settings } = state;
	if (!rings(state) || (phase.kind === 'capturing' && phase.draft.hasContent)) return null;
	const stops = stopsRing(text, settings.wake);
	if (!stops) return null;
	const quiet = stops === 'all' ? { ...state, timers: [] } : stopRing(state);
	// "Hey Sail" was a request that had yet to come. A question is no answer to "stop".
	const opened = phase.kind === 'capturing' ? drop(quiet, ctx) : same(quiet);
	return phase.kind === 'talking' ? cancel(quiet, ctx) : opened;
}

export const stopRing = (state: State): State => ({
	...state,
	timers: state.timers.filter((t) => !t.ringing)
});

/** What clients see of them, the one that is up first at the top. */
export function shownTimers({ timers }: Pick<State, 'timers'>): Status['timers'] {
	return timers
		.map(({ id, name, seconds, until, left, ringing }) => ({
			...{ id, name, seconds, left },
			endsAt: left === null ? until : null,
			ringing: ringing !== null
		}))
		.sort((a, b) => (a.endsAt ?? Infinity) - (b.endsAt ?? Infinity));
}
