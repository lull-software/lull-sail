// A made-up computer for each run of tools.ts: a home folder, a T3 Code database, apps, a daemon, Lull Music, open-meteo.com, and programs
// that write down how they were called.
import {
	existsSync,
	mkdirSync,
	readFileSync,
	symlinkSync,
	utimesSync,
	writeFileSync
} from 'node:fs';
import { createServer, type Server } from 'node:net';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseConfig } from '../../src/core/config.ts';
import { mergePatch } from '../../src/engine/config-file.ts';

export const PROJECTS = ['11111111-1111-4111-8111-111111111111', 'p2', 'p3', 'p4'] as const;
export const THREAD = '33333333-3333-4333-8333-333333333333';
const DAY = 86_400_000;

const TASKS = `# Shop
- [ ] Buy milk 📅 2026-12-29
- [x] Buy eggs
## Web-App
- [ ] **Navigation** with [[Figma|the design]]
- [ ] Sign in 📅 2026-12-30
## Garden
* [ ] Rake
`;
/** The files of the home folder, with the second after 1970 each was changed. */
const FILES: [string, string, number][] = [
	['Notes/To-do.md', TASKS, 1000],
	['Work/app/TODO.md', '- [ ] Fix the login\n', 500],
	['Notes/Groceries list.txt', 'Milk', 1000.5],
	['Notes/todo archive.md', '', 9000],
	['Work/node_modules/x/todo.md', '', 9000],
	['.cache/todo.md', '', 9000],
	['Drive/todo.md', 'far away', 9000.25],
	['.ssh/id_rsa', 'key', 1000],
	['École/Tâches ménagères.MD', 'é', 1000],
	['École/dir.md/inside.markdown', '- no boxes', 1000],
	['long.txt', `${'x'.repeat(39_999)}🙂 and more`, 2000],
	['longer.md', `# Long\n- [ ] ${'y'.repeat(41_000)}`, 2000],
	["it's $(odd) `name`; rm -rf.md", 'odd', 3000],
	...Array.from({ length: 9 }, (_, i): [string, string, number] => [
		`Plans/plan ${i}.md`,
		`plan ${i}`,
		1000 + i
	])
];

const entry = (name: string, more = '') =>
	`[Desktop Entry]\nType=Application\nName=${name}\nExec=x %U\n${more}`;
const APPS: [string, string][] = [
	['system/applications/org.mozilla.firefox.desktop', entry('Firefox', 'Name[nl]=Vuurvos\n')],
	['system/applications/nvim.desktop', entry('Neovim')],
	['system/applications/kde/dolphin.desktop', entry('Dolphin', '[Desktop Action x]\nName=New\n')],
	['system/applications/org.gnome.Calculator.desktop', entry('Calculator')],
	['system/applications/org.kde.kcalc.desktop', entry('KCalc')],
	[
		'system/applications/spotify.desktop',
		'[Desktop Entry]\r\nType = Application\r\nName = Spotify \r\n'
	],
	['system/applications/gone.desktop', entry('Gone', 'Hidden=true\n')],
	['other/applications/spotify.desktop', entry('Another Spotify')],
	['other/applications/code.desktop', entry('Visual Studio Code')],
	['home/.local/share/applications/nvim.desktop', entry('Neovim', 'NoDisplay=true\n')],
	['home/.local/share/applications/café notes.desktop', entry('Café Notés')],
	['home/.local/share/applications/notes.txt', 'not an app']
];

const LOG = `{ printf '%s' "\${0##*/}"; for a in "$@"; do printf '|%s' "$a"; done; echo; } >> "$SAIL_WORLD/log"`;
const PROGRAMS: Record<string, string> = {
	uwsm: '',
	'systemd-run': '',
	loginctl: 'echo active',
	wpctl: `case "$1" in
	get-volume) cat "$SAIL_WORLD/volume";;
	set-volume) case "$5$4" in *%*) echo "Volume: 0.20";; *) echo "Volume: $5";; esac > "$SAIL_WORLD/volume";;
	set-mute) read -r a b _ < "$SAIL_WORLD/volume"; if [ "$3" = 1 ]; then echo "$a $b [MUTED]"; else echo "$a $b"; fi > "$SAIL_WORLD/volume";;
esac`,
	t3: `case "$2" in start|send) { cat; echo; } >> "$SAIL_WORLD/log";; esac
for last in "$@"; do :; done
case "$2" in
	list) f="$SAIL_WORLD/t3/list-$5";;
	show) f="$SAIL_WORLD/t3/show-$last";;
	*) f="$SAIL_WORLD/t3/$2";;
esac
[ -f "$f" ] || { echo "Not found: $last" >&2; exit 1; }
cat "$f"`
};
const COMMANDS = ['sh', 'cat', 'test', 'id', 'date', 'mkdir', 'kill'];

const town = (name: string, admin1: string, country: string, feature_code: string, more = {}) => ({
	...{ name, admin1, country, feature_code, latitude: 51.2, longitude: 4.4 },
	...{ timezone: 'Europe/Brussels', ...more }
});
const sky = (first: string) => {
	const time = Array.from({ length: 192 }, (_, i) =>
		new Date(Date.parse(`${first}T00:00Z`) + i * 3_600_000).toISOString().slice(0, 16)
	);
	return {
		current: {
			...{ time: `${first}T14:00`, temperature_2m: 6.4, apparent_temperature: -2.2 },
			...{ weather_code: 3, wind_speed_10m: 12 }
		},
		hourly: {
			time,
			temperature_2m: time.map((_, i) => 5.1 + (i % 24) / 4),
			precipitation_probability: time.map((_, i) => (i * 7) % 100),
			precipitation: time.map((_, i) => (i % 9 ? 0 : 1.4)),
			weather_code: time.map((_, i) => [0, 1, 3, 45, 63, 80, 95][i % 7]),
			wind_speed_10m: time.map((_, i) => (i % 50) + 0.5)
		}
	};
};
/** What open-meteo.com answers to an address that holds these words. */
const WEB = [
	{
		has: 'name=antwerp&',
		answer: {
			results: [
				town('Antwerp', '', '', 'PCLI'),
				town('Antwerp', 'Flanders', 'Belgium', 'PPLA2'),
				town('Antwerp', 'Ohio', 'United States', 'PPL', { timezone: 'America/New_York' })
			]
		}
	},
	{
		has: 'name=tokyo&',
		answer: {
			results: [town('Tokyo', '', 'Japan', 'PPLC', { timezone: 'Asia/Tokyo', latitude: 35.68 })]
		}
	},
	{
		has: 'name=new',
		answer: {
			results: [
				town('New York', 'New York', 'United States', 'PPL', {
					timezone: 'America/New_York',
					latitude: 40.71
				})
			]
		}
	},
	{
		has: 'name=kathmandu&',
		answer: {
			results: [
				town('Kathmandu', 'Bagmati', 'Nepal', 'PPLC', {
					timezone: 'Asia/Kathmandu',
					latitude: 27.7
				})
			]
		}
	},
	{
		has: 'name=mars&',
		answer: {
			results: [
				town('Mars', '', '', 'PPL', { timezone: 'Mars/Base' }),
				{ ...town('Mars', '', '', 'PPL'), timezone: undefined }
			]
		}
	},
	{ has: 'name=down&', fails: 'open-meteo.com answered 500' },
	{ has: 'latitude=27.7&', fails: 'open-meteo.com answered 503' },
	{ has: '/v1/forecast', answer: sky('2026-12-30') }
];

const SERVER = { command: 'x', enabled: true, allow: ['search'] };
export const CONFIG = {
	welcome: { enabled: true, items: ['The news'] },
	routines: {
		Workout: {
			phrases: ['Start my workout'],
			steps: [
				{ do: 'say', text: 'Go.' },
				{ do: 'exercise', name: 'Squats', sets: 3, reps: 12, rest: 60 }
			]
		},
		Off: { enabled: false, phrases: ['Turn it all off'], steps: [{ do: 'volume', percent: 0 }] }
	},
	tools: {
		...{ t3: true, desktop: true, recall: true },
		files: ['~/Notes/To-do.md', '~/long.txt', '~/Notes/todo archive.md', '~/gone.md', '~/Drive'],
		sources: [
			{ for: 'tasks', in: '~/Notes/To-do.md' },
			{ for: 'weather', in: 'Antwerp' }
		],
		servers: { mail: { ...SERVER, category: 'email' }, off: { ...SERVER, enabled: false } }
	}
};

const json = (file: string, value: unknown) => writeFileSync(file, JSON.stringify(value));

/** The same for both versions. */
const BUILT = Date.now();

function t3Code(folder: string) {
	const ago = (days: number) => new Date(BUILT - days * DAY).toISOString();
	mkdirSync(join(folder, 't3'));
	mkdirSync(join(folder, 'home/.t3/userdata'), { recursive: true });
	const db = new DatabaseSync(join(folder, 'home/.t3/userdata/statev2.sqlite'));
	db.exec(`create table projection_projects (project_id text, title text, workspace_root text, deleted_at text, archived_at text);
		create table orchestration_v2_projection_threads (project_id text, updated_at text, deleted_at text, archived_at text)`);
	const titles = ['Site', 'App', "It's | odd", 'Gone'];
	const folders = ['/code/app/site', '/code/app', '/code/other', '/code/gone'];
	for (const [i, id] of PROJECTS.entries()) {
		const gone = i === 3 ? ago(1) : null;
		db.prepare('insert into projection_projects values (?, ?, ?, ?, null)').run(
			id,
			titles[i]!,
			folders[i]!,
			gone
		);
		db.prepare('insert into orchestration_v2_projection_threads values (?, ?, null, null)').run(
			id,
			ago(i * 3)
		);
	}
	db.close();
	const thread = (n: number, more = {}) => ({
		...{
			threadId: `t-${n}`,
			title: `Thread ${n}`,
			status: 'completed',
			updatedAt: '2026-12-12T10:00:00Z'
		},
		...more
	});
	json(join(folder, 't3', `list-${PROJECTS[0]}`), [
		...Array.from({ length: 23 }, (_, n) => thread(n, { settled: n % 2 === 0 })),
		thread(90, {
			updatedAt: ago(1),
			link: 'https://t3.codes/x',
			status: 'running',
			waitingForInput: true
		}),
		thread(91, { updatedAt: ago(2), link: 'javascript:alert(1)', title: '', snoozed: true }),
		thread(92, { updatedAt: 'never' }),
		{ title: 'No id', updatedAt: ago(1) },
		7
	]);
	json(join(folder, 't3/list-p2'), [
		thread(1, { title: null }),
		5,
		{},
		thread(2, { status: undefined, updatedAt: ago(3) })
	]);
	writeFileSync(join(folder, 't3/list-p3'), 'this is no JSON');
	const long = 'é🙂'.repeat(900);
	const messages = [
		{ role: 'user', text: 'Fix it.' },
		{ role: 'assistant', text: long },
		{ text: 5 },
		'x'
	];
	json(join(folder, 't3', `show-${THREAD}`), {
		thread: { title: 'Fix login', status: 'running' },
		messages
	});
	json(join(folder, 't3/show-44444444-4444'), { thread: { title: '' } });
	json(join(folder, 't3/show-55555555-5555'), []);
	json(join(folder, 't3/start'), { threadId: THREAD });
	json(join(folder, 't3/send'), {});
}

/** Lays out the computer in a new folder. `without` names programs that are not installed, `broken` ones that fail. */
export function build(folder: string, without: string[] = [], broken: string[] = []) {
	const put = (file: string, text: string, at = 1000) => {
		const full = join(folder, file);
		mkdirSync(dirname(full), { recursive: true });
		writeFileSync(full, text);
		utimesSync(full, at, at);
	};
	for (const [file, text, at] of FILES) put(`home/${file}`, text, at);
	for (const [file, text] of APPS) put(file, text);
	symlinkSync('.ssh/id_rsa', join(folder, 'home/link.md'));
	symlinkSync('Notes/To-do.md', join(folder, 'home/way.md'));
	symlinkSync('Notes', join(folder, 'home/Linked'));
	symlinkSync(
		'../../system/applications/nvim.desktop',
		join(folder, 'other/applications/linked.desktop')
	);
	for (const name of ['bin', 'run']) mkdirSync(join(folder, name));
	for (const [name, script] of Object.entries(PROGRAMS)) {
		if (without.includes(name)) continue;
		const does = broken.includes(name)
			? `echo first >&2; echo "${name} is broken" >&2; exit 3`
			: script;
		writeFileSync(join(folder, 'bin', name), `#!/bin/sh\n${LOG}\n${does}\n`, { mode: 0o755 });
	}
	for (const name of COMMANDS) {
		const at = ['/usr/bin', '/bin'].map((f) => join(f, name)).find(existsSync);
		if (at) symlinkSync(at, join(folder, 'bin', name));
	}
	writeFileSync(join(folder, 'volume'), 'Volume: 0.45\n');
	writeFileSync(join(folder, 'log'), '');
	json(join(folder, 'web.json'), WEB);
	t3Code(folder);
}

/** A door where each line gets an answer. */
function door(file: string, answer: (line: string) => unknown): Promise<Server> {
	const server = createServer((socket) => {
		let said = '';
		socket.on('error', () => {});
		socket.on('data', (part) => {
			said += part;
			for (let end; (end = said.indexOf('\n')) >= 0; said = said.slice(end + 1)) {
				const reply = answer(said.slice(0, end));
				socket.write(`${JSON.stringify(reply)}\n`);
				if (file.endsWith('music.sock')) socket.end();
			}
		});
	});
	return new Promise((resolve) => server.listen(file, () => resolve(server)));
}

const TIMERS = [
	{ id: 'a', name: 'pasta', seconds: 600, endsAt: 1000, left: null, ringing: false },
	{ id: 'b', name: null, seconds: 90, endsAt: null, left: 61_500, ringing: false },
	{ id: 'c', name: 'tea', seconds: 3600, endsAt: 1000, left: null, ringing: true }
];
/** The daemon. `asked` gets every request. Each time it is asked the same it answers something
 * else: it takes the choices in turn, and says no at times. */
export function daemon(folder: string, raw: Record<string, unknown>, asked: unknown[]) {
	let settings = raw;
	const questions = new Map<string, number>();
	const status = (timers: unknown[]) => ({
		...{ version: '1', protocol: 1, pid: 1, name: 'Sail', muted: false, speaking: false },
		...{
			phase: 'listening',
			provider: 'claude',
			timers,
			problems: [],
			engines: { listen: 'x' },
			stats: {}
		}
	});
	const answers: Record<string, (params: Record<string, unknown>) => unknown> = {
		config: () => ({ path: 'config.json', ...parseConfig(settings) }),
		configure({ patch }) {
			const next = mergePatch(settings, patch as Record<string, unknown>);
			const { problems } = parseConfig(next);
			if (problems.length) throw new Error(problems.join('; '));
			settings = next;
			return null;
		},
		ask({ title, choices }) {
			const n = (questions.get(title as string) ?? String(title).length) + 1;
			questions.set(title as string, n);
			if (n % 5 === 0)
				return { allow: false, reason: n % 2 ? 'The user said no.' : 'Nobody answered.' };
			const choice = Array.isArray(choices) ? { choice: (n % (choices.length + 1)) + 1 } : {};
			return { allow: true, reason: '', ...choice };
		},
		status: () => status(TIMERS),
		setTimer({ seconds }) {
			if (!Number.isInteger(seconds)) throw new Error('seconds must be a whole number');
			return status(TIMERS.slice(0, 1));
		},
		steerTimer: ({ do: how }) => status(how === 'stop' ? [] : TIMERS.slice(1)),
		recent: () => [
			{ secondsBefore: 50, text: 'The settings page needs a dark mode' },
			{ secondsBefore: 0, text: 'With a "toggle".' }
		],
		threads: () =>
			Array.from({ length: 40 }, (_, n) => ({
				...{ id: `t-${n}`, title: `Thread ${n}`, project: 'App', waitingForInput: n % 7 === 0 },
				...{ status: ['running', 'completed', 'failed', 'idle', 'interrupted'][n % 5], link: null },
				...{
					settled: n % 3 === 0,
					snoozed: n % 11 === 0,
					updatedAt: 1_797_000_000_000 - n * 60_000
				}
			}))
	};
	return door(join(folder, 'run/daemon.sock'), (line) => {
		const { id, method, params } = JSON.parse(line);
		asked.push({ method, params: params ?? null });
		try {
			return { id, result: answers[method]!(params ?? {}) };
		} catch (e) {
			return { id, error: { code: 'failed', message: (e as Error).message } };
		}
	});
}

const PLAYING = ['Playing', 'Paused on', 'Starting', 'Stopped on'];
/** Lull Music. What it plays changes with every look, and it fails at every sixth thing it has to do. */
export function music(folder: string, asked: unknown[]) {
	let looks = 0;
	let acts = 0;
	return door(join(folder, 'run/lull-music.sock'), (line) => {
		const call = JSON.parse(line);
		asked.push(call);
		if (call.tool === 'now_playing') {
			const n = looks++;
			if (n % 9 === 8) return { text: 'Nothing is playing.' };
			const at = ['0:01', '0:10', '1:02:03'][n % 3];
			const song = `"Blue (${n})" by Somebody`;
			return {
				text: `${PLAYING[n % 5 < 2 ? 0 : n % 4]} ${song}, on Spotify.\nAt ${at} of 4:00.\nVolume ${(n * 13) % 101} %.`
			};
		}
		if (call.tool === 'list_vibes')
			return { text: 'Vibes:\n- Focus (id 1)\n- Deep Sleep (id 2), 5 playlists' };
		return ++acts % 6 ? { text: 'Done.' } : { text: 'It did not work.', error: true };
	});
}

/** The programs that were run and the addresses that were asked, each address with its words decoded. */
export const logged = (folder: string): string[] =>
	readFileSync(join(folder, 'log'), 'utf8')
		.split('\n')
		.slice(0, -1)
		.map((line) => {
			if (!line.startsWith('web ')) return line;
			const url = new URL(line.slice(4));
			return `web ${url.origin}${url.pathname} ${JSON.stringify([...url.searchParams])}`;
		});
