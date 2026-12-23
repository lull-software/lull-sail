import { normalize } from './phrases.ts';

// Which installed app a sentence names, once the intent model said that it opens one.

const plain = (name: string) => normalize(name.replace(/[-_.]/g, ' '));

/** What follows the verb in "open up my calendar app, please". */
const NAMED =
	/(?:^| )(?:open up|open|launch|fire up|bring up|pull up|start up|start|run|go to|switch to) (?:(?:up|me|the|my|a|an|app) )*(.+?)(?: (?:up|app|application|program|please|now|for me|again|quickly|thanks|thank you))*$/;

/**
 * The one app it names, or null when none or more than one fits. A whole name anywhere counts, the
 * longest one first. Otherwise the words after the verb may be part of a name: "open my calendar".
 */
export function appIn<A extends { name: string }>(apps: readonly A[], text: string): A | null {
	const said = plain(text);
	const holds = (whole: string, part: string) => part && ` ${whole} `.includes(` ${part} `);
	const named = apps
		.filter((a) => holds(said, plain(a.name)))
		.sort((a, b) => b.name.length - a.name.length);
	const longest = named.filter(
		(a) => a === named[0] || !holds(plain(named[0]!.name), plain(a.name))
	);
	if (longest.length) return longest.length === 1 && !twice(apps, named[0]!) ? named[0]! : null;
	const wanted = NAMED.exec(said)?.[1];
	const part = wanted
		? apps.filter(
				(a) => holds(plain(a.name), wanted) || plain(a.name) === wanted.replaceAll(' ', '')
			)
		: [];
	return part.length === 1 ? part[0]! : null;
}

const twice = <A extends { name: string }>(apps: readonly A[], app: A) =>
	apps.some((a) => a !== app && plain(a.name) === plain(app.name));
