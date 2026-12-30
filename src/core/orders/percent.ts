// Levels in a sentence: "to 30", "at half", "vijfentwintig procent".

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
/** Every whole ten up to 100 and what is between them. Not 11 to 19, except 15. */
export const SPOKEN_NUMBERS = new Map<string, number>([
	...Object.entries(TENS),
	...Object.entries(ONES)
]);
for (const [ten, t] of Object.entries(TENS)) {
	if (t % 10 || t > 90) continue;
	for (const [one, o] of Object.entries(ONES)) {
		SPOKEN_NUMBERS.set(`${ten} ${one}`, t + o).set(`${one}en${ten}`, t + o);
	}
}
const NUMBER = new RegExp(
	`^(\\d{1,3}|${[...SPOKEN_NUMBERS.keys()].sort((a, b) => b.length - a.length).join('|')})( percent| procent)?(?= |$)`
);

/** A bare number up to 10 may be meant out of ten, so that one is for the provider. */
export function readPercent(n: string): { percent: number; length: number } | null {
	const hit = NUMBER.exec(n);
	if (!hit) return null;
	const percent = SPOKEN_NUMBERS.get(hit[1]!) ?? Number(hit[1]);
	return percent <= 100 && (hit[2] || percent > 10) ? { percent, length: hit[0].length } : null;
}

const LEVELS: [RegExp, number][] = [
	[/(?:^| )(?:half|halfway)(?: |$)/, 50],
	[/(?:^| )(?:a|one) quarter(?: |$)/, 25],
	[/(?:^| )three quarters(?: |$)/, 75],
	[/(?:^| )(?:max|maximum|full|all the way up)(?: |$)/, 100]
];

/** The one level in a sentence: "to 30", "at half", "all the way up". */
export function percentIn(n: string): number | null {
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
