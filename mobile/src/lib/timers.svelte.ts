import { Capacitor } from '@capacitor/core';
import { shownTimers } from '../../../src/core/machine/timers.ts';
import { timerOrder } from '../../../src/core/timers/order.ts';
import { timerPlan, timerTitle, type TimerPlan } from '../../../src/core/timers/plan.ts';
import {
	MAX_TIMERS,
	newTimer,
	nextAlarm,
	parseTimers,
	ringDue,
	steerTimers,
	type Timer,
	type TimerSteering
} from '../../../src/core/timers/timers.ts';
import type { WakeWords } from '../../../src/core/wake-name.ts';
import ring from '../ring.wav';
import { SailTimers, type Permission } from './native.ts';

// The timers of this phone. They need no PC, and a notification rings when the app is away.

const SAVED = 'timers';
const ANDROID = Capacitor.getPlatform() === 'android';

export class Timers {
	#timers = $state.raw<Timer[]>([]);
	shown = $derived(shownTimers({ timers: this.#timers }));
	/** Whether Sail may notify, which it needs to ring while the app is away. */
	notify = $state<Permission>('prompt');

	#alarm: ReturnType<typeof setTimeout> | undefined;
	#sound = Object.assign(new Audio(), { preload: 'none', src: ring });
	/** The user heard it, so it goes on without a sound. */
	#hushed = false;

	/** The timers from before the app was closed. */
	async start() {
		try {
			this.#timers = parseTimers(JSON.parse(localStorage.getItem(SAVED) ?? '[]'));
		} catch {
			// Nothing that can be read is no timer.
		}
		await this.back();
	}

	/** The app is on screen again. What ended in the meantime has rung, if the phone allowed it. */
	async back() {
		this.notify = (await SailTimers.allowed()).state;
		const rung = this.notify === 'granted';
		this.#ringDue(rung);
		if (rung) this.hush();
		void this.#plan();
	}

	/** What a sentence asks of these timers. Null when it is about something else. */
	order(text: string, wake: WakeWords): TimerPlan | null {
		const order = timerOrder(text, wake);
		const plan = order && timerPlan(order, this.#timers, Date.now());
		if (plan?.change?.type === 'setTimer') this.set(plan.change.seconds, plan.change.name);
		if (plan?.change?.type === 'steerTimer') this.steer(plan.change.ids, plan.change.do);
		return plan;
	}

	set(seconds: number, name: string | null) {
		if (this.#timers.length >= MAX_TIMERS) return;
		// Android takes only a number, and does not ring again for a notification it still shows.
		const id = Math.max(
			Math.floor(Date.now() / 1000),
			...this.#timers.map((t) => Number(t.id) + 1)
		);
		this.#keep([...this.#timers, newTimer(String(id), { seconds, name }, Date.now())]);
		void this.#plan(true);
	}

	steer(ids: readonly string[], how: TimerSteering) {
		if (how === 'stop') this.hush();
		this.#keep(steerTimers(this.#timers, ids, how, Date.now()));
		void this.#plan();
	}

	/** Ends the sound. What rings stays on screen until it is stopped. */
	hush() {
		this.#hushed = true;
		this.#sound.pause();
		const ids = this.#timers.filter((t) => t.ringing).map((t) => Number(t.id));
		if (ids.length) void SailTimers.hush({ ids });
	}

	#keep(timers: Timer[]) {
		this.#timers = timers;
		localStorage.setItem(SAVED, JSON.stringify(timers));
		clearTimeout(this.#alarm);
		const at = nextAlarm(timers);
		if (at === null) return;
		this.#alarm = setTimeout(() => !document.hidden && this.#ringDue(false), at - Date.now());
	}

	#ringDue(rung: boolean) {
		const { timers, up, again } = ringDue(this.#timers, Date.now());
		this.#keep(timers);
		if (up.length) this.#hushed = rung;
		// On Android the notification also rings over the app itself.
		if (this.#hushed || (ANDROID && this.notify === 'granted') || !(up.length || again.length))
			return;
		this.#sound.currentTime = 0;
		void this.#sound.play().catch(() => {});
	}

	/** Has the phone ring at the right times, also when the app is closed by then. */
	async #plan(ask = false) {
		if (ask) this.notify = (await SailTimers.ask()).state;
		const timers = this.#timers
			.filter((t) => t.left === null && !t.ringing)
			.map((t) => ({ id: Number(t.id), title: timerTitle(t), at: t.until }));
		await SailTimers.plan({ timers });
	}
}
