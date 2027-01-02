/** Where two answers differ. A field that is null is the same as one that is not there. */
export function differences(ts: unknown, fret: unknown, at = ''): string[] {
	if ((ts ?? null) === null && (fret ?? null) === null) return [];
	if (typeof ts === 'number' && typeof fret === 'number') {
		// Sums of fractions may end in another digit. Whole numbers, such as times, have to be the same.
		const close = Number.isInteger(ts) ? 0 : 1e-12 * Math.max(1, Math.abs(ts));
		return Math.abs(ts - fret) <= close ? [] : [`${at}: ${ts} | ${fret}`];
	}
	if (Array.isArray(ts) && Array.isArray(fret) && ts.length === fret.length) {
		return ts.flatMap((one, i) => differences(one, fret[i], `${at}[${i}]`));
	}
	const plain = (v: unknown): v is Record<string, unknown> =>
		!!v && typeof v === 'object' && !Array.isArray(v);
	if (plain(ts) && plain(fret)) {
		return [...new Set([...Object.keys(ts), ...Object.keys(fret)])].flatMap((key) =>
			differences(ts[key], fret[key], at ? `${at}.${key}` : key)
		);
	}
	return ts === fret ? [] : [`${at}: ${JSON.stringify(ts)} | ${JSON.stringify(fret)}`];
}
