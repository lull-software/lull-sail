import type { RunningTimer } from '../../../../src/core/protocol.ts';

// The time of a timer or of a step, as it runs down on screen.

/** The time now, five times a second while something `runs`. */
export function ticking(runs: () => boolean) {
	let now = $state(Date.now());
	$effect(() => {
		if (!runs()) return;
		now = Date.now();
		const tick = setInterval(() => (now = Date.now()), 200);
		return () => clearInterval(tick);
	});
	return {
		get now() {
			return now;
		}
	};
}

type Timed = Pick<RunningTimer, 'endsAt' | 'left'> & { seconds: number | null };

/** The ms that are left. The whole of it before it starts, and null when there is no time at all. */
export function leftOf({ endsAt, left, seconds }: Timed, now: number): number | null {
	if (!seconds) return null;
	const total = seconds * 1000;
	return endsAt === null ? (left ?? total) : Math.max(0, Math.min(endsAt - now, total));
}
