import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { UNDO_MS } from '../src/core/servers/server.ts';
import { signOuts } from '../src/engine/sign-outs.ts';

const URL = 'https://mcp.example.com/mcp';
let dir: string;
let file: string;
let gone: string[];
const start = () => signOuts(file, (name) => gone.push(name));

beforeEach(() => {
	vi.useFakeTimers();
	dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lull-sign-outs-'));
	file = path.join(dir, 'state/sign-outs.json');
	gone = [];
});
afterEach(() => {
	vi.useRealTimers();
	fs.rmSync(dir, { recursive: true, force: true });
});

it('forgets the sign-in to a removed server once it can no longer come back', () => {
	start().later('notion', URL);
	vi.advanceTimersByTime(UNDO_MS - 1);
	expect(gone).toEqual([]);
	vi.advanceTimersByTime(1);
	expect(gone).toEqual(['notion']);
	expect(fs.existsSync(file)).toBe(false);
});

it('keeps the sign-in of a server that comes back', () => {
	const forget = start();
	forget.later('notion', URL);
	forget.later('linear', URL);
	forget.back('notion', URL);
	vi.advanceTimersByTime(UNDO_MS);
	expect(gone).toEqual(['linear']);
});

it('forgets it at once when another server takes the name', () => {
	const forget = start();
	forget.later('notion', URL);
	forget.back('notion', null);
	expect(gone).toEqual(['notion']);
	vi.advanceTimersByTime(UNDO_MS);
	expect(gone).toEqual(['notion']);
});

it('still forgets it when Sail stopped in between', () => {
	const before = start();
	before.later('notion', URL);
	before.stop();
	vi.advanceTimersByTime(UNDO_MS * 2);
	expect(gone).toEqual([]);
	start();
	vi.advanceTimersByTime(0);
	expect(gone).toEqual(['notion']);
});

it('starts over from a file it cannot read', () => {
	fs.mkdirSync(path.dirname(file));
	fs.writeFileSync(file, '{"notion": "soon", ');
	start().later('linear', URL);
	vi.advanceTimersByTime(UNDO_MS);
	expect(gone).toEqual(['linear']);
});
