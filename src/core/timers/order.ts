import { join, spokenTo } from '../orders/command.ts';
import { languageOf, type Lang } from '../spoken.ts';
import type { WakeWords } from '../wake-name.ts';
import { isNumber, timeIn } from './spoken-time.ts';
import { isTimerTime, type TimerSteering } from './timers.ts';

// Reads "set a timer for ten minutes" and "stop the pasta timer" by fixed rules. Every word has to
// be one of the lists below, except one or two that say what the timer is for. So one word more, as
// in "set a timer for ten minutes and stop the music", sends the whole sentence to the provider.

/** The timer a sentence is about: by its name, by the time it was set to, or all of them. */
export interface Which {
	name: string | null;
	seconds: number | null;
	all: boolean;
	/** "The alarm" may also be the one of the house, so it is a timer only while one rings. */
	alarm: boolean;
}

export type TimerOrder = { lang: Lang } & (
	{ do: 'set'; seconds: number; name: string | null } | { do: TimerSteering | 'left'; which: Which }
);

const list = (words: string) => new Set(words.split(' '));

/** What the listening models write for some of it. "Hey Sail, resume the" runs together. */
const MISHEARD: [RegExp, string][] = [
	[/^started (?=an? |#|\w+ (?:minute|second|hour))/, 'start '],
	[/^cancell?ed (?=an? |the )/, 'cancel '],
	[/^resumed (?=an? |the )/, 'resume '],
	[/^paused (?=an? |the )/, 'pause '],
	[/^stopped (?=an? |the )/, 'stop '],
	[/(^| )(?:past a|post a|post at) timer(?= |$)/, '$1pasta timer'],
	[/(^| )time of (?=for )/, '$1timer '],
	[/^how long less$/, 'how long left']
];
/** Left out before the sentence is read. */
const FILLER = new RegExp(
	`(?:^| )(?:${[
		'please|can (?:you|u)|could (?:you|u)|would you(?: mind)?|will you|can i|could i|may i|i (?:want|need) you to|(?:id|i would) like(?: you)?(?: to)?|i want|i (?:really )?(?:need|gotta|have) (?:to|have)|i need|ill need(?: you)?(?: to)?|to go off|ill take|lets|',
		'go ahead and|just|quickly|real quick|right now|now|starting now|from now|okay|ok|hey|hi|oh|uh|um|uhm|yes|yeah|thanks|thank you|for me|',
		'for a (?:moment|sec|bit|while)|like|alsjeblieft|alstublieft|graag|kan je|kun je|kan jij|kun jij|kunt u|wil je|wil jij|zou je|zou jij|',
		'kan ik|kun je|mag ik|mag|ik wil|ik heb nodig|willen|even|eens|effe|eventjes|gewoon|vanaf nu|nu|maar|voor mij|euh|uhm|oke|ja|bedankt|dank je|dankje'
	].join('')})(?= |$)`,
	'g'
);
const TIMER = list(
	'timer timers timertje countdown countdowns alarm alarms wekker wekkers wekkertje kookwekker kookwekkers eierwekker aftelklok aftellen counting'
);
const ALARM = list('alarm alarms wekker wekkers wekkertje');
const THE = list(
	'the my that this our its a an another one new quick little short fresh de het mijn die dat deze een nog nieuwe nieuw kleine korte onze'
);
/** With one of these and no verb, it is a timer that is there: "the ten minute timer". */
const KNOWN = list('the my that this our its de het mijn die dat deze onze');
const ALL = list('all both every each alle allebei beide elke');
const FOR = list('for called named voor genaamd');
const SMALL = list('of to at in on about with from van op over met me us it');

const SET = list(
	'set setting start starting put make making create begin wind give do get have take run going up zet zetten stel stellen instellen start starten maak maken doe geef neem begin'
);
const STARTS = list('start starten');
const CARRY = list('turn switch shut put set get take go make zet zetten doe doen laat ga maak');
const STEER: [TimerSteering, Set<string>][] = [
	[
		'stop',
		list(
			'stop stopping stoppen cancel end delete remove clear dismiss kill silence quit scrap off annuleer annuleren verwijder verwijderen wis wissen uit af weg afzetten uitzetten stopzetten schrap'
		)
	],
	[
		'pause',
		list('pause hold freeze suspend pauze pauzeer pauzeren onderbreek stil stilzetten stilstaan')
	],
	[
		'resume',
		list(
			'resume continue unpause start hervat hervatten verder door doorlopen verderlopen aan doorgaan lopen'
		)
	]
];

/** How long is left. This only tells the time, so more words are fine here. */
const LEFT = list(
	'how long much many time minutes seconds left remaining when almost nearly check status hows whats what where wheres ' +
		'hoe lang hoelang hoeveel veel tijd nog resterende wanneer bijna'
);
const AROUND_LEFT = list(
	'is are do does i have has got there still more longer will be done over up finished ready ring go going off end finish need needs doing tell know show see far along run running ' +
		'duurt loopt gaat er heb ik heeft staat te gaan lopen af klaar om moet afgaan zeg toon ding it'
);
const ASKS_LEFT =
	/(?:^| )(?:left|remaining|to go|how|when|almost|nearly|check|status|hows|whats|wheres|nog|resterende|wanneer|bijna|what)(?: |$)/;
/** These name no timer, so they are about one only while one runs. */
const LEFT_ALONE =
	/^(?:how (?:long|much longer|much time|many (?:minutes|seconds))(?: is| are| do i have| have i got)?(?: there)?(?: still)?(?: left| remaining| to go)?|(?:whats|time) (?:left|remaining)|hoe ?(?:lang|veel tijd)(?: is er| heb ik| duurt het)? nog(?: over)?|(?:hoeveel )?resterende tijd)$/;

/** Words that a name never has: the sentence says more than what the timer is for. */
const NO_NAME = list(
	'and then or but if when after before until till while not no dont doesnt never except only instead is was are be it he she they we you i im ive them there here ' +
		'later today tomorrow tonight morning evening noon midnight oclock again more less longer shorter same other first second last next minute minutes hour hours seconds time length half quarter ' +
		'sail sale sales sell cell music song playlist sleep volume lights light play stop start remind reminder call tell say wake open close ' +
		'en dan of als na tot niet geen nooit behalve alleen zodra terwijl wordt was zijn hij zij ze ik je jij wij hem haar mij ons hier daar ' +
		'straks later vandaag morgen vanavond vanmiddag vannacht ochtend weer meer minder langer korter zelfde ander andere eerste tweede laatste volgende minuut minuten uur seconden tijd lengte ' +
		'muziek liedje nummer slaap geluid licht lichten speel herinner herinnering bel vertel wek'
);

/** "Give the timer another five minutes" and "set the oven timer" are about a timer that is there. */
const LONGER =
	/(?:^| )(?:another|nog|nog een|extra) #(?! (?:[a-z]+ )?(?:timer|countdown))|^(?:give|geef) (?:the|my|de|mijn) /;
const DEVICES = list(
	'oven stove microwave dishwasher washer dryer machine tv phone watch kookplaat magnetron vaatwasser wasmachine droogkast droger gsm telefoon'
);

/** "Time me for ten minutes": an order without the word timer. */
const TIME_IT =
	/^(?:time(?: me)?(?: for)?|(?:start )?count(?:ing)?(?: down)?(?: from| for)?|tel(?: af)?(?: vanaf)?|start (?:the )?clock (?:for|at)) #(?: af| down)?$|^# (?:aftellen|timen)$|^tell me when # (?:is|are|has|have) (?:up|over|passed)$|^(?:alert|ping|warn|wake|remind|let|wek|waarschuw|verwittig) (?:me|mij)(?: know)? (?:in|over) #$/;

const DUTCH =
	/(?:^| )(?:zet|zetten|stel|stop (?:de|het|mijn|die)|doe|maak|geef|neem|annuleer|verwijder|wis|pauzeer|pauze|hervat|laat|hoe|hoelang|hoeveel|wanneer|bijna|wekkers?|wekkertje|kookwekkers?|eierwekkers?|timertje|aftelklok|tel|minuten|minuut|minuutjes?|uurtje|halfuur|seconden?|kwartier|kwartiertje|anderhalf|anderhalve|van|voor|nog|graag|alsjeblieft)(?: |$)/;

/** What the timer is for. Null when another word is in the sentence that Sail does not know. */
function nameIn(words: string[], known: (word: string) => boolean): { name: string | null } | null {
	const from = words.findIndex((w) => !known(w));
	if (from < 0) return { name: null };
	let to = from + 1;
	while (to < words.length && !known(words[to]!)) to++;
	const name = words.slice(from, to);
	if (name.length > 2 || !words.slice(to).every(known)) return null;
	if (name.some((w) => NO_NAME.has(w) || isNumber(w) || !/^[a-z]{2,20}$/.test(w))) return null;
	// "For the pasta", "die van de pasta" or "the pasta timer".
	const before = words.slice(0, from).findLast((w) => !THE.has(w)) ?? '';
	const next = words[to] ?? '';
	// "New timer, laundry, 55 minutes."
	const listed = TIMER.has(words[from - 1] ?? '') && (next === '#' || !next);
	const placed =
		listed || FOR.has(before) || /^(?:van|of)$/.test(before) || TIMER.has(next) || next === 'one';
	return placed ? { name: name.join(' ') } : null;
}

/** What to do with the timers, or null when the sentence is about something else. */
export function timerOrder(text: string, wake: WakeWords): TimerOrder | null {
	const whole = join(spokenTo(text, wake).clauses);
	if (!whole || whole.length > 120) return null;
	const lang: Lang = DUTCH.test(whole) ? 'nl' : languageOf(whole);
	const said = MISHEARD.reduce((n, [from, to]) => n.replace(from, to), whole)
		.replace(FILLER, '')
		.replace(FILLER, '')
		.trim()
		.replace(/(^| )(?:carry on|go on|keep going|start counting again)(?= |$)/, '$1resume')
		// "Pastatimer" is one word in Dutch.
		.replace(/(^| )([a-z]{3,})(timers?)(?= |$)/g, '$1$2 $3');
	const none: Which = { name: null, seconds: null, all: false, alarm: false };
	if (LEFT_ALONE.test(said)) return { do: 'left', which: { ...none, all: true }, lang };

	const time = timeIn(said);
	const n = time?.rest ?? said;
	const words = n.split(' ');
	const all = words.some((w) => ALL.has(w));
	const plain = (w: string) =>
		w === '#' || TIMER.has(w) || THE.has(w) || ALL.has(w) || FOR.has(w) || SMALL.has(w);
	const has = (some: Set<string>) => words.some((w) => some.has(w));
	const refers = has(TIMER) || /(?:^| )(?:the|that|die|de) (?:[a-z]+ )?(?:one|van)(?: |$)/.test(n);

	const steers = STEER.filter(([, verbs]) => has(verbs));
	const asks = ASKS_LEFT.test(n);
	// "Pause the timer for five minutes" is not about a timer of five minutes.
	const byTime =
		/# (?:[a-z]+ )?(?:timer|countdown|one|wekker|alarm)|(?:timer|one|die|wekker) (?:of|van) (?:[a-z]+ )?#/;
	if (refers && (!time || byTime.test(n))) {
		const steer = (how: TimerSteering | 'left', verbs: Set<string>[]): TimerOrder | null => {
			const found = nameIn(words, (w) => plain(w) || verbs.some((v) => v.has(w)));
			if (!found || (!has(TIMER) && !found.name && !time)) return null;
			const which = { name: found.name, seconds: time?.seconds ?? null, all, alarm: has(ALARM) };
			return { do: how, which, lang };
		};
		if (asks) return steer('left', [LEFT, AROUND_LEFT]);
		// "Start a ten minute timer" sets one.
		const one = steers.length === 1 ? steers[0]! : null;
		if (one && !(has(STARTS) && (time || !has(KNOWN)))) return steer(one[0], [one[1], CARRY]);
	}

	if (!time || !isTimerTime(time.seconds)) return null;
	if (TIME_IT.test(n)) return { do: 'set', seconds: time.seconds, name: null, lang };
	if (!has(TIMER) || all || LONGER.test(n) || (!has(SET) && KNOWN.has(words[0]!))) return null;
	const found = nameIn(words, (w) => plain(w) || SET.has(w));
	if (!found || found.name?.split(' ').some((w) => DEVICES.has(w))) return null;
	return { do: 'set', seconds: time.seconds, name: found.name, lang };
}
