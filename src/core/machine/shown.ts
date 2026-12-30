import type { Status } from '../protocol.ts';
import type { RouteId } from '../types.ts';
import { shownRoutine } from './routine.ts';
import { shownTimers } from './timers.ts';
import type { Phase, State } from './state.ts';

/** What clients see of the state. */
export function shown(
	state: State
): Pick<
	Status,
	'muted' | 'phase' | 'route' | 'provider' | 'draft' | 'turn' | 'question' | 'routine' | 'timers'
> {
	const { muted, phase, lastTurn, settings } = state;
	const thinking = phase.kind === 'thinking' ? phase : null;
	return {
		muted,
		// An answer read aloud while it still streams in is talking too. A question is not: it waits.
		phase: thinking?.reading?.talk && !thinking.question ? 'talking' : phase.kind,
		route: routeOf(phase),
		provider: settings.provider,
		draft:
			phase.kind === 'capturing'
				? {
						route: phase.draft.route,
						text: phase.draft.utterances
							.map((u) => u.text)
							.filter(Boolean)
							.join(' ')
					}
				: null,
		turn: thinking ? thinking.turn : lastTurn,
		question: thinking ? thinking.question : null,
		routine: shownRoutine(state),
		timers: shownTimers(state)
	};
}

function routeOf(phase: Phase): RouteId | null {
	switch (phase.kind) {
		case 'listening':
			return null;
		case 'capturing':
			return phase.draft.route;
		case 'thinking':
			return phase.turn.route;
		case 'followup':
			return phase.route;
		case 'talking':
			return phase.conversation?.route ?? null;
	}
}
