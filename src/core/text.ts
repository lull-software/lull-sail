// Text as the rules compare it: lower case, no accents, no punctuation, single spaces.

export function normalize(text: string): string {
	return text
		.normalize('NFD')
		.replace(/[̀-ͯ]/g, '')
		.toLowerCase()
		.replace(/[^a-z0-9' ]+/g, ' ')
		.replace(/'/g, '')
		.replace(/\s+/g, ' ')
		.trim();
}

export function words(text: string): string[] {
	const n = normalize(text);
	return n ? n.split(' ') : [];
}

/** What `text` says after `start`, or all of it when it does not start that way. */
export function after(start: string, text: string): string {
	const rest = text.trim().split(/\s+/);
	for (const word of words(start)) {
		while (rest.length && !normalize(rest[0]!)) rest.shift();
		if (normalize(rest.shift() ?? '') !== word) return text;
	}
	return rest.join(' ');
}
