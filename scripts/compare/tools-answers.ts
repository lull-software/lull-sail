// What the daemon does itself, in TypeScript: lookups, orders, notes, the database, the music and the desktop. tools.fret does the same in
// Fret. Run by tools.ts: reads a file with one input on each line, and writes one answer on each line of another.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { parseConfig } from '../../src/core/config.ts';
import { INTENTS } from '../../src/core/intent.ts';
import type { Event } from '../../src/core/machine/state.ts';
import { spokenTo, type QuickCommand } from '../../src/core/orders/command.ts';
import { shortOrder } from '../../src/core/orders/heard.ts';
import { quickCommand } from '../../src/core/orders/rules.ts';
import { timerOrder } from '../../src/core/timers/order.ts';
import { timerPlan } from '../../src/core/timers/plan.ts';
import type { ProviderId, Turn } from '../../src/core/types.ts';
import { wakeWords } from '../../src/core/wake-name.ts';
import { databaseDir, ideasDir } from '../../src/engine/database.ts';
import * as desktop from '../../src/engine/desktop.ts';
import { findFiles, networkMounts } from '../../src/engine/files.ts';
import { createLookUps } from '../../src/engine/lookups.ts';
import { musicPlays, runQuick } from '../../src/engine/music.ts';
import { createNotes } from '../../src/engine/notes.ts';
import { createOrders } from '../../src/engine/orders.ts';
import { carryOut } from '../../src/engine/routine-steps.ts';
import { createThreadList } from '../../src/engine/t3.ts';
import { weatherService } from '../../src/engine/weather.ts';
import { firstStart, hasDefaultRoute, userIsThere } from '../../src/engine/welcome.ts';

/** What one of the functions gets, by its `kind`. */
export interface Input {
	kind: string;
	[field: string]: unknown;
}

const wake = wakeWords(['sail']);
const weather = weatherService();
const threads = createThreadList();

/** Stands in for the intent model: what the first word that is in a sentence is about. */
const judge = (rules: [string, string][]) => (said: string) => {
	const about = rules.find(([word]) => said.includes(word))?.[1] ?? 'claude';
	return INTENTS.map((name) => (name === about ? 0.99 : 0));
};

const looks = (input: Input) =>
	createLookUps({
		tools: () => parseConfig({ tools: input.tools }).config.tools,
		wake: () => wake,
		judge: () => judge(input.about as [string, string][]),
		weather,
		now: () => new Date(input.now as number)
	});

async function carry(input: Input): Promise<unknown> {
	const events: Event[] = [];
	const { tools } = parseConfig({ tools: input.tools }).config;
	let asked = 0;
	const orders = createOrders({
		tools: () => tools,
		orderIn: (text) => shortOrder(text, wake),
		isOne: (text) => (timerOrder(text, wake) ?? quickCommand(text, wake)) !== null,
		called: (text) => spokenTo(text, wake).called,
		timerIn(text) {
			const order = timerOrder(text, wake);
			return order && timerPlan(order, [], input.now as number, { silent: false });
		},
		lookUp: looks(input).lookUp,
		worksOn: () => ++asked <= ((input.works as number | undefined) ?? 99),
		apply: (event) => void events.push(event)
	});
	const results = [];
	for (const turn of input.turns as Turn[]) {
		const heard = orders.untold(turn.conversationId);
		const untold = heard.map((d) => `${d.request} | ${d.note}`);
		if (input.tells) orders.told(heard);
		const { done, found } = await orders.carryOut(turn);
		orders.ended(turn);
		results.push({ untold, result: done ? 'done' : { found: found ?? '' } });
	}
	return { results, events };
}

/** A command that the short orders know, such as "louder". */
function command(text: unknown): QuickCommand {
	const order = shortOrder(text as string, wake);
	if (!order || order === 'open_app') throw new Error('this is no command');
	return order;
}

const moment = (at: Date, timeZone?: string) => {
	const parts = Object.fromEntries(
		new Intl.DateTimeFormat('en-GB', { timeZone, dateStyle: 'short', timeStyle: 'short' })
			.formatToParts(at)
			.map((p) => [p.type, p.value])
	);
	const day = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)) / 86_400_000;
	return `${parts.hour}:${parts.minute} ${day}`;
};

async function answer(input: Input): Promise<unknown> {
	const text = input.text as string;
	const name = input.name as string;
	const start = () => (input.start as boolean | undefined) ?? true;
	switch (input.kind) {
		case 'towns':
			return weather.towns(name);
		case 'forecast': {
			const town = (await weather.towns(name))[0];
			if (!town) throw new Error('no town');
			return weather.forecast(town);
		}
		case 'zone':
			return moment(new Date(input.at as number), input.zone as string);
		case 'here':
			return moment(new Date(input.at as number));
		case 'look':
			return looks(input).lookUp(text, input.provider as ProviderId);
		case 'carry':
			return carry(input);
		case 'notes': {
			const notes = createNotes(() => input.folder as string);
			const saved = (input.turns as Turn[]).map((turn) => notes.save(turn));
			return saved.map((f) => f && [f, existsSync(f) ? readFileSync(f, 'utf8') : 'it is gone']);
		}
		case 'database':
			return { ...databaseDir(), ideas: ideasDir() };
		case 'plays':
			return musicPlays();
		case 'quick': {
			const did = await runQuick(command(text), start);
			return did && { reply: did.reply, note: did.note };
		}
		case 'act':
			return carryOut(input.act as Parameters<typeof carryOut>[0]);
		case 'apps':
			return desktop.listApps().map((a) => [a.id, a.name, a.file]);
		case 'entry':
			return desktop.entryName(text);
		case 'find':
			return [desktop.findApp(desktop.listApps(), name)].flat().map((a) => a.id);
		case 'open':
			return desktop.openNamed(text, input.lang as 'en' | 'nl', start);
		case 'volume':
			return desktop.quickVolume(command(text), start);
		case 'mounts':
			return [...networkMounts(text)];
		case 'route':
			return hasDefaultRoute(input.v4 as string, input.v6 as string);
		case 'there':
			return userIsThere();
		case 'start':
			return firstStart(input.file as string, input.boot as string);
		case 'files':
			return findFiles(input.wanted as string, homedir(), new Set(input.skip as string[]));
		case 'threads':
			return threads();
		default:
			throw new Error(`no such kind: ${input.kind}`);
	}
}

const [from, to] = process.argv.slice(2);
if (from && to) {
	const out: string[] = [];
	for (const line of readFileSync(from, 'utf8').split('\n')) {
		const said = await answer(JSON.parse(line)).catch((e: Error) => ({ failed: e.message }));
		out.push(JSON.stringify(said ?? null));
	}
	writeFileSync(to, out.join('\n'));
}
