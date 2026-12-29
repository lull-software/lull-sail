import type { FoundServer } from '../../src/engine/other-apps.ts';
import type { Method, Methods, ServerEvent } from '../../src/core/protocol.ts';

// What the window may ask of the main process. The main process holds the socket; the window
// never touches Node or the daemon directly.

export type Connection =
	| { state: 'connecting' }
	| { state: 'connected' }
	| { state: 'starting' }
	| { state: 'offline'; reason: string; canStart: boolean };

/** Every daemon method the window may call. `subscribe` belongs to the main process. */
export const WINDOW_METHODS = [
	'status',
	'mute',
	'unmute',
	'toggle',
	'cancel',
	'say',
	'welcome',
	'history',
	'clearHistory',
	'config',
	'configure',
	'answer',
	'previewVoice',
	'previewSound',
	'speakers',
	'towns',
	'models',
	'threads',
	'checkServers',
	'signIn',
	'signOut',
	'phones',
	'pairPhone',
	'removePhone',
	'runRoutine',
	'steerRoutine',
	'setTimer',
	'steerTimer'
] as const satisfies readonly Method[];

export type WindowMethod = (typeof WINDOW_METHODS)[number];

export interface LullApi {
	call<M extends WindowMethod>(
		method: M,
		params?: Methods[M]['params']
	): Promise<Methods[M]['result']>;
	onEvent(listener: (event: ServerEvent) => void): () => void;
	onConnection(listener: (connection: Connection) => void): () => void;
	connection(): Promise<Connection>;
	startDaemon(): Promise<void>;
	/** Opens an idea note or the ideas folder in the default app. */
	openPath(path: string): Promise<void>;
	/** Asks for a Markdown or text file: ~/Notes/todo.md, or null when the user picks none. */
	chooseFile(): Promise<string | null>;
	/** Asks for a folder: its whole path, or null when the user picks none. */
	chooseFolder(): Promise<string | null>;
	/** The MCP servers the user set up in other apps on this computer, keys included. */
	otherServers(): Promise<FoundServer[]>;
	/** Opens a link in the browser, such as a T3 Code thread. */
	openLink(url: string): Promise<void>;
}
