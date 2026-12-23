<script lang="ts">
	import type { Config } from '../../../../../src/core/config.ts';
	import { lull } from '../state.svelte.ts';
	import WelcomeList from '../WelcomeList.svelte';
	import Check from './Check.svelte';
	import Section from './Section.svelte';

	let { config }: { config: Config } = $props();

	const status = $derived(lull.status);
</script>

<Section id="welcome" title="When your computer starts">
	{#if config.welcome.items.length}
		<Check
			title="Welcome me"
			about="Once after each start, when you are logged in and online. Sail tells you:"
			checked={config.welcome.enabled}
			onchange={(enabled) => lull.configure({ welcome: { enabled } })}
		/>
	{/if}
	<WelcomeList />
	{#if config.welcome.items.length}
		<div>
			{#if status?.phase === 'talking' && status.route}
				<button class="voice" type="button" onclick={lull.cancel}>Stop</button>
			{:else}
				<button
					class="voice"
					type="button"
					disabled={status?.phase === 'thinking'}
					onclick={lull.welcome}
				>
					{status?.phase === 'thinking' ? 'Looking it up' : 'Say it now'}
				</button>
			{/if}
		</div>
	{/if}
</Section>
