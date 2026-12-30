import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, parseConfig } from '../src/core/config.ts';
import { outputsNote } from '../src/core/prompts.ts';
import { allowedTools, runsUnasked, unaskedTools } from '../src/core/tools.ts';
import { claudeArgs, mcpConfig } from '../src/engine/providers/claude.ts';

const own = unaskedTools(DEFAULT_CONFIG.tools);

const tool = (name: string) => `mcp__lull-music__${name}`;

describe('Lull Music', () => {
	it('reaches Claude only when turned on', () => {
		const prompt = (music: boolean) => {
			const { tools } = parseConfig({ tools: { music } }).config;
			const args = claudeArgs(
				{ command: 'claude', model: 'sonnet', tools: [] },
				{ instructions: 'i', resume: null },
				{ ...tools, file: 'f', allowed: allowedTools(tools) }
			);
			return {
				servers: Object.keys(mcpConfig(tools, '/run/x/daemon.sock').mcpServers),
				allowed: args[args.indexOf('--allowedTools') + 1],
				system: args[args.indexOf('--append-system-prompt') + 1]
			};
		};
		expect(prompt(false).servers).toEqual(['lull']);
		expect(prompt(false).system).not.toContain('Lull Music');
		expect(prompt(true).servers).toEqual(['lull', 'lull-music']);
		expect(prompt(true).system).toContain('Lull Music');
		expect(prompt(true).allowed).toBe(
			[
				'mcp__lull__read_file',
				'mcp__lull__list_commands',
				'mcp__lull__list_timers',
				...['now_playing', 'list_vibes', 'list_playlists', 'list_outputs'].map(tool)
			].join(',')
		);
	});

	it('plays without asking, also after a list of vibes or a web page', () => {
		for (const name of ['play_vibe', 'pause', 'next_track', 'set_volume', 'set_output']) {
			expect(runsUnasked(tool(name), [], own)).toBe(true);
			expect(runsUnasked(tool(name), ['WebFetch'], own)).toBe(true);
		}
		expect(runsUnasked(tool('delete_playlist'), [], own)).toBe(false);
	});

	it("knows which speakers are the user's, and asks when it does not", () => {
		expect(outputsNote(['Scarlett 4i4'])).toContain('own speakers are "Scarlett 4i4".');
		expect(outputsNote([])).not.toContain('own speakers');
		expect(outputsNote([])).toContain('do not pick one');
	});
});
