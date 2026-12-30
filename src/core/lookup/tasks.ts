import { normalize, words } from '../text.ts';
import { knows, list } from './words.ts';

// The user's to-do list in a Markdown file: "- [ ] call the garage", under headings that say what
// each task is for.

export interface Task {
	text: string;
	/** The heading it stands under, without its marks. Empty at the top of the file. */
	under: string;
	/** 2026-12-30, from Obsidian's "📅 2026-12-30". */
	due: string | null;
}

const HEADING = /^#{1,6}(?:\s+(.*?))?\s*#*\s*$/;
const BOX = /^(\s*)(?:[-*+]|\d+[.)])\s+\[(.)\]\s*(.*)$/;
const DUE = /(?:📅|due::?)\s*(\d{4}-\d\d-\d\d)/iu;

const plain = (markdown: string) =>
	markdown
		.replace(/!?\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1')
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
		.replace(/(?:📅|⏳|🛫|➕|✅|🔁)\s*\d{4}-\d\d-\d\d|\bdue::?\s*\d{4}-\d\d-\d\d/giu, '')
		.replace(/\*\*|__|~~|`/g, '')
		.replace(/\s+/g, ' ')
		.trim();

/** The headings of a file, and its open tasks. A step of an open task is part of that task. */
export function readTasks(markdown: string): { headings: string[]; tasks: Task[] } {
	const headings: string[] = [];
	const tasks: Task[] = [];
	let under = '';
	let fence = false;
	/** How far in the last task stands that is not a step of another one. */
	let open: number | null = null;
	for (const line of markdown.split('\n')) {
		if (/^\s*(?:```|~~~)/.test(line)) fence = !fence;
		if (fence) continue;
		const heading = HEADING.exec(line);
		if (heading) {
			under = plain(heading[1] ?? '').replace(/[:.]+$/, '');
			if (under) headings.push(under);
			open = null;
			continue;
		}
		const box = BOX.exec(line);
		if (!box) {
			if (line.trim() && !/^\s/.test(line)) open = null;
			continue;
		}
		const depth = box[1]!.replaceAll('\t', '    ').length;
		if (open !== null && depth > open) continue;
		const text = plain(box[3]!);
		const isOpen = box[2] === ' ' && text !== '';
		open = isOpen ? depth : null;
		if (isOpen) tasks.push({ text, under, due: DUE.exec(box[3]!)?.[1] ?? null });
	}
	return { headings: [...new Set(headings)], tasks };
}

const squash = (text: string) => normalize(text).replaceAll(' ', '');

/** One letter more, less or other, which is how a speech model spells a name it does not know. */
function nearly(a: string, b: string): boolean {
	if (a === b) return true;
	if (Math.min(a.length, b.length) < 6 || Math.abs(a.length - b.length) > 1) return false;
	let i = 0;
	while (i < a.length && a[i] === b[i]) i++;
	const [x, y] = [a.slice(i), b.slice(i)];
	return x.slice(1) === y.slice(1) || x.slice(1) === y || x === y.slice(1);
}

const TASKS = list(`
	task tasks todo todos do list lists thing things stuff item items chore chores job jobs open left over
	remaining unfinished undone outstanding finish finished done doing complete completed work working
	project projects client next first forget forgot forgetting forgotten supposed ticked off through
	run hit list listed plate due overdue urgent important waiting pending many long far else
	what is there to make made anymore stay needs needing getting currently agenda full whole entire out loud aloud
`);
const known = knows(TASKS);
const FOR = /^(?:for|about|at)$/;
/** It names something, and no heading has that name. */
const UNFOUND =
	/(?:^| )(?:for|about) (?:the |my )?(?:work|project|projects|job|client|jobs)(?: |$)/;
const DATED = /(?:^| )(?:due|overdue)(?: |$)/;

export interface TasksAsk {
	/** The headings it names. Null for the whole list. */
	about: string[] | null;
	/** What the user called them, for the answer. */
	named: string | null;
	dated: 'today' | 'overdue' | null;
}

/** The heading that `said` names, and how many words of it that took. */
function headingAt(said: string[], at: number, headings: readonly string[]) {
	for (let length = Math.min(4, said.length - at); length > 0; length--) {
		const part = said.slice(at, at + length);
		// "Work" is a heading in "my tasks for work", but not in "what should I work on".
		if (length < 2 && known(part[0]!) && !FOR.test(said[at - 1] ?? '')) continue;
		const spoken = part.join('');
		const found = headings.filter((h) => {
			const whole = squash(h);
			return whole && (nearly(whole, spoken) || nearly(`${whole}s`, spoken));
		});
		if (found.length) return { found, length };
	}
	// "ASE" for "Marketing Website ASE", when no heading is just that.
	for (let length = Math.min(3, said.length - at); length > 0; length--) {
		const part = said.slice(at, at + length);
		if (part.some(known)) continue;
		const found = headings.filter((h) => ` ${normalize(h)} `.includes(` ${part.join(' ')} `));
		if (found.length) return { found, length };
	}
	return null;
}

/** Which tasks a question is about, or null when it says something Sail cannot read. */
export function tasksAsk(text: string, headings: readonly string[], about = ''): TasksAsk | null {
	const said = words(text);
	const rest: string[] = [];
	const found = new Set<string>();
	const spoken: string[] = [];
	const ofFile = words(about).join(' ');
	const joined = ofFile
		? ` ${said.join(' ')} `.replace(` ${ofFile} `, ' ').trim().split(' ')
		: said;
	for (let i = 0; i < joined.length;) {
		const hit = headingAt(joined, i, headings);
		if (hit) {
			hit.found.forEach((h) => found.add(h));
			spoken.push(joined.slice(i, i + hit.length).join(' '));
			i += hit.length;
		} else rest.push(joined[i++]!);
	}
	if (!rest.every(known) || spoken.length > 1) return null;
	const n = rest.join(' ');
	const dated = !DATED.test(n) ? null : /(?:^| )overdue(?: |$)/.test(n) ? 'overdue' : 'today';
	// "How far", "what is the most urgent": a list is no answer to that.
	if (/(?:^| )(?:urgent|important|first|next|long|far)(?: |$)/.test(n) || UNFOUND.test(n))
		return null;
	const all = [...found];
	return {
		about: all.length ? all : null,
		named: all.length === 1 ? all[0]! : (spoken[0] ?? null),
		dated
	};
}

const AT_ONCE = 6;
const lines = (tasks: Task[]) => tasks.map((t) => `- ${t.text}`).join('\n');

/** `today` is 2026-12-30. Null when the file cannot answer it. */
export function tasksReply(all: readonly Task[], ask: TasksAsk, today: string): string | null {
	let tasks = all.filter((t) => !ask.about || ask.about.includes(t.under));
	if (ask.dated) {
		if (!all.some((t) => t.due)) return null;
		tasks = tasks.filter(
			(t) => t.due && (ask.dated === 'overdue' ? t.due < today : t.due <= today)
		);
	}
	const what = ask.dated === 'overdue' ? ' overdue' : ask.dated ? ' due' : '';
	const from = ask.named ? ` for ${ask.named}` : '';
	const count = tasks.length;
	if (!count) return `Nothing is ${what.trim() || 'open'}${from}.`;
	const head = `${count} ${count === 1 ? 'task is' : 'tasks are'}${what || ' open'}${from}`;
	if (count <= AT_ONCE) return `${head}:\n${lines(tasks)}`;
	const groups = new Map<string, number>();
	for (const t of tasks) groups.set(t.under, (groups.get(t.under) ?? 0) + 1);
	const biggest = [...groups].filter(([name]) => name).sort((a, b) => b[1] - a[1]);
	if (biggest.length < 2)
		return `${head}. The first ${AT_ONCE}:\n${lines(tasks.slice(0, AT_ONCE))}`;
	const most = biggest.slice(0, 4).map(([name, n]) => `- ${name}, ${n}`);
	const others = count - biggest.slice(0, 4).reduce((sum, [, n]) => sum + n, 0);
	return (
		`${head}. Most are for:\n${most.join('\n')}` +
		`${others ? `\n- The rest, ${others}` : ''}\nName one to hear its tasks.`
	);
}
