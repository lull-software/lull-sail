// Presses the same things in the settings of the Electron window and of the one in Fret, each against a stand-in daemon of its own, and compares
// what every press asks of the daemon: the methods and their parameters, in order.
//
//     node scripts/compare/settings.mjs
//
// It has the pages Answers, Welcome, Listening, Voice and Sound. It runs in scripts/boxed.sh, offline and without a display. It needs `npm ci`,
// `npm --prefix app ci`, `npm --prefix app run build`, and the Fret compiler that scripts/fret.sh finds. Left out is what differs on purpose:
// after a choice that could not be saved, the Electron window still plays the voice or the chime.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { setTimeout as rest } from 'node:timers/promises';
import { startFakeDaemon } from '../../app/scripts/fake-daemon.mjs';

const root = path.join(import.meta.dirname, '../..');
if (!process.env.SAIL_BOXED) {
	const { status } = spawnSync('scripts/boxed.sh', [process.execPath, ...process.argv.slice(1)], {
		cwd: root,
		stdio: 'inherit',
		env: { ...process.env, SAIL_BOXED: '1' }
	});
	process.exit(status ?? 1);
}
const fromApp = createRequire(path.join(root, 'app/package.json'));
const { _electron } = fromApp('playwright');

const ITEM = 'Something Sail tells you when your computer starts';
/** A page, something to press by its role and name, `type` with a field and words, `key`, `slide` from one part of the slider to
 * another, or what the `daemon` says next. */
const PRESSES = [
	['page', 'Answers'],
	['radio', /^Codex/],
	['radio', /^Deep 2/],
	['radio', 'Extra high'],
	['radio', /^Swift 2/],
	['radio', /^Default$/],
	['radio', /^Default\s*What/],
	['radio', /^Antigravity/],
	['key', 'Tab'],
	['key', 'Space'],
	['radio', /^Claude/],
	['radio', /^Claude/],
	['radio', /^Opus/],
	['radio', 'High'],
	['radio', /^Haiku/],
	['page', 'Welcome'],
	['checkbox', /^Welcome me/],
	['type', ITEM, 'The news'],
	['button', 'Add'],
	['type', ITEM, '  The tides  '],
	['key', 'Enter'],
	['button', 'Delete The news'],
	['button', 'Edit The tides'],
	['type', 'What Sail tells you', 'The tides in Ostend'],
	['button', 'Save'],
	['button', 'Say it now'],
	['button', 'Say it now'],
	['page', 'Listening'],
	['type', /^Name to call it/, ' mister AI ,, Sail '],
	['key', 'Enter'],
	['type', /^Name to call it/, 'mister AI,Sail'],
	['key', 'Tab'],
	['type', /^Name to call it/, ' , '],
	['key', 'Tab'],
	['type', /^Name to call it/, 'Sail'],
	['key', 'Tab'],
	...['Talk to it', 'Wake it', 'Go on without', 'Go on without', 'Start muted'].map((name) => [
		'checkbox',
		new RegExp(`^${name}`)
	]),
	['radio', /^English and Dutch/],
	['radio', /^English and Dutch/],
	['radio', /^English\s*Moon/],
	['page', 'Voice'],
	...'Calm Bright Clear Crisp Gentle Lively Deep Polished Soft Warm Warm Slower Normal Faster Fastest Fastest'
		.split(' ')
		.map((name) => ['radio', name]),
	['checkbox', /^Read answers aloud/],
	['checkbox', /^Read answers aloud/],
	['page', 'Sound'],
	['checkbox', /^System default/],
	['checkbox', 'Kitchen speaker'],
	['checkbox', /^USB Headset/],
	['checkbox', 'Kitchen speaker'],
	['checkbox', /^System default/],
	['slide', 0.21, 0.21],
	['slide', 0.21, 0.21],
	['slide', 0.7, 0.37],
	['slide', 0.37, 0.82],
	['slide', 0.3, 1.2],
	['key', 'ArrowRight'],
	['key', 'ArrowLeft'],
	['key', 'PageDown'],
	['key', 'Home'],
	['key', 'End'],
	['checkbox', /^Chimes when/],
	['checkbox', /^Chimes when/],
	['checkbox', /^Show answers/],
	['button', 'Test the voice'],
	['daemon', { phase: 'talking', route: null }],
	['button', 'Stop']
];

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 's-'));
const READS = ['subscribe', 'status', 'history', 'config', 'models', 'threads', 'speakers'];
/** A daemon that writes down what a window asks for besides reading. */
async function daemon(side) {
	const real = path.join(scratch, side, 'real.sock');
	const socket = path.join(scratch, side, 'daemon.sock');
	const fake = await startFakeDaemon(real);
	const asked = [];
	net
		.createServer((window) => {
			const on = net.connect(real);
			on.pipe(window);
			for (const one of [on, window]) one.on('error', () => {});
			window.on('close', () => on.destroy());
			readline.createInterface({ input: window }).on('line', (line) => {
				const { method, params } = JSON.parse(line);
				if (!READS.includes(method)) asked.push({ method, params: params ?? null });
				on.write(line + '\n');
			});
		})
		.listen(socket);
	return { socket, asked, fake };
}

// Electron breaks off when it puts an icon in a bar that is not there. The app goes on without one when its picture fails.
const WITHOUT_ICON = `
const { nativeImage } = require('electron');
const read = nativeImage.createFromPath;
nativeImage.createFromPath = (file) =>
	Object.assign(read(file), { resize() { throw new Error('there is no bar'); } });
import(${JSON.stringify(path.join(root, 'app/out/main.mjs'))});
`;

async function electron(socket) {
	const main = path.join(scratch, 'main.cjs');
	fs.writeFileSync(main, WITHOUT_ICON);
	const app = await _electron.launch({
		executablePath: fromApp('electron'),
		args: [main, '--ozone-platform=headless', '--no-sandbox'],
		env: { ...process.env, LULL_SAIL_SOCKET: socket }
	});
	const page = await app.firstWindow();
	page.setDefaultTimeout(8000);
	// Without a screen it opens as small as it goes.
	await app.evaluate(({ BrowserWindow }) =>
		BrowserWindow.getAllWindows()[0].setContentSize(1100, 760)
	);
	await page.waitForFunction(() => window.innerWidth === 1100);
	const named = (role, name) => page.getByRole(role, { name, exact: true }).first();
	return {
		open: (name) =>
			page.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name }).click(),
		press: (role, name) => named(role, name).click(),
		type: (name, words) => named('textbox', name).fill(words),
		key: (name) => page.keyboard.press(name),
		async slide(from, to) {
			const slider = named('slider', 'Chime volume');
			await slider.scrollIntoViewIfNeeded();
			const { x, y, width, height } = await slider.boundingBox();
			await page.mouse.move(x + width * from, y + height / 2);
			await page.mouse.down();
			await page.mouse.move(x + width * to, y + height / 2, { steps: 4 });
			await page.mouse.up();
		},
		close: () => app.close()
	};
}

async function fret(socket) {
	const program = path.join(scratch, 'window');
	execFileSync('scripts/fret.sh', ['build', '--stage', 'sail_window.fret', '-o', program], {
		cwd: root
	});
	const env = { ...process.env, LULL_SAIL_SOCKET: socket, FRET_STAGE: '1100x1600@1' };
	const child = spawn(program, [], { env, stdio: ['pipe', 'pipe', 'inherit'] });
	const lines = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
	const say = async (line) => {
		child.stdin.write(line + '\n');
		for (;;) {
			const { value, done } = await lines.next();
			if (done) throw new Error(`the window ended at: ${line}`);
			if (value.startsWith('> ')) return value.slice(2);
		}
	};
	const nameOf = (e) => e.attrs['aria-label'] ?? e.text.replace(/\s+/g, ' ').trim();
	/** Looks until it is there. */
	const find = async (what, name) => {
		for (let i = 0; i < 160; i++) {
			const all = JSON.parse(await say(`all ${what}`));
			const e = all.find((e) =>
				name instanceof RegExp ? name.test(nameOf(e)) : nameOf(e) === name
			);
			if (e) return e;
			await say('wait 50');
		}
		throw new Error(`the window has no ${name}`);
	};
	const click = ({ x, y, w, h }) => say(`click ${x + w / 2} ${y + h / 2}`);
	return {
		open: async (name) => click(await find('.settings .way', name)),
		press: async (role, name) =>
			click(await find(role === 'button' ? 'button' : `[role="${role}"]`, name)),
		async type(name, words) {
			await click(await find('input, textarea, label', name));
			await say('whole');
			await say(`paste ${words}`);
		},
		key: (name) => say(`key ${name} 0`),
		async slide(from, to) {
			const { x, y, w, h } = await find('input', 'Chime volume');
			await say(`move ${x + w * from} ${y + h / 2}`);
			await say('down 0');
			await say(`move ${x + w * to} ${y + h / 2} 4`);
			await say('up 0');
		},
		close: () => child.kill()
	};
}

/** What each press asked for. */
async function work(side, start) {
	const { socket, asked, fake } = await daemon(side);
	const window = await start(socket);
	const all = [];
	try {
		await window.press('button', 'Settings');
		for (const [what, ...about] of PRESSES) {
			if (what === 'page') await window.open(...about);
			else if (what === 'daemon') fake.set(...about);
			else if (['key', 'type', 'slide'].includes(what)) await window[what](...about);
			else await window.press(what, ...about);
			// Until nothing was asked for a moment.
			for (let seen = -1; seen !== asked.length; await rest(200)) seen = asked.length;
			all.push(asked.splice(0));
		}
	} catch (e) {
		throw new Error(`${side}, after ${all.length} presses: ${e.message}`);
	} finally {
		await window.close();
	}
	return all;
}

/** The fields of an object have no order. */
const sorted = (_, v) =>
	v && typeof v === 'object' && !Array.isArray(v)
		? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
		: v;

let wrong = 0;
try {
	const [theirs, ours] = await Promise.all([work('electron', electron), work('fret', fret)]);
	PRESSES.forEach((press, i) => {
		const [a, b] = [theirs[i], ours[i]].map((l) =>
			l.map((r) => JSON.stringify(r, sorted)).join('\n    ')
		);
		if (a === b) return;
		wrong++;
		console.log(`${press.join(' ')}\n  Electron\n    ${a}\n  Fret\n    ${b}`);
	});
	const many = theirs.flat().length;
	console.log(`${PRESSES.length} presses, ${many} requests, ${wrong} presses that differ`);
} finally {
	fs.rmSync(scratch, { recursive: true, force: true });
}
process.exit(wrong ? 1 : 0);
