import type { Config } from '../core/config.ts';
import type { Event } from '../core/machine/state.ts';
import type { QuickCommand } from '../core/orders/command.ts';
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

export function createOrders(opts: {
	tools(): Config['tools'];
	/** The short order in a sentence for Sail. */
	orderIn(text: string): QuickCommand | 'open_app' | null;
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

	return {
		async carryOut(turn) {
			const toProvider = { done: false };
			if (turn.route !== 'ask') return toProvider;
			const { music, desktop } = opts.tools();
			const start = () => {
				// The user went on talking, and the whole request comes in a turn of its own.
				if (!opts.worksOn(turn.id)) return false;
				lastOwn = turn.id;
				opts.apply({ type: 'transcribed', turnId: turn.id, text: turn.heard });
				opts.apply({ type: 'quick', turnId: turn.id });
				return true;
			};
			const finish = (did: { reply: string | null; note: string }) => {
				const { conversationId, heard: request } = turn;
				done = [...done, { conversationId, request, note: did.note }].slice(-10);
				if (did.reply === null) {
					lastOwn = null;
					return toProvider;
				}
				opts.apply({ type: 'replyDone', turnId: turn.id, text: did.reply, sessionId: null });
				return { done: true };
			};
			// `say` looks for the turn it started, so an order may not be done before that returns.
			await null;
			const timer = opts.timerIn(turn.heard);
			if (timer) {
				if (!start()) return toProvider;
				if (timer.change) opts.apply(timer.change);
				return finish(timer);
			}
			const order = music || desktop ? opts.orderIn(turn.heard) : null;
			if (!order) {
				// Without the network the provider still may know.
				const found = await opts.lookUp(turn.heard, turn.provider).catch(() => null);
				if (!found || !opts.worksOn(turn.id)) return toProvider;
				if (found.reply !== null && !start()) return toProvider;
				if (found.read) opts.apply({ type: 'toolUsed', turnId: turn.id, name: found.read });
				if (found.reply === null) return { done: false, found: found.note };
				return finish(found);
			}
			if (order !== 'open_app' && !order.sure && lastAnswered === turn.conversationId) {
				return toProvider;
			}
			let did = music && order !== 'open_app' ? await runQuick(order, start) : null;
			if (!did && desktop) {
				if (order === 'open_app') did = await openNamed(turn.heard, languageOf(turn.heard), start);
				else if (!namesMusic(turn.heard)) did = await quickVolume(order, start);
			}
			return did ? finish(did) : toProvider;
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
