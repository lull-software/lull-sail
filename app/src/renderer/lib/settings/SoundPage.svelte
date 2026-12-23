<script lang="ts">
	import type { Config } from '../../../../../src/core/config.ts';
	import { lull } from '../state.svelte.ts';
	import Check from './Check.svelte';
	import Section from './Section.svelte';

	let { config }: { config: Config } = $props();

	// A speaker that is switched on shows up by itself.
	$effect(() => {
		void lull.listSpeakers();
		const timer = setInterval(lull.listSpeakers, 3000);
		return () => clearInterval(timer);
	});
	const picked = $derived(config.speakers);
	const systemDefault = $derived(lull.speakers?.find((s) => s.default) ?? null);

	let dragged = $state<number | null>(null);
	const volume = $derived(dragged ?? config.soundVolume);

	async function setVolume(soundVolume: number) {
		await lull.configure({ soundVolume });
		dragged = null;
		void lull.previewSound();
	}
</script>

<Section id="speakers" title="Speakers">
	<Check
		title="System default"
		about={`Follows your sound settings${systemDefault ? `, now ${systemDefault.description}` : ''}.`}
		checked={!picked.length}
		onchange={(_, input) => {
			// Only picking a speaker turns this off.
			input.checked = true;
			if (picked.length) void lull.configure({ speakers: [] });
		}}
	/>
	{#each lull.speakers ?? [] as { name, description, connected } (name)}
		<Check
			title={description}
			about={connected ? '' : 'Not connected. Sail skips it until it is back.'}
			checked={picked.includes(name)}
			onchange={(on) =>
				lull.configure({ speakers: on ? [...picked, name] : picked.filter((p) => p !== name) })}
		/>
	{/each}
	{#if lull.speakersError}
		<p class="small" role="status">
			Sail could not list the speakers, so it uses the system default. {lull.speakersError}
		</p>
	{:else}
		<p class="dim small">
			Sail talks and chimes on every device you pick, all at once. When none of them is connected,
			it uses the system default.
		</p>
	{/if}
	{#if config.speak.enabled && lull.status?.engines.voice != null}
		<div>
			{#if lull.status.phase === 'talking'}
				<button class="voice" type="button" onclick={lull.cancel}>Stop</button>
			{:else}
				<button class="voice" type="button" onclick={lull.previewVoice}>Test the voice</button>
			{/if}
		</div>
	{/if}
</Section>

<Section id="feedback" title="Chimes and notifications">
	<Check
		title="Chimes when Sail listens and answers"
		checked={config.sounds}
		onchange={(sounds) => lull.configure({ sounds })}
	/>
	{#if config.sounds}
		<div class="volume">
			<input
				type="range"
				min="5"
				max="100"
				step="5"
				aria-label="Chime volume"
				aria-describedby="volume-help"
				value={volume}
				style:--filled="{((volume - 5) / 95) * 100}%"
				oninput={(e) => (dragged = Number(e.currentTarget.value))}
				onchange={(e) => setVolume(Number(e.currentTarget.value))}
			/>
			<span class="percent">{volume}%</span>
			<span id="volume-help" class="dim small">Let go of the slider to hear it.</span>
		</div>
	{/if}
	<Check
		title="Show answers as notifications"
		checked={config.notifications}
		onchange={(notifications) => lull.configure({ notifications })}
	/>
</Section>

<style>
	.volume {
		display: grid;
		grid-template-columns: minmax(0, 280px) max-content;
		align-items: center;
		gap: 2px 14px;
		margin-top: -10px;
		padding-left: 30px;
	}

	.volume .small {
		grid-column: 1 / -1;
	}

	.percent {
		min-width: 40px;
		font-variant-numeric: tabular-nums;
	}

	input {
		width: 100%;
		height: 28px;
		margin: 0;
		appearance: none;
		background: transparent;
		cursor: pointer;
	}

	input::-webkit-slider-runnable-track {
		height: 4px;
		border-radius: var(--lull-radius);
		background: linear-gradient(
			90deg,
			var(--lull-silver) var(--filled),
			var(--lull-track) var(--filled)
		);
	}

	input::-webkit-slider-thumb {
		width: 14px;
		height: 14px;
		margin-top: -5px;
		border-radius: 50%;
		background: var(--lull-silver);
		appearance: none;
	}
</style>
