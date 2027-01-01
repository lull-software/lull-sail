// What is pressed and filled in on the Commands, Tools and Phone pages, for settings-tools.mjs. A text is a button, an object fills in fields or
// presses a key, and a function changes what the daemon says. `picks` is the file or folder that somebody chooses, in the home of the story.
import { sampleCheck } from '../../app/scripts/fake-daemon.mjs';

const broken = { state: 'failed', reason: 'Nothing answers at homeassistant.local:8123.' };
const check = (name, state) => (fake) => fake.setCheck(name, state);
const refuse = (method) => (fake) => fake.failNext(method, 'failed', 'The disk is full.');
const signedIn = (fake) => fake.finishSignIn();
const paste = 'Or paste what the page of another tool says';
const json = (mcpServers) => JSON.stringify({ mcpServers });

const phones = [
	{ id: 'a', name: 'Pixel 9 Pro', addedAt: 1_790_000_000_000, connected: true },
	{ id: 'b', name: 'Old phone', addedAt: 1_780_000_000_000, connected: false }
];
const bad = (name, field, ...values) =>
	values.flatMap((value) => [{ [field]: value }, 'Save']).concat([`Remove step 1`, name]);

export const STORIES = {
	'commands there are': {
		page: 'Commands',
		steps: [
			...["Let's get to work", "Let's get to work", 'Take a break'],
			...["Do Let's get to work now", 'Pause', 'Go on', 'Next', 'Stop'],
			...["Change Let's get to work", 'Cancel', "Change Let's get to work"],
			...['Move step 2 up', 'Move step 1 down', 'Move step 3 down', 'Remove step 3', 'Pause'],
			...['Remove sentence 1', 'Add another sentence', { 'Sentence 2': ' Off we go then ' }],
			...[{ Name: '' }, 'Save', { Name: 'take a BREAK' }, 'Save', { Name: '  The   office ' }],
			...[refuse('configure'), 'Save', 'Save', 'Change The office', 'Go on', { key: 'Enter' }],
			...['Save', 'Change Take a break', 'Remove', 'Keep it', 'Remove', refuse('configure')],
			...['Remove', 'Remove', 'Change The office', 'Remove', 'Remove', "Let's get to work", 'Save'],
			(fake) => fake.set({ provider: 'codex' })
		]
	},
	'every kind of step': {
		page: 'Commands',
		steps: [
			...['Make a command', 'Save', { Name: 'Every step' }, 'Save'],
			...[{ 'Sentence 1': 'stop' }, 'Say', 'Save', { 'Sentence 1': 'every step' }, 'Save'],
			...[{ 'What Sail says': ' Good luck. ' }, 'Save', 'Change Every step', 'Open app', 'Save'],
			...[{ 'Name of the app': 'Firefox' }, 'Music', 'Save'],
			...[{ 'Name of the vibe or playlist': 'Focus' }, 'Volume', 'Ask', 'Save'],
			...[{ 'What to ask': 'Any mail?' }, 'Wait', 'Exercise', 'Save'],
			...[{ 'Name of the exercise': 'Squats' }, 'Count seconds', { Sets: '4', 'Rest (sec)': '90' }],
			...['Save', 'Change Every step', 'Save', 'Workout', 'Save', 'Good night', 'Cancel']
		]
	},
	'steps that are not right': {
		page: 'Commands',
		steps: [
			...['Make a command', { Name: 'Wrong' }, 'Volume'],
			...bad('Wait', 'percent, for the whole computer', '', '101', '-1', '4.5'),
			...bad('Exercise', 'seconds', '', '0', '3601'),
			...[{ 'Name of the exercise': 'Plank' }, { Sets: '21' }, 'Save', { Sets: '2', Reps: '501' }],
			...['Save', { Reps: '5', 'Rest (sec)': '901' }, 'Save', { 'Rest (sec)': '0' }, 'Save']
		]
	},
	places: {
		page: 'Tools',
		picks: 'Notes/All tasks.md',
		home: { 'Notes/All tasks.md': '- [ ] Call the plumber\n' },
		steps: [
			...['Set town, Weather', { 'Your town': 'Nowhere' }, 'Find'],
			...[{ 'Your town': 'Antwerp' }, { key: 'Enter' }, 'Antwerp, Ohio', 'Change', 'Cancel'],
			...['Change', { 'Your town': 'Ant' }, 'Find', refuse('configure'), 'Antwerp, Flanders'],
			...['Antwerp, Flanders', 'Change', { 'Your town': 'Ant' }, refuse('towns'), 'Find', 'Cancel'],
			...['Add, Tasks', 'mail', 'Pick a file', 'Save', 'Add, Tasks', 'Pick a file'],
			...[{ 'Only for one thing? Leave it empty for all.': ' school ' }, 'Save'],
			...['Add, Email', 'home-assistant', 'Save', 'Add, Calendar', 'mail', 'Cancel'],
			...['Add, Calendar', 'mail', { 'Only for one thing? Leave it empty for all.': 'family' }],
			...[{ key: 'Enter' }, 'Add, Anything else', { 'Address of a web page': 'gym.example' }],
			...[{ 'What you find there': 'the gym' }, { key: 'Enter' }],
			...[{ 'Address of a web page': 'https://gym.example/hours' }, 'Save'],
			...['Remove the gym: https://gym.example/hours', 'Remove Antwerp, Flanders, Belgium'],
			...['Remove ~/Notes/All tasks.md', 'Remove ~/Notes/todo.md']
		]
	},
	'a file that is no text': {
		page: 'Tools',
		picks: 'Notes/photo.png',
		home: { 'Notes/photo.png': 'x' },
		steps: ['Add, Tasks', 'Pick a file', 'Cancel']
	},
	'tools there are': {
		page: 'Tools',
		steps: [
			...['T3 Code', 'Apps and sound', 'Lull Music', 'What was just said'],
			...['T3 Code', 'mail', check('mail', { state: 'signIn' }), 'mail', 'Change mail', 'Sign in'],
			...['Cancel', 'Change mail', 'Sign in', signedIn, 'Calendar'],
			...[{ 'In your own words': '  the school ' }, 'Look things up without asking'],
			...['Change things without asking', 'Choose for each one', 'search_pages', 'create_page'],
			...['Save', 'Change mail', 'Email', 'Save', check('mail', { state: 'signIn' })],
			...['Change mail', 'Use a key', { Key: 'made-up' }, 'Save'],
			...[check('home-assistant', broken), 'Change home-assistant'],
			...[{ Key: 'Bearer made-up too' }, check('home-assistant', sampleCheck('home-assistant'))],
			...['Check it again', 'Save', 'Remove mail', { key: 'Enter' }, 'Remove mail'],
			...['Remove home-assistant', 'Undo removing mail', 'Undo removing home-assistant'],
			...[refuse('configure'), 'Remove mail', refuse('checkServers'), 'Change mail', 'Cancel'],
			...[check('mail', { state: 'failed', reason: 'It stopped right away' }), 'Change mail'],
			...['Add a key', { 'Name of the key': 'MAIL_KEY' }, { Key: 'made-up' }, 'Save'],
			(fake) => fake.set({ provider: 'codex' })
		]
	},
	'adding a tool Sail knows': {
		page: 'Tools',
		picks: 'My Recipes',
		home: { 'My Recipes/soup.md': 'Soup' },
		steps: [
			...['Add a tool', 'Cancel', 'Add a tool'],
			...[check('notion', { state: 'signIn' }), 'Notion', 'Cancel', 'Add a tool', 'Notion'],
			...['Use a key', { Key: 'made-up' }, 'Cancel', 'Add a tool', 'Notion', signedIn],
			...['Add a tool', 'GitHub', check('github', { state: 'failed', reason: 'No.' })],
			...[{ Key: 'made-up' }, 'Add', check('github', { state: 'ready', tools: [] }), 'Try again'],
			...['Remove home-assistant', 'Add a tool', 'Home Assistant', { Address: 'not an address' }],
			...[{ Address: 'http://10.0.0.2:8123/api/mcp' }, { Key: ' made-up ' }, { key: 'Enter' }],
			...['Add a tool', 'A folder', 'Add a tool', 'A folder', 'Add a tool', refuse('configure')],
			...['Linear', 'Add']
		]
	},
	'adding what a page says': {
		page: 'Tools',
		steps: [
			...['Add a tool', { [paste]: '{ "mcpServers": {' }, { [paste]: '' }],
			...[{ [paste]: 'https://mcp.example.com/mcp' }, check('example', { state: 'wantsKey' })],
			...['Add', { Key: 'made-up' }, { Name: 'My example' }, 'Add'],
			...['Add a tool', { [paste]: 'claude mcp add books -- uvx book-mcp --lib <your library>' }],
			...[{ [paste]: 'claude mcp add mail -- uvx mail-mcp' }, { Name: 'mail' }, { Name: 'post' }],
			...[check('post', { state: 'failed', reason: 'It stopped right away' }), 'Add', 'Add a key'],
			...[{ 'Name of the key': 'POST_KEY' }, { Key: 'made-up' }, check('post'), 'Try again'],
			'Add a tool',
			{
				[paste]: json({
					weather: { command: 'npx', args: ['-y', 'weather'], env: { WEATHER_KEY: '<your key>' } },
					maps: { type: 'sse', url: 'https://maps.example/sse', headers: { 'X-Key': '' } }
				})
			},
			...['maps', { 'X-Key': 'made-up' }, 'weather', { WEATHER_KEY: 'made-up' }, 'Add'],
			...['Add a tool', { [paste]: 'https://signs.example/mcp' }],
			...[check('signs', { state: 'signIn' }), refuse('signIn'), 'Add', 'Use a key', 'Cancel']
		]
	},
	'adding from another app': {
		page: 'Tools',
		home: {
			'.claude.json': json({
				sentry: {
					type: 'http',
					url: 'https://mcp.sentry.dev/mcp',
					headers: { Authorization: 'Bearer ${SENTRY_TOKEN}' }
				},
				books: { command: 'uvx', args: ['book-mcp'], env: { SHELF_KEY: 'made-up' } },
				pages: { type: 'http', url: 'https://pages.example/mcp' }
			}),
			'.gemini/settings.json': json({ pages: { httpUrl: 'https://pages.example/mcp' } })
		},
		steps: [
			...['Add a tool', 'Look in your other apps'],
			...['Add sentry from Claude Code', { Key: 'made-up' }, 'Add', 'Add a tool'],
			...['Look in your other apps', 'Add books from Claude Code', 'Add a tool'],
			...['Look in your other apps', 'Add pages from Claude Code, Gemini CLI', 'Add a tool'],
			...['Look in your other apps', 'Cancel']
		]
	},
	'no other app': { page: 'Tools', steps: ['Add a tool', 'Look in your other apps'] },
	phones: {
		page: 'Phone',
		steps: [
			...['Let your phone reach Sail', refuse('pairPhone'), 'Pair a phone'],
			...['Pair a phone', 'Cancel', 'Pair a phone', (fake) => fake.setPhones(phones)],
			...['Remove Old phone', 'Keep it', 'Remove Old phone', refuse('removePhone'), 'Remove'],
			...['Remove Old phone', 'Remove', 'Pair a phone', 'Let your phone reach Sail'],
			'Let your phone reach Sail',
			(fake) => fake.set({ problems: [{ code: 'phones', message: 'Phones cannot connect.' }] })
		]
	}
};
