import type { RoutineStep } from './routine.ts';

// A routine as the machine plays it: its steps cut into beats that each end in one way.

/** What the daemon carries out for a routine. */
export type Act = Extract<RoutineStep, { do: 'open' | 'music' | 'volume' }>;

export type Beat = {
	/** The user's step it belongs to, from 0. */
	step: number;
	label: string;
} & (
	| { do: 'say'; text: string }
	| { do: 'act'; act: Act }
	| { do: 'ask'; request: string }
	/** `say` is said while the time already runs. */
	| { do: 'wait'; seconds: number; say?: string }
	/** Until the user says that they are ready. */
	| { do: 'ready'; say: string }
);

export function beatsOf(steps: readonly RoutineStep[]): Beat[] {
	const beats = steps.flatMap((s, step): Beat[] => {
		const at = { step, label: stepLabel(s) };
		switch (s.do) {
			case 'say':
				return [{ ...at, do: 'say', text: s.text }];
			case 'ask':
				return [{ ...at, do: 'ask', request: s.request }];
			case 'wait':
				return [{ ...at, do: 'wait', seconds: s.seconds }];
			case 'exercise':
				return Array.from({ length: s.sets }, (_, i): Beat[] => {
					const set = s.sets > 1 ? `, set ${i + 1} of ${s.sets}` : '';
					const say = `${s.name}${set}. ${s.reps ? `${s.reps} reps` : `${s.seconds} seconds`}.`;
					return [
						s.seconds
							? { ...at, do: 'wait', seconds: s.seconds, say }
							: { ...at, do: 'ready', say },
						...(s.rest
							? [{ step, label: 'Rest', do: 'wait', seconds: s.rest, say: 'Rest.' } as const]
							: [])
					];
				}).flat();
			default:
				return [{ ...at, do: 'act', act: s }];
		}
	});
	// Nobody rests after the last set of all.
	const last = steps.at(-1);
	if (last?.do === 'exercise' && last.rest) beats.pop();
	return beats;
}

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
			const each = s.reps ? many(s.reps, 'rep') : duration(s.seconds!);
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
