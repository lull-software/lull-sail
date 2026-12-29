import { SPOKEN_NUMBERS } from '../orders/percent.ts';
import { words } from '../text.ts';
import { DAYS, hourOf, knows, list, nameIn } from './words.ts';

// "Do I need a coat tomorrow?" in words, and the answer from a forecast by the hour. The answer is
// the same short forecast for every such question, so nothing hangs on "will it rain" or "will it
// stay dry".

const PARTS = {
	morning: [6, 12],
	afternoon: [12, 18],
	evening: [18, 24],
	night: [21, 30]
} as const;
type Part = keyof typeof PARTS;

export interface WeatherAsk {
	/** Days from today, or a day of the week from 0 for Sunday, or the coming weekend. */
	when: 'now' | 'today' | 'tonight' | 'tomorrow' | 'weekend' | number;
	part: Part | null;
	/** Another town than the user's, as said. */
	place: string | null;
}

/** One hour, in the time of the place itself. */
export interface Hour {
	/** 2026-12-30T14:00 */
	time: string;
	temperature: number;
	/** Of rain or snow, in percent. */
	chance: number;
	/** In mm. */
	rain: number;
	/** WMO's weather code. */
	code: number;
	/** In km/h. */
	wind: number;
}

export interface Forecast {
	now: { time: string; temperature: number; feels: number; code: number; wind: number };
	hours: Hour[];
}

const WEATHER = list(`
	weather forecast rain raining rainy rains rained snow snowing snowy snows sun sunny sunshine cloud clouds
	cloudy overcast wind windy breezy storm storms stormy thunder thunderstorm hail fog foggy mist ice icy
	freeze freezing frost cold warm hot heat cool chilly mild temperature temperatures temp degrees celsius
	dry wet damp soaked drenched umbrella umbrellas coat jacket raincoat gloves scarf hat shorts sunscreen
	sunglasses boots sweater jumper hoodie layers wear wearing dress bring take grab outside outdoors out stop stopped
	nice good bad great awful lovely decent fine ok pleasant bike biking cycle cycling walk walking hike hiking
	run running jog beach barbecue bbq picnic terrace laundry washing hang garden camping trip office work
	conditions report update chance chances likely expect expecting expected stay stays staying hold come coming
	pour pouring drizzle shower showers get gets getting turn turning wise enough idea plan plans planning
	stupid safe fall today tonight tomorrow weekend the over during through morning afternoon evening night
	type kind sort heavy light warmly skies sky clear window windows need needed bother day tonights tomorrows
	todays todays weekends
`);
const known = knows(WEATHER, list(DAYS.flatMap((d) => [d, `${d}s`]).join(' ')));

/** "In two hours" and "at five o'clock" name no town. */
const NO_TOWN = new RegExp(
	`\\d|(?:^| )(?:${[...SPOKEN_NUMBERS.keys()].join('|')}|half|hours?|minutes?|oclock|days?|weeks?|months?|years?|summer|winter|spring|autumn)(?: |$)`
);

/** When and where a question about the weather means, or null when it asks something else. */
export function weatherAsk(text: string): WeatherAsk | null {
	const said = words(text);
	let place: string | null = null;
	if (!said.every(known)) {
		const name = nameIn(said, known, 3);
		if (!name || !/^(?:in|for|at)$/.test(name.before) || NO_TOWN.test(name.name)) return null;
		place = name.name;
	}
	const has = (word: string) => said.includes(word) || said.includes(`${word}s`);
	const days = DAYS.flatMap((d, i) => (has(d) ? [i] : []));
	const others = (['tonight', 'tomorrow', 'weekend'] as const).filter(has);
	const named = [...days, ...others];
	if (named.length + (has('today') ? 1 : 0) > 1) return null;
	const parts = (Object.keys(PARTS) as Part[]).filter((p) => said.includes(p));
	if (parts.length > 1) return null;
	const part = parts[0] ?? null;
	const when = named[0] ?? (has('today') || part ? 'today' : 'now');
	if (when === 'weekend' && part) return null;
	return { when, part, place };
}

const dateOf = (time: string) => time.slice(0, 10);
const hourIn = (time: string) => Number(time.slice(11, 13));

export function addDays(date: string, days: number): string {
	const d = new Date(`${date}T00:00Z`);
	d.setUTCDate(d.getUTCDate() + days);
	return d.toISOString().slice(0, 10);
}
const weekday = (date: string) => new Date(`${date}T00:00Z`).getUTCDay();
const capital = (text: string) => text[0]!.toUpperCase() + text.slice(1);

/** From an hour up to another one, counted from midnight of the day. Over 24 is the next day. */
function between({ hours, now }: Forecast, date: string, from: number, to: number): Hour[] {
	const today = dateOf(now.time);
	return hours.filter((h) => {
		const days = (Date.parse(dateOf(h.time)) - Date.parse(date)) / 86_400_000;
		const hour = days * 24 + hourIn(h.time);
		const past =
			dateOf(h.time) < today || (dateOf(h.time) === today && hourIn(h.time) < hourIn(now.time));
		return hour >= from && hour < to && !past;
	});
}

function sky(codes: number[]): string {
	const most = codes.reduce((sum, c) => sum + Math.min(c, 3), 0) / codes.length;
	return most < 1 ? 'mostly clear' : most < 2.2 ? 'partly cloudy' : 'mostly cloudy';
}

/** What falls from the sky at one moment, for "it is raining now". */
function falling(code: number): string | null {
	if (code >= 95) return 'a thunderstorm';
	if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
	if (code >= 51 && code <= 57) return 'drizzle';
	if (code >= 61) return code === 61 || code === 80 ? 'light rain' : 'rain';
	if (code === 45 || code === 48) return 'fog';
	return null;
}

function rainIn(hours: Hour[]): string {
	const wettest = hours.reduce((a, b) =>
		b.chance > a.chance || (b.chance === a.chance && b.rain > a.rain) ? b : a
	);
	const { chance } = wettest;
	const total = Math.round(hours.reduce((sum, h) => sum + h.rain, 0));
	const snow = hours.some((h) => falling(h.code) === 'snow');
	const what = snow ? 'snow' : 'rain';
	if (chance < 20) return 'It stays dry.';
	const around = `around ${hourOf(hourIn(wettest.time))}`;
	if (chance < 50) return `There is a small chance of ${what}, ${chance}%, ${around}.`;
	const wet = hours.filter((h) => h.chance >= 50).length;
	const when = hours.length >= 4 && wet >= hours.length * 0.6 ? 'for most of it' : around;
	const much =
		total >= 1 ? `, about ${total} ${total === 1 ? 'millimetre' : 'millimetres'} in all` : '';
	const thunder = hours.some((h) => h.code >= 95) ? ' There may be thunder.' : '';
	return `${capital(what)} is likely ${when}, ${chance}%${much}.${thunder}`;
}

function summary(hours: Hour[]): string {
	const temperatures = hours.map((h) => Math.round(h.temperature));
	const [low, high] = [Math.min(...temperatures), Math.max(...temperatures)];
	const wind = Math.round(Math.max(...hours.map((h) => h.wind)));
	const range = low === high ? `${low}` : `${low} to ${high}`;
	return (
		`${range} degrees and ${sky(hours.map((h) => h.code))}. ${rainIn(hours)}` +
		(wind >= 40 ? ` Wind up to ${wind} kilometres an hour.` : '')
	);
}

/** Null when the forecast does not reach that far. */
export function weatherReply(ask: WeatherAsk, forecast: Forecast, town: string): string | null {
	const { now } = forecast;
	const today = dateOf(now.time);
	const { when, part } = ask;
	const say = (label: string, date: string, from: number, to: number) => {
		const hours = between(forecast, date, from, to);
		return hours.length ? `${label}: ${summary(hours)}` : null;
	};
	if (when === 'now') {
		const [temperature, feels] = [Math.round(now.temperature), Math.round(now.feels)];
		const falls = falling(now.code);
		const like = Math.abs(temperature - feels) >= 3 ? `, and it feels like ${feels}` : '';
		// Late in the evening the rest of the day is too short to say anything about.
		const late = hourIn(now.time) >= 20;
		const rest = between(forecast, today, hourIn(now.time) + 1, late ? 30 : 24);
		return (
			`It's ${temperature} degrees in ${town}${like}, with ${falls ?? `${sky([now.code]).replace('mostly ', 'a ').replace('partly cloudy', 'some clouds').replace('a clear', 'a clear sky').replace('a cloudy', 'a cloudy sky')}`}.` +
			(rest.length ? ` ${late ? 'Tonight' : 'The rest of the day'}: ${summary(rest)}` : '')
		);
	}
	if (when === 'tonight')
		return say(
			`Tonight in ${town}`,
			today,
			hourIn(now.time) < 5 ? 0 : 18,
			hourIn(now.time) < 5 ? 6 : 30
		);
	const daytime = [7, 23] as const;
	const [from, to] = part ? PARTS[part] : daytime;
	const partly = part ? ` ${part}` : '';
	if (when === 'today') {
		const label = part === 'night' ? 'Tonight' : part ? `This ${part}` : 'Today';
		return say(`${label} in ${town}`, today, from, part ? to : 24);
	}
	if (when === 'tomorrow') return say(`Tomorrow${partly} in ${town}`, addDays(today, 1), from, to);
	const next = (day: number) => addDays(today, (day - weekday(today) + 7) % 7);
	if (when === 'weekend') {
		const sunday = say('Sunday', next(0), ...daytime);
		if (weekday(today) === 0) return say(`Today in ${town}`, today, 7, 24);
		const saturday = say(`Saturday in ${town}`, next(6), ...daytime);
		return [saturday, sunday].filter(Boolean).join(' ') || null;
	}
	// "Monday" on a Monday may be a week from now.
	if (when === weekday(today)) return null;
	return say(`${capital(DAYS[when]!)}${partly} in ${town}`, next(when), from, to);
}

/** The forecast in lines, for the provider to answer from. */
export function forecastLines({ hours, now }: Forecast): string {
	const line = (h: Hour) =>
		`${h.time.replace('T', ' ')} ${Math.round(h.temperature)}°C, ${h.chance}% ${falling(h.code) ?? sky([h.code])}, ${h.rain} mm, wind ${Math.round(h.wind)} km/h`;
	const soon = addDays(dateOf(now.time), 2);
	return hours
		.filter((h) => h.time.slice(0, 13) >= now.time.slice(0, 13))
		.filter((h) => hourIn(h.time) % (dateOf(h.time) < soon ? 3 : 6) === 0)
		.map(line)
		.join('\n');
}
