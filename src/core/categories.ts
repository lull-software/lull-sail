// What an MCP server the user added is for. Claude reads it with every question, so it goes to the
// right server at once, also when the server's own name and tools say little.

interface Kind {
	label: string;
	/** Completes "for ..." in Claude's instructions. */
	use: string;
	/** Its tools talk about the user's own things, so what they answer holds no words from strangers. */
	ownWords?: true;
	/** Words in the names of a server or its tools that give this category away. */
	words: string[];
}

export const CATEGORIES = {
	email: {
		label: 'Email',
		use: 'mail and the inbox',
		words: 'mail mails email emails gmail outlook thunderbird fastmail inbox imap smtp'.split(' ')
	},
	calendar: {
		label: 'Calendar',
		use: 'appointments, plans and free time',
		words: 'calendar calendars event events agenda caldav appointment appointments'.split(' ')
	},
	messages: {
		label: 'Messages',
		use: 'chats with people and groups',
		words:
			'slack discord whatsapp telegram signal teams sms chat chats message messages channel channels'.split(
				' '
			)
	},
	notes: {
		label: 'Notes and tasks',
		use: 'notes, lists, tasks and reminders',
		words:
			'note notes notion obsidian todo todos todoist task tasks reminder reminders evernote logseq'.split(
				' '
			)
	},
	files: {
		label: 'Files',
		use: 'files, folders and documents',
		words:
			'file files filesystem folder folders directory drive dropbox onedrive nextcloud document documents'.split(
				' '
			)
	},
	home: {
		label: 'Smart home',
		use: 'lights, heating and other devices in the house',
		ownWords: true,
		words:
			'home homeassistant hass hue light lights lamp thermostat climate shelly zigbee mqtt'.split(
				' '
			)
	},
	media: {
		label: 'Music and video',
		use: 'music, films, series and videos',
		ownWords: true,
		words:
			'music spotify tidal youtube plex jellyfin sonos playlist playlists song songs track tracks movie movies'.split(
				' '
			)
	},
	code: {
		label: 'Code and projects',
		use: 'code, issues, projects and databases',
		words:
			'github gitlab git linear jira sentry issue issues repo repository commit commits postgres sql database supabase vercel docker'.split(
				' '
			)
	},
	design: {
		label: 'Design',
		use: 'drawings, photos, designs and video editing',
		words: 'figma gimp canva blender photoshop resolve image images layer layers'.split(' ')
	},
	web: {
		label: 'Web',
		use: 'web pages and the browser',
		words: 'browser chrome firefox playwright puppeteer web url tab tabs navigate'.split(' ')
	},
	money: {
		label: 'Money and shopping',
		use: 'payments, orders and shopping',
		words:
			'stripe paypal shopify bank invoice invoices payment payments order orders shop budget'.split(
				' '
			)
	},
	other: { label: 'Something else', use: '', words: [] }
} satisfies Record<string, Kind>;

export type CategoryId = keyof typeof CATEGORIES;
export const CATEGORY_IDS = Object.keys(CATEGORIES) as CategoryId[];

export const wordsIn = (name: string): string[] =>
	name
		.replace(/([a-z])([A-Z])/g, '$1 $2')
		.toLowerCase()
		.split(/[^a-z]+/);

/** The category a server's name gives away, or else most of its tools. */
export function guessCategory(name: string, tools: string[] = []): CategoryId {
	const hits = (id: CategoryId, words: string[]) =>
		words.filter((w) => (CATEGORIES[id].words as string[]).includes(w)).length;
	for (const words of [wordsIn(name), tools.flatMap(wordsIn)]) {
		const scores = CATEGORY_IDS.map((id) => ({ id, n: hits(id, words) }));
		const best = scores.reduce((a, b) => (b.n > a.n ? b : a));
		if (best.n) return best.id;
	}
	return 'other';
}
