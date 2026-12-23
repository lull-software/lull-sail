<script lang="ts">
	import { DEFAULT_CONFIG, type Config } from '../../../../../src/core/config.ts';
	import { lull } from '../state.svelte.ts';
	import Check from './Check.svelte';
	import Section from './Section.svelte';

	let { config }: { config: Config } = $props();

	let confirming = $state(false);

	async function clear() {
		await lull.clearHistory();
		confirming = false;
	}
</script>

<Section id="history" title="History">
	<Check
		title="Keep a history of what you asked"
		about="Background talk never goes in it."
		checked={config.historySize > 0}
		onchange={(on) => lull.configure({ historySize: on ? DEFAULT_CONFIG.historySize : 0 })}
	/>
	{#if confirming}
		<div class="confirm" role="group" aria-labelledby="clear-question">
			<p id="clear-question">
				Clear the whole history? This cannot be undone. Idea notes stay in their folder.
			</p>
			<div class="buttons">
				<button class="ghost" type="button" onclick={clear}>Clear history</button>
				<button class="ghost" type="button" onclick={() => (confirming = false)}>Keep it</button>
			</div>
		</div>
	{:else}
		<div>
			<button class="ghost" type="button" onclick={() => (confirming = true)}>Clear history</button>
		</div>
	{/if}
</Section>

<style>
	.confirm {
		display: grid;
		gap: 10px;
		padding: 14px 16px;
		background: var(--lull-surface);
		color: var(--lull-silver);
		font-weight: 500;
	}

	.buttons {
		display: flex;
		gap: 8px;
	}
</style>
