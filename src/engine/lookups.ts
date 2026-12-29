import fs from 'node:fs/promises';
import type { Config } from '../core/config.ts';
import { requestIn, SUBJECTS, type Subject } from '../core/intent.ts';
import { isFile, sourcesFor } from '../core/lookup/sources.ts';
import { readTasks, tasksAsk, tasksReply } from '../core/lookup/tasks.ts';
import { clockTime, fullDate, timeAsk, timeReply } from '../core/lookup/time.ts';
import { forecastLines, weatherAsk, weatherReply } from '../core/lookup/weather.ts';
import { withoutTheName } from '../core/orders/command.ts';
import { enabledServers } from '../core/tools.ts';
import type { ProviderId } from '../core/types.ts';
import { normalize } from '../core/text.ts';
import type { WakeWords } from '../core/wake-name.ts';
import { expandHome } from './paths.ts';
import type { Town, WeatherService } from './weather.ts';

// Looks up what a request is about in the place the user gave for it. Sail answers a plain question
// itself. For any other it gives the provider what it found, so that need not look again.

export interface LookedUp {
	/** Sail's own answer, or null when the provider has to give it. */
	reply: string | null;
	/** For the provider: what Sail answered, or what it found. */
	note: string;
	/** The tool that would have read this. What it holds may come from other people. */
	read: string | null;
}

const READ_FILE = 'mcp__lull__read_file';
const MAX_CHARS = 40_000;

export function createLookUps(opts: {
	tools(): Config['tools'];
	wake(): WakeWords;
	judge(): ((text: string) => number[]) | null;
	weather: WeatherService;
	now(): Date;
}) {
	const { weather } = opts;

	const townOf = async (name: string): Promise<Town | null> =>
		(await weather.towns(name))[0] ?? null;

	async function time(said: string): Promise<LookedUp> {
		const now = opts.now();
		const clock = `It is ${clockTime(now)} on ${fullDate(now)}.`;
		const ask = timeAsk(said);
		const town = ask?.place ? await townOf(ask.place) : null;
		if (!ask || (ask.place && !town)) return { reply: null, note: clock, read: null };
		const elsewhere = town ? { name: town.name, timeZone: town.timeZone } : undefined;
		const reply = timeReply(ask, now, elsewhere);
		return { reply, note: `told them "${reply}"`, read: null };
	}

	async function forecast(said: string): Promise<LookedUp | null> {
		const ask = weatherAsk(said);
		const home = opts.tools().sources.find((s) => s.for === 'weather')?.in;
		const town = ask?.place ? await townOf(ask.place) : home ? await townOf(home) : null;
		if (!town) return null;
		const found = await weather.forecast(town);
		const reply = ask && weatherReply(ask, found, town.name);
		if (reply) return { reply, note: `told them "${reply}"`, read: null };
		const whose = ask?.place ? '' : ', the town of the user,';
		const note =
			`It is ${found.now.time.replace('T', ' ')} in ${town.label}. The forecast for ${town.name}${whose} ` +
			`from open-meteo.com. Answer from it, unless they ask about another place or time:\n${forecastLines(found)}`;
		return { reply: null, note, read: null };
	}

	async function tasks(said: string, provider: ProviderId): Promise<LookedUp | null> {
		const { sources, files } = opts.tools();
		const names = (about: string) => ` ${normalize(said)} `.includes(` ${normalize(about)} `);
		const mine = sourcesFor(sources, 'tasks', names);
		if (!mine.length || !mine.every((s) => isFile(s.in) && files.includes(s.in))) return null;
		const texts = await Promise.all(mine.map((s) => fs.readFile(expandHome(s.in), 'utf8')));
		const read = texts.map(readTasks);
		const about = mine.length === 1 && names(mine[0]!.about) ? mine[0]!.about : '';
		const ask = tasksAsk(
			said,
			read.flatMap((r) => r.headings),
			about
		);
		const all = read.flatMap((r) => r.tasks);
		// A list without boxes is for the provider to read.
		const reply = ask && all.length ? tasksReply(all, ask, dateOf(opts.now())) : null;
		// Only Claude may read the user's files (tools.files).
		const claude = provider === 'claude';
		if (reply) {
			const note = claude ? `read them this from their tasks: "${reply}"` : 'read them their tasks';
			return { reply, note, read: claude ? READ_FILE : null };
		}
		if (!claude) return null;
		const whole = mine.map((s, i) => `${s.in}:\n${texts[i]!}`).join('\n\n');
		if (whole.length > MAX_CHARS) return null;
		const note = `It is ${fullDate(opts.now())}. The tasks of the user, from ${whole}`;
		return { reply: null, note, read: READ_FILE };
	}

	/** Says so at once when nothing the user connected could know, instead of having it searched. */
	function nowhere(subject: 'email' | 'calendar'): LookedUp | null {
		const tools = opts.tools();
		if (tools.sources.some((s) => s.for === subject)) return null;
		const maybe: string[] = [
			subject,
			'other',
			...(subject === 'calendar' ? ['notes', 'email'] : [])
		];
		if (enabledServers(tools).some(([, s]) => maybe.includes(s.category))) return null;
		const reply = `I can't see your ${subject} yet. You can connect it in Settings, under Tools.`;
		return { reply, note: `told them "${reply}"`, read: null };
	}

	return {
		/** Null when the sentence is about nothing Sail has a place for. */
		async lookUp(text: string, provider: ProviderId): Promise<LookedUp | null> {
			const judge = opts.judge();
			if (!judge) return null;
			const said = withoutTheName(text, opts.wake());
			const about = requestIn(judge(said));
			if (!about || !(SUBJECTS as readonly string[]).includes(about)) return null;
			switch (about as Subject) {
				case 'time':
					return time(said);
				case 'weather':
					return forecast(said);
				case 'tasks':
					return tasks(said, provider);
				case 'email':
				case 'calendar':
					return nowhere(about as 'email' | 'calendar');
			}
		}
	};
}
export type LookUps = ReturnType<typeof createLookUps>;

const dateOf = (now: Date) => {
	const two = (n: number) => String(n).padStart(2, '0');
	return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
};
