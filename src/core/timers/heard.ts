import { knows, list, nameIn } from '../lookup/words.ts';
import { withoutTheName } from '../orders/command.ts';
import type { WakeWords } from '../wake-name.ts';
import type { TimerOrder } from './order.ts';
import { isNumber, timeIn } from './spoken-time.ts';
import { isTimerTime } from './timers.ts';

// "Noodles just went in, shout in eight minutes": no rule knows that sentence, but the intent model
// hears a timer in it. Sail starts one when it knows every word, except the ones that say what the
// timer is for.

const TIMER = list(`
	# timer timers countdown clock count counting down beep ping ring alert shout yell buzz nudge warn remind reminder
	wake call tell holler notify poke chime bell alarm time timing track eye keep start starting set setting put
	begin run running ready done finished passed over up gone off new short quick
	in out into on went goes need needs needed takes long has have cook cooking cooks boil
	boiling simmer simmering bake baking steep steeping rest resting nap break go going it them they its theyre
	oven pot pan water stove side starts when after then make made once kick hold wait stay work say said mark hit
	lets have gotta must should thats that this there here second good great perfect fire away ok sound signal noise only mind letting ends
	turn off flip check
`);
/** With one of these it asks for more than a timer, or for a change to one that runs. */
const MORE = list(`
	and or if until unless every each daily not dont never no stop cancel pause resume left more another longer extra
	add less instead at oclock tomorrow tonight today morning evening ago last first yesterday
	how why what whats which who where
`);
const known = knows(TIMER);
/** "Remind me to take my pills", but not "take ten minutes for it". */
const knownInReminder = knows(TIMER, list('take'));
/** "For the rice", "remind me to check the rice". */
const BEFORE = list('for the my to of');
/** "Rice, ten minutes", "rice needs ten minutes", "rice is on". */
const AFTER = list('# need needs takes take is are has have in on went goes just');

/** The timer in a sentence that the model took for one. Null when it says more than that. */
export function timerHeard(text: string, wake: WakeWords): TimerOrder | null {
	const time = timeIn(withoutTheName(text, wake));
	if (!time || !isTimerTime(time.seconds)) return null;
	const said = time.rest.split(' ');
	if (said.some((w) => MORE.has(w))) return null;
	const reminder = said.some((w) => /^remind/.test(w)) && said.includes('to');
	const understood = reminder ? knownInReminder : known;
	// "Remind me in ten minutes to turn it off" says what for, but not in a word.
	if (said.every(understood)) {
		if (reminder) return null;
		return { do: 'set', seconds: time.seconds, name: null, lang: 'en' };
	}
	const found = nameIn(said, understood, 2);
	if (!found || !/^[a-z]{2,20}(?: [a-z]{2,20})?$/.test(found.name)) return null;
	const words = found.name.split(' ');
	const next = said[said.lastIndexOf(words.at(-1)!) + 1];
	const placed = BEFORE.has(found.before) || (!found.before && (!next || AFTER.has(next)));
	if (!placed || words.some(isNumber)) return null;
	// "Tea's in" is about the tea.
	const name = new RegExp(`\\b${found.name.slice(0, -1)}['’]s\\b`, 'i').test(text)
		? found.name.slice(0, -1)
		: found.name;
	return { do: 'set', seconds: time.seconds, name, lang: 'en' };
}
