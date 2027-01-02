import { languageOf } from '../spoken.ts';
import type { Ctx, State, Step } from './state.ts';

/** Says something that is no answer, so no follow-up comes after it. */
export function talk(state: State, text: string, ctx: Ctx): Step & { id: string } {
	const id = ctx.newId();
	return {
		id,
		state: {
			...state,
			phase: {
				kind: 'talking',
				id,
				conversation: null,
				said: text,
				paused: false,
				pausedAt: 0,
				misses: 0
			}
		},
		effects: [{ type: 'speak', id, text, more: false, lang: languageOf(text) }]
	};
}
