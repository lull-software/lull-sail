import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, parseConfig } from '../src/core/config.ts';
import { allowedTools, runsUnasked, sourceOf, unaskedTools } from '../src/core/tools.ts';
import {
	describeDesktop,
	desktopTools,
	entryName,
	findApp,
	launchCommand,
	listApps,
	openNamed,
	parseVolume,
	quickVolume,
	type App,
	type Run
} from '../src/engine/desktop.ts';
import { claudeArgs, mcpConfig } from '../src/engine/providers/claude.ts';

const own = unaskedTools(DEFAULT_CONFIG.tools);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lull-desktop-'));
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

const entry = (name: string, more = '') =>
	`[Desktop Entry]\nType=Application\nName=${name}\nExec=${name.toLowerCase()} %U\n${more}`;
const write = (file: string, text: string) => {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, text);
};

const APPS: App[] = [
	{ id: 'org.mozilla.firefox.desktop', name: 'Firefox', file: '/a/firefox.desktop' },
	{ id: 'spotify.desktop', name: 'Spotify', file: '/a/spotify.desktop' },
	{ id: 'code.desktop', name: 'Visual Studio Code', file: '/a/code.desktop' },
	{ id: 'org.gnome.Calculator.desktop', name: 'Calculator', file: '/a/calc.desktop' },
	{ id: 'org.kde.kcalc.desktop', name: 'KCalc', file: '/a/kcalc.desktop' }
];

function fakeDesktop() {
	const calls: string[] = [];
	let volume = 0.4;
	let muted = false;
	const run: Run = async (command, args) => {
		calls.push([command, ...args].join(' '));
		if (command === 'wpctl' && args[0] === 'get-volume') {
			return `Volume: ${volume.toFixed(2)}${muted ? ' [MUTED]' : ''}\n`;
		}
		if (command === 'wpctl' && args[0] === 'set-volume') {
			const value = args.at(-1)!;
			const by = /^(\d+)%([+-])$/.exec(value);
			volume = by ? volume + (by[2] === '+' ? 1 : -1) * (Number(by[1]) / 100) : Number(value);
			return '';
		}
		if (command === 'wpctl' && args[0] === 'set-mute') {
			muted = args.at(-1) === '1';
			return '';
		}
		return '';
	};
	return { run, calls };
}

const tool = (tools: ReturnType<typeof desktopTools>, name: string) =>
	tools.find((t) => t.name === name)!;

describe('apps', () => {
	it('reads the name a launcher shows, and skips entries it hides', () => {
		expect(entryName(entry('Firefox', '\n[Desktop Action new]\nName=New Window\n'))).toBe(
			'Firefox'
		);
		expect(entryName(entry('Helper', 'NoDisplay=true\n'))).toBeNull();
		expect(entryName(entry('Gone', 'Hidden=true\n'))).toBeNull();
		expect(entryName('[Desktop Entry]\nType=Link\nName=Docs\n')).toBeNull();
		expect(entryName('Name=Loose\n')).toBeNull();
	});

	it("lists the apps of every data folder, the user's own first", () => {
		const home = path.join(dir, 'home');
		const system = path.join(dir, 'system');
		write(path.join(system, 'applications', 'firefox.desktop'), entry('Firefox'));
		write(path.join(system, 'applications', 'nvim.desktop'), entry('Neovim'));
		write(path.join(system, 'applications', 'kde', 'dolphin.desktop'), entry('Dolphin'));
		write(path.join(home, 'applications', 'nvim.desktop'), entry('Neovim', 'NoDisplay=true\n'));
		write(path.join(home, 'applications', 'notes.txt'), 'not an app');
		const apps = listApps({ XDG_DATA_HOME: home, XDG_DATA_DIRS: system });
		expect(apps.map((a) => [a.id, a.name])).toEqual([
			['firefox.desktop', 'Firefox'],
			['kde-dolphin.desktop', 'Dolphin']
		]);
	});

	it('finds an app by its name or the last word of its id, and lists the ones a part could be', () => {
		expect(findApp(APPS, 'firefox')).toMatchObject({ name: 'Firefox' });
		expect(findApp(APPS, 'Spotify.')).toMatchObject({ name: 'Spotify' });
		expect(findApp(APPS, 'code')).toMatchObject({ name: 'Visual Studio Code' });
		expect(findApp(APPS, 'spot')).toMatchObject({ name: 'Spotify' });
		expect(findApp(APPS, 'calc')).toHaveLength(2);
		expect(findApp(APPS, 'photoshop')).toEqual([]);
		expect(findApp(APPS, '  ')).toEqual([]);
	});

	it("starts an app in a unit of its own, never in Sail's", () => {
		expect(launchCommand(APPS[0]!, true)).toEqual([
			'uwsm',
			['app', '-t', 'service', '--', 'org.mozilla.firefox.desktop']
		]);
		const [command, args] = launchCommand(APPS[0]!, false);
		expect(command).toBe('systemd-run');
		expect(args).toEqual(
			expect.arrayContaining(['--user', 'ExitType=cgroup', 'gio', 'launch', '/a/firefox.desktop'])
		);
	});
});

describe('what Sail does on the desktop itself', () => {
	const yes = () => true;

	it('opens the app a sentence names, and says so when it did not start', async () => {
		const { run, calls } = fakeDesktop();
		expect(await openNamed('open Spotify', 'en', yes, run, APPS)).toEqual({
			reply: '✓ Opened Spotify.',
			note: 'opened Spotify'
		});
		expect(calls).toHaveLength(1);
		expect(await openNamed('open Photoshop', 'en', yes, run, APPS)).toBeNull();
		expect(await openNamed('open Spotify', 'en', () => false, run, APPS)).toBeNull();
		expect(calls).toHaveLength(1);
		const broken: Run = () => Promise.reject(new Error('no'));
		expect(await openNamed('open Spotify', 'en', yes, broken, APPS)).toMatchObject({ reply: null });
	});

	it('steps the volume from where it stands', async () => {
		const { run, calls } = fakeDesktop();
		const louder = { do: 'volume_up', amount: 'bit', lang: 'en', sure: true } as const;
		expect(await quickVolume(louder, yes, run)).toMatchObject({ reply: '✓ Volume at 48%.' });
		expect(calls).toContain('wpctl set-volume -l 1.0 @DEFAULT_AUDIO_SINK@ 0.48');
		expect(await quickVolume({ do: 'pause', lang: 'en', sure: true }, yes, run)).toBeNull();
		expect(await quickVolume(louder, () => false, run)).toBeNull();
		expect(calls.filter((c) => c.includes('set-volume'))).toHaveLength(1);
	});
});

describe('the desktop tools', () => {
	it('opens an app by name, and says so when the name fits none or several', async () => {
		const { run, calls } = fakeDesktop();
		const tools = desktopTools(
			run,
			() => APPS,
			() => true
		);
		expect(await tool(tools, 'open_app').call({ name: 'firefox' })).toBe('Opened Firefox.');
		expect(calls).toEqual(['uwsm app -t service -- org.mozilla.firefox.desktop']);
		await expect(tool(tools, 'open_app').call({ name: 'calc' })).rejects.toThrow(
			'More than one app has that name: Calculator, KCalc. Pick one.'
		);
		await expect(tool(tools, 'open_app').call({ name: 'paint' })).rejects.toThrow(
			'No app is called "paint".'
		);
		expect(calls).toHaveLength(1);
	});

	it('sets, changes, mutes and unmutes the volume, and reads it back', async () => {
		const { run, calls } = fakeDesktop();
		const setVolume = tool(
			desktopTools(
				run,
				() => APPS,
				() => true
			),
			'set_volume'
		);
		expect(await setVolume.call({ mute: true })).toBe('The sound is muted, at 40%.');
		expect(await setVolume.call({ level: 30 })).toBe('The volume is 30%.');
		expect(await setVolume.call({ change: -10 })).toBe('The volume is 20%.');
		expect(await setVolume.call({ level: 250 })).toBe('The volume is 100%.');
		await expect(setVolume.call({})).rejects.toThrow('Give a level, a change or mute.');
		expect(calls.filter((c) => c.startsWith('wpctl set'))).toEqual([
			'wpctl set-mute @DEFAULT_AUDIO_SINK@ 1',
			'wpctl set-volume -l 1.0 @DEFAULT_AUDIO_SINK@ 0.30',
			'wpctl set-mute @DEFAULT_AUDIO_SINK@ 0',
			'wpctl set-volume -l 1.0 @DEFAULT_AUDIO_SINK@ 10%-',
			'wpctl set-mute @DEFAULT_AUDIO_SINK@ 0',
			'wpctl set-volume -l 1.0 @DEFAULT_AUDIO_SINK@ 1.00',
			'wpctl set-mute @DEFAULT_AUDIO_SINK@ 0'
		]);
	});

	it('tells how loud it is, and only reads', async () => {
		const getVolume = tool(desktopTools(fakeDesktop().run), 'get_volume');
		expect(getVolume.annotations).toEqual({ readOnlyHint: true });
		expect(await getVolume.call({})).toBe('The volume is 40%.');
		expect(parseVolume('Volume: 0.35 [MUTED]')).toEqual({ level: 35, muted: true });
	});

	it('asks in the words the user would use, after a web page or an email', () => {
		const q = (tool: string, input: Record<string, unknown>) =>
			describeDesktop(`mcp__lull__${tool}`, input)?.title;
		expect(q('open_app', { name: 'Spotify' })).toBe('Open Spotify');
		expect(q('set_volume', { level: 30 })).toBe('Set the volume to 30%');
		expect(q('set_volume', { mute: true })).toBe('Mute the sound');
		expect(describeDesktop('mcp__mail__send', {})).toBeNull();
		for (const name of ['open_app', 'set_volume']) {
			expect(runsUnasked(`mcp__lull__${name}`, [], own)).toBe(true);
			expect(runsUnasked(`mcp__lull__${name}`, ['WebFetch'], own)).toBe(false);
		}
		expect(sourceOf('mcp__lull__open_app')).toBeNull();
	});

	it('reaches Claude only when turned on', () => {
		const off = parseConfig({}).config.tools;
		const on = parseConfig({ tools: { desktop: true } }).config.tools;
		expect(mcpConfig(off, '/run/x/daemon.sock').mcpServers.lull?.env.LULL_DESKTOP).toBeUndefined();
		expect(allowedTools(off)).not.toContain('mcp__lull__get_volume');
		expect(allowedTools(on)).toContain('mcp__lull__get_volume');
		expect(mcpConfig(on, '/run/x/daemon.sock').mcpServers.lull?.env.LULL_DESKTOP).toBe('1');
		const options = { command: 'claude', model: 'sonnet', tools: [] };
		const request = { prompt: 'p', instructions: 'i', cwd: '/tmp', resume: null };
		const mcp = { ...on, file: 'f', allowed: allowedTools(on) };
		const prompt = claudeArgs(options, request, mcp);
		expect(prompt[prompt.indexOf('--append-system-prompt') + 1]).toMatch(/open_app .*set_volume/);
	});
});
