import { words } from '../text.ts';
import { DAYS, knows, list, MONTHS, nameIn } from './words.ts';

// "What time is it?" The answer needs a clock, and the provider has none.

export interface TimeAsk {
	what: 'time' | 'date';
	/** Somewhere else, as said. */
	place: string | null;
}

const NUMBERS =
	'one two three four five six seven eight nine ten eleven twelve half quarter noon midnight past';
const NTH =
	'first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth ' +
	'fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth thirtieth twenty';
const TIME = list(
	`time clock hour late oclock local watch gone lost track died dead completely ${NUMBERS} ` +
		'morning afternoon evening night'
);
const DATE = list(
	`date day weekday week month year full todays number ${DAYS.join(' ')} ${MONTHS.join(' ')} ${NTH} form letter ` +
		'write sign dates'
);
const ABOUT_DATE = new RegExp(
	`(?:^| )(?:date|dates|day|weekday|month|year|todays|${DAYS.join('|')}|${MONTHS.filter((m) => m !== 'may').join('|')}|` +
		`${NTH.replaceAll(' ', '|')}|\\d+(?:st|nd|rd|th))(?: |$)`
);
const known = knows(TIME, DATE);

/** What a question about the clock asks, or null when it asks more than that. */
export function timeAsk(text: string): TimeAsk | null {
	const said = words(text);
	const isKnown = (w: string) => known(w) || /^\d+(?:st|nd|rd|th)?$/.test(w);
	const what = ABOUT_DATE.test(said.join(' ')) ? 'date' : 'time';
	// "What week is it" has a number for an answer.
	if (said.includes('week') && !/of the week/.test(said.join(' '))) return null;
	if (said.every(isKnown)) return { what, place: null };
	const place = nameIn(said, isKnown, 3);
	return place?.before === 'in' ? { what, place: place.name } : null;
}

const at = (now: Date, options: Intl.DateTimeFormatOptions, timeZone?: string) =>
	now.toLocaleString('en-GB', { ...options, timeZone });

export const clockTime = (now: Date, timeZone?: string): string =>
	at(now, { hour: '2-digit', minute: '2-digit' }, timeZone);

/** "Wednesday 30 December 2026". */
export const fullDate = (now: Date, timeZone?: string): string =>
	at(now, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }, timeZone).replace(
		',',
		''
	);

export function timeReply(
	{ what }: TimeAsk,
	now: Date,
	elsewhere?: { name: string; timeZone: string }
): string {
	const zone = elsewhere?.timeZone;
	const there = elsewhere ? ` in ${elsewhere.name}` : '';
	if (what === 'date') return `It's ${fullDate(now, zone)}${there}.`;
	const day = at(now, { weekday: 'long' }, zone);
	const other = day === at(now, { weekday: 'long' }) ? '' : `, ${day}`;
	return `It's ${clockTime(now, zone)}${there}${other}.`;
}
