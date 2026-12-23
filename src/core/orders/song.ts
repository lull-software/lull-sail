import { normalize } from '../phrases.ts';
import type { Command } from './command.ts';
import { PARTS } from './words.ts';

// Questions about the song that plays, and whether a sentence is about music at all.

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

export const ABOUT_MUSIC = new RegExp(`(?:^| )(?:music|muziek|volume|${SONG}|zingt|sings)(?: |$)`);

export function songQuestion(n: string): Command | null {
	const question = n.replace(BEFORE_A_QUESTION, '').replace(AFTER_A_QUESTION, '');
	return WHAT_SONG.test(question) || WHAT_SONG.test(n) ? { do: 'song' } : null;
}

/** "Turn the music up" while no music plays is not about the computer's volume. */
export const namesMusic = (text: string): boolean =>
	new RegExp(`(?:^| )(?:music|muziek|${SONG})(?: |$)`).test(normalize(text));
