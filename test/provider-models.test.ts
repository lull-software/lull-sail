import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseConfig } from '../src/core/config.ts';
import { antigravityModels, codexModels, effortsOf } from '../src/core/provider-models.ts';
import { antigravityArgs, antigravityProvider } from '../src/engine/providers/antigravity.ts';
import { claudeArgs } from '../src/engine/providers/claude.ts';
import { codexArgs, codexProvider } from '../src/engine/providers/codex.ts';

// Output copied from real runs of codex 0.179.0 and agy in December 2026, trimmed to a few models.

const levels = (...efforts: string[]) => efforts.map((effort) => ({ effort, description: '' }));
const CODEX =
	'mise ~/.config/mise/config.toml tools: codex@0.179.0\n' +
	JSON.stringify({
		models: [
			{
				slug: 'gpt-6-luna',
				display_name: 'GPT-6-Luna',
				description: 'Fast and affordable model for easier tasks.',
				visibility: 'list',
				supported_reasoning_levels: levels('low', 'medium', 'high', 'xhigh', 'max')
			},
			{
				slug: 'gpt-5.6-terra',
				display_name: 'GPT-5.6-Terra',
				description: 'Legacy balanced model for agentic coding.',
				visibility: 'hide',
				supported_reasoning_levels: levels('low', 'ultra')
			}
		]
	});
const AGY = [
	'Fetching available models...',
	'gemini-4-neon-high\tGemini Neon (High)',
	'gemini-4-neon-xhigh\tGemini Neon (XHigh)',
	'gemini-4-neon-low\tGemini Neon (Low)',
	'gemini-4-carbon-medium\tGemini Carbon (Medium)',
	'gemini-4-carbon-high\tGemini Carbon (High)',
	'gemini-pro-orchestrator\tOrchestrator (Carbon)',
	''
].join('\n');

describe('the models to choose from', () => {
	it('come from Codex without the ones it hides', () => {
		expect(codexModels(CODEX)).toEqual([
			{
				id: 'gpt-6-luna',
				name: 'GPT-6-Luna',
				about: 'Fast and affordable model for easier tasks',
				efforts: ['low', 'medium', 'high', 'xhigh', 'max']
			}
		]);
		expect(codexModels('mise: nothing\n')).toEqual([]);
	});

	it('come from Antigravity as one model for all its levels', () => {
		const models = antigravityModels(AGY);
		expect(models.map(({ id, name, efforts }) => [id, name, efforts])).toEqual([
			['gemini-4-neon', 'Gemini Neon', ['low', 'high', 'xhigh']],
			['gemini-4-carbon', 'Gemini Carbon', ['medium', 'high']],
			['gemini-pro-orchestrator', 'Orchestrator (Carbon)', []]
		]);
		// Antigravity refuses a level its model does not have.
		expect(effortsOf(models, 'gemini-pro-orchestrator')).toEqual([]);
		expect(effortsOf(models, null)).toEqual(['high']);
	});
});

describe('a CLI that cannot list its models', () => {
	it('gives its own reason in one line', async () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lull-models-'));
		const command = path.join(dir, 'agy');
		// From agy when it is signed out.
		fs.writeFileSync(
			command,
			'#!/bin/sh\necho "Fetching available models..." >&2\necho "Error: Please sign in to view available models." >&2\nexit 1\n',
			{ mode: 0o755 }
		);
		try {
			await expect(antigravityProvider({ command, model: null }).models()).rejects.toThrow(
				/^Please sign in to view available models\.$/
			);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
		await expect(codexProvider({ command: 'no-such-cli', model: null }).models()).rejects.toThrow(
			'Codex is not installed.'
		);
	});
});

describe('the chosen model and level', () => {
	const request = { prompt: 'hi', instructions: 'Be brief.', cwd: '/tmp', resume: null };

	it('reach each CLI, and a level left alone is not sent', () => {
		const claude = { command: 'claude', model: 'opus', tools: [] };
		expect(claudeArgs({ ...claude, effort: 'high' }, request).join(' ')).toMatch(
			/--model opus .*--effort high/
		);
		expect(claudeArgs({ ...claude, effort: null }, request)).not.toContain('--effort');
		const other = { command: 'x', model: null, effort: 'low' } as const;
		expect(codexArgs(other, request)).toContain('model_reasoning_effort="low"');
		expect(antigravityArgs(other, request).join(' ')).toContain('--effort low');
	});

	it('are checked in the settings file', () => {
		const parse = (effort: unknown) => parseConfig({ providers: { claude: { effort } } });
		expect(parse('max')).toMatchObject({
			problems: [],
			config: { providers: { claude: { effort: 'max', model: 'sonnet' } } }
		});
		expect(parse(null).problems).toEqual([]);
		expect(parse('silly')).toMatchObject({ config: { providers: { claude: { effort: null } } } });
		expect(parse('silly').problems).toHaveLength(1);
	});
});
