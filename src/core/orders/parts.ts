import { quietReply } from '../spoken.ts';
import { normalize } from '../text.ts';

// "Pause the music and set a timer for ten minutes" asks for two things. Sail does them itself only
// when it knows every part, so "a recipe with salt and pepper" goes to the provider in one piece.

const JOIN = '(?:and then|and also|oh and|and|then|also|plus)';
const JOINED = new RegExp(`(?:[.,;?!]\\s*|\\s+)${JOIN}[\\s,]+|[.;?!]\\s+(?=\\S)`, 'i');
const LISTED = new RegExp(`${JOINED.source}|,\\s+`, 'i');
const FIRST = new RegExp(`^\\s*(?:${JOIN}[\\s,]+)+`, 'i');
/** Says nothing by itself: "Okay, so, pause the music". */
const NOTHING =
	/^(?:(?:uh|um|oh|ah|ok|okay|so|well|now|right|alright|hey|hi|hello|sail|please|thanks|thank you|yes|yeah|yo|ugh|man|also|and|good (?:morning|afternoon|evening|night)) ?)+$/;
/** Points back at an earlier part: "will it rain in Dublin, and what time is it there". */
const POINTS_BACK = /(?:^| )(?:who|whose|there$)/;
/** The rest waits for this part: "if it rains, stop the music", "wait ten minutes and play it". */
const COMES_FIRST =
	/^(?:if (?!you )|when(?! (?:is|will|do|does|did|are|am|was)(?: |$))(?!s )|once |unless |until |after |before |while |wait |as soon as )/;
const MOST = 4;

/** The things a sentence may ask, one after the other. One when nothing joins them. */
export function partsOfRequest(text: string, commas = false): string[] {
	const said = text.replace(FIRST, '');
	const parts = said
		.split(commas ? LISTED : JOINED)
		.map((part) => part.trim())
		.filter((part) => normalize(part) && !NOTHING.test(normalize(part)));
	const depends = parts.some((part, i) => {
		const words = normalize(part);
		return COMES_FIRST.test(words) || (i > 0 && POINTS_BACK.test(words));
	});
	return depends || parts.length < 2 || parts.length > MOST ? [said] : parts;
}

/** One answer from several. Orders that were carried out are said aloud only next to a real answer. */
export function together(replies: readonly string[]): string {
	const quiet = replies.map(quietReply);
	if (quiet.every((q) => q !== null)) return `✓ ${quiet.join(' ')}`;
	return replies.map((reply, i) => quiet[i] ?? reply).join('\n');
}

export interface Known {
	/** Carries it out. Without it, only the provider can. */
	act?: unknown;
	/** What Sail looked up, for when the provider has to answer. */
	found?: string;
}

/**
 * What Sail does for a sentence: one thing, or several when it knows every one of them. Not `whole`
 * when it only looked up a part, for the provider that answers.
 */
export async function stepsOf<Step extends Known>(
	text: string,
	stepFor: (text: string) => Promise<Step | null>,
	/** The rules know the whole sentence, as in "turn it down and keep it low". */
	isOne: (text: string) => boolean
): Promise<{ steps: Step[]; whole: boolean }> {
	const looked: Step[] = [];
	for (const parts of isOne(text) ? [] : [partsOfRequest(text), partsOfRequest(text, true)]) {
		if (parts.length === 1) continue;
		const steps = (await Promise.all(parts.map(stepFor))).filter((step) => step !== null);
		if (steps.length === parts.length && steps.every((step) => step.act))
			return { steps, whole: true };
		if (!looked.length) looked.push(...steps.filter((step) => step.found));
	}
	if (looked.length) return { steps: looked, whole: false };
	const step = await stepFor(text.replace(FIRST, ''));
	// The intent model hears "next song, and remember this one" as an order to skip.
	const half = step && !step.found && !isOne(text) && new RegExp(` ${JOIN} `, 'i').test(text);
	return { steps: step && !half ? [step] : [], whole: true };
}
