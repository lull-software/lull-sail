import { isObject } from '../json.ts';
import { SERVER_NAME } from '../servers/server.ts';

// Where Sail looks something up: the town for the weather, the file or server with the user's
// tasks, the server with their mail. The user says so once, in Settings or aloud.

export const SOURCE_KINDS = ['weather', 'tasks', 'email', 'calendar', 'other'] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

export interface Source {
	for: SourceKind;
	/** Which of them, in the user's words, such as "school". Empty for all. Always there for "other". */
	about: string;
	/** A town for the weather. Else a file, the name of a server, or for "other" a web page. */
	in: string;
}

export const MAX_SOURCES = 30;
const ABOUT_MAX = 80;
const IN_MAX = 300;

export const isFile = (where: string): boolean => /^(?:~\/|\/)/.test(where);
export const isPage = (where: string): boolean => /^https?:\/\/[^\s/]/.test(where);

/** What is wrong with a source, or null. */
export function sourceProblem(s: unknown): string | null {
	if (!isObject(s) || typeof s.in !== 'string' || typeof (s.about ?? '') !== 'string')
		return 'needs "for", "about" and "in"';
	const where = s.in.trim();
	const about = ((s.about ?? '') as string).trim();
	if (!where || where.length > IN_MAX || about.length > ABOUT_MAX) return 'is empty or too long';
	const server = SERVER_NAME.test(where);
	switch (s.for as SourceKind) {
		case 'weather':
			if (isFile(where) || isPage(where)) return 'the weather needs a town';
			return about ? 'the weather is for one town' : null;
		case 'tasks':
			return isFile(where) || server ? null : 'tasks are in a file or a server';
		case 'email':
		case 'calendar':
			return server ? null : `${s.for as string} is in a server`;
		case 'other':
			if (!about) return 'say in "about" what it is for';
			return isFile(where) || isPage(where) || server ? null : 'use a file, a server or a web page';
		default:
			return `"for" must be one of ${SOURCE_KINDS.join(', ')}`;
	}
}

const same = (a: Source, b: Source) =>
	a.for === b.for && a.about.toLowerCase() === b.about.toLowerCase();

/** The list with this source in it, in the place of one for the same thing. */
export function withSource(sources: readonly Source[], source: Source): Source[] {
	return [...sources.filter((s) => !same(s, source)), source];
}

export function parseSources(v: unknown[], problems: string[]): Source[] {
	let out: Source[] = [];
	for (const [i, s] of v.entries()) {
		const problem = out.length >= MAX_SOURCES ? 'there are too many' : sourceProblem(s);
		if (problem) {
			problems.push(`tools.sources.${i}: ${problem}`);
			continue;
		}
		const { for: kind, about = '', in: where } = s as Source;
		out = withSource(out, { for: kind, about: about.trim(), in: where.trim() });
	}
	return out;
}

/** The sources for this that a sentence means: the ones it names, or else the ones for all. */
export function sourcesFor(
	sources: readonly Source[],
	kind: SourceKind,
	names: (about: string) => boolean
): Source[] {
	const mine = sources.filter((s) => s.for === kind);
	const named = mine.filter((s) => s.about && names(s.about));
	if (named.length) return named;
	const all = mine.filter((s) => !s.about);
	return all.length ? all : mine;
}
