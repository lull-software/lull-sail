import type { RoutineStep } from '../../../../../src/core/routines/routine.ts';

type Kind = RoutineStep['do'];

/** The steps of a command on screen. `needs` says what to do when one is not filled in right. */
export const STEPS: Record<Kind, { label: string; needs: string }> = {
	say: { label: 'Say', needs: 'write what Sail says' },
	open: { label: 'Open app', needs: 'write the name of the app' },
	music: { label: 'Music', needs: 'write the name of a vibe or a playlist' },
	volume: { label: 'Volume', needs: 'use a whole number from 0 to 100' },
	ask: { label: 'Ask', needs: 'write what you want to ask' },
	wait: { label: 'Wait', needs: 'use whole seconds, from 1 to 3600' },
	exercise: {
		label: 'Exercise',
		needs:
			'give it a name, 1 to 20 sets, 1 to 500 reps or up to 3600 seconds, and at most 900 seconds of rest'
	}
};

export const STEP_KINDS = Object.keys(STEPS) as Kind[];

export function newStep(kind: Kind): RoutineStep {
	switch (kind) {
		case 'say':
			return { do: 'say', text: '' };
		case 'open':
			return { do: 'open', app: '' };
		case 'music':
			return { do: 'music', play: '' };
		case 'volume':
			return { do: 'volume', percent: 40 };
		case 'ask':
			return { do: 'ask', request: '' };
		case 'wait':
			return { do: 'wait', seconds: 60 };
		case 'exercise':
			return { do: 'exercise', name: '', sets: 3, reps: 10, rest: 60 };
	}
}
