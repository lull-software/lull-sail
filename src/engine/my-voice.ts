import fs from 'node:fs';
import path from 'node:path';
import type { Config } from '../core/config.ts';
import type { MyVoice, Speaking } from '../core/protocol.ts';
import {
	average,
	ENROLL_MIN_S,
	ENROLL_SAMPLES,
	parseVoiceprint,
	sameSpeaker,
	score,
	type Voiceprint
} from '../core/voiceprint.ts';
import { SAMPLE_RATE } from './audio.ts';
import { installModel, isInstalled } from './models.ts';
import { paths } from './paths.ts';
import { loadSpeakerModel, SPEAKER_MODEL, type SpeakerModel } from './speaker-model.ts';

// Tells the user from everyone else, and learns what the user sounds like.

/** How long Sail waits for the next sentence while it learns a voice. */
const TEACH_WAIT_MS = 60_000;
/** Sentences of one lesson that match less than this came from two people. */
const SAME_SPEAKER = 0.5;

export function readVoiceprint(file = paths.voiceprint): Voiceprint | null {
	try {
		const print = parseVoiceprint(JSON.parse(fs.readFileSync(file, 'utf8')));
		return print?.model === SPEAKER_MODEL ? print : null;
	} catch {
		return null;
	}
}

export function saveVoiceprint(print: Voiceprint, file = paths.voiceprint) {
	fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
	const tmp = `${file}.tmp`;
	fs.writeFileSync(tmp, JSON.stringify(print), { mode: 0o600 });
	fs.renameSync(tmp, file);
}

export interface VoiceCheck {
	/** Follows the settings and a model that just came in. */
	refresh(): void;
	/** False for everyone when Sail cannot tell, so a missing file or model lets nobody in. */
	isUser(samples: Float32Array): Promise<boolean>;
	readonly learning: boolean;
	learn(samples: Float32Array): Promise<void>;
	teach(who: Speaking): Promise<void>;
	stopLesson(reason: string): void;
	forget(): void;
	status(): MyVoice;
}

export function createVoiceCheck(opts: {
	settings(): Config['myVoice'];
	setProblem(message: string | null): void;
	changed(): void;
}): VoiceCheck {
	const { settings, setProblem, changed } = opts;
	let print = readVoiceprint();
	let model: SpeakerModel | null = null;
	let last: MyVoice['last'] = null;
	let lesson: {
		who: Speaking;
		model: SpeakerModel;
		samples: number[][];
		end: (error: string | null) => void;
	} | null = null;
	let lessonTimer: NodeJS.Timeout | undefined;

	function refresh() {
		const { only } = settings();
		model = only && isInstalled(SPEAKER_MODEL) ? (model ?? loadSpeakerModel()) : null;
		if (!only) last = null;
		setProblem(
			only && !print
				? 'Sail answers only your voice but does not know it, so it ignores everyone. Run: lull-sail my-voice teach'
				: null
		);
	}

	const waitForSample = () => {
		clearTimeout(lessonTimer);
		lessonTimer = setTimeout(
			() => lesson?.end('Sail heard no sentence for a minute, so it stopped. Nothing was saved.'),
			TEACH_WAIT_MS
		);
	};

	refresh();
	return {
		refresh,
		async isUser(samples) {
			const { only, match: enough } = settings();
			if (!only) return true;
			let like = 0;
			try {
				const parts = await model?.(samples);
				if (parts && print) like = score(parts, print);
			} catch (e) {
				setProblem(`Sail could not compare voices (${(e as Error).message}).`);
			}
			const match = like >= enough;
			last = { score: Math.round(100 * like) / 100, match, at: Date.now() };
			changed();
			return match;
		},
		get learning() {
			return lesson !== null;
		},
		async learn(samples) {
			const mine = lesson;
			if (!mine || samples.length < ENROLL_MIN_S * SAMPLE_RATE) return;
			const parts = await mine.model(samples);
			if (!parts || lesson !== mine) return;
			mine.samples.push(average(parts));
			if (mine.samples.length < ENROLL_SAMPLES) waitForSample();
			else mine.end(null);
			changed();
		},
		async teach(who) {
			if (who === 'other' && !print) throw new Error('Teach Sail your own voice first.');
			await installModel(SPEAKER_MODEL);
			if (lesson) throw new Error('Sail is learning a voice already.');
			const teacher = model ?? loadSpeakerModel();
			const samples: number[][] = [];
			try {
				await new Promise<void>((resolve, reject) => {
					const end = (error: string | null) => (error ? reject(new Error(error)) : resolve());
					lesson = { who, model: teacher, samples, end };
					waitForSample();
					changed();
				});
			} finally {
				clearTimeout(lessonTimer);
				lesson = null;
				changed();
			}
			if (!sameSpeaker(samples, SAME_SPEAKER)) {
				throw new Error(
					'The sentences did not all sound like one person. Nothing was saved. Try again with nobody else talking.'
				);
			}
			const learned = average(samples);
			print =
				who === 'me'
					? { model: SPEAKER_MODEL, mine: learned, other: print?.other ?? null }
					: { ...print!, other: learned };
			saveVoiceprint(print);
		},
		stopLesson: (reason) => lesson?.end(reason),
		forget() {
			fs.rmSync(paths.voiceprint, { force: true });
			print = null;
		},
		status: () => ({
			only: settings().only,
			taught: print !== null,
			other: !!print?.other,
			teaching: lesson && { who: lesson.who, done: lesson.samples.length, total: ENROLL_SAMPLES },
			last
		})
	};
}
