import type { Lang } from '../spoken.ts';
import { duration, msLeft } from './countdown.ts';
import type { TimerOrder, Which } from './order.ts';
import { MAX_TIMERS, type Timer, type TimerSteering } from './timers.ts';

// What an order about the timers comes down to, from the ones that are there.

/** What changes the timers. */
export type TimerChange =
	| { type: 'setTimer'; seconds: number; name: string | null }
	| { type: 'steerTimer'; do: TimerSteering; ids: string[] };

export interface TimerPlan {
	change: TimerChange | null;
	reply: string;
	/** For the provider, which was not asked. */
	note: string;
}

const capital = (text: string) => text[0]!.toUpperCase() + text.slice(1);

/** "Pasta", or "10 minutes" for a timer without a name. */
export const timerTitle = (t: Pick<Timer, 'name' | 'seconds'>, lang: Lang = 'en'): string =>
	t.name ? capital(t.name) : duration(t.seconds, lang);

function pick(timers: readonly Timer[], which: Which): Timer[] {
	return timers.filter(
		(t) =>
			(which.name === null || t.name?.toLowerCase() === which.name) &&
			(which.seconds === null || t.seconds === which.seconds) &&
			(!which.alarm || t.ringing)
	);
}

/** Null when it is about a timer Sail does not have. The user may mean another one. */
export function timerPlan(
	order: TimerOrder,
	timers: readonly Timer[],
	now: number,
	{ silent = false } = {}
): TimerPlan | null {
	const { lang } = order;
	const nl = lang === 'nl';
	if (order.do === 'set') {
		const { seconds, name } = order;
		const time = duration(seconds, lang);
		if (timers.length >= MAX_TIMERS) {
			const reply = nl ? `Er lopen al ${MAX_TIMERS} timers.` : `${MAX_TIMERS} timers run already.`;
			return { change: null, reply, note: 'set no timer, because there are too many' };
		}
		const what = name ? `${capital(name)}, ${time}` : time;
		const quiet = nl
			? ' Geluid staat uit, dus je ziet het alleen.'
			: ' Sounds are off, so you will only see it.';
		return {
			change: { type: 'setTimer', seconds, name },
			// Read aloud, so the user hears it when Sail understood another time.
			reply: `${what}, ${nl ? 'vanaf nu' : 'starting now'}.${silent ? quiet : ''}`,
			note: `set a timer for ${duration(seconds)}${name ? ` called "${name}"` : ''}`
		};
	}

	const { which } = order;
	const found = pick(timers, which);
	if (order.do === 'left') {
		if (!found.length) return null;
		return { change: null, reply: leftOf(found, lang, now), note: 'told them how long is left' };
	}
	const fits = found.filter((t) => {
		if (order.do === 'stop') return true;
		return !t.ringing && (t.left === null) === (order.do === 'pause');
	});
	const ringing = fits.filter((t) => t.ringing);
	const mine = which.all || !ringing.length ? fits : ringing;
	if (!mine.length) return null;
	if (mine.length > 1 && !which.all && !ringing.length) {
		return {
			change: null,
			reply: `${nl ? 'Welke?' : 'Which one?'} ${leftOf(mine, lang, now)}`,
			note: 'asked which timer they mean'
		};
	}
	const many = mine.length > 1;
	const done = {
		stop: nl ? 'gestopt' : 'stopped',
		pause: nl ? 'op pauze' : 'paused',
		resume: nl ? (many ? 'lopen weer' : 'loopt weer') : 'running again'
	}[order.do];
	return {
		change: { type: 'steerTimer', do: order.do, ids: mine.map((t) => t.id) },
		reply: `✓ ${many ? 'Timers' : 'Timer'} ${done}.`,
		note: `${{ stop: 'stopped', pause: 'paused', resume: 'resumed' }[order.do]} ${many ? 'their timers' : `the timer "${timerTitle(mine[0]!)}"`}`
	};
}

function leftOf(timers: readonly Timer[], lang: Lang, now: number): string {
	const nl = lang === 'nl';
	const all = timers.map((t) => {
		const paused = t.left === null ? '' : nl ? ', op pauze' : ', paused';
		const time = duration(Math.ceil(msLeft(t, now) / 1000), lang);
		const left = t.ringing ? (nl ? 'klaar' : 'done') : nl ? `nog ${time}` : `${time} left`;
		const unnamed = `${nl ? 'De timer van' : 'The timer of'} ${duration(t.seconds, lang)}`;
		return { title: t.name ? timerTitle(t) : unnamed, left: left + paused };
	});
	if (all.length === 1) return `${capital(all[0]!.left)}.`;
	return all.map(({ title, left }) => `${title}, ${left}.`).join(' ');
}
