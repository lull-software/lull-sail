import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, parseConfig, type Config } from '../src/core/config.ts';
import { INTENTS, type Intent } from '../src/core/intent.ts';
import { sourcesFor, withSource, type Source } from '../src/core/lookup/sources.ts';
import { readTasks, tasksAsk, tasksReply } from '../src/core/lookup/tasks.ts';
import { timeAsk, timeReply } from '../src/core/lookup/time.ts';
import { weatherAsk, weatherReply, type Forecast } from '../src/core/lookup/weather.ts';
import { sourcesNote, withFound } from '../src/core/prompts.ts';
import { wakeWords } from '../src/core/wake-name.ts';
import { createLookUps } from '../src/engine/lookups.ts';
import { describeSource, sourceTool } from '../src/engine/source-tool.ts';
import { weatherService, type Town } from '../src/engine/weather.ts';

const NOW = new Date(2026, 11, 30, 14, 5);

/** Eight days from Wednesday 30 December, dry at 5 degrees, with rain on Thursday afternoon. */
function forecast(now = '2026-12-30T14:00'): Forecast {
	const hours = Array.from({ length: 8 * 24 }, (_, i) => {
		const time = new Date(Date.UTC(2026, 11, 30, i)).toISOString().slice(0, 16);
		const wet = i >= 24 + 14 && i < 24 + 17;
		const warm = i % 24 >= 12 && i % 24 < 18 ? 8.2 : 5.1;
		const wind = i >= 48 && i < 72 ? 55 : 10;
		return {
			time,
			temperature: warm,
			chance: wet ? 80 : 5,
			rain: wet ? 1.4 : 0,
			code: wet ? 63 : 1,
			wind
		};
	});
	return { now: { time: now, temperature: 6.4, feels: 2.2, code: 3, wind: 12 }, hours };
}

describe('the clock', () => {
	it('tells the time and the date', () => {
		expect(timeAsk('What time is it?')).toEqual({ what: 'time', place: null });
		expect(timeAsk('is it past nine already')).toEqual({ what: 'time', place: null });
		expect(timeAsk('what day is it today')).toEqual({ what: 'date', place: null });
		expect(timeReply({ what: 'time', place: null }, NOW)).toBe("It's 14:05.");
		expect(timeReply({ what: 'date', place: null }, NOW)).toBe("It's Wednesday 30 December 2026.");
	});

	it('knows the time elsewhere', () => {
		expect(timeAsk('what time is it in New York')).toEqual({ what: 'time', place: 'new york' });
		const there = { name: 'Tokyo', timeZone: 'Asia/Tokyo' };
		const utc = new Date('2026-12-30T18:05Z');
		expect(timeReply({ what: 'time', place: 'tokyo' }, utc, there)).toMatch(/^It's 03:05 in Tokyo/);
	});

	it.each(['how many days until christmas', 'what time does the bakery open', 'what week is it'])(
		'leaves "%s" to the provider',
		(text) => expect(timeAsk(text)).toBeNull()
	);
});

describe('the weather', () => {
	const said = (text: string, now?: string) => {
		const ask = weatherAsk(text);
		return ask && weatherReply(ask, forecast(now), 'Antwerp');
	};

	it('reads the moment and the place', () => {
		expect(weatherAsk("what's the weather")).toEqual({ when: 'now', part: null, place: null });
		expect(weatherAsk('Do I need a coat tomorrow morning?')).toEqual({
			when: 'tomorrow',
			part: 'morning',
			place: null
		});
		expect(weatherAsk('will it rain in new york on friday')).toEqual({
			when: 5,
			part: null,
			place: 'new york'
		});
	});

	it.each([
		'will it be dry at five oclock',
		'when I leave in two hours, will it rain',
		'is it warmer than yesterday',
		'what is the weather like next week',
		'does it rain today or tomorrow',
		'tell me when it starts to rain'
	])('leaves "%s" to the provider', (text) => expect(weatherAsk(text)).toBeNull());

	it('answers with a short forecast', () => {
		expect(said('what is the weather')).toBe(
			"It's 6 degrees in Antwerp, and it feels like 2, with a cloudy sky. " +
				'The rest of the day: 5 to 8 degrees and partly cloudy. It stays dry.'
		);
		expect(said('will it rain tomorrow')).toBe(
			'Tomorrow in Antwerp: 5 to 8 degrees and partly cloudy. ' +
				'Rain is likely around 2 in the afternoon, 80%, about 4 millimetres in all.'
		);
		expect(said('what is the weather on friday')).toContain('Wind up to 55 kilometres an hour.');
		expect(said('weather this weekend')).toMatch(/^Saturday in Antwerp: .* Sunday: /);
	});

	it('does not guess which Wednesday, or tell about hours that are over', () => {
		expect(said('will wednesday be dry')).toBeNull();
		expect(said('will it rain this morning')).toBeNull();
	});

	it('takes a town, not a country, and asks only once', async () => {
		const asked: string[] = [];
		const service = weatherService(async (url) => {
			asked.push(url);
			const place = { latitude: 1, longitude: 2, timezone: 'Europe/Oslo' };
			return {
				results: [
					{ name: 'Antwerp', feature_code: 'PCLI', ...place },
					{
						name: 'Antwerp',
						admin1: 'Flanders',
						country: 'Belgium',
						feature_code: 'PPL',
						...place
					},
					{
						name: 'Antwerp',
						admin1: 'Ohio',
						country: 'United States',
						feature_code: 'PPL',
						...place
					}
				]
			};
		});
		expect((await service.towns('Antwerp')).map((t) => t.label)).toEqual([
			'Antwerp, Flanders, Belgium',
			'Antwerp, Ohio, United States'
		]);
		await service.towns('Antwerp');
		expect(asked).toHaveLength(1);
		expect((await service.towns('Antwerp, ohio')).map((t) => t.label)).toEqual([
			'Antwerp, Ohio, United States'
		]);
	});
});

const TODO = `---
categories: x
---
# Shop
- [ ] Buy milk 📅 2026-12-29
- [x] Buy eggs
	- [ ] the big ones
## Web-App
- [ ] **Navigation** with [[Figma|the design]]
	- [ ] on phones
- [ ]
1. [ ] Sign in 📅 2026-12-30
### Web-App Backend:
- [ ] Checkout
## Old
- [x] nothing left
####
- [ ] Loose end
\`\`\`
- [ ] an example
\`\`\`
#### Marketing Website BLU:
* [ ] Icons
`;

describe('the to-do list', () => {
	const { headings, tasks } = readTasks(TODO);
	const reply = (text: string) => {
		const ask = tasksAsk(text, headings);
		return ask && tasksReply(tasks, ask, '2026-12-30');
	};

	it('finds the open tasks and what they are for', () => {
		expect(tasks.map((t) => [t.under, t.text, t.due])).toEqual([
			['Shop', 'Buy milk', '2026-12-29'],
			['Shop', 'the big ones', null],
			['Web-App', 'Navigation with the design', null],
			['Web-App', 'Sign in', '2026-12-30'],
			['Web-App Backend', 'Checkout', null],
			['', 'Loose end', null],
			['Marketing Website BLU', 'Icons', null]
		]);
	});

	it('reads the ones for what the user names, however it was written down', () => {
		expect(reply('What are my tasks for the web app?')).toBe(
			'2 tasks are open for Web-App:\n- Navigation with the design\n- Sign in'
		);
		expect(reply("what's still open for the webapp backend")).toBe(
			'1 task is open for Web-App Backend:\n- Checkout'
		);
		expect(reply('anything to do for blu')).toBe(
			'1 task is open for Marketing Website BLU:\n- Icons'
		);
		expect(reply('what are my tasks for old')).toBe('Nothing is open for Old.');
	});

	it('reads what is due when the tasks have dates', () => {
		expect(reply("what's due today")).toBe('2 tasks are due:\n- Buy milk\n- Sign in');
		expect(reply('show me what is overdue')).toBe('1 task is overdue:\n- Buy milk');
	});

	it('counts a long list by what it is for', () => {
		const many = Array.from({ length: 9 }, (_, i) => ({
			text: `t${i}`,
			under: i < 5 ? 'Garden' : 'Car',
			due: null
		}));
		const ask = { about: null, named: null, dated: null };
		expect(tasksReply(many, ask, '2026-12-30')).toBe(
			'9 tasks are open. Most are for:\n- Garden, 5\n- Car, 4\nName one to hear its tasks.'
		);
	});

	it.each([
		'what are my tasks for the attic',
		'what is the most urgent task',
		'add milk to my tasks'
	])('leaves "%s" to the provider', (text) => expect(reply(text)).toBeNull());
});

const source = (over: Partial<Source>): Source => ({
	for: 'tasks',
	about: '',
	in: '~/todo.md',
	...over
});

describe('the places to look', () => {
	it('keeps the good ones and says what is wrong with the others', () => {
		const good = [source({ for: 'weather', in: 'Antwerp' }), source({ about: 'school' })];
		const { config, problems } = parseConfig({
			tools: {
				sources: [
					...good,
					{ for: 'email', in: '~/mail.txt' },
					{ for: 'other', in: 'https://example.com' },
					{ for: 'lunch', in: 'x' },
					{ for: 'weather', in: '/etc/passwd' }
				]
			}
		});
		expect(config.tools.sources).toEqual(good);
		expect(problems).toHaveLength(4);
	});

	it('has one place for each thing', () => {
		const list = withSource(
			[source({}), source({ about: 'School' })],
			source({ about: 'school', in: 'notion' })
		);
		expect(list).toEqual([source({}), source({ about: 'school', in: 'notion' })]);
	});

	it('takes the one that is named, or else the one for all', () => {
		const list = [source({}), source({ about: 'school', in: '~/school.md' })];
		expect(sourcesFor(list, 'tasks', (a) => a === 'school')).toEqual([list[1]]);
		expect(sourcesFor(list, 'tasks', () => false)).toEqual([list[0]]);
	});

	it('tells the provider', () => {
		expect(
			sourcesNote([
				source({ about: 'school' }),
				source({ for: 'other', about: 'the menu', in: 'https://a.be/menu' })
			])
		).toBe(
			' Where the user wants you to look, without asking them:' +
				'\n- their tasks and what they have to do about "school": read_file ~/todo.md' +
				'\n- "the menu": the page https://a.be/menu'
		);
		expect(withFound(undefined, 'hi')).toBe('hi');
		expect(withFound('x', 'hi')).toBe('<looked_up>\nx\n</looked_up>\n\nhi');
	});
});

const ANTWERP: Town = {
	name: 'Antwerp',
	label: 'Antwerp, Belgium',
	latitude: 1,
	longitude: 2,
	timeZone: 'Europe/Brussels'
};
const weather = {
	towns: async (name: string) => (/^antwerp/i.test(name) ? [ANTWERP] : []),
	forecast: async () => forecast()
};

describe('looking it up', () => {
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'sail-look-'));
	const file = path.join(folder, 'todo.md');
	let tools: Config['tools'];
	let label: Intent;
	const looks = createLookUps({
		tools: () => tools,
		wake: () => wakeWords(['sail']),
		judge: () => () => INTENTS.map((i) => (i === label ? 0.99 : 0)),
		weather,
		now: () => NOW
	});
	beforeEach(() => {
		fs.writeFileSync(file, TODO);
		tools = {
			...DEFAULT_CONFIG.tools,
			files: [file],
			sources: [source({ in: file }), { for: 'weather', about: '', in: 'Antwerp' }]
		};
	});

	it('answers a plain question itself', async () => {
		label = 'time';
		expect((await looks.lookUp('Hey Sail, what time is it?', 'codex'))?.reply).toBe("It's 14:05.");
		label = 'weather';
		expect((await looks.lookUp('Will it rain tomorrow?', 'codex'))?.reply).toContain(
			'Tomorrow in Antwerp'
		);
		label = 'tasks';
		const found = await looks.lookUp('Sail, what are my tasks for the web app?', 'claude');
		expect(found?.reply).toContain('Sign in');
		expect(found?.read).toBe('mcp__lull__read_file');
	});

	it('gives the provider what it found for a harder one', async () => {
		label = 'tasks';
		const found = await looks.lookUp('Which of my tasks is the most urgent?', 'claude');
		expect(found).toMatchObject({ reply: null, read: 'mcp__lull__read_file' });
		expect(found?.note).toContain('Buy milk');
		label = 'weather';
		const harder = await looks.lookUp('Is it warmer than yesterday?', 'claude');
		expect(harder?.reply).toBeNull();
		expect(harder?.note).toContain('2026-12-31 15:00 8°C, 80% rain');
	});

	it('gives the words of a file to no other provider than Claude', async () => {
		label = 'tasks';
		expect(await looks.lookUp('Which of my tasks is the most urgent?', 'codex')).toBeNull();
		const found = await looks.lookUp('What are my tasks for the shop?', 'codex');
		expect(found?.reply).toContain('milk');
		expect(found?.note).not.toContain('milk');
	});

	it('reads no file the user took back', async () => {
		label = 'tasks';
		tools = { ...tools, files: [] };
		expect(await looks.lookUp('What are my tasks?', 'claude')).toBeNull();
	});

	it('says at once that no mail is connected, and only then', async () => {
		label = 'email';
		expect((await looks.lookUp('check my email', 'claude'))?.reply).toMatch(
			/^I can't see your email/
		);
		const server = {
			command: 'x',
			args: [],
			env: {},
			enabled: true,
			allow: [],
			unasked: [],
			about: ''
		};
		tools = { ...tools, servers: { work: { ...server, category: 'other' } } };
		expect(await looks.lookUp('check my email', 'claude')).toBeNull();
	});

	it('leaves other requests alone', async () => {
		label = 'claude';
		expect(await looks.lookUp('write a poem', 'claude')).toBeNull();
		label = 'weather';
		tools = { ...tools, sources: [] };
		expect(await looks.lookUp('what is the weather', 'claude')).toBeNull();
	});
});

describe('set_source', () => {
	const run = async (args: Record<string, unknown>) => {
		let saved: Source[] = [];
		const tools = {
			...DEFAULT_CONFIG.tools,
			files: ['~/todo.md'],
			sources: [source({ about: 'home' })]
		};
		const daemon = { tools: async () => tools, save: async (s: Source[]) => void (saved = s) };
		const said = await sourceTool(daemon, weather).call(args);
		return { saved, said };
	};

	it('saves the town under its full name and gives the forecast', async () => {
		const { saved, said } = await run({ for: 'weather', in: 'antwerp' });
		expect(saved.at(-1)).toEqual({ for: 'weather', about: '', in: 'Antwerp, Belgium' });
		expect(said).toContain('2026-12-30 15:00');
	});

	it('saves a file the user allowed, and no other', async () => {
		expect((await run({ for: 'tasks', in: '~/todo.md' })).saved).toHaveLength(2);
		await expect(run({ for: 'tasks', in: '~/other.md' })).rejects.toThrow('allow_file');
		await expect(run({ for: 'email', in: 'gmail' })).rejects.toThrow('no server');
	});

	it('asks with what it is for', () => {
		const ask = (input: Record<string, unknown>) =>
			describeSource('mcp__lull__set_source', input)?.title;
		expect(ask({ for: 'weather', in: 'Ghent' })).toBe('Use Ghent for the weather');
		expect(ask({ for: 'tasks', about: 'school', in: '~/s.md' })).toBe(
			'Look in ~/s.md for tasks about school'
		);
		expect(ask({ for: 'other', about: 'the menu', in: 'https://a.be' })).toBe(
			'Look in https://a.be for the menu'
		);
		expect(describeSource('mcp__lull__set_timer', {})).toBeNull();
	});
});
