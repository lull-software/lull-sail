import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { parseConfig } from '../src/core/config.ts';
import { createFeedback } from '../src/engine/feedback.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lull-feedback-'));
const played = path.join(dir, 'played');

beforeAll(() => {
	const player = path.join(dir, 'pw-play');
	fs.writeFileSync(player, `#!/bin/sh\nfor f; do :; done\necho "$f" >> "${played}"\n`);
	fs.chmodSync(player, 0o755);
	vi.stubEnv('PATH', `${dir}:${process.env.PATH}`);
});
afterAll(() => {
	vi.unstubAllEnvs();
	fs.rmSync(dir, { recursive: true, force: true });
});

const settings = (over: object) => parseConfig({ notifications: false, ...over }).config;

async function peak(over: object): Promise<number> {
	fs.rmSync(played, { force: true });
	createFeedback(
		path.join(dir, 'sounds'),
		() => settings(over),
		() => []
	).play('wake');
	const file = await vi.waitFor(() => fs.readFileSync(played, 'utf8').trim(), 3000);
	const wav = fs.readFileSync(file);
	let max = 0;
	for (let i = 44; i < wav.length; i += 2) max = Math.max(max, Math.abs(wav.readInt16LE(i)));
	return max / 32768;
}

describe('chimes', () => {
	it('play as loud as the setting says, quietly by default', async () => {
		const full = await peak({ soundVolume: 100 });
		expect(full).toBeGreaterThan(0.1);
		expect((await peak({})) / full).toBeCloseTo(0.1, 2);
		expect((await peak({ soundVolume: 5 })) / full).toBeLessThan(0.02);
	});

	it('stay silent when they are off', async () => {
		await expect(peak({ sounds: false, soundVolume: 100 })).rejects.toThrow();
	});

	it('keep the default for a volume that makes no sense', () => {
		const { config, problems } = parseConfig({ soundVolume: 400 });
		expect(config.soundVolume).toBe(50);
		expect(problems).toEqual(['soundVolume: 400 is not between 1 and 100']);
	});
});
