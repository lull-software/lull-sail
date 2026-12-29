// How well the intent model tells what a request is about: the time, the weather, the to-do list,
// the mail, the calendar, a timer, or something else.
import fs from 'node:fs';
import path from 'node:path';
import { requestIn, SUBJECTS } from '../../src/core/intent.ts';

interface Said {
	text: string;
	/** One of KINDS, "claude" for another request, or "other" for talk to someone else. */
	ask: string;
}

const KINDS: readonly string[] = [...SUBJECTS, 'timer'];
const own = (file: string): Said[] =>
	JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '../asks', file), 'utf8'));

/** The test parts of two public sets, which data.py leaves out. Other people's words and labels. */
function massive(file: string): Said[] {
	const kinds: Record<string, string> = {
		weather_query: 'weather',
		datetime_query: 'time',
		email_query: 'email',
		calendar_query: 'calendar',
		lists_query: 'tasks'
	};
	return fs
		.readFileSync(file, 'utf8')
		.trimEnd()
		.split('\n')
		.map((line) => JSON.parse(line) as { partition: string; utt: string; intent: string })
		.filter((x) => x.partition === 'test')
		.map((x) => ({ text: x.utt, ask: kinds[x.intent] ?? 'claude' }));
}

function clinc(file: string): Said[] {
	const kinds: Record<string, string> = {
		weather: 'weather',
		time: 'time',
		date: 'time',
		todo_list: 'tasks',
		calendar: 'calendar',
		meeting_schedule: 'calendar',
		timer: 'timer'
	};
	const { test } = JSON.parse(fs.readFileSync(file, 'utf8')) as { test: [string, string][] };
	return test.map(([text, intent]) => ({ text, ask: kinds[intent] ?? 'claude' }));
}

function report(name: string, said: Said[], judge: (text: string) => number[], show: boolean) {
	const judged = said.map((s) => {
		const found = requestIn(judge(s.text));
		return { ...s, found: found && KINDS.includes(found) ? found : null };
	});
	const of = (kind: string) => judged.filter((s) => s.ask === kind);
	const kinds = KINDS.filter((kind) => of(kind).length);
	const heard = kinds.map(
		(kind) => `${kind} ${of(kind).filter((s) => s.found === kind).length} of ${of(kind).length}`
	);
	const mixed = judged.filter((s) => KINDS.includes(s.ask) && s.found && s.found !== s.ask);
	const rest = judged.filter((s) => !KINDS.includes(s.ask));
	const taken = rest.filter((s) => s.found);
	console.log(
		`kinds, ${name}: ${heard.join(', ')}; ${mixed.length} taken for another kind, ` +
			`${taken.length} of ${rest.length} other sentences taken for one`
	);
	if (show)
		for (const s of [...mixed, ...taken]) console.log(`  ${s.ask} -> ${s.found}: ${s.text}`);
}

/** With `show`, the mistakes in the practice set. The others are only counted. */
export function reportKinds(
	judge: (text: string) => number[],
	files: { massive?: string; clinc?: string },
	show: boolean
) {
	report('practice', own('practice.json'), judge, show);
	report('exam', own('exam.json'), judge, false);
	if (files.massive) report('MASSIVE', massive(files.massive), judge, false);
	if (files.clinc) report('CLINC150', clinc(files.clinc), judge, false);
}
