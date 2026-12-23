import type { WakeWords } from '../wake-name.ts';
import { readPercent } from './percent.ts';

// The words an order may be made of, in English and Dutch.

export type Part = keyof typeof PARTS;

export const PARTS = {
	filler:
		'nah|nope|shh|sh|sst|ssst|oei|pff|pfff|hmm|yep|sure|great|perfect|oops|wow|jawel|dear|darling|love|honey|mate|lieverd|schat|schatje|hang on|if you would|if you can|i want|please to|id like|mag ik|kunnen we|ik wil|allee|zeg(?! (?:het|dat|iets|eens))|even wachten|please|can you|could you|would you|will you|you can|would you mind|can we|just|okay|ok|hey|hi|oh|ooh|' +
		'uh|um|uhm|ah|ugh|now|right now|then|so|yes|yeah|yo|no|wait|hold on|a second|a sec|for a second|' +
		'for a sec|for a minute|for a moment|for me|like|thanks|thank you|maybe|quickly|go ahead and|' +
		'i want you to|im back|really|man|dude|a|an|alright|all right|come on|oh my god|god|jeez|' +
		'alsjeblieft|alstublieft|graag|kan|kan je|kun je|kan jij|kun jij|kunt u|wil je|wil jij|zou je|' +
		'zou jij|mag|maar|eens|even|effe|eventjes|nu|dan|ja|nee|wacht|euh|eh|uhm|nou|he|hey|oke|toch|gewoon|' +
		'bah|amai|bedankt|dank je|je mag|kunnen|voor mij|snel|allez|god|jezus',
	turn: 'turn|zet|doe|draai|zetten|doen|draaien',
	verb: 'take|get|move|quiet|quieten|neem|haal|gooi|put|set|make|bring|have|maak|breng|maken',
	drop: 'drop|reduce|raise|increase|verhoog|verlaag',
	volume:
		'(?:the |my |its |het |de )?(?:music |muziek)?(?:volume|sound|geluid)' +
		'(?: (?:of|on) (?:the |this |my )?(?:music|song)| van (?:de |het |dit |deze )?(?:muziek|nummer|liedje))?',
	music: '(?:of |van )?(?:the |this |that |my |de |die |deze |mijn |onze )?(?:music|tunes|muziek)',
	song: '(?:the |this |that |a |one |de |het |dit |dat |deze |die |een )?(?:song|track|tune|nummer|liedje|lied|plaat|plaatje)',
	it: 'it|this|that|this one|that one|het|hem|dit|dat|deze|die',
	up: 'up|omhoog|hoger|higher|op omhoog',
	down: 'down|omlaag|lager|lower|naar beneden',
	/** Only in front of "too loud": "that is the next song" is no order. */
	is: 'is|thats|that is|this is|its|it is|dat is|dit is|het is|staat|dat staat|het staat',
	playing: 'met spelen|met afspelen|met de muziek',
	louder: 'more loud|meer volume|more volume|louder|harder|luider',
	quieter:
		'heel zacht|heel stil|more quiet|less volume|minder volume|quieter|softer|stiller|zachter|less loud|minder luid|minder hard',
	blast: 'crank|crank up|pump up|blast|keihard|loeihard',
	bump: 'bump|nudge',
	tooQuiet:
		'too quiet|too soft|its too quiet|its too soft|te stil|te zacht|het is te stil|het is te zacht|' +
		'i can (?:barely|hardly|not|not even) hear (?:it|this|anything|the music)|i cant (?:even )?hear (?:it|this|anything|the music)|' +
		'ik hoor (?:het |de muziek )?(?:bijna |amper |haast )?(?:niks|niets|niet)|ik hoor (?:het|de muziek) (?:bijna|amper|nauwelijks)(?: niet)?',
	tooLoud:
		'te hard|te luid|too loud|its too loud|thats too loud|this is too loud|the music is too loud|thats loud|its so loud|thats so loud|its loud|' +
		'te luid|te hard|dat is luid|dat is te luid|dat is te hard|het is te luid|het is te hard|dat staat te hard|' +
		'het staat te hard|de muziek staat te hard|de muziek is te luid|dat is hard|wat staat dat hard',
	bit:
		'nog een klein beetje|nog een beetje|a wee bit|een pietsie|een pietsje|a bit|a little|a little bit|a tiny bit|a tiny little bit|tiny bit|a touch|a notch|a tad|slightly|a smidge|somewhat|' +
		'een beetje|beetje|een klein beetje|een heel klein beetje|een tikkeltje|een tikje|een tikkie|iets|ietsje|ietsjes|' +
		'een ietsje|een fractie|een streepje',
	/** "Wat harder" is a plain louder. */
	some: 'wat',
	lot:
		'a lot|a whole lot|way|way way|much|much much|right|all the way|loads|a good bit|far|' +
		'veel|heel veel|een heel stuk|heel wat|een stuk|een flink stuk|flink|stukken|een pak|fors',
	to: 'to|at|naar|tot',
	hold: 'hold',
	pause:
		'pause|pausing|pauze|pauzeer|pauzeren|on pause|op pauze|stop playing|stop met spelen|stop met afspelen',
	stop: 'stop|stopping|cut|kill|shut|stoppen|stopzetten|stop maar met',
	off: 'off|uit|af|uitzetten|afzetten|stil',
	resume:
		'un pause|off pause|van pauze|van de pauze|resume|unpause|keep playing|continue playing|carry on playing|resume playing|start playing again|' +
		'speel verder|speel door|verder spelen|verder laten spelen|verder afspelen|hervat|hervatten',
	/** After an answer these mean "tell me more", so they need the music with them. */
	goOn:
		'continue|carry on|keep going|go on|carry on with|continue with|go on with|keep|ga verder|ga door|verder|verder met|' +
		'ga verder met|ga maar verder met|ga door met|ga maar door met',
	start: 'start|starten|play|speel|afspelen',
	on: 'on|aan|op|aanzetten|opzetten',
	back: 'where (?:we|i|you|it) (?:left off|stopped)|waar (?:we|ik|je|het) (?:gestopt|gebleven) (?:was|waren|waart)|back|again|terug|weer|opnieuw|weer terug|nog eens|nog een keer|back again',
	next:
		'the following|the following song|the following track|move on to the following|(?:move on to |go to )?the following (?:song|track)|next|the next|next one|the next one|go to the next|go to the next one|on to the next|onto the next|' +
		'skip to next|skip to the next|skip to the next one|move on to the next|' +
		'volgende|de volgende|het volgende|volgend|naar de volgende|naar het volgende|ga naar de volgende|ga naar het volgende|' +
		'(?:go to |play |on to |skip to )?the next (?:song|track)|(?:ga |spring |skip )?naar het volgende (?:nummer|liedje|lied)',
	skip: 'skip|skippen|overslaan|skip over',
	sla: 'sla',
	over: 'over',
	previous:
		'skip back|go back one|(?:terug naar )?het (?:nummer|liedje) van daarnet|het (?:nummer|liedje) van (?:hiervoor|daarvoor)|that previous|die vorige|previous|the previous|previous one|the previous one|go back to the previous|go back to the previous one|' +
		'back to the previous|back to the previous one|go back to the last|' +
		'vorige|de vorige|het vorige|vorig|dat vorige|terug naar de vorige|terug naar het vorige|naar de vorige|naar het vorige|' +
		'(?:go back|back|go) (?:a|one) (?:song|track)|one (?:song|track) back|' +
		'(?:go )?back to the (?:song|track|one) before(?: (?:this|that|it))?(?: one)?|the (?:song|track|one) before (?:this|that|it)(?: one)?|' +
		'(?:ga )?(?:een|1) (?:nummer|liedje) terug|eentje terug|het (?:nummer|liedje) (?:hiervoor|ervoor)',
	last: 'last (?:song|track)|that last one|the last song|the last track|the last one|that last song|het laatste nummer|het laatste liedje',
	go: 'hear|horen|laat|go|ga|spelen|gaan|laten',
	disliked:
		'not this again|not this one again|niet dit weer|niet dit nummer weer|niet weer dit(?: nummer| liedje)?|(?:i )?(?:hate|dont like|do not like|cant stand) (?:this one|this song|this track|that song|this|it)|not this(?: one| song)?|' +
		'boring|(?:ik )?(?:haat|vind) (?:dit nummer|dit liedje|dit)(?: niks| niet leuk| stom)?|niet (?:dit nummer|dit liedje|dit|deze)',
	liked:
		'(?:i )?(?:like|liked|love|loved) (?:that one|that song|that|it)|(?:ik )?vond (?:dat|die) (?:leuk|goed|mooi)'
};

/** The phrases of a part, split at each `|` outside brackets. */
function phrases(part: string): string[] {
	const found = [''];
	let depth = 0;
	for (const c of part) {
		depth += c === '(' ? 1 : c === ')' ? -1 : 0;
		if (c === '|' && !depth) found.push('');
		else found[found.length - 1] += c;
	}
	return found;
}

/** Each phrase by itself: `a|a bit` as one would stop at "a". */
const MATCHERS = (Object.entries(PARTS) as [Part, string][]).flatMap(([part, all]) =>
	phrases(all).map((phrase) => [part, new RegExp(`${phrase}(?= |$)`, 'y')] as const)
);

/** The parts a sentence is made of, in order, or null when it holds anything else. */
export function partsOf(
	n: string,
	wake: WakeWords
): { parts: Set<Part>; percent: number | null } | null {
	const parts = new Set<Part>();
	let percent: number | null = null;
	for (let i = 0; i < n.length;) {
		const number = readPercent(n.slice(i));
		if (number) {
			if (percent !== null) return null;
			percent = number.percent;
			i += number.length + 1;
			continue;
		}
		let longest = 0;
		let part: Part = 'filler';
		for (const [p, re] of MATCHERS) {
			re.lastIndex = i;
			const length = re.exec(n)?.[0].length ?? 0;
			if (length > longest) [longest, part] = [length, p];
		}
		if (!longest) {
			const word = /^[^ ]+/.exec(n.slice(i))![0];
			if (word !== 'sail' && !wake.names.has(word)) return null;
			longest = word.length;
		}
		parts.add(part);
		i += longest + 1;
	}
	return { parts, percent };
}
