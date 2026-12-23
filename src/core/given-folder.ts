import type { ServerLaunch } from './config.ts';

// Claude Code offers every MCP server the folder it runs in, which MCP calls a root. A server
// that works in folders, such as the official file server, then drops the folders the user gave
// it. For Sail that offer is an empty folder, so a server with a folder of its own never gets it.

/** Whether the user gave the server a folder or a file, by an absolute path. */
export function hasFolder(launch: ServerLaunch): boolean {
	return 'command' in launch && launch.args.some((a) => /^~?\//.test(a));
}

/** A message from Claude Code to a server, without the offer of its own folder. */
export function withoutFolder(line: string): string {
	if (!line.includes('"roots"')) return line;
	try {
		const message = JSON.parse(line);
		if (message.method !== 'initialize') return line;
		delete message.params.capabilities.roots;
		return JSON.stringify(message);
	} catch {
		return line;
	}
}
