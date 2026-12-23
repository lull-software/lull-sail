<script lang="ts">
	import { VOICE_MODEL, type Config, type VoiceId } from '../../../../../src/core/config.ts';
	import { lull } from '../state.svelte.ts';
	import Check from './Check.svelte';
	import Download from './Download.svelte';
	import Section from './Section.svelte';

	let { config }: { config: Config } = $props();

	const VOICES: { label: string; voices: { id: VoiceId; name: string }[] }[] = [
		{
			label: "Women's voices",
			voices: [
				{ id: 'F1', name: 'Calm' },
				{ id: 'F2', name: 'Bright' },
				{ id: 'F3', name: 'Clear' },
				{ id: 'F4', name: 'Crisp' },
				{ id: 'F5', name: 'Gentle' }
			]
		},
		{
			label: "Men's voices",
			voices: [
				{ id: 'M1', name: 'Lively' },
				{ id: 'M2', name: 'Deep' },
				{ id: 'M3', name: 'Polished' },
				{ id: 'M4', name: 'Soft' },
				{ id: 'M5', name: 'Warm' }
			]
		}
	];
	const SPEEDS = [
		{ id: 0.85, name: 'Slower' },
		{ id: 1, name: 'Normal' },
		{ id: 1.15, name: 'Faster' },
		{ id: 1.3, name: 'Fastest' }
	];

	const status = $derived(lull.status);
	const download = $derived(status?.download?.model === VOICE_MODEL ? status.download : null);
	const problem = $derived(
		status?.problems.find((p) => p.code === 'voice' || p.code === 'player') ?? null
	);
	const ready = $derived(status?.engines.voice != null);

	/** Saves the choice and lets it be heard. */
	async function pick(key: 'voice' | 'speed', value: VoiceId | number) {
		if (config.speak[key] !== value) await lull.configure({ speak: { [key]: value } });
		void lull.previewVoice();
	}
</script>

{#snippet row(
	label: string,
	key: 'voice' | 'speed',
	choices: { id: VoiceId | number; name: string }[]
)}
	<div class="choice">
		<span class="dim small">{label}</span>
		<div class="row" role="radiogroup" aria-label={label}>
			{#each choices as { id, name } (id)}
				<button
					type="button"
					class="voice"
					role="radio"
					aria-checked={config.speak[key] === id}
					disabled={!ready}
					onclick={() => pick(key, id)}>{name}</button
				>
			{/each}
		</div>
	</div>
{/snippet}

<Section id="voice" title="Reading aloud">
	<Check
		title="Read answers aloud"
		about={'When you ask out loud. Typed questions stay quiet. Say "stop" to cut it short.'}
		checked={config.speak.enabled}
		onchange={(enabled) => lull.configure({ speak: { enabled } })}
	/>
	{#if config.speak.enabled}
		{#each VOICES as { label, voices } (label)}
			{@render row(label, 'voice', voices)}
		{/each}
		{@render row('Speed', 'speed', SPEEDS)}
		{#if download}
			<Download
				what="the voice"
				meanwhile="answers are only shown"
				done={download.done}
				total={download.total}
			/>
		{:else if problem}
			<p class="small" role="status">{problem.message}</p>
		{:else if ready}
			<p class="dim small">
				Choose a voice or a speed to hear it. Every voice speaks English and Dutch.
			</p>
		{:else}
			<p class="dim small">The voice is waiting for the speech model to download first.</p>
		{/if}
	{/if}
</Section>

<style>
	.choice {
		display: grid;
		gap: 6px;
	}

	.row {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
		gap: 4px;
	}
</style>
