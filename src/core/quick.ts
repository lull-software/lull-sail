import { findLaterWake, findWake, normalize, type WakeWords } from './phrases.ts';
import { languageOf, type Lang } from './spoken.ts';

// Short orders about the music that plays, which Sail carries out itself instead of asking the
// provider. A sentence counts only when it is made of the parts below and nothing else, so
// "turn it up in the kitchen", "don't pause it" and "next song, and open Firefox" are not for
// here: one word that is not in the list sends the whole sentence to the provider.

export type Amount = 'bit' | 'normal' | 'lot';

export type QuickCommand = (
	| { do: 'volume_up' | 'volume_down'; amount: Amount }
	| { do: 'volume_set'; percent: number }
	| { do: 'pause' | 'resume' | 'next' | 'previous' | 'song' }
) & {
	lang: Lang;
	/** It names Sail or the music. "Louder" alone, after an answer, may be about Sail's voice. */
	sure: boolean;
};

type Part = keyof typeof PARTS;

const PARTS = {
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
function partsOf(n: string, wake: WakeWords): { parts: Set<Part>; percent: number | null } | null {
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

const TENS: Record<string, number> = {
	...{ ten: 10, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70 },
	...{ eighty: 80, ninety: 90, hundred: 100, 'a hundred': 100, 'one hundred': 100, fifteen: 15 },
	...{ tien: 10, twintig: 20, dertig: 30, veertig: 40, vijftig: 50, zestig: 60, zeventig: 70 },
	...{ tachtig: 80, negentig: 90, honderd: 100, vijftien: 15 }
};
const ONES: Record<string, number> = {
	...{ one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 },
	...{ een: 1, twee: 2, drie: 3, vier: 4, vijf: 5, zes: 6, zeven: 7, acht: 8, negen: 9 }
};
const NUMBERS = new Map<string, number>([...Object.entries(TENS), ...Object.entries(ONES)]);
for (const [ten, t] of Object.entries(TENS)) {
	if (t % 10 || t > 90) continue;
	for (const [one, o] of Object.entries(ONES)) {
		NUMBERS.set(`${ten} ${one}`, t + o).set(`${one}en${ten}`, t + o);
	}
}
const NUMBER = new RegExp(
	`^(\\d{1,3}|${[...NUMBERS.keys()].sort((a, b) => b.length - a.length).join('|')})( percent| procent)?(?= |$)`
);

/** A bare number up to 10 may be meant out of ten, so that one is for the provider. */
function readPercent(n: string): { percent: number; length: number } | null {
	const hit = NUMBER.exec(n);
	if (!hit) return null;
	const percent = NUMBERS.get(hit[1]!) ?? Number(hit[1]);
	return percent <= 100 && (hit[2] || percent > 10) ? { percent, length: hit[0].length } : null;
}

const SONG = '(?:song|track|tune|nummer|liedje|lied|plaat)';
const ARTIST = '(?:band|artist|singer|group|artiest|groep|zanger|zangeres)';
const THIS = '(?:this|that|it|dit|dat|deze|die)';
const NOW =
	'(?: (?:now|right now|on|again|here|nu|hier|ook weer|ook alweer|alweer|weer|eigenlijk))*';
const WHAT_SONG = new RegExp(
	'^(?:' +
		[
			`(?:what|which) (?:${SONG}|music) (?:is|am i) (?:${THIS}|playing|on|hearing|listening to)`,
			`(?:whats|what is) (?:playing|${THIS} ${SONG}(?: called)?|the (?:name|title) of (?:the|this|that) ${SONG}|the ${SONG}(?: called)?)`,
			`what (?:is )?(?:this|that|the) ${SONG} (?:is )?(?:called)?`,
			`who (?:sings|is singing) (?:this|that|it)(?: ${SONG})?`,
			`who (?:plays|made|performs|is playing) (?:this|that) ${SONG}`,
			`(?:whos|who is) (?:singing|the ${ARTIST}(?: (?:of|on) (?:this|that) ${SONG})?|${THIS} by|this ${SONG} by|singing (?:this|that)(?: ${SONG})?)`,
			`(?:the )?(?:name|title) of (?:this|that) ${SONG}`,
			`(?:what|which) ${ARTIST} is (?:this|that|it|playing|singing)`,
			`(?:welk|welke|wat voor) (?:${SONG}|${ARTIST}|muziek) (?:is )?(?:dit|dat|speelt er|staat er (?:nu )?op|hoor ik)(?: is)?`,
			`van wie (?:is )?(?:dit|dat)(?: ${SONG})?(?: is)?`,
			`wie (?:zingt|zong) (?:er|dit|dat|hier)(?: ${SONG})?`,
			`wie is de ${ARTIST}`,
			`wat (?:speelt er|staat er (?:nu )?op|hoor ik|is dit voor (?:een )?(?:${SONG}|muziek)|voor (?:${SONG}|muziek) is dit)`,
			`hoe heet (?:dit|dat|het|deze|die|de) (?:${SONG}|${ARTIST})`,
			`wat is (?:de naam|de titel) van dit ${SONG}`
		].join('|') +
		`)${NOW}$`
);
const BEFORE_A_QUESTION = new RegExp(
	`^(?:(?:${PARTS.filler}|do you know|can you tell me|tell me|any idea|weet je|weet jij|zeg me|vertel eens|` +
		'(?:this|that) (?:is|sounds) (?:nice|good|great|cool)|(?:dit|dat) is (?:leuk|goed|mooi|tof)|(?:i )?(?:like|love) this(?: one| song)?) )+'
);
const AFTER_A_QUESTION = new RegExp(`(?: (?:${PARTS.filler}))+$`);

const DUTCH =
	/(?:^| )(?:zet|doe|maak|speel|sla|muziek|nummer|liedje|lied|geluid|harder|luider|zachter|stiller|omhoog|omlaag|hoger|lager|volgende?|vorige?|pauze|pauzeer|hervat|verder|keihard|procent|wie|wat|welke?|graag)(?: |$)/;

/** The clauses of what was said to Sail, without its name. */
function spokenTo(text: string, wake: WakeWords): { clauses: string[]; called: boolean } {
	const spelled = text.replace(/%/g, ' percent');
	const said = findLaterWake(spelled, wake)?.said ?? spelled;
	const clauses = said
		.split(/[.,;:!?]+/)
		.map((c) => findWake(c, wake)?.rest.join(' ') ?? normalize(c))
		.filter(Boolean);
	return { clauses, called: findWake(said, wake) !== null };
}

/** What was said to Sail, for the intent model. */
export const withoutTheName = (text: string, wake: WakeWords): string =>
	join(spokenTo(text, wake).clauses);

/** What the intent model's label does not say: a condition, a time, a count, or Sail's own voice. */
const MORE = new RegExp(
	'(?:^| )(?:when|if(?! (?:you|possible|thats|its))|until|till|unless|once(?! more)|later|tonight|tomorrow|every|do not|never|' +
		'minutes|hours?|seconds|in a (?:minute|second|moment|bit|while)|by(?! accident)|speak|talk|say (?:it|that|this))(?: |$)|' +
		'^(?:what|whats|which|who|whos|how|why) '
);
const COUNT = /(?:^| )(?:two|three|four|five|\d+)(?: |$)/;
const LITTLE = /(?:^| )(?:bit|little|touch|tad|notch|slightly|smidge|hair)(?: |$)/;
const LOT = /(?:^| )(?:lot|way|much|loads|crank|blast)(?: |$)/;

/** The order the intent model heard, with the details its words hold. Null when they do not fit. */
export function commandFor(
	order: QuickCommand['do'],
	text: string,
	wake: WakeWords
): QuickCommand | null {
	const { clauses, called } = spokenTo(text, wake);
	const whole = join(clauses);
	const lang = languageOf(whole);
	if (lang === 'nl') return null;
	const rest = { lang, sure: called || ABOUT_MUSIC.test(whole) };
	if (order === 'song') return { do: order, ...rest };
	if (MORE.test(whole)) return null;
	const percent = percentIn(whole);
	if (order === 'volume_set') return percent === null ? null : { do: order, percent, ...rest };
	if (percent !== null || COUNT.test(whole)) return null;
	if (order === 'volume_up' || order === 'volume_down') {
		const amount: Amount = LOT.test(whole) ? 'lot' : LITTLE.test(whole) ? 'bit' : 'normal';
		return { do: order, amount, ...rest };
	}
	return { do: order, ...rest };
}

const LEVELS: [RegExp, number][] = [
	[/(?:^| )(?:half|halfway)(?: |$)/, 50],
	[/(?:^| )(?:a|one) quarter(?: |$)/, 25],
	[/(?:^| )three quarters(?: |$)/, 75],
	[/(?:^| )(?:max|maximum|full|all the way up)(?: |$)/, 100]
];

/** The one level in a sentence: "to 30", "at half", "all the way up". */
function percentIn(n: string): number | null {
	const words = n.split(' ');
	const found: number[] = [];
	for (let i = 0; i < words.length; i++) {
		const number = readPercent(words.slice(i).join(' '));
		if (!number) continue;
		found.push(number.percent);
		i += words.slice(i).join(' ').slice(0, number.length).split(' ').length - 1;
	}
	for (const [level, percent] of LEVELS) if (level.test(n)) found.push(percent);
	return new Set(found).size === 1 ? found[0]! : null;
}

/** What to do at once, or null when the request is for the provider. */
export function quickCommand(text: string, wake: WakeWords): QuickCommand | null {
	const { clauses, called } = spokenTo(text, wake);
	const whole = join(clauses);
	if (!whole || whole.length > 160 || /(?:^| )laat maar(?: zitten)?$/.test(whole)) return null;
	const command = read(whole, wake) ?? withoutReasons(clauses, wake);
	const sure = called || ABOUT_MUSIC.test(whole);
	return command && { ...command, sure, lang: DUTCH.test(whole) ? 'nl' : languageOf(whole) };
}

/** Speech models write a stammer down: "turn turn up the, the volume". */
const join = (clauses: string[]) => clauses.join(' ').replace(/\b(\w+(?: \w+)?)(?: \1\b)+/g, '$1');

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

const ABOUT_MUSIC = new RegExp(`(?:^| )(?:music|muziek|volume|${SONG}|zingt|sings)(?: |$)`);

type Command = QuickCommand extends infer C
	? C extends unknown
		? Omit<C, 'lang' | 'sure'>
		: never
	: never;

function songQuestion(n: string): Command | null {
	const question = n.replace(BEFORE_A_QUESTION, '').replace(AFTER_A_QUESTION, '');
	return WHAT_SONG.test(question) || WHAT_SONG.test(n) ? { do: 'song' } : null;
}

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

/** Points of volume. The provider's instructions name the same steps. */
const STEP: Record<Amount, number> = { bit: 8, normal: 15, lot: 30 };

/** The volume an order asks for, from where it stands. Null when that changes nothing. */
export function volumeStep(command: QuickCommand, volume: number): number | null {
	if (Number.isNaN(volume)) return null;
	if (command.do === 'volume_set') return command.percent;
	if (command.do !== 'volume_up' && command.do !== 'volume_down') return null;
	const step = command.do === 'volume_up' ? STEP[command.amount] : -STEP[command.amount];
	const wanted = Math.max(0, Math.min(100, volume + step));
	return wanted === volume ? null : wanted;
}

/** "Turn the music up" while no music plays is not about the computer's volume. */
export const namesMusic = (text: string): boolean =>
	new RegExp(`(?:^| )(?:music|muziek|${SONG})(?: |$)`).test(normalize(text));

export interface QuickPlan {
	/** Lull Music's tools to run, in order. None for a question about the song. */
	calls: [tool: string, args: Record<string, unknown>][];
	reply: string;
	/** For the provider, which was not asked. Never a song title: those come from other people. */
	note: string;
}

/**
 * How to carry out a command, from what Lull Music's `now_playing` says. Null when it does not fit
 * how things stand, such as "louder" while nothing plays: the user may mean something else.
 */
export function quickPlan(command: QuickCommand, nowPlaying: string): QuickPlan | null {
	const now = /^(Playing|Starting|Paused on|Stopped on) (".*"(?: by .*)?), on [^,]+\.$/m.exec(
		nowPlaying
	);
	if (!now) return null;
	const nl = command.lang === 'nl';
	if (command.do === 'song') {
		const song = nl ? now[2]!.replace(/" by (?!.*" by )/, '" van ') : now[2]!;
		return { calls: [], reply: `${song}.`, note: 'told them which song it is' };
	}
	const plays = now[1] === 'Playing' || now[1] === 'Starting';
	if (plays === (command.do === 'resume')) return null;
	switch (command.do) {
		case 'pause':
			return {
				calls: [['pause', {}]],
				reply: nl ? '✓ Muziek op pauze.' : '✓ Music paused.',
				note: 'paused the music'
			};
		case 'resume':
			return {
				calls: [['resume', {}]],
				reply: nl ? '✓ De muziek speelt weer.' : '✓ Music playing again.',
				note: 'resumed the music'
			};
		case 'next':
			return {
				calls: [['next_track', {}]],
				reply: nl ? '✓ Volgend nummer.' : '✓ Next song.',
				note: 'skipped to the next song'
			};
		case 'previous': {
			// Further than three seconds in, the first step back only goes to the start of the song.
			const at = /^At (\d+(?::\d+)+)/m.exec(nowPlaying)?.[1] ?? '0:00';
			const back: QuickPlan['calls'][0] = ['previous_track', {}];
			return {
				calls: at > '0:02' || at.length > 4 ? [back, back] : [back],
				reply: nl ? '✓ Vorig nummer.' : '✓ Previous song.',
				note: 'went back to the previous song'
			};
		}
		case 'volume_set':
		case 'volume_up':
		case 'volume_down': {
			const volume = Number(/^Volume (\d+) %/m.exec(nowPlaying)?.[1] ?? NaN);
			const percent = volumeStep(command, volume);
			if (percent === null) return null;
			return {
				calls: [['set_volume', { percent }]],
				reply: nl ? `✓ Muziek op ${percent}%.` : `✓ Music at ${percent}%.`,
				note: `changed the music's volume from ${volume}% to ${percent}%`
			};
		}
	}
}
