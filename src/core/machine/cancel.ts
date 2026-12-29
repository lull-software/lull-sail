import { dropEarly } from './capture.ts';
import { dropQuestion } from './question.ts';
import { hushReading, hushTalk } from './reading.ts';
import { finish, release, type Ctx, type Effect, type State, type Step } from './state.ts';

/** Ends what goes on, a request or a talk, and goes back to listening. */
export function drop(state: State, ctx: Ctx): Step {
	const { phase } = state;
	const listening: State = { ...state, phase: { kind: 'listening' } };
	switch (phase.kind) {
		case 'listening':
			return { state, effects: [] };
		case 'capturing':
			return {
				state: listening,
				effects: [
					...dropEarly(phase.draft, 'The user cancelled the request.'),
					{ type: 'clearTimer', timer: 'capture' },
					...release(phase.draft.utterances.map((u) => u.id))
				]
			};
		case 'thinking': {
			const turn = finish(phase.turn, 'cancelled', ctx, {});
			return {
				state: { ...listening, lastTurn: turn },
				effects: [
					...hushTalk(phase),
					...dropQuestion(phase, false, 'The user cancelled the request.'),
					{ type: 'abort', turnId: turn.id },
					{ type: 'finished', turn }
				]
			};
		}
		case 'followup':
			return { state: listening, effects: [{ type: 'clearTimer', timer: 'followup' }] };
		case 'talking':
			return { state: listening, effects: [{ type: 'hush', id: phase.id }] };
	}
}

export function cancel(state: State, ctx: Ctx, alsoRelease: number[] = []): Step {
	const { phase } = state;
	// While Sail reads the answer, cancel stops the voice, like Stop in the app.
	if (phase.kind === 'thinking' && phase.reading?.talk && !phase.question) {
		return hushReading(state, phase, alsoRelease);
	}
	const chime: Effect[] =
		phase.kind === 'capturing' || phase.kind === 'thinking'
			? [{ type: 'sound', sound: 'cancel' }]
			: [];
	const dropped = drop(state, ctx);
	return {
		state: dropped.state,
		effects: [...dropped.effects, ...chime, ...release(alsoRelease)]
	};
}
