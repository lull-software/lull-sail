import type { Effect } from '../core/machine/state.ts';
import type { Echo } from '../core/types.ts';
import type { Hearing } from './hearing.ts';
import type { Script, Talk, Voice } from './voice.ts';

// One talk at a time: says what the state machine asks for, and keeps the microphone from taking
// Sail's own voice for the user's.

/** While Sail talks through the echo canceller: what is left of its voice must not open the gate. */
const ECHO_MARGIN_DB = 11;
/** How long after a talk the room may go on, which would answer the follow-up. */
const ROOM_MS = 1000;

type Speak = Extract<Effect, { type: 'speak' }>;

export interface Talking {
	/** Sail is saying something, or about to. */
	readonly busy: boolean;
	/** Says more in the talk with this id, or starts it. Resolves once that talk is over. */
	say(effect: Speak): Promise<void> | null;
	/** `over`: the user talked over it, so what the microphone hears now is the user. */
	hush(id: string, over: boolean): void;
	pause(id: string): void;
	resume(id: string): void;
	stop(): void;
}

export function createTalking(opts: {
	voice: Voice | null;
	hearing: Hearing;
	/** The microphone's echo canceller is on. */
	cancelsEcho(): boolean;
	/** What the microphone hears of the talk that just started. */
	onEcho(echo: Echo): void;
	/** How long the room may echo the last word. */
	tailMs: number;
	/** The talk ended by itself, or could not be said. */
	spoken(id: string): void;
	setProblem(message: string | null): void;
}): Talking {
	const { voice, hearing } = opts;
	let talk: { id: string; stop: AbortController; sound: Talk | null; over: boolean } | null = null;
	let quiet: NodeJS.Timeout | undefined;
	const at = (id: string) => (talk?.id === id ? talk : null);

	const add = (script: Script | undefined, { text, lang, more }: Speak) => {
		script?.add(text, lang);
		if (!more) script?.end();
	};

	async function start(effect: Speak) {
		const { id } = effect;
		clearTimeout(quiet);
		hearing.listener.raise(opts.cancelsEcho() ? ECHO_MARGIN_DB : 0);
		const stop = new AbortController();
		const mine = { id, stop, sound: null as Talk | null, over: false };
		talk = mine;
		try {
			if (!voice) throw new Error('Sail has nowhere to play the voice.');
			mine.sound = voice.talk(stop.signal);
			void mine.sound.echo.then(opts.onEcho);
			add(mine.sound.script, effect);
			await mine.sound.done;
			opts.setProblem(null);
		} catch (e) {
			opts.setProblem(`Sail could not read the answer aloud (${(e as Error).message}).`);
		}
		const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
		if (!stop.signal.aborted && opts.tailMs) await pause(opts.tailMs);
		const until = Date.now() + ROOM_MS;
		while (
			!stop.signal.aborted &&
			opts.cancelsEcho() &&
			hearing.listener.voiced &&
			Date.now() < until
		)
			await pause(50);
		if (talk === mine) {
			talk = null;
			quiet = setTimeout(() => hearing.listener.raise(0), ROOM_MS).unref();
		}
		// What the microphone hears after a talk was mostly the talk, unless the user talked over it.
		if (!mine.over) hearing.forgetOwnVoice();
		if (!stop.signal.aborted) opts.spoken(id);
	}

	return {
		get busy() {
			return talk !== null;
		},
		say(effect) {
			const same = at(effect.id);
			if (!same) return start(effect);
			add(same.sound?.script, effect);
			return null;
		},
		hush(id, over) {
			const mine = at(id);
			if (!mine) return;
			mine.over = over;
			mine.stop.abort();
		},
		pause: (id) => at(id)?.sound?.pause(),
		resume: (id) => at(id)?.sound?.resume(),
		stop: () => talk?.stop.abort()
	};
}
