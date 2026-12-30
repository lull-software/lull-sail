import { isObject } from '../json.ts';
import { isCancel, isHush, isNo, isYes } from '../phrases.ts';
import { nameWords, wakeWords } from '../wake-name.ts';

// A command the user made: what they say, and what Sail then does. On screen it is "Your own
// commands". Never a step that runs a shell command, a script or an MCP tool.

export type RoutineStep =
	| { do: 'say'; text: string }
	| { do: 'open'; app: string }
	/** A vibe or a playlist of Lull Music by name, or 'pause' or 'resume'. */
	| { do: 'music'; play: string }
	/** The volume of the computer. */
	| { do: 'volume'; percent: number }
	/** Goes to the provider, as if the user asked it. */
	| { do: 'ask'; request: string }
	| { do: 'wait'; seconds: number }
	/** `reps` or `seconds` per set, never both. `rest` is in seconds, between sets and after. */
	| {
			do: 'exercise';
			name: string;
			sets: number;
			reps?: number;
			seconds?: number;
			rest: number;
	  };

export interface Routine {
	enabled: boolean;
	phrases: string[];
	steps: RoutineStep[];
}

export type Routines = Record<string, Routine>;

export const ROUTINE_LIMITS = {
	routines: 50,
	name: 60,
	phrases: 8,
	phrase: 100,
	steps: 60,
	say: 500,
	app: 100,
	play: 200,
	request: 1000,
	wait: 3600,
	exercise: 80,
	sets: 20,
	reps: 500,
	rest: 900
} as const;

/** Only talk, time and exercises: a phone can lead the user through it without the PC. */
export const fitsPhone = ({ steps }: Routine): boolean =>
	steps.every((s) => s.do === 'say' || s.do === 'wait' || s.do === 'exercise');

/** A phrase as it is compared with what was heard. */
export const plainPhrase = (phrase: string): string => nameWords(phrase).join(' ');

const NOBODY = wakeWords([]);
/** Words Sail needs for itself, such as "stop". */
const isTaken = (phrase: string) =>
	[isHush, isCancel, isYes, isNo].some((means) => means(phrase, NOBODY));

function text(v: unknown, max: number): string | null {
	const t = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
	return t && t.length <= max ? t : null;
}

const whole = (v: unknown, min: number, max: number): v is number =>
	Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

/** A step, or what is wrong with it. */
function parseStep(v: unknown): RoutineStep | string {
	const L = ROUTINE_LIMITS;
	if (!isObject(v)) return 'expected an object with "do"';
	switch (v.do) {
		case 'say': {
			const said = text(v.text, L.say);
			return said ? { do: 'say', text: said } : `text must be 1 to ${L.say} characters`;
		}
		case 'open': {
			const app = text(v.app, L.app);
			return app ? { do: 'open', app } : `app must be 1 to ${L.app} characters`;
		}
		case 'music': {
			const play = text(v.play, L.play);
			return play ? { do: 'music', play } : `play must be 1 to ${L.play} characters`;
		}
		case 'volume':
			return whole(v.percent, 0, 100)
				? { do: 'volume', percent: v.percent }
				: 'percent must be a whole number from 0 to 100';
		case 'ask': {
			const request = text(v.request, L.request);
			return request ? { do: 'ask', request } : `request must be 1 to ${L.request} characters`;
		}
		case 'wait':
			return whole(v.seconds, 1, L.wait)
				? { do: 'wait', seconds: v.seconds }
				: `seconds must be a whole number from 1 to ${L.wait}`;
		case 'exercise': {
			const { sets = 1, reps, seconds, rest = 0 } = v;
			const name = text(v.name, L.exercise);
			if (!name) return `name must be 1 to ${L.exercise} characters`;
			if (!whole(sets, 1, L.sets)) return `sets must be a whole number from 1 to ${L.sets}`;
			if (!whole(rest, 0, L.rest)) return `rest must be a whole number from 0 to ${L.rest}`;
			if ((reps === undefined) === (seconds === undefined)) return 'give either reps or seconds';
			if (reps !== undefined) {
				return whole(reps, 1, L.reps)
					? { do: 'exercise', name, sets, reps, rest }
					: `reps must be a whole number from 1 to ${L.reps}`;
			}
			return whole(seconds, 1, L.wait)
				? { do: 'exercise', name, sets, seconds, rest }
				: `seconds must be a whole number from 1 to ${L.wait}`;
		}
		default:
			return '"do" must be say, open, music, volume, ask, wait or exercise';
	}
}

/** The routines in the config. One that is wrong is left out as a whole, and reported. */
export function parseRoutines(v: unknown, problems: string[]): Routines {
	const L = ROUTINE_LIMITS;
	const out: Routines = {};
	if (!isObject(v)) {
		problems.push('routines: expected an object');
		return out;
	}
	const owner = new Map<string, string>();
	const entries = Object.entries(v);
	if (entries.length > L.routines) problems.push(`routines: at most ${L.routines}`);
	for (const [name, r] of entries.slice(0, L.routines)) {
		const wrong = (what: string) => problems.push(`routines.${name}: ${what}`);
		if (text(name, L.name) !== name || name === '__proto__') {
			wrong(`the name must be 1 to ${L.name} characters, without spaces around it`);
			continue;
		}
		if (!isObject(r)) {
			wrong('expected an object');
			continue;
		}
		const { phrases = [], steps, enabled } = r;
		const said = Array.isArray(phrases) ? phrases.map((p) => text(p, L.phrase)) : null;
		if (!said || said.length > L.phrases || !said.every((p) => p && plainPhrase(p))) {
			wrong(`phrases: at most ${L.phrases}, each 1 to ${L.phrase} characters`);
			continue;
		}
		const taken = said.find((p) => isTaken(p!));
		if (taken) {
			wrong(`Sail needs "${taken}" itself. Pick another phrase`);
			continue;
		}
		const twice = said.find((p) => owner.has(plainPhrase(p!)));
		if (twice) {
			wrong(`"${twice}" already belongs to "${owner.get(plainPhrase(twice))}"`);
			continue;
		}
		if (!Array.isArray(steps) || !steps.length || steps.length > L.steps) {
			wrong(`steps: give 1 to ${L.steps}`);
			continue;
		}
		const parsed = steps.map(parseStep);
		const bad = parsed.findIndex((s) => typeof s === 'string');
		if (bad >= 0) {
			wrong(`step ${bad + 1}: ${parsed[bad] as string}`);
			continue;
		}
		for (const p of said) owner.set(plainPhrase(p!), name);
		out[name] = {
			enabled: enabled !== false,
			phrases: said as string[],
			steps: parsed as RoutineStep[]
		};
	}
	return out;
}
