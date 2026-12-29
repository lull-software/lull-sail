import type { Lang } from '../spoken.ts';

// Time that runs out. The user's timers count on it, and so does a wait, a rest or an exercise in
// one of their commands.

export interface Countdown {
	/** When it is up, in ms since 1970. */
	until: number;
	/** How many ms are left while it is held. Null while it runs. */
	left: number | null;
}

export const countdown = (ms: number, now: number): Countdown => ({ until: now + ms, left: null });

export const msLeft = ({ until, left }: Countdown, now: number): number =>
	Math.max(0, left ?? until - now);

export const held = (c: Countdown, now: number): Countdown => ({ ...c, left: msLeft(c, now) });

export const released = (c: Countdown, now: number): Countdown =>
	c.left === null ? c : countdown(c.left, now);

const UNITS = {
	en: { hour: ['hour', 'hours'], minute: ['minute', 'minutes'], second: ['second', 'seconds'] },
	nl: { hour: ['uur', 'uur'], minute: ['minuut', 'minuten'], second: ['seconde', 'seconden'] }
} as const;

/** "1 hour and 30 minutes", as people say it. */
export function duration(seconds: number, lang: Lang = 'en'): string {
	const many = (n: number, unit: keyof (typeof UNITS)['en']) =>
		`${n} ${UNITS[lang][unit][n === 1 ? 0 : 1]}`;
	if (seconds < 60 || (seconds < 120 && seconds % 60)) return many(seconds, 'second');
	const parts = [
		[Math.floor(seconds / 3600), 'hour'],
		[Math.floor(seconds / 60) % 60, 'minute'],
		[seconds % 60, 'second']
	] as const;
	const said = parts.filter(([n]) => n > 0).map(([n, unit]) => many(n, unit));
	const last = said.pop()!;
	return said.length ? `${said.join(', ')} ${lang === 'nl' ? 'en' : 'and'} ${last}` : last;
}
