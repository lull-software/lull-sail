// The room of tests/common/room.fret for the TypeScript: frames go through the listener, a stand-in writes them down, and the real gate and
// machine take it from there, as daemon.ts wires them. What is said is in the sound itself, as how loud it is.
import sherpa from 'sherpa-onnx-node';
import { machineSettings, type Config } from '../../src/core/config.ts';
import { step } from '../../src/core/machine/machine.ts';
import { initialState, type Effect, type Event } from '../../src/core/machine/state.ts';
import { rings } from '../../src/core/machine/timers.ts';
import type { Stats } from '../../src/core/protocol.ts';
import { isWorkout } from '../../src/core/routines/beats.ts';
import type { GateVerdict } from '../../src/core/types.ts';
import { concat } from '../../src/engine/audio.ts';
import { audioClock } from '../../src/engine/clock.ts';
import { createHearing } from '../../src/engine/hearing.ts';

const FRAME = 512;
const FRAME_MS = 32;
const LOUD = 10000;

/** The stand-in for Silero of tests/kit/ear.fret. */
class Ear {
	#silence: number;
	#speech: Float32Array[] = [];
	#quiet = 0;
	#over: Float32Array[] = [];
	constructor(config: { sileroVad: { minSilenceDuration: number } }) {
		this.#silence = config.sileroVad.minSilenceDuration;
	}
	acceptWaveform(frame: Float32Array) {
		if (Math.abs(frame[0]!) > 0.03) this.#quiet = 0;
		else this.#quiet++;
		if (!this.#quiet || this.#speech.length) this.#speech.push(frame);
		if (this.#quiet * 0.032 >= this.#silence) this.flush();
	}
	flush() {
		if (this.#speech.length) this.#over.push(concat(this.#speech));
		this.#speech = [];
	}
	reset() {
		this.#speech = [];
		this.#over = [];
		this.#quiet = 0;
	}
	isDetected = () => this.#speech.length > 0;
	isEmpty = () => this.#over.length === 0;
	front = () => ({ samples: this.#over[0]!, start: 0 });
	pop = () => void this.#over.shift();
}
Object.assign(sherpa, { Vad: Ear });

/** Without what only one side writes: `over: false`. */
const effectOf = (e: Effect): unknown => (e.type === 'hush' ? { ...e, over: !!e.over } : e);
const frameOf = (level: number) => new Float32Array(FRAME).fill(level / 32768);
const QUIET = frameOf(10);

export interface Meanings {
	judge: (text: string) => number[];
	alike: (text: string, phrases: readonly string[]) => number[];
}

export function createRoom(opts: {
	config: Config;
	told(entry: object): void;
	meanings: Meanings | null;
	gate(text: string): GateVerdict;
}) {
	let { config } = opts;
	let n = 0;
	const said: string[] = [];
	const held: (() => void)[] = [];
	const room = { strangers: false, learns: false, talks: false, holds: false, fails: false };
	let state = initialState(machineSettings(config, true, 'removed'), config.startMuted);
	const clock = audioClock(1_000_000);
	const stats = { utterances: 0, speechSeconds: 0, gated: 0, modelCalls: 0 } as Stats;

	function wordsIn(samples: Float32Array): string {
		const levels: number[] = [];
		for (let i = 0; i < samples.length; i += FRAME) {
			const level = Math.round(samples[i]! * 32768);
			if (level >= LOUD && levels.at(-1) !== level) levels.push(level);
		}
		return levels.map((l) => said[(l - LOUD) / 100]).join(' ');
	}
	const hearing = createHearing({
		clock,
		config: () => config,
		state: () => state,
		apply,
		engine: () => ({
			label: 'stand-in',
			async transcribe(samples) {
				opts.told({ writes: samples.length });
				if (room.holds) await new Promise<void>((go) => held.push(go));
				if (room.fails) {
					room.fails = false;
					throw new Error('out of memory');
				}
				return wordsIn(samples);
			},
			close() {}
		}),
		intent: () => opts.meanings,
		gateModel: () => ({
			label: 'stand-in',
			async classify(text) {
				opts.told({ gate: text });
				return opts.gate(text);
			},
			async warm() {}
		}),
		voices: {
			get learning() {
				return room.learns;
			},
			isUser: async () => !room.strangers,
			// As the real one, it learns nothing from a stretch of less than 1.5 s.
			learn: async (samples: Float32Array) =>
				void (samples.length >= 24000 && opts.told({ learns: samples.length }))
		} as unknown as Parameters<typeof createHearing>[0]['voices'],
		talking: () => room.talks,
		stats,
		setProblem: (part, why) => opts.told({ problem: part, why }),
		changed() {},
		log: (line) => opts.told({ log: line.replace('Error: ', '') })
	});

	function apply(event: Event) {
		const result = step(state, event, { now: clock.now(), newId: () => `id${++n}` });
		state = result.state;
		hearing.listener.forWords(
			rings(state) || (state.routine !== null && isWorkout(state.routine.beats))
		);
		opts.told({
			event: event.type === 'heard' ? event : event.type,
			effects: result.effects.map(effectOf)
		});
		for (const effect of result.effects) perform(effect);
	}
	function perform(effect: Effect) {
		if (effect.type === 'mic') hearing.listener.reset();
		if (effect.type === 'timer')
			clock.set(effect.timer, effect.at, () => apply({ type: 'timeout', timer: effect.timer }));
		if (effect.type === 'clearTimer') clock.clear(effect.timer);
		if (effect.type === 'release') hearing.release(effect.utteranceIds);
		if (effect.type === 'run') opts.told({ recorded: recorded(effect.utteranceIds) });
	}
	function recorded(ids: number[]) {
		const { parts, called } = hearing.recorded(ids);
		const sound = concat(parts);
		return { samples: sound.length, words: wordsIn(sound), called };
	}

	async function push(frame: Float32Array, times: number) {
		for (let i = 0; i < times; i++) {
			if (!state.muted) hearing.listener.push(frame);
			clock.advance!(FRAME_MS);
			if (!room.holds) await hearing.caughtUp();
		}
	}
	const settle = () => new Promise((r) => setTimeout(r, 4));
	return Object.assign(room, {
		hearing,
		stats,
		apply,
		recorded,
		settle,
		state: () => state,
		say(words: string, frames: number) {
			said.push(words);
			return push(frameOf(LOUD + 100 * (said.length - 1)), frames);
		},
		quiet: (frames: number) => push(QUIET, frames),
		/** Whether a sound of 14 dB over the room opens the gate. */
		faint() {
			const before = hearing.listener.stats().vadFrames;
			hearing.listener.push(frameOf(50));
			return hearing.listener.stats().vadFrames > before;
		},
		letGo: () => held.shift()?.(),
		async letAllGo() {
			room.holds = false;
			while (held.length) {
				held.shift()!();
				await settle();
			}
			await hearing.caughtUp();
		},
		change(to: Config) {
			config = to;
			apply({ type: 'settings', settings: machineSettings(to, true, 'removed') });
		}
	});
}
export type Room = ReturnType<typeof createRoom>;
