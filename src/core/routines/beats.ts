import type { RoutineStep } from './routine.ts';

// A routine as the machine plays it: its steps cut into beats that each end in one way.

/** What the daemon carries out for a routine. */
export type Act = Extract<RoutineStep, { do: 'open' | 'music' | 'volume' }>;

export type Beat = {
	/** The user's step it belongs to, from 0. */
	step: number;
	label: string;
	/** One set of an exercise. */
	set?: { at: number; of: number; each: string };
} & (
	| { do: 'say'; text: string }
	| { do: 'act'; act: Act }
	| { do: 'ask'; request: string }
	| Wait
	/** Until the user says that they are ready. */
	| { do: 'ready'; say: string }
);

export interface Wait {
	do: 'wait';
	seconds: number;
	say?: string;
	/** The time starts once `say` was said, and not along with it. */
	after?: boolean;
	/** Sail counts the last seconds down. */
	count?: boolean;
	/** Between two sets. */
	rest?: boolean;
}

/** How a workout ends when the user gave it no words of its own for that. */
const LAST = 'That was the last one. Well done.';
export const HOW_TO_GO_ON = 'Say "next" when you are done.';

/** With an exercise in it, a routine is a workout: Sail leads the user through it by voice. */
export const isWorkout = (beats: readonly Beat[]): boolean => beats.some((b) => b.set);

/** "Squats, set 2 of 3". */
export const beatTitle = ({ label, set }: Beat): string =>
	set && set.of > 1 ? `${label}, set ${set.at} of ${set.of}` : label;

export function beatsOf(steps: readonly RoutineStep[]): Beat[] {
	const last = steps.findLastIndex((s) => s.do === 'exercise');
	const count = last >= 0;
	const beats = steps.flatMap((s, step): Beat[] => {
		const at = { step, label: stepLabel(s) };
		switch (s.do) {
			case 'say':
				return [{ ...at, do: 'say', text: s.text }];
			case 'ask':
				return [{ ...at, do: 'ask', request: s.request }];
			case 'wait':
				return [{ ...at, do: 'wait', seconds: s.seconds, count }];
			case 'exercise':
				return Array.from({ length: s.sets }, (_, i): Beat[] => {
					const each = eachSet(s);
					const set = { ...at, set: { at: i + 1, of: s.sets, each } };
					const say = `${beatTitle({ ...set, do: 'ready', say: '' })}. ${each}.`;
					// Nobody rests after the last set of all.
					const rests = s.rest > 0 && !(step === last && i === s.sets - 1);
					return [
						s.seconds
							? { ...set, do: 'wait', seconds: s.seconds, say: `${say} Go!`, after: true, count }
							: { ...set, do: 'ready', say },
						...(rests
							? [{ step, label: 'Rest', do: 'wait', seconds: s.rest, count, rest: true } as const]
							: [])
					];
				}).flat();
			default:
				return [{ ...at, do: 'act', act: s }];
		}
	});
	const hinted = beats.find((b) => b.do === 'ready');
	if (hinted?.do === 'ready') hinted.say += ` ${HOW_TO_GO_ON}`;
	beats.forEach((b, i) => {
		const next = beats[i + 1];
		if (b.do !== 'wait' || !b.rest) return;
		const then = next?.set ? ` Then ${beatTitle(next)}.` : '';
		b.say = `Rest for ${duration(b.seconds)}.${then}`;
	});
	if (last >= 0 && last === steps.length - 1) {
		beats.push({ step: last, label: 'Done', do: 'say', text: LAST });
	}
	return beats;
}

const eachSet = (s: Extract<RoutineStep, { do: 'exercise' }>) =>
	s.reps ? many(s.reps, 'rep') : duration(s.seconds!);

/** A step in a few words, for while it goes on. */
export function stepLabel(s: RoutineStep): string {
	return s.do === 'exercise' ? s.name : describeStep(s);
}

/** All there is to a step, for the user to read before they save it. */
export function describeStep(s: RoutineStep): string {
	switch (s.do) {
		case 'say':
			return `Say "${s.text}"`;
		case 'open':
			return `Open ${s.app}`;
		case 'music':
			if (s.play === 'pause') return 'Pause the music';
			return s.play === 'resume' ? 'Play the music again' : `Play ${s.play}`;
		case 'volume':
			return `Set the volume to ${s.percent}%`;
		case 'ask':
			return `Ask "${s.request}"`;
		case 'wait':
			return `Wait ${duration(s.seconds)}`;
		case 'exercise': {
			const each = eachSet(s);
			const sets = s.sets > 1 ? `${s.sets} sets of ${each}` : each;
			return `${s.name}, ${sets}${s.rest ? `, ${duration(s.rest)} of rest` : ''}`;
		}
	}
}

const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

export function duration(seconds: number): string {
	const minutes = Math.floor(seconds / 60);
	const rest = seconds % 60;
	if (!minutes || (rest && seconds < 120)) return many(seconds, 'second');
	return many(minutes, 'minute') + (rest ? ` and ${many(rest, 'second')}` : '');
}
