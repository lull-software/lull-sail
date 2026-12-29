import type { CategoryId } from './categories.ts';
import type { Field } from './pasted.ts';
import type { ServerLaunch } from './server.ts';

// MCP servers the app adds with one click. Only ones whose maker documents the address or the
// command, at `docs`. `node bench/tools/known.ts` finds out whether they still answer as they did.

export interface KnownServer {
	label: string;
	name: string;
	category: CategoryId;
	launch: ServerLaunch;
	/** What the user gives before it works. An address comes with a key, or with a sign-in over https. */
	asks: 'signIn' | 'key' | 'address' | 'folder';
	/** Where to find the key or the address. */
	help?: string;
	/** The page that makes a key. */
	keyPage?: string;
	docs: string;
}

const web = (url: string): ServerLaunch => ({ type: 'http', url, headers: {} });

export const KNOWN_SERVERS: KnownServer[] = [
	{
		label: 'Notion',
		name: 'notion',
		category: 'notes',
		launch: web('https://mcp.notion.com/mcp'),
		asks: 'signIn',
		docs: 'https://developers.notion.com/guides/mcp/get-started-with-mcp'
	},
	{
		label: 'Todoist',
		name: 'todoist',
		category: 'notes',
		launch: web('https://ai.todoist.net/mcp'),
		asks: 'signIn',
		docs: 'https://github.com/todoist/todoist-mcp'
	},
	{
		label: 'Linear',
		name: 'linear',
		category: 'code',
		launch: web('https://mcp.linear.app/mcp'),
		asks: 'signIn',
		docs: 'https://linear.app/docs/mcp'
	},
	{
		label: 'GitHub',
		name: 'github',
		category: 'code',
		launch: web('https://api.githubcopilot.com/mcp/'),
		asks: 'key',
		help: 'GitHub wants a personal access token. What the token may do, Sail may do.',
		keyPage: 'https://github.com/settings/personal-access-tokens/new',
		docs: 'https://github.com/github/github-mcp-server'
	},
	{
		label: 'Home Assistant',
		name: 'home-assistant',
		category: 'home',
		launch: web('http://homeassistant.local:8123/api/mcp'),
		asks: 'address',
		help: 'In Home Assistant, copy the address under Settings, System, AI. Make the key on your profile there, under Long-lived access tokens. With an https address you can leave the key empty and sign in.',
		docs: 'https://www.home-assistant.io/integrations/mcp_server/'
	},
	{
		label: 'A folder',
		name: 'files',
		category: 'files',
		launch: {
			command: 'npx',
			args: ['-y', '@modelcontextprotocol/server-filesystem'],
			env: {}
		},
		asks: 'folder',
		docs: 'https://github.com/modelcontextprotocol/servers/tree/main/src/filesystem'
	}
];

export const KEY_FIELD: Field = { key: 'Authorization', value: '', prefix: 'Bearer ' };
