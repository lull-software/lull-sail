import { spokenQuestion } from '../spoken.ts';
import { runsUnasked, sourceOf } from '../tools.ts';
import type { Question } from '../types.ts';
import { withSource } from './capture.ts';
import { hushTalk } from './reading.ts';
import {
	same,
	type Ctx,
	type Effect,
	type Event,
	type Phase,
	type State,
	type Step
} from './state.ts';

// A tool that needs the user's yes.

/** How long a question waits for the user's answer before it counts as no. */
export const QUESTION_MS = 60_000;

export function ask(before: State, event: Extract<Event, { type: 'ask' }>, ctx: Ctx): Step {
	const { phase } = before;
	const refuse = (reason: string): Step => ({
		state: phase.kind === 'thinking' ? { ...before, phase: { ...phase, draft: null } } : before,
		effects: [{ type: 'answered', id: event.id, allow: false, reason }]
	});
	if (phase.kind !== 'thinking') return refuse('Sail is not working on a request.');
	const { unasked } = before.settings;
	const read =
		event.tool && event.tool in unasked ? withSource(phase.read, sourceOf(event.tool)) : phase.read;
	const state: State = { ...before, phase: { ...phase, read, draft: null } };
	if (event.tool && runsUnasked(event.tool, phase.read, unasked)) {
		return { state, effects: [{ type: 'answered', id: event.id, allow: true, reason: '' }] };
	}
	if (phase.question) {
		return refuse('Another question is waiting for the user. Ask again once it is answered.');
	}
	const question: Question = {
		id: event.id,
		title: event.title,
		detail: event.detail,
		...(event.choices ? { choices: event.choices } : {}),
		askedAt: ctx.now
	};
	// Asked out loud, Sail asks out loud, instead of the rest of what it was saying.
	const talk = phase.reading?.talk;
	const aloud = phase.reading && !phase.reading.hushed ? ctx.newId() : null;
	const reading = phase.reading && { ...phase.reading, talk: aloud, paused: false };
	return {
		state: { ...state, phase: { ...phase, read, question, reading, draft: null } },
		effects: [
			...(talk ? [{ type: 'hush', id: talk } as const] : []),
			{ type: 'asked', question },
			{ type: 'sound', sound: 'wake' },
			...(aloud
				? [
						{
							type: 'speak',
							id: aloud,
							text: spokenQuestion(question),
							more: false,
							lang: 'en'
						} as const
					]
				: []),
			{ type: 'timer', timer: 'question', at: ctx.now + QUESTION_MS }
		]
	};
}

export const isWaiting = ({ phase }: State, question: string): boolean =>
	phase.kind === 'thinking' && phase.question?.id === question;

export function answer(state: State, allow: boolean, reason: string, choice?: number): Step {
	const { phase } = state;
	if (phase.kind !== 'thinking' || !phase.question) return same(state);
	// "Yes" does not say which one, and "the first one" says nothing about a yes or no question.
	const { choices } = phase.question;
	if (allow && (choices ? !choices[(choice ?? 0) - 1] : choice)) return same(state);
	return {
		state: {
			...state,
			phase: {
				...phase,
				question: null,
				reading: phase.reading && { ...phase.reading, talk: null }
			}
		},
		effects: [...hushTalk(phase), ...dropQuestion(phase, allow, reason, choice)]
	};
}

export function dropQuestion(
	phase: Phase,
	allow: boolean,
	reason: string,
	choice?: number
): Effect[] {
	if (phase.kind !== 'thinking' || !phase.question) return [];
	return [
		{ type: 'clearTimer', timer: 'question' },
		{
			type: 'answered',
			id: phase.question.id,
			allow,
			reason,
			...(allow && choice ? { choice } : {})
		}
	];
}
