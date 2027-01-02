import type { Config } from '../core/config.ts';
import { NONE, ruleGate } from '../core/gate.ts';
import { isForSail } from '../core/intent.ts';
import { listensForWords, mayHearItself, OWN_WORDS } from '../core/machine/machine.ts';
import { overable } from '../core/machine/reading.ts';
import { guideIn, phraseIn } from '../core/machine/routine.ts';
import { room, silenceBefore, type Event, type State } from '../core/machine/state.ts';
import { shortOrder, steersMusic } from '../core/orders/heard.ts';
import type { Stats } from '../core/protocol.ts';
import { after, words } from '../core/text.ts';
import type { GateVerdict } from '../core/types.ts';
import { FRAME, SAMPLE_RATE } from './audio.ts';
import type { Clock } from './clock.ts';
import type { GateModel } from './gate-model.ts';
import type { IntentModel } from './intent.ts';
import { createListener, loudness, type Listener } from './listener.ts';
import { modelFile } from './models.ts';
import { musicPlays } from './music.ts';
import type { VoiceCheck } from './my-voice.ts';
import type { SpeechEngine } from './speech.ts';

// From sound to the state machine: the listener cuts out speech, the listening model writes it
// down, and the gate says whether it was for Sail.

/** Silence put between the utterances of one request before it is transcribed again. */
const GAP = new Float32Array(SAMPLE_RATE / 4);
/** Left out after the voice paused, while the player and the room still sound. */
const FADES_MS = 500;
/** A shorter rest is not worth writing down again. */
const LEAST_MS = 500;
/** Somebody who talks over Sail may be this much quieter than when they asked. */
const QUIETER_DB = 8;
const WITHOUT_NAME: GateVerdict = { route: 'ask', complete: true, by: 'intent' };

/** How loud somebody speaks: the tenth loudest frame, so that a click does not count. */
function level(samples: Float32Array): number {
	const all: number[] = [];
	for (let i = 0; i + FRAME <= samples.length; i += FRAME)
		all.push(loudness(samples.subarray(i, i + FRAME)));
	return (
		all
			.sort((a, b) => b - a)
			.slice(0, 10)
			.at(-1) ?? Infinity
	);
}

export interface Hearing {
	listener: Listener;
	/** Listens the way the state machine now needs it. */
	follow(): void;
	/** Resolves once everything heard so far is handled. */
	caughtUp(): Promise<void>;
	/** Sail stopped talking: what was heard until now was mostly its own voice. */
	forgetOwnVoice(): void;
	/** The sound of these utterances in order. `called`: it also holds the talk before the name. */
	recorded(ids: number[]): { parts: Float32Array[]; called: boolean };
	release(ids: number[]): void;
}

/** What was heard up to a pause in the speech that is under way. */
interface Pause {
	text: string;
	/** The speaker went on, so there is more than `text`. */
	wentOn: boolean;
	/** Sail carried `text` out already. */
	acted: boolean;
}

export function createHearing(opts: {
	clock: Clock;
	config(): Config;
	state(): State;
	apply(event: Event): void;
	engine(): SpeechEngine;
	intent(): IntentModel | null;
	gateModel(): GateModel | null;
	voices: VoiceCheck;
	/** Sail reads something aloud right now. */
	talking(): boolean;
	stats: Stats;
	setProblem(key: string, message: string | null): void;
	changed(): void;
	log(line: string): void;
}): Hearing {
	const { clock, state, stats, voices } = opts;
	// Audio of recent utterances, kept in memory only until the state machine releases it.
	const audio = new Map<number, { samples: Float32Array; at: number; called: boolean }>();
	let lastId = 0;
	/** How loud the last request was. Until there was one, nothing is as loud. */
	let userDb = Infinity;
	/** Goes up when Sail stops talking: speech heard before that was mostly its own voice. */
	let round = 0;
	let queue: Promise<void> = Promise.resolve();
	let pause: Pause | null = null;

	const enqueue = (work: () => Promise<void>) => {
		queue = queue.then(work).catch((e) => opts.log(`speech: ${String(e)}`));
	};

	const listener = createListener({
		vadModel: modelFile('silero-vad', 'silero_vad.onnx'),
		onSpeechStart: () => {
			pause = null;
			opts.apply({ type: 'speechStart' });
		},
		onSegment: (samples) => {
			const at = clock.now();
			const during = round;
			const paused = pause;
			pause = null;
			enqueue(() => heard(samples, at, during, paused));
		},
		onPause: (samples) => {
			// One order per breath: what follows one that was carried out comes with the whole.
			if (!awaitsRequest() || pause?.acted) return;
			const at = clock.now();
			const during = round;
			const mine: Pause = { text: '', wentOn: false, acted: false };
			pause = mine;
			enqueue(() => heardSoFar(samples, at, during, mine));
		},
		onGoOn: () => {
			if (pause) pause.wentOn = true;
		}
	});

	function awaitsRequest(): boolean {
		const { phase } = state();
		return (
			phase.kind === 'listening' ||
			phase.kind === 'followup' ||
			(phase.kind === 'capturing' && !phase.draft.hasContent)
		);
	}

	async function transcribe(samples: Float32Array): Promise<string> {
		try {
			const text = await opts.engine().transcribe(samples);
			opts.setProblem('listen', null);
			return text;
		} catch (e) {
			opts.setProblem('listen', `Transcription failed: ${(e as Error).message}`);
			return '';
		}
	}

	const startOf = (samples: Float32Array, at: number) => at - (samples.length / SAMPLE_RATE) * 1000;

	/** Carries a short order out in the pause after it, before it is sure that the user stopped. */
	async function heardSoFar(samples: Float32Array, at: number, during: number, mine: Pause) {
		if (mine.wentOn || during !== round || voices.learning) return;
		if (!(await voices.isUser(samples))) return;
		mine.text = await transcribe(samples);
		if (mine.wentOn || !mine.text || !awaitsRequest()) return;
		// The rest of one of the user's own phrases may follow.
		const phrase = phraseIn(state(), mine.text, startOf(samples, at));
		if (phrase && 'begun' in phrase) return;
		if (!shortOrder(mine.text, state().settings.wake, opts.intent()?.judge)) return;
		const verdict = await gate(mine.text, at, startOf(samples, at));
		if (mine.wentOn || during !== round || !awaitsRequest()) return;
		const listening = state().phase.kind === 'listening';
		if (listening && !(verdict?.route === 'ask' && verdict.complete)) return;
		mine.acted = true;
		understood(samples, mine.text, at, verdict);
	}

	async function heard(samples: Float32Array, at: number, during: number, paused: Pause | null) {
		if (during !== round) return;
		stats.utterances++;
		stats.speechSeconds += samples.length / SAMPLE_RATE;
		if (voices.learning) return voices.learn(samples);
		if (paused?.acted && !paused.wentOn) return;
		if (!(await voices.isUser(samples))) {
			if (during !== round || state().muted) return;
			const utterance = { id: ++lastId, text: '', at };
			return opts.apply({ type: 'heard', utterance, verdict: null, stranger: true });
		}
		const all = (!paused?.wentOn && paused?.text) || (await wordsOf(samples, at));
		const text = paused?.acted ? after(paused.text, all) : all;
		if (paused?.acted && !text) return;
		let verdict = text ? await gate(text, at, startOf(samples, at)) : null;
		// "Turn it up", which was for Sail, "and open Firefox": the same breath, so also for Sail.
		if (paused?.acted && verdict?.route === 'none') {
			const intent = opts.intent();
			if (intent && isForSail(intent.judge(all), Infinity)) verdict = WITHOUT_NAME;
		}
		if (during === round) understood(samples, text, at, verdict);
	}

	/**
	 * Sail's own voice at the start of a sound can keep the listening model from making words of
	 * what the user says after it. Then what came after the voice paused is written down by itself.
	 */
	async function wordsOf(samples: Float32Array, at: number): Promise<string> {
		const all = await transcribe(samples);
		const over = overable(state());
		if (all || !over?.paused) return all;
		const since = at - over.pausedAt - FADES_MS;
		if (since < LEAST_MS || since >= (samples.length / SAMPLE_RATE) * 1000) return '';
		return transcribe(samples.subarray(-Math.round(since * 16)));
	}

	function understood(
		samples: Float32Array,
		text: string,
		at: number,
		verdict: GateVerdict | null
	) {
		if (verdict && verdict.route !== 'none') stats.gated++;
		if (state().muted) return;
		const id = ++lastId;
		const stale = clock.now() - opts.config().timing.maxCaptureMs - 60_000;
		for (const [key, a] of audio) if (a.at < stale) audio.delete(key);
		audio.set(id, { samples, at, called: !!verdict?.call });
		opts.apply({ type: 'heard', utterance: { id, text, at }, verdict });
		const { phase } = state();
		const asked = phase.kind === 'capturing' && phase.draft.utterances.at(-1)?.id === id;
		// Fewer words in a follow-up can be the last of Sail's own voice.
		if (asked && words(text).length >= OWN_WORDS) userDb = level(samples);
	}

	/** The user's own phrases come before everything Sail knows by itself, such as "wake up". */
	async function gate(text: string, at: number, start: number): Promise<GateVerdict | null> {
		const guide = guideIn(state(), text);
		if (guide) return { route: 'ask', complete: true, by: 'routine', steer: guide };
		const { phase, settings } = state();
		const listens = phase.kind !== 'thinking' && phase.kind !== 'talking';
		const over = (phase.kind === 'talking' || opts.talking()) && settings.talkOver;
		const phrase = listens || over ? phraseIn(state(), text, start, opts.intent()?.alike) : null;
		if (phrase && 'routine' in phrase) {
			return { route: 'ask', complete: true, by: 'routine', routine: phrase };
		}
		const verdict = await gateWithout(text, at, start);
		return phrase ? { ...(verdict ?? NONE), begun: phrase.begun } : verdict;
	}

	/**
	 * The gate runs while idle, after a reply to catch a switch to the other route, and while
	 * Sail talks with talking over on, to hear its name.
	 */
	async function gateWithout(text: string, at: number, start: number): Promise<GateVerdict | null> {
		const { phase, settings } = state();
		const idle = phase.kind === 'listening';
		const talking = phase.kind === 'talking' || (phase.kind === 'thinking' && opts.talking());
		if (!idle && phase.kind !== 'followup' && !(talking && settings.talkOver)) return null;
		const model = idle ? opts.gateModel() : null;
		const rule = ruleGate(text, settings.wake, model !== null, room(state(), at));
		const unnamed = rule === 'model' || rule.route === 'none';
		if (idle && unnamed && (await isForSailUnnamed(text, start))) return WITHOUT_NAME;
		return rule === 'model' ? askModel(model!, text) : rule;
	}

	/** Whether a sentence without the name is for Sail all the same. */
	async function isForSailUnnamed(text: string, start: number): Promise<boolean> {
		const { withoutName, tools } = opts.config();
		const chances = withoutName ? opts.intent()?.judge(text) : null;
		if (!chances) return false;
		if (isForSail(chances, silenceBefore(state(), start))) return true;
		return tools.music && steersMusic(chances, text) && (await musicPlays());
	}

	async function askModel(model: GateModel, text: string): Promise<GateVerdict> {
		stats.modelCalls++;
		try {
			const verdict = await model.classify(text);
			opts.setProblem('gate', null);
			return verdict;
		} catch (e) {
			opts.setProblem('gate', `The local model did not answer (${(e as Error).message}).`);
			opts.changed();
			return NONE;
		}
	}

	return {
		listener,
		follow() {
			listener.forWords(listensForWords(state()));
			listener.sureAt(mayHearItself(state()) ? userDb - QUIETER_DB : null);
		},
		caughtUp: () => queue,
		forgetOwnVoice() {
			listener.reset();
			round++;
		},
		recorded(ids) {
			const found = ids.flatMap((id) => audio.get(id) ?? []);
			return {
				parts: found.flatMap((a, i) => (i ? [GAP, a.samples] : [a.samples])),
				called: found.some((a) => a.called)
			};
		},
		release(ids) {
			for (const id of ids) audio.delete(id);
		}
	};
}
