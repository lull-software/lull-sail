import { describe, expect, it } from 'vitest';
import { CATEGORIES, guessCategory, type CategoryId } from '../src/core/servers/categories.ts';
import { ABOUT_MAX } from '../src/core/servers/server.ts';
import { parseConfig } from '../src/core/config.ts';
import { serversNote } from '../src/core/prompts.ts';

const parse = (servers: Record<string, object>) => parseConfig({ tools: { servers } });

describe('what a tool server is for', () => {
	it('is guessed from the name, and from the tools when the name says nothing', () => {
		const named: [string, CategoryId][] = [
			['thunderbird', 'email'],
			['google-calendar', 'calendar'],
			['home-assistant', 'home'],
			['slack_bot', 'messages'],
			['notion', 'notes'],
			['github', 'code'],
			['spotify', 'media'],
			['figma', 'design'],
			['atlas', 'other']
		];
		for (const [name, category] of named) expect(guessCategory(name), name).toBe(category);
		expect(guessCategory('acorn', ['HassTurnOn', 'HassLightSet'])).toBe('home');
		expect(guessCategory('acorn', ['list_events', 'create_event', 'search_emails'])).toBe(
			'calendar'
		);
		expect(guessCategory('github', ['search_emails', 'read_email'])).toBe('code');
	});

	it('comes from the config first, and a mistake there is reported', () => {
		const { config, problems } = parse({
			mail: { command: 'x', category: 'code', about: '  the bugs\n of our app ' },
			calendar: { command: 'x', category: 'Kalender' },
			long: { command: 'x', about: 'a'.repeat(ABOUT_MAX + 1) }
		});
		const { mail, calendar, long } = config.tools.servers;
		expect(mail).toMatchObject({ category: 'code', about: 'the bugs of our app' });
		expect(calendar).toMatchObject({ category: 'calendar', about: '' });
		expect(long?.about).toHaveLength(ABOUT_MAX);
		expect(problems).toHaveLength(2);
	});

	it('is told to Claude for the servers that are on and have something to say', () => {
		const { config } = parse({
			thunderbird: { command: 'x', about: 'my private mail' },
			hass: { command: 'x' },
			atlas: { command: 'x', about: 'the stock of my shop' },
			mystery: { command: 'x' },
			slack: { command: 'x', enabled: false }
		});
		const note = serversNote(config.tools.servers);
		expect(note).toContain(`\n- thunderbird: ${CATEGORIES.email.use}, "my private mail"\n`);
		expect(note).toContain(`\n- hass: ${CATEGORIES.home.use}\n`);
		expect(note).toContain('\n- atlas: "the stock of my shop"\n');
		expect(note).not.toMatch(/mystery|slack/);
		expect(serversNote(parse({ mystery: { command: 'x' } }).config.tools.servers)).toBe('');
	});
});
