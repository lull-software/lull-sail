import { countdown, held, released, type Countdown } from './countdown.ts';

// The user's timers. Several run at once, and each rings until it is stopped or for a minute.

export interface Timer extends Countdown {
	id: string;
	/** What it is for, such as "pasta". */
	name: string | null;
	/** What it was set to. */
	seconds: number;
	/** Its time is up: how often it rang, and when it rings again. */
	ringing: { times: number; next: number } | null;
}

export type TimerSteering = 'pause' | 'resume' | 'stop';
export const TIMER_STEERING: readonly TimerSteering[] = ['pause', 'resume', 'stop'];

export const MAX_TIMERS = 20;
export const MAX_TIMER_SECONDS = 24 * 3600;
export const MAX_TIMER_NAME = 40;
const RING_EVERY_MS = 3_000;
const RINGS = 20;
/** The computer slept through the end. After this long, nobody waits for the ring any more. */
const TOO_LATE_MS = 10 * 60_000;

export const newTimer = (
	id: string,
	{ seconds, name }: { seconds: number; name: string | null },
	now: number
): Timer => ({ id, name, seconds, ringing: null, ...countdown(seconds * 1000, now) });

export const isTimerTime = (seconds: unknown): seconds is number =>
	Number.isInteger(seconds) && (seconds as number) >= 1 && (seconds as number) <= MAX_TIMER_SECONDS;

/** Pausing leaves a timer that rings alone: only stopping ends it. */
export function steerTimers(
	timers: readonly Timer[],
	ids: readonly string[],
	how: TimerSteering,
	now: number
): Timer[] {
	const mine = (t: Timer) => ids.includes(t.id);
	if (how === 'stop') return timers.filter((t) => !mine(t));
	const change = how === 'pause' ? held : released;
	return timers.map((t) => (mine(t) && !t.ringing ? { ...t, ...change(t, now) } : t));
}

/** When a timer has something to do next. Null while it is paused. */
const nextOf = (t: Timer): number | null =>
	t.ringing ? t.ringing.next : t.left === null ? t.until : null;

export function nextAlarm(timers: readonly Timer[]): number | null {
	const all = timers.map(nextOf).filter((at) => at !== null);
	return all.length ? Math.min(...all) : null;
}

/** Rings every timer that is due: `up` for the first time, `again` once more. */
export function ringDue(
	timers: readonly Timer[],
	now: number
): { timers: Timer[]; up: Timer[]; again: Timer[]; missed: Timer[] } {
	const due = timers.filter((t) => (nextOf(t) ?? Infinity) <= now);
	const missed = due.filter((t) => !t.ringing && now - t.until > TOO_LATE_MS);
	const over = (t: Timer) => missed.includes(t) || (due.includes(t) && t.ringing?.times === RINGS);
	const next = timers
		.filter((t) => !over(t))
		.map((t) => {
			if (!due.includes(t)) return t;
			return { ...t, ringing: { times: (t.ringing?.times ?? 0) + 1, next: now + RING_EVERY_MS } };
		});
	const rung = next.filter((t) => due.some((d) => d.id === t.id));
	return {
		timers: next,
		up: rung.filter((t) => t.ringing!.times === 1),
		again: rung.filter((t) => t.ringing!.times > 1),
		missed
	};
}

/** Timers from a file, without what is not one. */
export function parseTimers(value: unknown): Timer[] {
	if (!Array.isArray(value)) return [];
	return (value as (Partial<Timer> | null)[])
		.filter(
			(t): t is Timer =>
				typeof t?.id === 'string' &&
				(t.name === null || typeof t.name === 'string') &&
				isTimerTime(t.seconds) &&
				Number.isFinite(t.until) &&
				(t.left === null || Number.isFinite(t.left))
		)
		.slice(0, MAX_TIMERS)
		.map(({ id, name, seconds, until, left }) => ({
			...{ id, name, seconds, until, left },
			ringing: null
		}));
}
