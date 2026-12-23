import { words } from './text.ts';

// How people announce an idea or a note.

/** Words that may come before an idea opener ("hey, I got an idea"). */
const LEADS = new Set(['hey', 'hi', 'oh', 'okay', 'ok', 'so', 'yo', 'right', 'wait', 'here']);

/** Openers that announce an idea or a note, matched at the start (after an optional lead word). */
const IDEA_OPENERS: RegExp[] = [
	/^(?:i |ive |we |weve )(?:just )?(?:got|have|had|have got) (?:an|a|another|a new|a quick) idea\b/,
	/^(?:just )?got (?:an|a|another) idea\b/,
	/^(?:quick|new|random|small|crazy|wild|another) idea\b/,
	/^idea\b/,
	// Speech models write "note to self" as "not to self" or "up to self".
	/^[a-z]+ to self\b/,
	/^(?:make|take) a note\b/,
	/^(?:write|jot|note) (?:this |that |it )?down\b/,
	/^ik heb (?:een |net een )?(?:goed |nieuw )?idee(?:tje)?\b/,
	/^(?:snel |nieuw )?idee(?:tje)?\b/,
	/^notitie voor (?:mezelf|mijzelf)\b/,
	/^noteer\b/,
	/^schrijf (?:even |dit |dat )*op\b/
];

/**
 * The words after an idea opener, or null when there is none. The opener may follow lead words
 * ("hey, I got an idea") and up to two words the speech model got wrong ("a law, I've got an idea").
 */
export function findIdeaOpener(rest: string[]): string[] | null {
	let start = 0;
	while (start < rest.length && LEADS.has(rest[start]!)) start++;
	for (let skip = 0; skip <= 2 && start + skip < rest.length; skip++) {
		const tail = rest.slice(start + skip).join(' ');
		for (const re of IDEA_OPENERS) {
			const m = re.exec(tail);
			if (m) return words(tail.slice(m[0].length));
		}
	}
	return null;
}
