import { wordsIn } from './categories.ts';

/** A tool an MCP server offers. */
export interface ServerTool {
	name: string;
	/** It only looks things up. */
	reads: boolean;
}

/** What came of starting an MCP server. */
export type ServerCheck =
	| { state: 'ready'; tools: ServerTool[] }
	/** The user signs in to it in the browser first. */
	| { state: 'signIn' }
	/** It wants a key in a header, and got none. */
	| { state: 'wantsKey' }
	| { state: 'failed'; reason: string };

const LOOKS =
	'ask get list search find read fetch show view lookup describe status count browse recent now current'.split(
		' '
	);
const CHANGES = (
	'add append apply archive assign book buy cancel clear close complete create delete disable edit ' +
	'enable execute insert invite mark merge modify move order patch pause pay play post publish push ' +
	'put remove rename replace reply reset resume run save send set skip start stop submit toggle ' +
	'trash turn undo update upload write'
).split(' ');

/** A guess from the name, for a server that does not say. When in doubt, the tool changes something. */
export function readsByName(name: string): boolean {
	const words = wordsIn(name);
	return words.some((w) => LOOKS.includes(w)) && !words.some((w) => CHANGES.includes(w));
}
