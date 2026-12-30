import type { Steering } from '../machine/state.ts';
import { sentences } from '../spoken.ts';
import { GREETINGS, nameWords, withoutName, type WakeWords } from '../wake-name.ts';

// What the user says to a workout while it runs. The whole sentence must be one of these.

/** `skip` leaves a set out, with its rest. `leave` does so with the whole exercise. */
export type Guide = Steering | 'skip' | 'leave' | 'left';

export const SAID: Record<'en' | 'nl', Record<Guide, string[]>> = {
	en: {
		pause: ['pause', 'pause it', 'pause the workout', 'hold on', 'wait', 'wait a moment'],
		resume: ['go on', 'continue', 'resume', 'carry on', 'keep going', "I'm back"],
		next: [
			'next',
			'done',
			"I'm done",
			'all done',
			'finished',
			"I'm finished",
			'ready',
			"I'm ready"
		],
		skip: ['skip', 'skip it', 'skip this', 'skip this one', 'skip this set', 'skip the rest'],
		leave: ['skip this exercise', 'skip the exercise', 'next exercise'],
		back: ['back', 'go back', 'one back', 'previous'],
		left: ['how long left', 'how long is left', 'how much longer', 'how much time is left'],
		stop: ['stop the workout', 'stop my workout']
	},
	nl: {
		pause: ['pauze', 'even pauze', 'wacht even', 'even wachten'],
		resume: ['ga door', 'ga verder', 'we gaan verder'],
		next: ['klaar', 'ik ben klaar', 'volgende', 'gedaan'],
		skip: ['sla over', 'sla deze over', 'overslaan'],
		leave: ['volgende oefening', 'sla deze oefening over'],
		back: ['terug', 'ga terug', 'vorige'],
		left: ['hoe lang nog', 'hoeveel tijd nog'],
		stop: ['stop de training', 'stop de workout']
	}
};

/** What the listening models write for one of them. */
const MISHEARD: [string, Guide][] = [['how long less', 'left']];

const plain = (words: string[]) =>
	words
		.filter((w) => !GREETINGS.has(w))
		// The listening model may write a short word many times.
		.filter((w, i, all) => w !== all[i - 1])
		.join(' ')
		.replace(/^i am /, 'im ');
const MEANS = new Map([
	...MISHEARD,
	...Object.values(SAID).flatMap((all) =>
		Object.entries(all).flatMap(([guide, phrases]) =>
			phrases.map((p) => [plain(nameWords(p)), guide as Guide] as const)
		)
	)
]);

const AROUND =
	/^(?:and|now|please|just|lets|en|nu) | (?:please|now|then|again|nu|maar|alsjeblieft)$/g;

export function guideWord(text: string, wake: WakeWords): { guide: Guide; named: boolean } | null {
	const words = withoutName(text, wake);
	const said = plain(words);
	const guide = MEANS.get(said) ?? MEANS.get(said.replace(AROUND, ''));
	return guide ? { guide, named: words.length < nameWords(text).length } : null;
}

/** Sail said this itself, as a sentence of its own. */
export const saidBySail = (text: string, said: string): boolean =>
	sentences(said).some((s) => nameWords(s).join(' ') === nameWords(text).join(' '));
