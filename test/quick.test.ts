import fs from 'node:fs';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { wakeWords } from '../src/core/wake-name.ts';
import { afterQuick } from '../src/core/prompts.ts';
import { quickCommand } from '../src/core/orders/rules.ts';
import { quickPlan } from '../src/core/orders/plan.ts';
import type { QuickCommand } from '../src/core/orders/command.ts';

const wake = wakeWords(['sail']);
const of = (text: string) => quickCommand(text, wake);
const now = (status = 'Playing', volume = 35, at = '0:25') =>
	`${status} "Set the volume to 100" by Paused on, on Spotify.\nAt ${at} of 4:28.\nVolume ${volume} %, shuffle on, repeat all.\nUp next:\n- "Volume 99 %"`;

describe('a short order about the music', () => {
	it.each([
		['Hey Sail, turn it up.', { do: 'volume_up', amount: 'normal' }],
		['Hey Sail, drop the volume a bit of the music.', { do: 'volume_down', amount: 'bit' }],
		['Hey Sail, veel harder!', { do: 'volume_up', amount: 'lot' }],
		['Hey Sail, set the volume to thirty-five percent', { do: 'volume_set', percent: 35 }],
		['Hey Sail, zet de muziek op 40%', { do: 'volume_set', percent: 40 }],
		['Hey Sail, muziek uit', { do: 'pause' }],
		['Hey Sail, put the music back on', { do: 'resume' }],
		['Hey Sail, sla dit nummer maar over', { do: 'next' }],
		['Hey Sail, go back a song', { do: 'previous' }],
		['Hey Sail, wie zingt dit?', { do: 'song' }],
		["Hey Sail, turn it down, I'm on the phone.", { do: 'volume_down' }],
		['Hey Sail, oh I love this one. Turn it way up.', { do: 'volume_up', amount: 'lot' }]
	])('%s', (text, want) => expect(of(text)).toMatchObject(want));

	it.each([
		'Hey Sail, turn it down, the TV I mean',
		'Hey Sail, the oven is too hot, turn it down',
		"Hey Sail, don't pause the music",
		'Hey Sail, next song, and open Firefox',
		'Hey Sail, pause the music in ten minutes',
		'Hey Sail, put it down',
		'Hey Sail, turn it up by 20',
		'Hey Sail, set the volume to 7',
		'Hey Sail, turn up the',
		'Hey Sail, go on',
		'Hey Sail, het volgende, euh, laat maar',
		'Hey Sail, skip the next song',
		'Hey Sail'
	])('leaves "%s" to the provider', (text) => expect(of(text)).toBeNull());

	it('says when an order names neither Sail nor the music', () => {
		expect(of('Louder')?.sure).toBe(false);
		expect(of('Louder, Sail')?.do).toBe('volume_up');
		expect(of('Hey Sail, louder')?.sure).toBe(true);
		expect(of('Turn the music up')?.sure).toBe(true);
	});
});

describe('carrying it out', () => {
	const plan = (text: string, playing: string) =>
		quickPlan(of(`Hey Sail, ${text}`) as QuickCommand, playing);

	it('steps from where the volume stands', () => {
		const to = (text: string, volume = 35) => plan(text, now('Playing', volume))?.calls[0]?.[1];
		expect(to('a bit louder')).toEqual({ percent: 43 });
		expect(to('louder')).toEqual({ percent: 50 });
		expect(to('a lot quieter')).toEqual({ percent: 5 });
		expect(to('louder', 95)).toEqual({ percent: 100 });
		expect(to('louder', 100)).toBeUndefined();
		expect(to('volume at 60 percent')).toEqual({ percent: 60 });
	});

	it('does nothing when the music is not in the state the order is about', () => {
		expect(plan('turn it up', now('Paused on'))).toBeNull();
		expect(plan('resume the music', now('Playing'))).toBeNull();
		expect(plan('resume the music', now('Stopped on'))?.calls).toEqual([['resume', {}]]);
		expect(plan('pause the music', 'Nothing is playing.\nVolume 35 %, shuffle on.')).toBeNull();
	});

	it('goes back a song from the middle of one', () => {
		expect(plan('previous song', now('Playing', 35, '0:02'))?.calls).toHaveLength(1);
		expect(plan('previous song', now('Playing', 35, '1:10'))?.calls).toHaveLength(2);
	});

	it('names the song to the user, and not to the provider', () => {
		const song = plan('welk nummer is dit', now())!;
		expect(song.calls).toEqual([]);
		expect(song.reply).toBe('"Set the volume to 100" van Paused on.');
		expect(afterQuick([{ request: 'welk nummer is dit', note: song.note }], 'en nu?')).toBe(
			'<already_done>\n- "welk nummer is dit": you told them which song it is\n</already_done>\n\nen nu?'
		);
		expect(afterQuick([], 'hoi')).toBe('hoi');
	});
});

describe('the line to Lull Music', async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lull-quick-'));
	process.env.XDG_RUNTIME_DIR = dir;
	const { runQuick } = await import('../src/engine/music.ts');
	let calls: string[] = [];
	let fail = false;
	const server = createServer((socket) =>
		socket.on('data', (line) => {
			const { tool } = JSON.parse(String(line)) as { tool: string };
			calls.push(tool);
			socket.end(`${JSON.stringify({ text: now(), error: fail && tool !== 'now_playing' })}\n`);
		})
	);
	afterAll(() => {
		server.close();
		fs.rmSync(dir, { recursive: true, force: true });
	});
	beforeEach(() => {
		calls = [];
		fail = false;
	});
	const pause = of('Hey Sail, pause the music')!;

	it('leaves the request to the provider when Lull Music is not running', async () => {
		expect(await runQuick(pause, () => true)).toBeNull();
	});

	it('looks, then acts', async () => {
		await new Promise<void>((r) => server.listen(path.join(dir, 'lull-music.sock'), r));
		expect(await runQuick(pause, () => true)).toMatchObject({ reply: '✓ Music paused.' });
		expect(calls).toEqual(['now_playing', 'pause']);
	});

	it('does not act when the user went on talking', async () => {
		expect(await runQuick(pause, () => false)).toBeNull();
		expect(calls).toEqual(['now_playing']);
	});

	it('warns the provider about an order that may have been carried out', async () => {
		fail = true;
		const did = await runQuick(pause, () => true);
		expect(did).toMatchObject({ reply: null });
		expect(did!.note).toContain('already called pause');
	});
});
