import fs from 'node:fs';
import path from 'node:path';
import { parseTimers, type Timer } from '../core/timers/timers.ts';

// The timers in a file, so that they still ring after Sail or the computer starts again.

export function readTimers(file: string): Timer[] {
	try {
		return parseTimers(JSON.parse(fs.readFileSync(file, 'utf8')));
	} catch {
		return [];
	}
}

export function saveTimers(file: string, timers: readonly Timer[]) {
	if (!timers.length) return fs.rmSync(file, { force: true });
	fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
	fs.writeFileSync(file, JSON.stringify(timers), { mode: 0o600 });
}
