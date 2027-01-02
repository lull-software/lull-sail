// Presses the same things in the Commands, Tools and Phone pages of both windows, the one in Svelte and the one in Fret, and compares
// what they ask of the daemon, what the page says after every press, and what then has the keyboard.
//
//     node scripts/compare/settings-tools.mjs [STORY...] [--program <sail_window.fret, built with --stage>]
//
// Each window has a stand-in daemon of its own (app/scripts/fake-daemon.mjs) and the same made-up home. Nothing reaches the desktop or the
// network (scripts/boxed.sh). It needs `npm ci` here and in app/, and the Fret compiler that scripts/fret.sh finds. It ends with 1 when
// they differ.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { parseArgs } from 'node:util';
import { startFakeDaemon } from '../../app/scripts/fake-daemon.mjs';
import { differences } from './differences.ts';
import { STORIES } from './settings-tools-stories.mjs';

const root = path.join(import.meta.dirname, '../..');
if (!process.env.SAIL_BOXED) {
	const ran = spawnSync('scripts/boxed.sh', [process.execPath, ...process.argv.slice(1)], {
		cwd: root,
		stdio: 'inherit',
		env: { ...process.env, SAIL_BOXED: '1' }
	});
	process.exit(ran.status ?? 1);
}
const { values: options, positionals } = parseArgs({
	options: { program: { type: 'string' } },
	allowPositionals: true
});
const inApp = createRequire(path.join(root, 'app/package.json'));
const { _electron } = inApp('playwright');
const scratch = fs.mkdtempSync(path.join(tmpdir(), 's-'));
const program = options.program ?? path.join(scratch, 'window');

const run = (...command) =>
	new Promise((done, failed) => {
		const child = spawn(command[0], command.slice(1), {
			cwd: root,
			stdio: ['ignore', 'ignore', 'inherit']
		});
		child.once('exit', (code) =>
			code ? failed(new Error(`${command.join(' ')}: ${code}`)) : done()
		);
	});
await Promise.all([
	run('npm', '--prefix', 'app', 'run', 'build'),
	options.program ?? run('scripts/fret.sh', 'build', '--stage', 'sail_window.fret', '-o', program)
]);
// Without a bar to put it in, the icon of Electron ends the program. The app goes on when it cannot make one.
const svelte = path.join(scratch, 'app');
for (const part of ['out', 'package.json'])
	fs.cpSync(path.join(root, 'app', part), path.join(svelte, part), { recursive: true });
const main = path.join(svelte, 'out/main.mjs');
fs.writeFileSync(main, fs.readFileSync(main, 'utf8').replace('new Tray(', 'new NoBarHere('));

/** What only reads. The windows may do that at other moments. */
const READS = [
	'subscribe',
	'status',
	'history',
	'config',
	'models',
	'threads',
	'speakers',
	'phones'
];

/** A daemon, with a list of what is asked of it. */
async function daemon(folder) {
	const fake = await startFakeDaemon(path.join(folder, 'behind.sock'), { threads: [] });
	const asked = [];
	const socket = path.join(folder, 'daemon.sock');
	net
		.createServer((client) => {
			const behind = net.connect(path.join(folder, 'behind.sock'));
			readline.createInterface({ input: client }).on('line', (line) => {
				const { method, params } = JSON.parse(line);
				if (!READS.includes(method)) asked.push({ method, params });
				behind.write(line + '\n');
			});
			behind.pipe(client);
			for (const end of [client, behind]) end.on('error', () => {});
			client.on('close', () => behind.destroy());
		})
		.listen(socket);
	return { fake, asked, socket };
}

const plain = (words) => (words ?? '').replace(/\s+/g, '');
/** The one with this name, or else the first whose name starts with it. */
const named = (list, name) =>
	list.find((e) => plain(e.name) === plain(name)) ??
	list.find((e) => plain(e.name).startsWith(plain(name)));

/** What somebody who can't see the page is told of this element. It runs in the page in Svelte. */
const nameHere = (e) =>
	e.getAttribute('aria-label') ||
	(e.matches('input:not([type=checkbox]), textarea')
		? (e.labels[0]?.querySelector('span')?.innerText ?? e.placeholder)
		: (e.closest('label') ?? e).innerText);

async function svelteWindow(env, picks) {
	const app = await _electron.launch({
		executablePath: inApp('electron'),
		args: [svelte, '--ozone-platform=headless', '--no-sandbox'],
		env
	});
	const page = await app.firstWindow();
	await app.evaluate(({ BrowserWindow, dialog }, picks) => {
		BrowserWindow.getAllWindows()[0].setContentSize(1100, 3000);
		dialog.showOpenDialog = async () => ({ canceled: !picks, filePaths: picks ? [picks] : [] });
	}, picks ?? null);
	const find = async (what, name) => {
		const all = await page.$$(what);
		const list = await Promise.all(
			all.map(async (e) => ({
				e,
				name: await e.evaluate(nameHere),
				off: await e.evaluate((e) => e.disabled || !!e.querySelector('input:disabled'))
			}))
		);
		const found = named(list, name);
		return found && !found.off ? found.e : null;
	};
	return {
		press: async (name) => {
			const e = await find('button, summary, label:has(input[type=checkbox])', name);
			await e?.click();
			return !!e;
		},
		fill: async (name, words) => {
			const e = await find('input:not([type=checkbox]), textarea', name);
			await e?.fill(words);
			return !!e;
		},
		key: (name) => page.keyboard.press(name),
		at: async () => {
			const on = await page.evaluateHandle(() => document.activeElement);
			return (await on.evaluate((e) => e === document.body)) ? '' : on.evaluate(nameHere);
		},
		shows: () =>
			page.evaluate(() => {
				const marks = '.page input[type=checkbox], .page [role=radio]';
				return {
					says: document.querySelector('.page')?.innerText ?? '',
					alert: document.querySelector('.error')?.innerText ?? '',
					on: [...document.querySelectorAll(marks)]
						.filter((e) => e.checkVisibility())
						.map((e) =>
							e.indeterminate ? 'mixed' : String(e.checked ?? e.ariaChecked === 'true')
						),
					filled: [
						...document.querySelectorAll('.page input:not([type=checkbox]), .page textarea')
					].map((e) => e.value)
				};
			}),
		close: () => app.close()
	};
}

async function fretWindow(env, picks) {
	const child = spawn(program, [], {
		env: { ...env, FRET_STAGE: '1100x3000@1', ...(picks && { FRET_CHOOSE: picks }) },
		stdio: ['pipe', 'pipe', 'inherit']
	});
	const ended = new Promise((done) => child.once('exit', done));
	const lines = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
	const say = async (line) => {
		child.stdin.write(line + '\n');
		for (;;) {
			const { value, done } = await lines.next();
			if (done) throw new Error(`the window in Fret ended with ${await ended} at: ${line}`);
			if (value.startsWith('> ')) return value.slice(2);
		}
	};
	const all = async (what) => JSON.parse(await say(`all ${what}`));
	const click = (e) => say(`click ${e.x + e.w / 2} ${e.y + e.h / 2}`);
	const holds = (around, e) =>
		e.y >= around.y && e.y < around.y + around.h && e.x >= around.x && e.x < around.x + around.w;
	/** The fields, with the words of the label around each. */
	const fields = async () => {
		const [found, labels, words] = [
			await all('input, textarea'),
			await all('label'),
			await all('label span')
		];
		return found.map((e) => {
			const label = labels.find((l) => holds(l, e));
			const name = e.attrs['aria-label'] ?? words.find((w) => label && holds(label, w))?.text;
			return { ...e, name: name ?? e.attrs.placeholder };
		});
	};
	return {
		press: async (name) => {
			const list = await all('button');
			const e = named(
				list.map((e) => ({ ...e, name: e.attrs['aria-label'] ?? e.text })),
				name
			);
			const there = e && !(await all('button:disabled')).some((d) => d.x === e.x && d.y === e.y);
			if (there) await click(e);
			return !!there;
		},
		fill: async (name, words) => {
			const e = named(await fields(), name);
			if (!e) return false;
			await click(e);
			await say('whole');
			await say(words ? `paste ${words}` : 'key Backspace 0');
			return true;
		},
		key: (name) => say(`key ${name} 0`),
		at: async () => {
			const on = JSON.parse(await say('active'));
			if (on.tag === 'body') return '';
			return (await fields()).find((e) => e.focus)?.name ?? on.attrs['aria-label'] ?? on.text;
		},
		shows: async () => {
			await say('wait 20');
			const boxes = await all('.page [role="checkbox"], .page [role="radio"]');
			return {
				says: (await all('.page'))[0]?.text ?? '',
				alert: (await all('.trouble'))[0]?.text ?? '',
				on: boxes.map((e) => e.attrs['aria-checked']),
				filled: (await all('.page input, .page textarea')).map((e) => e.value)
			};
		},
		close: async () => {
			child.stdin.write('quit\n');
			await ended;
		}
	};
}

async function play(name) {
	const { page, picks, home: files = {}, steps } = STORIES[name];
	const folder = path.join(scratch, name.replace(/\W/g, '').slice(0, 12));
	const home = path.join(folder, 'home');
	for (const [file, words] of Object.entries(files)) {
		fs.mkdirSync(path.dirname(path.join(home, file)), { recursive: true });
		fs.writeFileSync(path.join(home, file), words);
	}
	const sides = await Promise.all(
		['svelte', 'fret'].map(async (side) => {
			const own = path.join(folder, side);
			fs.mkdirSync(own, { recursive: true });
			const d = await daemon(own);
			const env = {
				...process.env,
				HOME: home,
				XDG_CONFIG_HOME: path.join(own, 'config'),
				CLAUDE_CONFIG_DIR: '',
				LULL_SAIL_SOCKET: d.socket
			};
			const window = await (side === 'svelte' ? svelteWindow : fretWindow)(
				env,
				picks && path.join(home, picks)
			);
			return { side, window, ...d };
		})
	);
	const wrong = [];
	/** Both have to do it, as soon as they can. */
	const both = async (what, act) => {
		await Promise.all(
			sides.map(async (s) => {
				for (let i = 0; i < 100; i++) {
					if (await act(s.window)) return;
					await new Promise((r) => setTimeout(r, 50));
				}
				throw new Error(`${name}: ${s.side} has no ${what}`);
			})
		);
	};
	let moments = 0;
	/** Waits until both show the same and asked the same, and writes down what stays different. */
	const same = async (after) => {
		let left;
		for (let i = 0; i < 40; i++) {
			await new Promise((r) => setTimeout(r, 40));
			const [a, b] = await Promise.all(
				sides.map(async ({ window, asked }) => {
					const { says, ...rest } = await window.shows();
					return { says: plain(says), ...rest, at: plain(await window.at()), asked };
				})
			);
			// The keyboard is nowhere in Svelte once what had it is gone or moved. Nobody misses that.
			left = differences(a.at ? a : { ...a, at: b.at }, b);
			if (!left.length) break;
		}
		moments++;
		if (left.length) wrong.push(`${name}, after ${after}:`, ...left.map((l) => `    ${l}`));
	};
	let now;
	try {
		for (const name of ['Settings', page]) await both(name, (w) => w.press(name));
		await same('opening it');
		for (const step of steps) {
			now = typeof step === 'function' ? `the daemon: ${step}` : JSON.stringify(step);
			if (typeof step === 'function') for (const s of sides) await step(s.fake);
			else if (typeof step === 'string') await both(`button ${step}`, (w) => w.press(step));
			else if ('key' in step) for (const s of sides) await s.window.key(step.key);
			else
				for (const [field, words] of Object.entries(step))
					await both(`field ${field}`, (w) => w.fill(field, words));
			await same(now);
		}
	} catch (error) {
		wrong.push(`${name}, at ${now}: ${error.message}`);
	}
	await Promise.all(sides.map((s) => s.window.close()));
	return { name, wrong, moments, calls: sides[0].asked.length };
}

const names = positionals.length ? positionals : Object.keys(STORIES);
const results = await Promise.all(names.map(play));
for (const { name, wrong, moments, calls } of results) {
	console.log(
		`${name}: ${moments} presses, ${calls} calls, ${wrong.length ? 'they differ' : 'the same'}`
	);
	for (const line of wrong.slice(0, 12)) console.log(`  ${line.slice(0, 1200)}`);
}
process.exit(results.some((r) => r.wrong.length) ? 1 : 0);
