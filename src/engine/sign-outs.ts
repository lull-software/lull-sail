import fs from 'node:fs';
import path from 'node:path';
import { isObject } from '../core/json.ts';
import { UNDO_MS } from '../core/servers/server.ts';

export interface SignOuts {
	/** Forgets the sign-in to a server the user removed, unless it comes back in time. */
	later(name: string, url: string): void;
	/** A server with this name is there again. At another address, the old sign-in goes at once. */
	back(name: string, url: string | null): void;
	/** Leaves the sign-in alone from now on. */
	drop(name: string): void;
	stop(): void;
}

/**
 * The sign-ins that wait to be forgotten. They are in a file by name, with no address and no key,
 * so one that waits when Sail stops is still forgotten after the next start.
 */
export function signOuts(file: string, signOut: (name: string) => void): SignOuts {
	const waiting = new Map<string, number>();
	const timers = new Map<string, NodeJS.Timeout>();
	const urls = new Map<string, string>();
	try {
		const saved: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
		for (const [name, at] of Object.entries(isObject(saved) ? saved : {})) {
			if (typeof at === 'number') waiting.set(name, at);
		}
	} catch {}

	function save() {
		if (!waiting.size) return fs.rmSync(file, { force: true });
		fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
		fs.writeFileSync(file, JSON.stringify(Object.fromEntries(waiting)), { mode: 0o600 });
	}

	function drop(name: string) {
		clearTimeout(timers.get(name));
		timers.delete(name);
		if (waiting.delete(name)) save();
	}

	function wait(name: string, at: number) {
		clearTimeout(timers.get(name));
		const left = Math.min(Math.max(at - Date.now(), 0), UNDO_MS);
		const timer = setTimeout(() => {
			drop(name);
			signOut(name);
		}, left);
		timer.unref();
		timers.set(name, timer);
	}

	for (const [name, at] of waiting) wait(name, at);

	return {
		later(name, url) {
			urls.set(name, url);
			const at = Date.now() + UNDO_MS;
			waiting.set(name, at);
			save();
			wait(name, at);
		},
		back(name, url) {
			if (!waiting.has(name)) return;
			drop(name);
			if (urls.has(name) && urls.get(name) !== url) signOut(name);
		},
		drop,
		stop() {
			for (const timer of timers.values()) clearTimeout(timer);
		}
	};
}
