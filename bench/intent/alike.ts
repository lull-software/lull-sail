// How well a judge tells which sentences mean the same as a phrase the user saved for a command
// of their own. score.ts runs it. A wrong match starts something nobody asked for, so the limit is
// the lowest that lets almost none through on the practice set and the parties it may look at. The
// exam only gets counted.
import fs from 'node:fs';
import path from 'node:path';
import { modelText } from '../../src/core/intent.ts';

/** How likely each phrase means the same as the text, 0 to 1. */
export type Alike = (text: string, phrases: readonly string[]) => number[];

interface Command {
	saved: string;
	same: string[];
	not: string[];
}
const read = (name: string) =>
	JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'sentences', `${name}.json`), 'utf8'));
export const PRACTICE: Command[] = read('alike-practice');
export const EXAM: Command[] = read('alike-exam');
const CLINC_INTENTS: string[] = read('alike-clinc');

const FILLER = new Set(
	(
		'a an the my some please okay ok hey sail now right so um uh well for me to of it can could you ' +
		'i im want lets let us and is'
	).split(' ')
);
const content = (text: string) =>
	new Set(
		modelText(text)
			.split(' ')
			.filter((w) => !FILLER.has(w))
	);
/** The baseline without a model: the share of the words that both have, fillers aside. */
export const words: Alike = (text, phrases) => {
	const said = content(text);
	return phrases.map((p) => {
		const saved = content(p);
		const both = [...saved].filter((w) => said.has(w)).length;
		return said.size + saved.size ? (2 * both) / (said.size + saved.size) : 0;
	});
};

/** At most this many of the 200 near misses, and this many false starts in ten hours of talk. */
const NEAR_MISSES = 4;
const IN_TEN_HOURS = 1;
/** Someone with this many commands of their own, each with one phrase. */
const COMMANDS = 5;

const atLeast = (chances: number[], limit: number) => chances.filter((c) => c >= limit).length;
const chances = (alike: Alike, set: Command[], which: 'same' | 'not') =>
	set.flatMap((c) => c[which].map((t) => alike(t, [c.saved])[0]!));
/** False starts an hour. `matches` holds the chance of every line with every saved phrase. */
const perHour = (matches: number[], limit: number, set: Command[], hours: number) =>
	((atLeast(matches, limit) / set.length) * COMMANDS) / hours;

export function limitFor(alike: Alike, matches: number[], hours: number): number {
	const near = chances(alike, PRACTICE, 'not');
	for (let i = 300; i < 1000; i += i < 990 ? 10 : 1) {
		const limit = i / 1000;
		const quiet = perHour(matches, limit, PRACTICE, hours) * 10 <= IN_TEN_HOURS;
		if (quiet && atLeast(near, limit) <= NEAR_MISSES) return limit;
	}
	return 1;
}

export function report(
	name: string,
	alike: Alike,
	limit: number,
	matches: number[],
	hours: number
) {
	const line = (set: Command[]) => {
		const same = chances(alike, set, 'same');
		const not = chances(alike, set, 'not');
		return (
			`${atLeast(same, limit)} of ${same.length} heard, ` +
			`${atLeast(not, limit)} of ${not.length} near misses taken for one`
		);
	};
	const saved = EXAM.map((c) => c.saved);
	const other = EXAM.flatMap((c, own) =>
		c.same.filter((t) => {
			const all = alike(t, saved);
			const best = all.indexOf(Math.max(...all));
			return all[best]! >= limit && best !== own;
		})
	);
	console.log(`own commands, ${name}, sure from ${limit}`);
	console.log(`  practice: ${line(PRACTICE)}`);
	console.log(`  exam: ${line(EXAM)}, ${other.length} times another command`);
	console.log(
		`  evenings, test half, ${COMMANDS} commands saved: ` +
			`${perHour(matches, limit, EXAM, hours).toFixed(2)} wrong matches an hour ` +
			`(${atLeast(matches, limit)} for ${EXAM.length} commands in ${hours.toFixed(1)} hours)`
	);
}

/** People's own words: each intent here is one thing that thirty of them asked for. */
export function reportClinc(name: string, alike: Alike, limit: number, file: string) {
	const test: [text: string, intent: string][] = JSON.parse(fs.readFileSync(file, 'utf8')).test;
	const asked = test.filter(([, intent]) => CLINC_INTENTS.includes(intent));
	const saved = CLINC_INTENTS.flatMap((intent) =>
		asked.filter(([, i]) => i === intent).slice(0, 5)
	);
	const phrases = saved.map(([t]) => t);
	let [heard, same, wrong, others] = [0, 0, 0, 0];
	for (const [text, intent] of test)
		alike(text, phrases).forEach((chance, i) => {
			if (phrases[i] === text) return;
			if (saved[i]![1] === intent) {
				same++;
				if (chance >= limit) heard++;
			} else {
				others++;
				if (chance >= limit) wrong++;
			}
		});
	console.log(
		`  CLINC, ${name}: ${heard} of ${same} pairs heard, ${wrong} wrong in ${others} other pairs`
	);
}
