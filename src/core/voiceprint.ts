// Whether speech comes from the user, from what a speaker model makes of it: a vector per part
// of a sentence, compared with the average of the sentences the user read out to teach Sail.

export interface Voiceprint {
	/** Vectors of two models cannot be compared. */
	model: string;
	mine: number[];
	/** Someone who sounds like the user, such as a brother. Speech more like theirs never counts. */
	other: number[] | null;
}

/** How much less than the whole sentence its least alike part may match. */
export const PART_SLACK = 0.12;
/** Sentences the user reads out, and the shortest that counts. */
export const ENROLL_SAMPLES = 8;
export const ENROLL_MIN_S = 1.5;

export function unit(v: ArrayLike<number>): number[] {
	const all = Array.from(v);
	const length = Math.hypot(...all);
	return length ? all.map((x) => x / length) : all;
}

export function average(vectors: number[][]): number[] {
	return unit(vectors[0]!.map((_, i) => vectors.reduce((sum, v) => sum + v[i]!, 0)));
}

const likeness = (a: number[], b: number[]) => a.reduce((sum, x, i) => sum + x * b[i]!, 0);

/**
 * How much a sentence sounds like the user, up to 1. Someone who talks right after the user ends
 * up in the same stretch of speech, so one part that is not the user brings the score down.
 */
export function score(parts: number[][], { mine, other }: Omit<Voiceprint, 'model'>): number {
	const weakest = Math.min(...parts.map((p) => likeness(p, mine)));
	const own = Math.min(likeness(average(parts), mine), weakest + PART_SLACK);
	const theirs =
		other && [average(parts), ...parts].some((p) => likeness(p, other) >= likeness(p, mine));
	return theirs ? Math.min(own, 0) : own;
}

/** Every sample must match the others, or someone else talked during the enrolment. */
export function sameSpeaker(samples: number[][], threshold: number): boolean {
	return samples.every(
		(s, i) => likeness(s, average(samples.filter((_, other) => other !== i))) >= threshold
	);
}

const isVector = (v: unknown): v is number[] =>
	Array.isArray(v) && v.length > 0 && v.every((x) => Number.isFinite(x));

export function parseVoiceprint(raw: unknown): Voiceprint | null {
	const { model, mine, other = null } = (raw ?? {}) as Partial<Voiceprint>;
	if (typeof model !== 'string' || !isVector(mine)) return null;
	return other === null || (isVector(other) && other.length === mine.length)
		? { model, mine, other }
		: null;
}
