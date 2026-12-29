import type { Config } from '../core/config.ts';
import type { Event } from '../core/machine/state.ts';
import type { QuickCommand } from '../core/orders/command.ts';
import { stepsOf, together, type Known } from '../core/orders/parts.ts';
import { namesMusic } from '../core/orders/song.ts';
import { languageOf } from '../core/spoken.ts';
import type { TimerPlan } from '../core/timers/plan.ts';
import type { Turn } from '../core/types.ts';
import { openNamed, quickVolume } from './desktop.ts';
import type { LookUps } from './lookups.ts';
import { runQuick } from './music.ts';

// Carries out short orders and answers plain questions without the provider, and remembers them
// until the provider of that conversation has heard of them.

export interface Did {
	conversationId: string;
	request: string;
	note: string;
}

export interface Orders {
	/**
	 * Carries out a short order, or answers a question, right away. Otherwise the provider has to,
	 * with what Sail `found` about it.
	 */
	carryOut(turn: Turn): Promise<{ done: boolean; found?: string }>;
	/** What Sail did by itself in a conversation, for the next prompt in it. */
	untold(conversationId: string): Did[];
	/** The provider has heard of these. */
	told(done: Did[]): void;
	/** A turn ended, by Sail itself or by the provider. */
	ended(turn: Turn): void;
}

interface Step extends Known {
	/** Null when it could not be done and nothing happened. A null reply is for the provider. */
	act?(start: () => boolean): Promise<{ reply: string | null; note: string } | null>;
	/** What Sail would say, when that is known beforehand. */
	answer?: string;
	/** From here on, the conversation holds words from outside. */
	read?(): void;
}

export function createOrders(opts: {
	tools(): Config['tools'];
	/** The short order in a sentence for Sail. */
	orderIn(text: string): QuickCommand | 'open_app' | null;
	/** Whether the rules know the whole sentence, whatever joins its words. */
	isOne(text: string): boolean;
	/** Whether a sentence calls Sail by its name. */
	called(text: string): boolean;
	/** What a sentence asks of the timers. Null when it is about something else. */
	timerIn(text: string): TimerPlan | null;
	lookUp: LookUps['lookUp'];
	/** Whether Sail still works on this turn. */
	worksOn(turnId: string): boolean;
	apply(event: Event): void;
}): Orders {
	let done: Did[] = [];
	let lastOwn: string | null = null;
	/** The conversation the provider spoke in last. */
	let lastAnswered: string | null = null;

	/**
	 * What a sentence that asks one thing comes down to. Nothing happened yet: `act` does it, once
	 * `start` said that the user did not go on talking.
	 */
	async function stepFor(text: string, turn: Turn, called: boolean): Promise<Step | null> {
		const { music, desktop } = opts.tools();
		const timer = opts.timerIn(text);
		if (timer) {
			return {
				async act(start) {
					if (!start()) return null;
					if (timer.change) opts.apply(timer.change);
					return timer;
				}
			};
		}
		const order = music || desktop ? opts.orderIn(text) : null;
		if (order) {
			const sure = order === 'open_app' || order.sure || called;
			if (!sure && lastAnswered === turn.conversationId) return null;
			return {
				async act(start) {
					const did = music && order !== 'open_app' ? await runQuick(order, start) : null;
					if (did || !desktop) return did;
					if (order === 'open_app') return openNamed(text, languageOf(text), start);
					return namesMusic(text) ? null : quickVolume(order, start);
				}
			};
		}
		// Without the network the provider still may know.
		const found = await opts.lookUp(text, turn.provider).catch(() => null);
		if (!found) return null;
		const read = () =>
			found.read && opts.apply({ type: 'toolUsed', turnId: turn.id, name: found.read });
		if (found.reply === null) return { found: found.note, read };
		return {
			found: `The answer to "${text}": ${found.reply}`,
			answer: found.reply,
			read,
			async act(start) {
				if (!start()) return null;
				read();
				return found;
			}
		};
	}

	return {
		async carryOut(turn) {
			const toProvider = { done: false };
			if (turn.route !== 'ask') return toProvider;
			let started = false;
			const start = () => {
				if (started) return true;
				// The user went on talking, and the whole request comes in a turn of its own.
				if (!opts.worksOn(turn.id)) return false;
				lastOwn = turn.id;
				opts.apply({ type: 'transcribed', turnId: turn.id, text: turn.heard });
				opts.apply({ type: 'quick', turnId: turn.id });
				return (started = true);
			};
			// `say` looks for the turn it started, so an order may not be done before that returns.
			await null;
			const called = opts.called(turn.heard);
			const { steps, whole } = await stepsOf(
				turn.heard,
				(text) => stepFor(text, turn, called),
				opts.isOne
			);
			if (!steps.length || !opts.worksOn(turn.id)) return toProvider;
			// "What's the weather and what should I wear": the same answer twice misses the point.
			const news = steps.filter(
				({ answer }, i) => !answer || steps.findIndex((s) => s.answer === answer) === i
			);
			if (!whole || news.length < steps.length || !steps.every((step) => step.act)) {
				news.forEach((step) => step.read?.());
				return { done: false, found: news.flatMap((step) => step.found ?? []).join('\n\n') };
			}
			const did: { reply: string | null; note: string }[] = [];
			for (const step of steps) {
				const result = await step.act!(start);
				if (result) did.push(result);
				// The provider does the rest, and hears what is done.
				if (!result || result.reply === null) break;
			}
			if (!did.length) return toProvider;
			const { conversationId, heard: request } = turn;
			done = [...done, { conversationId, request, note: did.map((d) => d.note).join(', and ') }];
			done = done.slice(-10);
			const replies = did.flatMap(({ reply }) => reply ?? []);
			if (replies.length < steps.length) {
				lastOwn = null;
				return toProvider;
			}
			opts.apply({ type: 'replyDone', turnId: turn.id, text: together(replies), sessionId: null });
			return { done: true };
		},
		untold: (conversationId) => done.filter((d) => d.conversationId === conversationId),
		told(heard) {
			done = done.filter((d) => !heard.includes(d));
		},
		ended(turn) {
			if (turn.id !== lastOwn) lastAnswered = turn.conversationId;
		}
	};
}
