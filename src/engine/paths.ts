import os from 'node:os';
import path from 'node:path';

const home = os.homedir();
const xdg = (name: string, fallback: string) => process.env[name] || path.join(home, fallback);

export const APP = 'lull-sail';
const runtime = process.env.XDG_RUNTIME_DIR
	? path.join(process.env.XDG_RUNTIME_DIR, APP)
	: path.join(os.tmpdir(), `${APP}-${os.userInfo().uid}`);

export const paths = {
	config: path.join(xdg('XDG_CONFIG_HOME', '.config'), APP, 'config.json'),
	data: path.join(xdg('XDG_DATA_HOME', '.local/share'), APP),
	state: path.join(xdg('XDG_STATE_HOME', '.local/state'), APP),
	models: path.join(xdg('XDG_DATA_HOME', '.local/share'), APP, 'models'),
	/** The folder the provider CLIs run in, so their sessions can be resumed. */
	workspace: path.join(xdg('XDG_DATA_HOME', '.local/share'), APP, 'workspace'),
	/** What the user's voice sounds like, as numbers. No sound. */
	voiceprint: path.join(xdg('XDG_DATA_HOME', '.local/share'), APP, 'voiceprint.json'),
	/** This computer's key and the phones it lets in. */
	phones: path.join(xdg('XDG_DATA_HOME', '.local/share'), APP, 'phones.json'),
	history: path.join(xdg('XDG_STATE_HOME', '.local/state'), APP, 'history.jsonl'),
	/** The start of the computer that Sail last saw. */
	boot: path.join(xdg('XDG_STATE_HOME', '.local/state'), APP, 'boot'),
	/** The names of removed servers whose sign-in is still to be forgotten. */
	signOuts: path.join(xdg('XDG_STATE_HOME', '.local/state'), APP, 'sign-outs.json'),
	timers: path.join(xdg('XDG_STATE_HOME', '.local/state'), APP, 'timers.json'),
	sounds: path.join(xdg('XDG_CACHE_HOME', '.cache'), APP, 'sounds'),
	socket: process.env.LULL_SAIL_SOCKET || path.join(runtime, 'daemon.sock'),
	echoConfig: path.join(runtime, 'echo.conf')
};

export function expandHome(p: string): string {
	return p === '~' ? home : p.startsWith('~/') ? path.join(home, p.slice(2)) : p;
}
