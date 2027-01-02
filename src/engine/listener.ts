import sherpa from 'sherpa-onnx-node';
import { concat, FRAME, SAMPLE_RATE } from './audio.ts';

// The always-on part. A loudness gate in front of Silero VAD: frames well under the room's
// noise floor never reach the model, so a quiet room costs almost nothing.

/** Frames kept while the gate is shut, so the start of a word is not cut off (256 ms). */
const PRE_ROLL = 8;
/** Frames the gate stays open after the last loud one, so the VAD hears the speech end (800 ms). */
const HANGOVER = 25;
/** How far above the noise floor a frame must be to open the gate. */
const OPEN_DB = 9;
/** Below this a frame is silence, whatever the floor says. */
const ABSOLUTE_MIN_DB = -62;
/** Silence after which the speech so far is passed on, in case that was all of it. */
const PAUSE_S = 0.1;
/** What is kept from before the VAD is sure of speech: it takes 250 ms, plus some of the room. */
const LEAD_FRAMES = 14;
/** The silence that ends a word, of which this much is left out again (320 ms). */
const TAIL_FRAMES = 10;
/** Longer speech is no short order, so it is not passed on at a pause (5 s). */
const MAX_AHEAD_FRAMES = 156;

/**
 * What is left of Sail's own voice comes in bursts. Somebody who talks is as loud for this many of
 * the last frames (0.13 s in 0.26 s, as in "stop") ...
 */
const SURE_FRAMES = 4;
const SURE_WITHIN = 8;
/** ... or goes on for this many of them, however loud (0.8 s in 1 s). */
const STEADY_FRAMES = 24;
const STEADY_WITHIN = 32;

export interface ListenerStats {
	frames: number;
	/** Frames the loudness gate let through to the VAD. */
	vadFrames: number;
	segments: number;
	noiseFloorDb: number;
}

export interface Listener {
	push(frame: Float32Array): void;
	/** Ends any speech in progress, as at the end of a file. */
	flush(): void;
	reset(): void;
	/**
	 * Listens for single words, such as "skip". The VAD drops the shortest and cuts the first sound
	 * off others, so shorter ones count too, and each comes with the sound from just before it.
	 */
	forWords(on: boolean): void;
	/** Tells of speech only once it was this loud for a while, or went on. Null tells at once. */
	sureAt(db: number | null): void;
	/** Asks this many dB more of a frame to open the gate. */
	raise(db: number): void;
	readonly speaking: boolean;
	/** Speech right now, without the half second that `speaking` waits. */
	readonly voiced: boolean;
	stats(): ListenerStats;
}

/** How loud a frame is, in dB under the loudest there is. */
export function loudness(frame: Float32Array): number {
	let sum = 0;
	for (let i = 0; i < frame.length; i++) sum += frame[i]! * frame[i]!;
	return 10 * Math.log10(sum / frame.length + 1e-12);
}

type Vad = InstanceType<typeof sherpa.Vad>;

export function createListener(opts: {
	vadModel: string;
	onSpeechStart: () => void;
	onSegment: (samples: Float32Array) => void;
	/** The speaker paused. `samples` holds the speech so far, and either of the other two follows. */
	onPause?: (samples: Float32Array) => void;
	onGoOn?: () => void;
}): Listener {
	const detector = (minSilenceDuration: number, minSpeechDuration: number) =>
		new sherpa.Vad(
			{
				sileroVad: {
					model: opts.vadModel,
					threshold: 0.5,
					minSpeechDuration,
					minSilenceDuration,
					maxSpeechDuration: 15,
					windowSize: FRAME
				},
				sampleRate: SAMPLE_RATE,
				numThreads: 1,
				provider: 'cpu',
				debug: 0
			},
			30
		);
	const sentences = detector(0.5, 0.25);
	let words: Vad | null = null;
	let vad = sentences;
	const pauses = opts.onPause ? detector(PAUSE_S, 0.1) : null;
	let voiced = false;
	let soFar: Float32Array[] = [];
	const preRoll: Float32Array[] = [];
	let floorDb = -50;
	let extraDb = 0;
	let openFor = 0;
	let speaking = false;
	let sureDb: number | null = null;
	/** Whether `onSpeechStart` knows of the speech under way. */
	let told = false;
	/** How loud the last frames were. */
	const levels: number[] = [];
	const gateDb = () => Math.max(floorDb + OPEN_DB + extraDb, ABSOLUTE_MIN_DB);
	const isSure = () => {
		const least = sureDb;
		if (least === null) return true;
		const gate = gateDb();
		return (
			levels.slice(-SURE_WITHIN).filter((db) => db >= least).length >= SURE_FRAMES ||
			levels.filter((db) => db > gate).length >= STEADY_FRAMES
		);
	};
	const stats: ListenerStats = { frames: 0, vadFrames: 0, segments: 0, noiseFloorDb: floorDb };

	const drain = (whole: Float32Array | null = null) => {
		while (!vad.isEmpty()) {
			const segment = vad.front(false);
			vad.pop();
			stats.segments++;
			opts.onSegment(whole ?? new Float32Array(segment.samples));
			whole = null;
		}
	};

	const feed = (frame: Float32Array) => {
		stats.vadFrames++;
		vad.acceptWaveform(frame);
		const now = vad.isDetected();
		const started = now && !speaking;
		if (started) told = false;
		if (now && !told && isSure()) {
			told = true;
			opts.onSpeechStart();
		}
		speaking = now;
		if (soFar.length <= MAX_AHEAD_FRAMES) soFar.push(frame);
		const ended = vad === words && !vad.isEmpty() && soFar.length <= MAX_AHEAD_FRAMES;
		const whole = ended ? concat(soFar.slice(0, -TAIL_FRAMES)) : null;
		if (!speaking) soFar = soFar.slice(-LEAD_FRAMES);
		if (pauses) listenForPause(pauses, frame, started);
		drain(whole);
	};

	const listenForPause = (pauses: Vad, frame: Float32Array, started: boolean) => {
		pauses.acceptWaveform(frame);
		while (!pauses.isEmpty()) pauses.pop();
		const was = voiced;
		voiced = pauses.isDetected();
		if (!speaking || started || voiced === was) return;
		if (voiced) opts.onGoOn?.();
		else if (soFar.length <= MAX_AHEAD_FRAMES) opts.onPause?.(concat(soFar));
	};

	return {
		get speaking() {
			return speaking;
		},
		get voiced() {
			return voiced;
		},
		push(frame) {
			stats.frames++;
			const db = loudness(frame);
			const loud = db > gateDb();
			levels.push(db);
			if (levels.length > STEADY_WITHIN) levels.shift();
			if (!speaking && !loud) {
				// Follow the floor down at once and up slowly, only while nobody talks.
				floorDb = db < floorDb ? db : floorDb + 0.02 * (db - floorDb);
				stats.noiseFloorDb = floorDb;
			}
			if (loud) openFor = HANGOVER;
			if (openFor > 0 || speaking) {
				if (openFor > 0) openFor--;
				while (preRoll.length) feed(preRoll.shift()!);
				feed(frame);
			} else {
				preRoll.push(frame);
				if (preRoll.length > PRE_ROLL) preRoll.shift();
			}
		},
		flush() {
			vad.flush();
			speaking = false;
			soFar = [];
			drain();
		},
		forWords(on) {
			if (on === (vad === words)) return;
			vad = on ? (words ??= detector(0.5, 0.1)) : sentences;
			vad.reset();
			speaking = false;
		},
		sureAt(db) {
			sureDb = db;
		},
		raise(db) {
			extraDb = db;
		},
		reset() {
			vad.reset();
			pauses?.reset();
			voiced = false;
			soFar = [];
			preRoll.length = 0;
			openFor = 0;
			speaking = false;
		},
		stats: () => ({ ...stats })
	};
}
