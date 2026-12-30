import assert from 'node:assert/strict';
import electron from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright';
import { EXAMPLES } from '../../src/core/routines/examples.ts';
import {
	SAMPLE_SPEAKERS,
	SAMPLE_WELCOME,
	sampleCheck,
	sampleHistory,
	sampleStatus,
	sampleTurn,
	startFakeDaemon
} from './fake-daemon.mjs';

// Screenshots of every state of the window, against the fake daemon, with no microphone and no
// window on screen (Chromium's headless platform). Usage: npm run screenshots [-- <folder>]

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.resolve(process.argv[2] ?? path.join(appDir, 'out/screenshots'));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'lull-sail-shots-'));
const runtime = process.env.XDG_RUNTIME_DIR || scratch;
const socket = path.join(runtime, `lull-sail-shots-${process.pid}`, 'daemon.sock');
const SIZES = { desktop: [1100, 760], phone: [390, 844] };
/** As narrow as the window goes. */
const NARROW = { desktop: SIZES.desktop, narrow: [360, 760] };

// Made-up settings of other AI apps. The app looks for them in the home folder, which is not the real one here.
const home = path.join(scratch, 'home');
const otherApp = (file, mcpServers) => {
	fs.mkdirSync(path.dirname(path.join(home, file)), { recursive: true });
	fs.writeFileSync(path.join(home, file), JSON.stringify({ mcpServers }));
};

fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(home);

const app = await _electron.launch({
	executablePath: electron,
	args: [appDir, '--ozone-platform=headless', '--force-device-scale-factor=2'],
	env: {
		...process.env,
		LULL_SAIL_SOCKET: socket,
		HOME: home,
		CLAUDE_CONFIG_DIR: '',
		// Electron keeps its own profile here, away from a real copy of the app.
		XDG_CONFIG_HOME: path.join(scratch, 'config')
	}
});
const page = await app.firstWindow();
let fake = null;

async function resize([width, height]) {
	await app.evaluate(
		({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setContentSize(w, h),
		[width, height]
	);
	await page.waitForFunction(([w]) => window.innerWidth === w, [width]);
}

/** Both widths of the current state. fullPage also catches what is below the fold. */
async function shot(name, { fullPage = false, scrollY, sizes = SIZES } = {}) {
	// A full page has nothing to scroll, and the scrollbar would leave a strip of the width out.
	const noScrollbar = fullPage
		? await page.addStyleTag({ content: 'html { scrollbar-width: none !important; }' })
		: null;
	await page.mouse.move(0, 0);
	for (const [kind, size] of Object.entries(sizes)) {
		await resize(size);
		// The top bar stays in the window, so a full page is taken from the top.
		if (fullPage || scrollY !== undefined)
			await page.evaluate((y) => window.scrollTo(0, y), scrollY ?? 0);
		await page.waitForTimeout(450);
		await page.screenshot({ path: path.join(outDir, `${name}-${kind}.png`), fullPage });
	}
	if (scrollY !== undefined) await page.evaluate(() => window.scrollTo(0, 0));
	await noScrollbar?.evaluate((el) => el.remove());
	await resize(SIZES.desktop);
	console.log(name);
}

/** Pretends the main process said something about the connection; for states that need a real daemon to fail. */
async function connection(value) {
	await app.evaluate(
		({ BrowserWindow }, v) =>
			BrowserWindow.getAllWindows()[0].webContents.send('lull:connection', v),
		value
	);
}

const text = (t) => page.getByText(t, { exact: false }).first().waitFor();

try {
	await resize(SIZES.desktop);

	// Nothing on the socket yet.
	await text('Start it to listen');
	await shot('not-running');
	await connection({ state: 'starting' });
	await text('Loading the speech models');
	await shot('starting');
	await connection({
		state: 'offline',
		reason: 'It did not start. Run lull-sail doctor in a terminal to see why.',
		canStart: true
	});
	await text('did not start');
	await shot('did-not-start');

	// A first run: no history yet. The app retries the socket every 2 seconds.
	const first = sampleStatus();
	first.stats = {
		...first.stats,
		utterances: 0,
		speechSeconds: 0,
		gated: 0,
		modelCalls: 0,
		turns: 0
	};
	fake = await startFakeDaemon(socket, { status: first, threads: [], welcome: [] });
	await text('No thread changed this week');
	await shot('first-run');
	const tab = (name) => page.getByRole('button', { name, exact: true }).click();

	// Setting up the welcome, by talking and by typing.
	await tab('Talk about it');
	await text('the tasks in a file.');
	await text('Anything else?');
	await shot('welcome-talking', { fullPage: true });
	fake.set({
		phase: 'thinking',
		turn: sampleTurn('setup', 0, {
			request: 'The weather in Antwerp, emails that need an answer, and my todo file',
			status: 'thinking'
		}),
		question: {
			id: 'q0',
			title: 'Read one of these files',
			detail: 'From now on, when you ask for it and for your welcome.',
			choices: [
				'~/Notes/todo.md',
				'~/Work/Client projects/2026/Website/todo website.md',
				'~/todo.md'
			],
			askedAt: Date.now()
		}
	});
	await text('Which one?');
	await shot('welcome-asking', { fullPage: true });
	await tab('Chat');
	await text('None of these');
	await shot('welcome-asking-chat');
	await tab('Home');
	await page.getByRole('button', { name: 'todo website.md' }).click();
	await text('Asking Claude');
	assert.deepEqual(fake.answer, { allow: true, choice: 2, question: 'q0' });
	fake.set({
		question: {
			id: 'q0b',
			title: 'Save this as your welcome',
			detail: SAMPLE_WELCOME.map((item, i) => `${i + 1}. ${item}`).join('\n'),
			askedAt: Date.now()
		}
	});
	await text('Save this as your welcome');
	await shot('welcome-approve', { fullPage: true });
	fake.set({ phase: 'listening', question: null, turn: null });
	await page.reload();
	await page
		.getByLabel('What Sail tells you')
		.fill('The weather in Antwerp, emails that need an answer, and my todo file');
	await tab('Set it up');
	await text('When your computer starts, Sail tells you');
	await shot('welcome-set', { fullPage: true });
	await tab('Say it now');
	await text('return the ladder');
	await tab('Done');
	await shot('welcome-said', { fullPage: true });
	await tab('Change your welcome');
	await text('When your computer starts');
	await tab('Settings');
	await fake.close();
	fake = await startFakeDaemon(socket, {
		status: { ...first, muted: true },
		threads: [],
		welcome: []
	});
	await text('Unmute the microphone to talk about it');
	await shot('welcome-muted', { fullPage: true });
	fake.set({ muted: false, provider: 'codex' });
	await page.getByRole('button', { name: 'Talk about it' }).waitFor({ state: 'detached' });
	await shot('welcome-codex', { fullPage: true });
	await tab('Not now');
	await page.getByLabel('What Sail tells you').waitFor({ state: 'detached' });

	await tab('Chat');
	await text('Nothing yet today');
	await shot('first-run-chat');
	await tab('History');
	await text('Nothing yet');
	await shot('first-run-history');
	await tab('Home');

	// A few days in. A new connection loads the history.
	await fake.close();
	const history = sampleHistory();
	const lamp = history.at(-1);
	fake = await startFakeDaemon(socket, { history, status: { ...sampleStatus(), turn: lamp } });
	await text('Saved to your ideas');
	await text('Waiting for you');
	await shot('listening', { fullPage: true });

	// The list says why it is empty, and reads the threads again when the window comes back.
	fake.failNext('threads', 'failed', 'The t3 command is not installed.');
	await page.reload();
	await text('The t3 command is not installed');
	await shot('threads-failed');
	await page.evaluate(() => window.dispatchEvent(new Event('focus')));
	await text('Waiting for you');

	fake.set({
		phase: 'capturing',
		route: 'ask',
		speaking: true,
		draft: { route: 'ask', text: 'how far away is the moon' }
	});
	await text('Go on');
	await shot('capturing');

	const moon = sampleTurn('moon', 0, {
		request: 'How far away is the moon?',
		heard: 'hey sail how far away is the moon',
		status: 'thinking',
		reply: 'On average about 384,400 kilometres. Light covers that in'
	});
	fake.set({ phase: 'thinking', speaking: false, draft: null, turn: moon });
	await text('Asking Claude');
	await shot('thinking');

	const invite = sampleTurn('invite', 0, {
		request: 'Put the dentist on Friday at ten in my calendar',
		heard: 'hey sail put the dentist on friday at ten in my calendar',
		status: 'thinking',
		reply: ''
	});
	fake.set({
		turn: invite,
		question: {
			id: 'q1',
			title: 'Use create_event from calendar',
			detail: 'title: Dentist\nstart: Friday 10:00\nlength: 30 minutes',
			askedAt: Date.now()
		}
	});
	await text('Say yes or no');
	await shot('asking');
	await tab('Chat');
	await text('Claude wants to');
	await shot('asking-chat');
	await tab('Home');

	const task = sampleTurn('task', 0, {
		request: 'Have an agent add a dark mode to the app',
		heard: 'hey sail have an agent add a dark mode to the app',
		status: 'thinking',
		reply: ''
	});
	fake.set({
		turn: task,
		question: {
			id: 'q2',
			title: 'Start a T3 Code thread in app',
			detail:
				'Add a dark mode to the app. Follow the system setting by default, add a switch in Settings, and keep the current colours as the light theme.',
			askedAt: Date.now()
		}
	});
	await text('Start a T3 Code thread in app');
	await shot('asking-t3');
	fake.set({ question: null, turn: moon });

	// A draft to send sits in its own box with a Copy button. A test never writes to a clipboard.
	const email = sampleTurn('email', 0, {
		request: 'Write a short email to Sam that I will be ten minutes late for the standup',
		heard: 'hey sail write a short email to sam that i will be ten minutes late for the standup',
		reply:
			"Here's a short email for Sam.\n\n```\nHi Sam,\n\nI'll be about ten minutes late for the standup. Start without me, and I'll catch up on the notes.\n\nThanks,\nAlex\n```"
	});
	fake.set({ phase: 'followup', turn: email });
	await text('Hi Sam,');
	await shot('draft');
	await page.evaluate(() => (navigator.clipboard.writeText = async () => {}));
	await page.getByRole('button', { name: 'Copy', exact: true }).click();
	await text('Copied');
	fake.set({ phase: 'thinking', turn: moon });

	fake.set({
		phase: 'talking',
		turn: { ...moon, reply: 'On average about 384,400 kilometres. Light covers that in a' }
	});
	await text('Reading the answer');
	await shot('talking-streaming');

	const answered = {
		...moon,
		status: 'done',
		endedAt: Date.now(),
		reply:
			'On average about 384,400 kilometres. Light covers that in a little over a second, and the Apollo crews took about three days.'
	};
	fake.finish({ ...answered, note: null });
	fake.set({ phase: 'talking', turn: answered });
	await text('Reading the answer');
	await shot('talking');
	fake.set({ phase: 'followup' });
	await text('Anything else?');
	await shot('follow-up');

	// Typed at the moment a spoken request went out: the daemon refuses it.
	await tab('Chat');
	await page.getByLabel('Question').waitFor();
	await shot('chat', { fullPage: true });
	const choose = page.getByTitle('Choose the model');
	await choose.click();
	await page.getByRole('radio', { name: /Opus/ }).click();
	await page.getByRole('radio', { name: 'High', exact: true }).click();
	await page.getByText('Opus High').waitFor();
	await shot('chat-model');
	await page.keyboard.press('Escape');
	await page.getByLabel('Question').fill('What is the time in Tokyo?\nAnd in New York?');
	await shot('chat-typing');
	fake.failNext('say', 'busy', 'Sail is still answering. Cancel it first.');
	await page.getByLabel('Question').fill('What is the time in Tokyo?');
	await page.getByRole('button', { name: 'Send', exact: true }).click();
	await text('still answering');
	await shot('busy');
	await page.reload();

	fake.set({ phase: 'listening', route: null, muted: true });
	await text('The microphone is closed');
	await shot('muted');

	const failed = sampleTurn('japanese', 0, {
		request: 'Translate good morning into Japanese',
		status: 'failed',
		error: { code: 'limit', message: 'usage limit reached' }
	});
	fake.finish(failed);
	fake.set({
		muted: false,
		turn: failed,
		problems: [
			{ code: 'mic', message: 'pw-record stopped (1): no microphone found' },
			{
				code: 'intent',
				message:
					'The intent-1 model did not download (fetch failed). Sail hears requests only with its name and tries again when it restarts.'
			}
		]
	});
	await text('Needs attention');
	await shot('needs-attention');

	fake.set({ problems: [], turn: answered });
	await tab('History');
	await shot('history', { fullPage: true });
	await shot('history-scrolled', { scrollY: 400 });
	await page.getByRole('button', { name: /book club/ }).click();
	await text('Show less');
	await shot('history-open', { fullPage: true });

	await page.getByRole('button', { name: 'Settings', exact: true }).click();
	await text('Answers come from');
	const settings = (name) =>
		page
			.getByRole('navigation', { name: 'Settings' })
			.getByRole('button', { name, exact: true })
			.click();
	for (const name of [
		'Answers',
		'Welcome',
		'Listening',
		'Voice',
		'Sound',
		'Tools',
		'History',
		'Status'
	]) {
		await settings(name);
		await shot(`settings-${name.toLowerCase()}`, { fullPage: true });
	}
	await settings('Phone');
	await shot('settings-phone-off');
	await page.getByRole('checkbox', { name: /^Let your phone/ }).check();
	await page.getByRole('button', { name: 'Pair a phone' }).click();
	await text('Scan this with Lull Sail');
	await shot('settings-phone-pairing', { fullPage: true });
	const added = Date.now() - 86_400_000;
	fake.setPhones([
		{ id: 'a', name: 'Pixel 9 Pro', addedAt: added, connected: true },
		{ id: 'b', name: 'Old phone', addedAt: added, connected: false }
	]);
	await text('Paired phones');
	await page.getByText('Scan this with Lull Sail').waitFor({ state: 'detached' });
	await page.getByRole('button', { name: 'Remove Old phone' }).click();
	await text('Remove Old phone?');
	await shot('settings-phone-paired', { fullPage: true });
	await page.getByRole('button', { name: 'Remove', exact: true }).click();
	await page.getByText('Old phone').waitFor({ state: 'detached' });
	fake.set({
		problems: [
			{
				code: 'phones',
				message:
					'Phones cannot connect: another program uses port 47800. Pick another in phone.port.'
			}
		]
	});
	await text('another program uses port');
	await shot('settings-phone-problem', { fullPage: true });
	fake.set({ problems: [] });
	await settings('Answers');
	fake.failNext('models', 'failed', 'Codex is not installed.');
	await page.getByRole('radio', { name: /^Codex/ }).click();
	await text('Codex is not installed');
	await shot('settings-models-failed', { fullPage: true });
	await page.getByRole('radio', { name: /^Claude/ }).click();
	await page.getByRole('radio', { name: /^Opus/, checked: true }).waitFor();
	await settings('Welcome');
	const items = async () =>
		(await page.evaluate(() => window.lull.call('config'))).config.welcome.items;
	await page.getByRole('button', { name: 'Edit The open tasks in ~/Notes/todo.md' }).click();
	await page.getByLabel('What Sail tells you').fill('The open tasks in ~/Notes/home.md');
	await shot('settings-welcome-editing', { fullPage: true });
	await page.getByRole('button', { name: 'Save' }).click();
	await page.getByRole('button', { name: 'Delete The open tasks in ~/Notes/home.md' }).click();
	await page.getByText('home.md').waitFor({ state: 'detached' });
	const picked = path.join(scratch, 'All tasks.md');
	fs.writeFileSync(picked, '- [ ] Call the plumber\n');
	await app.evaluate(({ dialog }, file) => {
		dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
	}, picked);
	await page.getByRole('button', { name: 'Tasks from a file' }).click();
	await text('All tasks.md');
	assert.deepEqual(await items(), [...SAMPLE_WELCOME.slice(0, 2), `The open tasks in ${picked}`]);

	// The user's own commands: changing one, what is still wrong with it, doing it, and removing it.
	await settings('Commands');
	const own = { fullPage: true, sizes: NARROW };
	const routines = async () =>
		(await page.evaluate(() => window.lull.call('config'))).config.routines;
	const press = (name) => page.getByRole('button', { name, exact: true }).click();
	await shot('commands', own);
	await press("Do Let's get to work now");
	await text('Step 1 of 4');
	await shot('commands-running', own);
	await press('Stop');
	await page.getByRole('region', { name: "Let's get to work" }).waitFor({ state: 'detached' });

	// A workout on the first page, by the daemon's own state machine.
	await tab('Home');
	const workout = (patch) =>
		page.evaluate((routines) => window.lull.call('configure', { patch: { routines } }), {
			Workout: patch
		});
	const steer = (how) => page.evaluate((how) => window.lull.call('steerRoutine', { do: how }), how);
	const home = { sizes: NARROW };
	await workout(EXAMPLES.Workout);
	await page.evaluate(() => window.lull.call('runRoutine', { name: 'Workout' }));
	await steer('next');
	await text('12 reps');
	await shot('workout-set', home);
	await press('Done');
	await page.getByRole('timer').waitFor();
	await text('Then Squats, set 2 of 3');
	await shot('workout-rest', home);
	await press('Pause');
	await text('Paused');
	await shot('workout-paused', home);
	await press('Go on');
	await page.evaluate(() => window.lull.call('mute'));
	await text('The microphone is closed, so use the buttons.');
	await shot('workout-muted', home);
	await page.evaluate(() => window.lull.call('unmute'));
	await press('Go on');
	while (!fake.status.routine.set?.each.includes('seconds')) await steer('next');
	await page.waitForFunction(() => /^0:4[0-3]$/.test(document.querySelector('.big')?.innerText));
	await shot('workout-timed', home);
	await press('Stop');
	await text('Sail is listening');
	await workout(null);

	// Timers: starting one, one that runs next to one on hold, and one whose time is up.
	await press('Set a timer');
	await page.getByLabel('Minutes').fill('8');
	await page.getByLabel('What for').fill('pasta');
	await shot('timer-new', home);
	await press('Start');
	await page.getByRole('group', { name: 'Pasta' }).waitFor();
	const timer = (method, params) =>
		page.evaluate(([method, params]) => window.lull.call(method, params), [method, params]);
	await timer('setTimer', { seconds: 5400 });
	await page
		.getByRole('group', { name: '1 hour and 30 minutes' })
		.getByRole('button', { name: 'Pause' })
		.click();
	await text('Paused');
	await shot('timers', home);
	await timer('setTimer', { seconds: 1, name: 'eggs' });
	await page.getByRole('heading', { name: 'Time is up' }).waitFor();
	await shot('timer-up', home);
	await page.getByRole('group', { name: 'Eggs' }).getByRole('button', { name: 'Stop' }).click();
	await text('Sail is listening');
	await timer('steerTimer', { do: 'stop' });
	await page.getByRole('group', { name: 'Pasta' }).waitFor({ state: 'detached' });

	await page.getByRole('button', { name: 'Settings', exact: true }).click();

	await press("Change Let's get to work");
	await shot('command-change', own);
	await page.getByLabel('Name', { exact: true }).fill('Office');
	await press('Move step 2 up');
	await press('Remove step 3');
	await press('Save');
	await page.getByRole('checkbox', { name: /^Office/ }).waitFor();
	const { Office, ...left } = await routines();
	assert.deepEqual(
		Office.steps.map((s) => s.do),
		['music', 'open', 'ask']
	);
	assert.deepEqual(Object.keys(left), ['Take a break']);
	await press('Change Office');
	await press('Remove');
	await text('Remove Office?');
	await shot('command-remove', own);
	await press('Remove');
	await page.getByRole('checkbox', { name: /^Office/ }).waitFor({ state: 'detached' });

	await page.getByRole('button', { name: /^Workout/ }).click();
	await shot('command-example', own);
	await press('Save');
	await page.getByRole('checkbox', { name: /^Workout/ }).waitFor();
	assert.deepEqual((await routines()).Workout, EXAMPLES.Workout);

	await press('Make a command');
	await shot('command-new', own);
	await press('Save');
	await text('Give it a name.');
	await page.getByLabel('Name', { exact: true }).fill('Every step');
	await page.getByLabel('Sentence 1').fill('stop');
	const steps = page.getByRole('group', { name: 'Add a step' });
	for (const kind of await steps.getByRole('button').allInnerTexts())
		await steps.getByRole('button', { name: kind, exact: true }).click();
	await press('Save');
	await text('Sail needs "stop" itself');
	await page.getByLabel('Sentence 1').fill('every step');
	await press('Save');
	await text('Step 1: write what Sail says.');
	await shot('command-every-step', own);
	await press('Cancel');

	// With none yet.
	await page.evaluate(() =>
		window.lull.call('configure', { patch: { routines: { Workout: null, 'Take a break': null } } })
	);
	await page.reload();
	await tab('History');
	await page.getByRole('button', { name: 'Settings', exact: true }).click();
	await settings('Commands');
	await text('Examples to start from');
	await shot('commands-none', own);

	await settings('Tools');
	await text('All tasks.md');

	// Where Sail looks something up: a town, a file, a server or a page.
	const places = page.getByRole('region', { name: 'Where to look' });
	const place = (name) => places.getByRole('button', { name, exact: true });
	const sources = async () =>
		(await page.evaluate(() => window.lull.call('config'))).config.tools.sources;
	await places.scrollIntoViewIfNeeded();
	await shot('places-none');
	await place('Set town, Weather').click();
	await places.getByLabel('Your town').fill('Nowhere');
	await place('Find').click();
	await text('No town is called that');
	await places.getByLabel('Your town').fill('Antwerp');
	await place('Find').click();
	await place('Antwerp, Ohio, United States').waitFor();
	await shot('places-town');
	await place('Antwerp, Flanders, Belgium').click();
	await place('Add, Tasks').click();
	assert.equal(await place('Save').isDisabled(), true);
	await place('Pick a file').click();
	await shot('places-tasks');
	await place('Save').click();
	await place('Add, Anything else').click();
	await places.getByLabel('What you find there').fill('the opening hours of my gym');
	await places.getByLabel('Address of a web page').fill('https://gym.example/hours');
	await shot('places-other');
	await place('Save').click();
	await place('Remove the opening hours of my gym: https://gym.example/hours').waitFor();
	assert.deepEqual(
		(await sources()).map((s) => s.for),
		['weather', 'tasks', 'other']
	);
	await shot('places', { fullPage: true });

	const servers = async () =>
		(await page.evaluate(() => window.lull.call('config'))).config.tools.servers;
	await page.getByRole('checkbox', { name: /^mail/ }).uncheck();
	await page.waitForFunction(async () => {
		const { config } = await window.lull.call('config');
		return !config.tools.servers.mail.enabled;
	});
	fake.setCheck('mail', { state: 'signIn' });
	fake.setCheck('home-assistant', {
		state: 'failed',
		reason: 'Nothing answers at homeassistant.local:8123.'
	});
	await page.getByRole('checkbox', { name: /^mail/ }).check();
	await text('Does not work now');
	await text('Wants you to sign in');
	await shot('settings-tools-broken', { fullPage: true });

	// Adding a known tool: one click, and a sign-in in the browser.
	const button = (name) => page.getByRole('button', { name, exact: true });
	const known = (name) =>
		page.getByRole('group', { name: 'Known tools' }).getByRole('button', { name });
	const paste = page.getByLabel('Or paste what the page of another tool says');
	await app.evaluate(({ shell }) => {
		globalThis.opened = [];
		shell.openExternal = async (url) => void globalThis.opened.push(url);
	});
	await button('Add a tool').click();
	await shot('add-tool', { fullPage: true });
	fake.setCheck('notion', { state: 'signIn' });
	const release = fake.holdChecks();
	await known(/^Notion/).click();
	await text('Connecting to mcp.notion.com');
	await shot('add-tool-connecting', { fullPage: true });
	release();
	await text('Sign in in your browser, and Sail adds it');
	await shot('add-tool-signing-in', { fullPage: true });
	fake.finishSignIn();
	await text('Added. It looks things up without asking, and asks');
	await shot('add-tool-added', { fullPage: true });
	assert.deepEqual((await servers()).notion, {
		type: 'http',
		url: 'https://mcp.notion.com/mcp',
		headers: {},
		enabled: true,
		allow: ['search_pages', 'read_page'],
		unasked: [],
		category: 'notes',
		about: ''
	});

	// A sign-in the user stops leaves nothing behind, and a key can take its place.
	await button('Add a tool').click();
	fake.setCheck('linear', { state: 'signIn' });
	await known(/^Linear/).click();
	await text('Sign in in your browser, and Sail adds it');
	await button('Use a key').click();
	await page.getByLabel('Key', { exact: true }).waitFor();
	await button('Cancel').click();
	assert.ok(!('linear' in (await servers())));

	// Known tools that want a key, an address or a folder.
	await button('Add a tool').click();
	await known(/^GitHub/).click();
	assert.ok(await button('Add').isDisabled());
	await button('Make a key in your browser').click();
	assert.deepEqual(await app.evaluate(() => globalThis.opened), [
		'https://github.com/settings/personal-access-tokens/new'
	]);
	await shot('add-tool-github', { fullPage: true });
	await page.getByLabel('Key', { exact: true }).fill('made-up');
	fake.setCheck('github', { state: 'failed', reason: 'It did not accept the key.' });
	await button('Add').click();
	await text('It did not accept the key');
	await shot('add-tool-key-refused', { fullPage: true });
	await button('Cancel').click();
	await button('Remove home-assistant').click();
	await page.getByRole('checkbox', { name: /^home-assistant/ }).waitFor({ state: 'detached' });
	await button('Add a tool').click();
	await known(/^Home Assistant/).click();
	await shot('add-tool-home-assistant', { fullPage: true });
	fake.setCheck('home-assistant', sampleCheck('home-assistant'));
	await page.getByLabel('Key', { exact: true }).fill('made-up');
	await button('Add').click();
	await page.getByRole('checkbox', { name: /^home-assistant/ }).waitFor();
	await app.evaluate(({ dialog }) => {
		dialog.showOpenDialog = async () => ({ canceled: false, filePaths: ['/home/you/Recipes'] });
	});
	await button('Add a tool').click();
	await known(/^A folder/).click();
	await page.getByRole('checkbox', { name: /^recipes/ }).waitFor();
	const { recipes } = await servers();
	assert.deepEqual(recipes.args.slice(1), [
		'@modelcontextprotocol/server-filesystem',
		'/home/you/Recipes'
	]);
	assert.equal(recipes.about, 'the files in /home/you/Recipes');

	// Taking over a tool from another app, with its key.
	await button('Add a tool').click();
	await button('Look in your other apps').click();
	await text('Found no tools in Claude Code');
	await shot('add-tool-no-others', { fullPage: true });
	await button('Cancel').click();
	const notionThere = { type: 'http', url: 'https://mcp.notion.com/mcp' };
	otherApp('.claude.json', {
		notion: notionThere,
		sentry: {
			type: 'http',
			url: 'https://mcp.sentry.dev/mcp',
			headers: { Authorization: 'Bearer ${SENTRY_TOKEN}' }
		},
		books: {
			command: 'uvx',
			args: ['book-shelf-mcp', '--library', '/home/you/Books'],
			env: { SHELF_KEY: 'made-up' }
		}
	});
	otherApp('.gemini/settings.json', { notion: notionThere });
	await button('Add a tool').click();
	await button('Look in your other apps').click();
	await text('Tools in your other apps');
	assert.ok(await button('Add notion from Claude Code, Gemini CLI').isDisabled());
	assert.ok(!(await page.content()).includes('made-up'));
	await shot('add-tool-others', { fullPage: true });
	await button('Add sentry from Claude Code').click();
	await page.getByLabel('Key', { exact: true }).waitFor();
	await shot('add-tool-other-key', { fullPage: true });
	await button('Cancel').click();
	await button('Add a tool').click();
	await button('Look in your other apps').click();
	await button('Add books from Claude Code').click();
	await page.getByRole('checkbox', { name: /^books/ }).waitFor();
	assert.deepEqual((await servers()).books.env, { SHELF_KEY: 'made-up' });
	await button('Remove books').click();

	// Pasting what the page of another tool says.
	await button('Add a tool').click();
	await paste.fill('{ "mcpServers": { "weather": {');
	await text('Sail cannot read this');
	await shot('add-tool-unreadable', { fullPage: true });
	await paste.fill(
		JSON.stringify(
			{
				mcpServers: {
					weather: {
						command: 'npx',
						args: ['-y', 'weather-mcp'],
						env: { WEATHER_API_KEY: '<your key>' }
					}
				}
			},
			null,
			2
		)
	);
	await page.getByLabel('WEATHER_API_KEY').waitFor();
	await shot('add-tool-pasted', { fullPage: true });
	fake.setCheck('weather', {
		state: 'failed',
		reason: 'It stopped right away: WEATHER_API_KEY is not set'
	});
	await button('Add').click();
	await text('It stopped right away');
	await shot('add-tool-failed', { fullPage: true });
	await paste.fill('https://mcp.example.com/mcp');
	fake.setCheck('example', { state: 'wantsKey' });
	await button('Add').click();
	await page.getByLabel('Key', { exact: true }).waitFor();
	await shot('add-tool-wants-key', { fullPage: true });
	await button('Cancel').click();

	fake.setCheck('home-assistant', {
		state: 'failed',
		reason: 'Nothing answers at homeassistant.local:8123.'
	});
	await button('Change home-assistant').click();
	fake.setCheck('home-assistant', sampleCheck('home-assistant'));
	await text('Nothing answers at');
	await button('Check it again').click();
	await text('set_temperature');
	await shot('change-tool', { fullPage: true });
	await page.getByText('Choose for each one').click();
	await page.getByRole('checkbox', { name: 'set_temperature', exact: true }).check();
	await text('It still asks after Claude read a web page');
	await shot('change-tool-each', { fullPage: true });
	await button('Cancel').click();

	// Removing takes one click, and Undo brings back the key.
	const before = (await servers())['home-assistant'];
	await button('Remove home-assistant').click();
	await text('Removed home-assistant');
	assert.deepEqual(Object.keys(await servers()), ['mail', 'notion', 'recipes']);
	await page.waitForFunction(() => document.activeElement?.textContent === 'Undo');
	await shot('remove-tool', { fullPage: true });
	await page.keyboard.press('Enter');
	await page.getByRole('checkbox', { name: /^home-assistant/ }).waitFor();
	assert.deepEqual((await servers())['home-assistant'], before);
	assert.equal(before.headers.Authorization, 'Bearer made-up');
	await button('Remove home-assistant').click();
	await text('Removed home-assistant');
	await settings('History');
	await page.getByRole('button', { name: 'Clear history' }).click();
	await text('This cannot be undone');
	await shot('settings-clear', { fullPage: true });

	await page.getByRole('button', { name: 'Keep it' }).click();

	await settings('Listening');
	const name = page.getByLabel('Name to call it');
	await name.fill('mister AI, Sail');
	await name.blur();
	await text('needs no "Hey mister AI"');
	await shot('settings-name', { fullPage: true });
	await page.getByRole('radio', { name: /English and Dutch/ }).click();
	fake.set({ download: { model: 'parakeet-v3', done: 196e6, total: 487e6 } });
	await text('Downloading the speech model for Dutch');
	await shot('settings-downloading', { fullPage: true });
	fake.set({ download: { model: 'parakeet-v3', done: 487e6, total: 487e6 } });
	await text('Unpacking the speech model for Dutch');
	await shot('settings-unpacking', { fullPage: true });
	const downloadProblem = {
		code: 'download',
		message:
			'The parakeet-v3 speech model did not download (fetch failed). Sail listens with moonshine-tiny-en and tries again when it restarts.'
	};
	fake.set({ download: null, problems: [downloadProblem] });
	await text('could not set up the speech model for Dutch');
	await shot('settings-download-failed', { fullPage: true });
	fake.set({ problems: [], engines: { ...sampleStatus().engines, listen: 'parakeet-v3' } });
	await text('Sail answers in the language you speak');
	await shot('settings-dutch', { fullPage: true });

	await settings('Voice');
	await page.getByRole('radio', { name: 'Warm' }).click();
	await page.getByRole('radio', { name: 'Warm', checked: true }).waitFor();
	await shot('settings-voice-picked', { fullPage: true });
	await page.getByRole('radio', { name: 'Faster' }).click();
	await page.getByRole('radio', { name: 'Faster', checked: true }).waitFor();
	await shot('settings-speed', { fullPage: true });
	await settings('Sound');
	await page.getByLabel('Chime volume').fill('20');
	await text('20%');
	await shot('settings-chimes', { fullPage: true });
	const chimes = page.getByLabel('Chimes when Sail listens and answers');
	await chimes.uncheck();
	await page.getByLabel('Chime volume').waitFor({ state: 'detached' });
	await shot('settings-chimes-off', { fullPage: true });
	await chimes.check();
	await settings('Voice');
	fake.set({
		engines: { ...fake.status.engines, voice: null },
		download: { model: 'supertonic-3', done: 52e6, total: 128_774_318 }
	});
	await text('Downloading the voice');
	await shot('settings-voice-downloading', { fullPage: true });
	fake.set({
		download: null,
		problems: [
			{
				code: 'voice',
				message:
					'The supertonic-3 voice did not download (fetch failed). Sail shows answers without reading them and tries again when it restarts.'
			}
		]
	});
	await text('without reading them');
	await shot('settings-voice-failed', { fullPage: true });
	fake.set({ problems: [], engines: { ...fake.status.engines, voice: 'supertonic-3 M5' } });

	await settings('Sound');
	const systemDefault = page.getByRole('checkbox', { name: /System default/ });
	await page.getByRole('checkbox', { name: /Kitchen speaker/ }).check();
	await page.getByRole('checkbox', { name: /System default/, checked: false }).waitFor();
	await page.getByRole('checkbox', { name: /USB Headset/ }).check();
	await shot('settings-speakers', { fullPage: true });
	const test = page.getByRole('button', { name: 'Test the voice' });
	await test.click();
	await page.getByRole('button', { name: 'Stop' }).waitFor();
	await test.waitFor();
	// The fake's sample would end before both sizes are shot, so this talk lasts until Stop.
	fake.set({ phase: 'talking', route: null });
	await shot('settings-speakers-testing', { fullPage: true });
	await page.getByRole('button', { name: 'Stop' }).click();
	await test.waitFor();
	fake.setSpeakers(
		SAMPLE_SPEAKERS.map((s) =>
			s.description === 'Kitchen speaker' ? { ...s, connected: false } : s
		)
	);
	await text('Not connected');
	await shot('settings-speakers-missing', { fullPage: true });
	fake.setSpeakers(null);
	await text('could not list the speakers');
	await shot('settings-speakers-failed', { fullPage: true });
	fake.setSpeakers(SAMPLE_SPEAKERS);
	await systemDefault.check();
	await text('Follows your sound settings, now Built-in Audio');

	await page.getByRole('button', { name: 'Settings', pressed: true }).click();
	// The lit gear goes back to the tab Settings was opened from.
	await page.getByRole('heading', { name: 'History' }).waitFor();
	await tab('Home');
	await text('"Hey mister AI"');
	await shot('listening-name');
	fake.set({ phase: 'talking', route: null });
	await text('Trying the voice');
	await shot('trying-voice');
	fake.set({ phase: 'listening' });
	fake.set({ problems: [downloadProblem] });
	await text('Needs attention');
	await shot('download-failed');
} finally {
	await app.close();
	await fake?.close();
	fs.rmSync(scratch, { recursive: true, force: true });
	fs.rmSync(path.dirname(socket), { recursive: true, force: true });
}
console.log(`Saved in ${outDir}`);
