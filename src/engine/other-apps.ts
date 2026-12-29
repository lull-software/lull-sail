import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isObject } from '../core/json.ts';
import { readServers, type PastedServer } from '../core/servers/pasted.ts';
import { paths } from './paths.ts';

/** An MCP server the user set up in another app on this computer. */
export interface FoundServer extends PastedServer {
	/** The apps that have it. */
	from: string[];
}

/** Where each app keeps its servers on Linux, as its own documentation says. */
const APPS: [app: string, file: (home: string) => string][] = [
	['Claude Code', (home) => path.join(process.env.CLAUDE_CONFIG_DIR || home, '.claude.json')],
	['Claude', (home) => path.join(home, '.config/Claude/claude_desktop_config.json')],
	['Gemini CLI', (home) => path.join(home, '.gemini/settings.json')],
	['Antigravity', (home) => path.join(home, '.gemini/config/mcp_config.json')]
];

function read(file: string): unknown {
	try {
		return JSON.parse(fs.readFileSync(file, 'utf8'));
	} catch {
		return null;
	}
}

/**
 * The servers in the settings of other apps, keys included. Runs only when the user asks for it,
 * and takes nothing else from those files.
 */
export function otherServers(home = os.homedir()): FoundServer[] {
	const found = new Map<string, FoundServer>();
	for (const [app, file] of APPS) {
		const settings = read(file(home));
		if (!isObject(settings)) continue;
		// Claude Code also keeps servers per folder. The ones for Sail's own folder are Sail's.
		const folders = Object.entries(isObject(settings.projects) ? settings.projects : {})
			.filter(([folder]) => folder !== paths.workspace)
			.map(([, folder]) => folder);
		for (const holder of [settings, ...folders]) {
			for (const server of readServers(isObject(holder) ? holder.mcpServers : null)) {
				const key = JSON.stringify([server.launch, server.fields]);
				const same = found.get(key);
				if (!same) found.set(key, { ...server, from: [app] });
				else if (!same.from.includes(app)) same.from.push(app);
			}
		}
	}
	return [...found.values()];
}
