import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Sound } from '../core/machine/state.ts';
import { notification } from '../core/messages.ts';
import { duration } from '../core/timers/countdown.ts';
import { timerTitle } from '../core/timers/plan.ts';
import type { Timer } from '../core/timers/timers.ts';
import type { Question, TurnRecord } from '../core/types.ts';
import { encodeWav } from './audio.ts';
import { onPath } from './proc.ts';
import { playOn } from './speakers.ts';

// Short tones instead of speech: a chime when Sail starts listening, another when the answer
// is in. They are generated once into the cache, so nothing ships as a binary asset.

export const RATE = 24_000;

/** Notes as [frequency Hz, start s, length s]. */
const TONES: Record<Sound, [number, number, number][]> = {
	wake: [
		[659.25, 0, 0.09],
		[987.77, 0.08, 0.16]
	],
	done: [
		[880, 0, 0.12],
		[1318.5, 0.1, 0.3]
	],
	cancel: [
		[783.99, 0, 0.09],
		[523.25, 0.08, 0.18]
	],
	error: [
		[392, 0, 0.12],
		[311.13, 0.14, 0.22]
	],
	ring: [0, 0.75].flatMap((at) => [
		[1046.5, at, 0.2],
		[1318.5, at + 0.14, 0.2],
		[1567.98, at + 0.28, 0.5]
	])
};

/** In decibels, so every step of the slider sounds as big: 0.4 dB each, and 100 is the loudest. */
const gain = (volume: number) => 0.154 * 10 ** ((volume - 100) / 50);

/** The sound itself, at `RATE` samples a second. */
export const samplesOf = (sound: Sound, volume: number): Float32Array =>
	render(TONES[sound], gain(volume));

function render(notes: [number, number, number][], loudness: number): Float32Array {
	const length = Math.max(...notes.map(([, start, len]) => start + len)) + 0.05;
	const out = new Float32Array(Math.ceil(length * RATE));
	for (const [freq, start, len] of notes) {
		const from = Math.floor(start * RATE);
		const count = Math.floor(len * RATE);
		for (let i = 0; i < count; i++) {
			const t = i / RATE;
			// A soft attack and an exponential fade, with one quiet overtone: a small bell.
			const env = Math.min(1, t / 0.006) * Math.exp((-5 * t) / len);
			const wave = Math.sin(2 * Math.PI * freq * t) + 0.25 * Math.sin(4 * Math.PI * freq * t);
			out[from + i]! += loudness * env * wave;
		}
	}
	return out;
}

export function createFeedback(
	dir: string,
	settings: () => { sounds: boolean; soundVolume: number; notifications: boolean },
	speakers: () => string[]
) {
	const player = onPath('pw-play')
		? (f: string, s: string | null) =>
				[
					'pw-play',
					// The name the voice has: PipeWire remembers a volume per name, and any script is "pw-play".
					['-P', '{ "application.name": "Lull Sail" }', ...(s ? ['--target', s] : []), f]
				] as const
		: onPath('paplay')
			? (f: string, s: string | null) => ['paplay', [...(s ? [`--device=${s}`] : []), f]] as const
			: onPath('aplay')
				? (f: string) => ['aplay', ['-q', f]] as const
				: null;
	const notifier = onPath('notify-send');

	const file = (sound: Sound, volume: number) => {
		const f = path.join(dir, `${sound}-${volume}.wav`);
		if (!fs.existsSync(f)) {
			fs.mkdirSync(dir, { recursive: true });
			fs.writeFileSync(f, encodeWav(samplesOf(sound, volume), RATE));
		}
		return f;
	};

	const run = (command: string, args: readonly string[]) => {
		const child = spawn(command, args, { stdio: 'ignore', detached: true });
		child.on('error', () => {});
		child.unref();
	};

	const warn = (title: string, body: string) => {
		if (!settings().notifications || !notifier) return;
		run(notifier, ['--app-name=Lull Sail', '--urgency=normal', escape(title), escape(body)]);
	};

	return {
		warn,
		play(sound: Sound) {
			const { sounds, soundVolume } = settings();
			if (!sounds || !player) return;
			const f = file(sound, soundVolume);
			void playOn(speakers()).then((where) => {
				for (const speaker of where) {
					const [command, args] = player(f, speaker);
					run(command, args);
				}
			});
		},
		/** Shows the answer, the saved idea or what went wrong. Cancelled turns stay quiet. */
		notify(turn: TurnRecord) {
			if (!settings().notifications || !notifier || turn.status === 'cancelled') return;
			const message = notification(turn);
			if (!message) return;
			run(notifier, [
				'--app-name=Lull Sail',
				`--urgency=${turn.status === 'failed' ? 'normal' : 'low'}`,
				escape(message.title),
				escape(message.body)
			]);
		},
		timeUp(timer: Timer) {
			const time = duration(timer.seconds);
			const what = timer.name ? `${timerTitle(timer)}, ${time}` : time;
			const ago = Math.round((Date.now() - timer.until) / 60_000);
			warn('Time is up', ago > 1 ? `${what}, ${duration(ago * 60)} ago` : what);
		},
		ask(question: Question) {
			if (!settings().notifications || !notifier) return;
			const body = [
				(question.choices ?? []).map((c, i) => `${i + 1}. ${c}`).join('\n'),
				question.detail,
				question.choices
					? 'Say "the first one" or no, or pick in the app.'
					: 'Say yes or no, or answer in the app.'
			].filter(Boolean);
			run(notifier, [
				'--app-name=Lull Sail',
				'--urgency=normal',
				escape(question.title),
				escape(body.join('\n\n'))
			]);
		}
	};
}

/** Notification daemons read a little HTML; provider text must not become markup. */
function escape(text: string): string {
	return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
