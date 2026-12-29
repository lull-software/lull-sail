import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { clip } from '../core/messages.ts';
import { appIn } from '../core/orders/open-app.ts';
import { volumeStep } from '../core/orders/plan.ts';
import type { QuickCommand } from '../core/orders/command.ts';
import type { Lang } from '../core/spoken.ts';
import { LULL_SERVER } from '../core/servers/server.ts';
import type { Tool } from './mcp.ts';
import { onPath } from './proc.ts';

// Each tool runs one fixed program with arguments Sail checked, so Claude never runs a
// command of its own.

export type Run = (command: string, args: string[]) => Promise<string>;

export const runCommand: Run = (command, args) =>
	new Promise((resolve, reject) => {
		const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
		let out = '';
		let err = '';
		child.stdout.on('data', (d) => (out += d));
		child.stderr.on('data', (d) => (err += d));
		child.on('error', reject);
		child.on('close', (code) =>
			code === 0
				? resolve(out)
				: reject(new Error(err.trim().split('\n').at(-1) || `${command} exited with code ${code}`))
		);
	});

export interface App {
	id: string;
	name: string;
	file: string;
}

export function entryName(text: string): string | null {
	const group = /^\[Desktop Entry\][^\S\n]*\n([\s\S]*?)(?=^\[|$(?![\s\S]))/m.exec(text)?.[1] ?? '';
	const get = (key: string) =>
		new RegExp(`^${key}[^\\S\\n]*=[^\\S\\n]*(.*)$`, 'm').exec(group)?.[1]?.trim();
	if (get('Type') !== 'Application' || get('NoDisplay') === 'true' || get('Hidden') === 'true') {
		return null;
	}
	return get('Name') || null;
}

/** The user's own folder comes first, and its entries hide the system's, as in a launcher. */
export function listApps(env: NodeJS.ProcessEnv = process.env): App[] {
	const home = env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
	const dirs = [home, ...(env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':')];
	const seen = new Map<string, App | null>();
	for (const dir of dirs) {
		const folder = path.join(dir, 'applications');
		let files: string[];
		try {
			files = fs.readdirSync(folder, { recursive: true, encoding: 'utf8' });
		} catch {
			continue;
		}
		for (const file of files.sort()) {
			if (!file.endsWith('.desktop')) continue;
			const id = file.replaceAll(path.sep, '-');
			if (seen.has(id)) continue;
			let name: string | null = null;
			try {
				name = entryName(fs.readFileSync(path.join(folder, file), 'utf8'));
			} catch {
				name = null;
			}
			seen.set(id, name ? { id, name, file: path.join(folder, file) } : null);
		}
	}
	return [...seen.values()].filter((a): a is App => a !== null);
}

const plain = (s: string) =>
	s
		.toLowerCase()
		.replace(/\.desktop$/, '')
		.replace(/[^\p{L}\p{N}]+/gu, ' ')
		.trim();

export function findApp(apps: App[], name: string): App | App[] {
	const want = plain(name);
	if (!want) return [];
	const words = (a: App) => [plain(a.name), plain(a.id)];
	const exact = apps.filter((a) => words(a).some((w) => w === want || w.endsWith(` ${want}`)));
	if (exact.length) return exact[0]!;
	const part = apps.filter((a) => words(a).some((w) => w.includes(want)));
	return part.length === 1 ? part[0]! : part;
}

/** Starts the app in a unit of its own, so it outlives Sail's service and Claude Code. */
export function launchCommand(app: App, uwsm: boolean): [string, string[]] {
	return uwsm
		? ['uwsm', ['app', '-t', 'service', '--', app.id]]
		: [
				'systemd-run',
				['--user', '--collect', '--quiet', '-p', 'ExitType=cgroup', '--', 'gio', 'launch', app.file]
			];
}

/** Opens the installed app with this name, and says what it opened. */
export async function openApp(
	name: string,
	run: Run = runCommand,
	apps: App[] = listApps(),
	uwsm = onPath('uwsm') !== null
): Promise<string> {
	const found = findApp(apps, name);
	if (Array.isArray(found)) {
		if (!found.length) throw new Error(`No app is called "${clip(name, 80)}".`);
		const names = found.slice(0, 8).map((a) => a.name);
		throw new Error(`More than one app has that name: ${names.join(', ')}. Pick one.`);
	}
	await run(...launchCommand(found, uwsm));
	return `Opened ${found.name}.`;
}

/** Sets the volume of the default output, which also unmutes it. */
export async function setLevel(percent: number, run: Run = runCommand): Promise<void> {
	await run('wpctl', ['set-volume', '-l', '1.0', SINK, (percent / 100).toFixed(2)]);
	await run('wpctl', ['set-mute', SINK, '0']);
}

const SINK = '@DEFAULT_AUDIO_SINK@';

export function parseVolume(out: string): { level: number; muted: boolean } | null {
	const m = /Volume:\s*([\d.]+)(\s*\[MUTED\])?/.exec(out);
	return m ? { level: Math.round(Number(m[1]) * 100), muted: !!m[2] } : null;
}

/** Without a `reply` it went wrong halfway, and the provider hears so in `note`. */
interface Done {
	reply: string | null;
	note: string;
}

/** Opens the app a sentence names. Null when it does not name exactly one. */
export async function openNamed(
	text: string,
	lang: Lang,
	start: () => boolean,
	run: Run = runCommand,
	apps: App[] = listApps()
): Promise<Done | null> {
	const app = appIn(apps, text);
	if (!app || !start()) return null;
	try {
		await run(...launchCommand(app, onPath('uwsm') !== null));
	} catch {
		return { reply: null, note: `tried to open ${app.name}, but it did not start` };
	}
	return {
		reply: lang === 'nl' ? `✓ ${app.name} geopend.` : `✓ Opened ${app.name}.`,
		note: `opened ${app.name}`
	};
}

/** Changes the volume of the default output, for "louder" while Lull Music plays nothing. */
export async function quickVolume(
	command: QuickCommand,
	start: () => boolean,
	run: Run = runCommand
): Promise<Done | null> {
	const now = parseVolume(await run('wpctl', ['get-volume', SINK]).catch(() => ''));
	const to = now && volumeStep(command, now.level);
	if (to === null || !start()) return null;
	try {
		await setLevel(to, run);
	} catch {
		return { reply: null, note: `tried to set the volume to ${to}%, but it may not have worked` };
	}
	return {
		reply: command.lang === 'nl' ? `✓ Volume op ${to}%.` : `✓ Volume at ${to}%.`,
		note: `changed the volume of the computer from ${now!.level}% to ${to}%`
	};
}

const OPEN_APP = `mcp__${LULL_SERVER}__open_app`;
const SET_VOLUME = `mcp__${LULL_SERVER}__set_volume`;

export function describeDesktop(
	name: string,
	input: Record<string, unknown>
): { title: string; detail: string } | null {
	const said = (v: unknown) => clip(typeof v === 'string' ? v : '', 200);
	if (name === OPEN_APP) return { title: `Open ${said(input.name) || 'an app'}`, detail: '' };
	if (name === SET_VOLUME) {
		const title =
			input.mute === true
				? 'Mute the sound'
				: typeof input.level === 'number'
					? `Set the volume to ${Math.round(input.level)}%`
					: 'Change the volume';
		return { title, detail: '' };
	}
	return null;
}

export function desktopTools(
	run: Run = runCommand,
	apps: () => App[] = () => listApps(),
	uwsm: () => boolean = () => onPath('uwsm') !== null
): Tool[] {
	const volume = async () => {
		const v = parseVolume(await run('wpctl', ['get-volume', SINK]));
		if (!v) throw new Error('PipeWire did not say the volume.');
		return v;
	};
	const sayVolume = (v: { level: number; muted: boolean }) =>
		v.muted ? `The sound is muted, at ${v.level}%.` : `The volume is ${v.level}%.`;

	return [
		{
			name: 'get_volume',
			description: 'Says how loud the default output is.',
			inputSchema: { type: 'object', properties: {} },
			annotations: { readOnlyHint: true },
			call: async () => sayVolume(await volume())
		},
		{
			name: 'open_app',
			description:
				'Opens an installed app by the name its launcher shows, such as Firefox or Spotify. ' +
				'The user may be asked first.',
			inputSchema: {
				type: 'object',
				properties: { name: { type: 'string', description: 'The name of the app.' } },
				required: ['name']
			},
			call: (args) => openApp(typeof args.name === 'string' ? args.name : '', run, apps(), uwsm())
		},
		{
			name: 'set_volume',
			description:
				'Sets the volume of the default output: to a level from 0 to 100, or up or down by a ' +
				'change, which also unmutes it; or mutes or unmutes it. The user may be asked first.',
			inputSchema: {
				type: 'object',
				properties: {
					level: { type: 'number', minimum: 0, maximum: 100 },
					change: { type: 'number', minimum: -100, maximum: 100 },
					mute: { type: 'boolean' }
				}
			},
			async call(args) {
				const { level, change, mute } = args;
				if (typeof level === 'number' && Number.isFinite(level)) {
					const to = Math.min(100, Math.max(0, Math.round(level))) / 100;
					await run('wpctl', ['set-volume', '-l', '1.0', SINK, to.toFixed(2)]);
				} else if (typeof change === 'number' && Number.isFinite(change) && change !== 0) {
					const by = Math.min(100, Math.abs(Math.round(change)));
					await run('wpctl', ['set-volume', '-l', '1.0', SINK, `${by}%${change > 0 ? '+' : '-'}`]);
				} else if (typeof mute !== 'boolean') {
					throw new Error('Give a level, a change or mute.');
				}
				const muted = typeof mute === 'boolean' ? mute : false;
				await run('wpctl', ['set-mute', SINK, muted ? '1' : '0']);
				return sayVolume(await volume());
			}
		}
	];
}
