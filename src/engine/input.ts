import type { Config } from '../core/config.ts';
import { microphone, wavFile, type AudioSource, type EchoRemoval } from './audio.ts';
import { paths } from './paths.ts';
import { echoOutput } from './speakers.ts';

// Where the sound comes from: the microphone, which is closed while Sail is muted and tried again
// when it fails, or a WAV file for tests.

export type AudioInput = { kind: 'mic' } | { kind: 'file'; file: string; realtime: boolean };

export interface Input {
	/** A fast file replay: time moves with the samples. */
	readonly audioClock: boolean;
	on(): void;
	/** A file goes on: its frames are ignored while muted. */
	off(): void;
	/** The echo canceller runs, for some output. */
	cancelsEcho(): boolean;
	/** The voice plays where the microphone hears it, so the canceller has to be on that output. */
	followEcho(): Promise<void>;
	/** Starts the microphone again with the settings as they are now. */
	renew(): void;
	stop(): void;
}

/** Only while Sail may be talked over: the canceller costs about 1% of a core. */
export const removesEcho = ({ speak }: Config): boolean => speak.enabled && speak.talkOver;

const RETRY_MS = 5000;

export function createInput(opts: {
	from: AudioInput;
	config(): Config;
	muted(): boolean;
	onFrame(frame: Float32Array): Promise<void> | void;
	/** The sound was or will be cut off, so half a sentence is not to be finished. */
	onBreak(): void;
	/** The file is over. */
	onEnd(error: Error | null): void;
	setProblem(message: string | null): void;
	changed(): void;
	log(line: string): void;
}): Input {
	const { from, config } = opts;
	let source = open();
	let running = false;
	/** Goes up at each start and stop, so a recorder that ends late is not taken for the new one. */
	let generation = 0;
	let retry: NodeJS.Timeout | undefined;
	let broken = false;
	let echoFailed = false;

	function open(): AudioSource {
		if (from.kind === 'file') return wavFile(from.file, from.realtime);
		const { speakers } = config();
		const echo: EchoRemoval = {
			output: () => echoOutput(speakers),
			file: paths.echoConfig,
			failed: (reason) => {
				echoFailed = true;
				opts.log(`echo canceller: ${reason}. Sail can be talked over on headphones only.`);
			}
		};
		return microphone(config().microphone, removesEcho(config()) ? echo : null);
	}

	const onFrame = (frame: Float32Array) => {
		if (broken) {
			broken = false;
			opts.setProblem(null);
			opts.changed();
		}
		return opts.onFrame(frame);
	};

	function on() {
		clearTimeout(retry);
		if (running) return;
		running = true;
		const mine = ++generation;
		opts.onBreak();
		source.start(onFrame, (error) => {
			if (mine !== generation) return;
			running = false;
			if (from.kind === 'file') return opts.onEnd(error);
			if (!error) return;
			broken = true;
			opts.log(`microphone: ${error.message}`);
			opts.setProblem(error.message);
			opts.changed();
			// PipeWire restarts, a USB microphone comes back: try again while unmuted.
			retry = setTimeout(() => !opts.muted() && on(), RETRY_MS);
		});
	}

	function off() {
		clearTimeout(retry);
		if (from.kind === 'file' || !running) return;
		generation++;
		running = false;
		source.stop();
		opts.onBreak();
	}

	return {
		audioClock: source.audioClock,
		on,
		off,
		cancelsEcho: () => !!source.cancels?.(),
		async followEcho() {
			if (from.kind === 'file' || echoFailed || !removesEcho(config())) return;
			const output = await echoOutput(config().speakers).catch(() => null);
			if (output && output !== source.cancels?.() && running) {
				off();
				on();
			}
		},
		renew() {
			if (from.kind === 'file') return;
			const was = running;
			off();
			echoFailed = false;
			source = open();
			if (was) on();
		},
		stop() {
			clearTimeout(retry);
			generation++;
			source.stop();
		}
	};
}
