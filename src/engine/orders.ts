import type { Config } from '../core/config.ts';
import type { Event } from '../core/machine/state.ts';
import type { QuickCommand } from '../core/orders/command.ts';
import { namesMusic } from '../core/orders/song.ts';
import { languageOf } from '../core/spoken.ts';
import type { Turn } from '../core/types.ts';
import { openNamed, quickVolume } from './desktop.ts';
import { runQuick } from './music.ts';

// Carries out short orders without the provider, and remembers them until the provider of that
// conversation has heard of them.

export interface Did {
	conversationId: string;
	request: string;
	note: string;
}

export interface Orders {
	/** Carries out a short order right away. False when the provider has to. */
	carryOut(turn: Turn): Promise<boolean>;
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
			const { music, desktop } = opts.tools();
			if (turn.route !== 'ask' || !(music || desktop)) return false;
			const order = opts.orderIn(turn.heard);
			if (!order) return false;
			if (order !== 'open_app' && !order.sure && lastAnswered === turn.conversationId) {
				return false;
			}
			const start = () => {
				// The user went on talking, and the whole request comes in a turn of its own.
				if (!opts.worksOn(turn.id)) return false;
				lastOwn = turn.id;
				opts.apply({ type: 'transcribed', turnId: turn.id, text: turn.heard });
				opts.apply({ type: 'quick', turnId: turn.id });
				return true;
			};
			let did = music && order !== 'open_app' ? await runQuick(order, start) : null;
			if (!did && desktop) {
				if (order === 'open_app') did = await openNamed(turn.heard, languageOf(turn.heard), start);
				else if (!namesMusic(turn.heard)) did = await quickVolume(order, start);
			}
			if (!did) return false;
			const { conversationId, heard: request } = turn;
			done = [...done, { conversationId, request, note: did.note }].slice(-10);
			if (did.reply === null) {
				lastOwn = null;
				return false;
			}
			opts.apply({ type: 'replyDone', turnId: turn.id, text: did.reply, sessionId: null });
			return true;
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
