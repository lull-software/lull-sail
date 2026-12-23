import type { WakeWords } from '../wake-name.ts';
import { languageOf } from '../spoken.ts';
import { join, spokenTo, type Amount, type Command, type QuickCommand } from './command.ts';
import { ABOUT_MUSIC, songQuestion } from './song.ts';
import { partsOf, type Part } from './words.ts';

// Reads an order by fixed rules. A sentence counts only when it is made of the parts in words.ts
// and nothing else, so "turn it up in the kitchen", "don't pause it" and "next song, and open
// Firefox" are not for here: one word that is not in the list sends the whole sentence on.

const DUTCH =
	/(?:^| )(?:zet|doe|maak|speel|sla|muziek|nummer|liedje|lied|geluid|harder|luider|zachter|stiller|omhoog|omlaag|hoger|lager|volgende?|vorige?|pauze|pauzeer|hervat|verder|keihard|procent|wie|wat|welke?|graag)(?: |$)/;

/** What to do at once, or null when the request is for the provider. */
export function quickCommand(text: string, wake: WakeWords): QuickCommand | null {
	const { clauses, called } = spokenTo(text, wake);
	const whole = join(clauses);
	if (!whole || whole.length > 160 || /(?:^| )laat maar(?: zitten)?$/.test(whole)) return null;
	const command = read(whole, wake) ?? withoutReasons(clauses, wake);
	const sure = called || ABOUT_MUSIC.test(whole);
	return command && { ...command, sure, lang: DUTCH.test(whole) ? 'nl' : languageOf(whole) };
}

const read = (n: string, wake: WakeWords) => songQuestion(n) ?? decide(n, wake);

const STATEMENT =
	/^(?:i|im|ive|ill|we|were|my|the|this|this ones|that|thats|its|it|someone|someones|somebody|somebodys|he|hes|she|shes|they|theyre|theres|ik|we|wij|de|het|mijn|dit|dat|er|hij|zij|ze|iemand|onze|ons) (?=\w+ ?\w*)/;
/** Words with which a clause may change the order, add one, or say what it is about. */
const CHANGES = new RegExp(
	'(?:^| )(?:' +
		'not|dont|doesnt|didnt|wasnt|isnt|cant|wont|no|never|but|except|only|if|when|once|until|till|after|before|then|and|or|also|too|instead|' +
		'want|need|wanted|should|would|could|can|may|might|will|ill|please|said|say|saying|mean|meant|asked|later|soon|tomorrow|tonight|minutes?|hours?|seconds?|oclock|' +
		'turn|set|put|make|play|open|start|stop|skip|next|previous|pause|resume|tell|show|find|call me|remind|' +
		'tv|telly|television|lights?|lamps?|heating|heater|thermostat|screen|alarm|timer|video|movie|film|game|radio|podcast|headphones?|earbuds|speakers?|computer|laptop|monitor|microphone|mic|kitchen|bedroom|bathroom|living|room|fan|' +
		'niet|geen|nooit|maar|behalve|alleen|als|wanneer|zodra|tot|na|voor|dan|en|of|ook|liever|wil|wilde|moet|moest|zou|kun|kan|mag|zal|zei|zeg|zeggen|wou|bedoel|vroeg|straks|later|morgen|vanavond|minuten|minuut|uur|seconden|' +
		'zet|doe|maak|speel|stop|volgende?|vorige?|pauze|vertel|zoek|bel me|herinner|' +
		'licht|lichten|lamp|lampen|verwarming|scherm|wekker|filmpje|spel|koptelefoon|oortjes|boxen|box|luidsprekers?|keuken|slaapkamer|badkamer|woonkamer|living|kamer|dampkap' +
		')(?: |$)|\\d'
);

function withoutReasons(clauses: string[], wake: WakeWords): Command | null {
	const order = join(clauses.filter((c) => !isReason(c)));
	// "The oven is too hot, turn it down": what comes first can say what "it" is.
	const thing = /^(?:the|my|that|this|de|het|mijn|die|dat|onze|ons) /.test(clauses[0]!);
	if (thing && isReason(clauses[0]!) && !ABOUT_MUSIC.test(order)) return null;
	return order === 'play' || order === 'speel' ? null : read(order, wake);
}

/** "I'm on the phone", next to an order. It says why, so the order stands by itself. */
const isReason = (clause: string) => {
	const said = clause.replace(/^(?:(?:oh|ooh|okay|ok|oke|ja|yeah|uh|um|euh|sorry|man) )+/, '');
	return STATEMENT.test(said) && !CHANGES.test(said) && said.split(' ').length <= 9;
};

function decide(n: string, wake: WakeWords): Command | null {
	const found = partsOf(n, wake);
	if (!found) return null;
	const { parts, percent } = found;
	const has = (...some: Part[]) => some.some((p) => parts.has(p));
	/** At least one of `some`, and besides those only what `rest` allows. */
	const only = (some: Part[], ...rest: Part[]) =>
		has(...some) && [...parts].every((p) => some.includes(p) || p === 'filler' || rest.includes(p));
	const named = has('music', 'volume');

	const up: Part[] = ['up', 'louder', 'blast', 'bump', 'tooQuiet'];
	const down: Part[] = ['down', 'quieter', 'tooLoud'];
	const verbs: Part[] = ['turn', 'verb'];
	const steered = has(...up, ...down);
	if (percent !== null) {
		// "Up by 20" is a step and "up 20" may be one. "Up to 20" is not.
		const placed = has('to', 'on') || (named && !steered);
		const about = named || (has('it') && (steered || / (?:percent|procent)(?: |$)/.test(n)));
		const fits = only(
			['volume', 'music', 'it'],
			...verbs,
			'drop',
			'to',
			'on',
			'back',
			...up,
			...down
		);
		return placed && about && fits ? { do: 'volume_set', percent } : null;
	}
	const amount: Amount = has('lot', 'blast') ? 'lot' : has('bit', 'bump') ? 'bit' : 'normal';
	// "Turn it up" is the volume. "Put it down" and "set it up" are not.
	const target =
		named || (has('it') && (has('turn', 'bump', 'blast') || (has('verb') && amount !== 'normal')));
	const around: Part[] = [...verbs, 'some', 'volume', 'music', 'it', 'bit', 'lot'];
	if (only(up, ...around, 'is') && (!has('is') || has('tooQuiet'))) {
		const whole = has('louder', 'tooQuiet') || target || n === 'keihard';
		return whole ? { do: 'volume_up', amount } : null;
	}
	if (only(down, ...around, 'is') && (!has('is') || has('tooLoud'))) {
		return has('quieter', 'tooLoud') || target ? { do: 'volume_down', amount } : null;
	}
	if (only(['drop'], 'volume', 'music', 'bit', 'lot') && named) {
		return { do: /drop|reduce|verlaag/.test(n) ? 'volume_down' : 'volume_up', amount };
	}
	const which: Part[] = ['music', 'song', 'it'];
	if (only(['pause'], ...verbs, 'bit', ...which)) return { do: 'pause' };
	if (
		only(['stop', 'off', 'hold'], ...verbs, 'bit', 'playing', ...which) &&
		has('music', 'song', 'playing')
	) {
		return { do: 'pause' };
	}
	if (only(['resume'], ...verbs, 'back', 'go', ...which)) return { do: 'resume' };
	if (only(['goOn'], ...verbs, 'start', 'on', 'go', ...which) && has('music', 'song', 'start')) {
		return { do: 'resume' };
	}
	if (only(['start'], 'music', 'back', 'on') && (has('music') || n === 'play' || n === 'speel')) {
		return { do: 'resume' };
	}
	if (only(['on'], ...verbs, 'music', 'back') && has('music') && has('back')) {
		return { do: 'resume' };
	}
	// "Skip the next song" is about the one after this. "Sla hem" without "over" is "hit him".
	if (has('skip', 'sla') && has('next')) return null;
	if (has('sla') !== has('over')) return null;
	const onward: Part[] = [...verbs, 'go', 'on', 'start', 'over', 'disliked', ...which];
	if (only(['next', 'skip', 'sla'], ...onward)) return { do: 'next' };
	if (only(['previous'], ...verbs, 'song', 'it', 'go', 'back', 'on', 'start', 'liked')) {
		return { do: 'previous' };
	}
	if (only(['last'], ...verbs, 'start', 'back', 'liked') && has('back')) return { do: 'previous' };
	return null;
}
