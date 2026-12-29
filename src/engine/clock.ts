// Time for the daemon. With the microphone it is the wall clock. A fast file replay uses an
// audio clock instead: time moves with the samples, so a 30 s recording takes 30 s of
// assistant time however fast it is read, and the timers behave as they would live.

export interface Clock {
	now(): number;
	/** Sets or replaces the named timer. */
	set(name: string, at: number, fire: () => void): void;
	clear(name: string): void;
	/** Audio clock: moves time on and fires the timers that came due. */
	advance?(ms: number): void;
	/** Audio clock: jumps to the next timer and fires it. False when none is set. */
	skip?(): boolean;
}

/** While the computer sleeps a timeout stands still, so a long one looks at the time in between. */
const LOOK_MS = 15_000;

export function wallClock(): Clock {
	const timers = new Map<string, NodeJS.Timeout>();
	const clear = (name: string) => {
		clearTimeout(timers.get(name));
		timers.delete(name);
	};
	const set: Clock['set'] = (name, at, fire) => {
		clear(name);
		const wait = Math.max(0, at - Date.now());
		const look = () => {
			timers.delete(name);
			if (wait > LOOK_MS) set(name, at, fire);
			else fire();
		};
		timers.set(name, setTimeout(look, Math.min(wait, LOOK_MS)));
	};
	return { now: () => Date.now(), set, clear };
}

export function audioClock(start = Date.now()): Clock {
	let now = start;
	const timers = new Map<string, { at: number; fire: () => void }>();
	const fireDue = () => {
		for (;;) {
			let next: [string, { at: number; fire: () => void }] | null = null;
			for (const entry of timers) if (!next || entry[1].at < next[1].at) next = entry;
			if (!next || next[1].at > now) return;
			timers.delete(next[0]);
			next[1].fire();
		}
	};
	return {
		now: () => now,
		set(name, at, fire) {
			timers.set(name, { at, fire });
		},
		clear(name) {
			timers.delete(name);
		},
		advance(ms) {
			now += ms;
			fireDue();
		},
		skip() {
			let at = Infinity;
			for (const t of timers.values()) at = Math.min(at, t.at);
			if (at === Infinity) return false;
			now = Math.max(now, at);
			fireDue();
			return true;
		}
	};
}
