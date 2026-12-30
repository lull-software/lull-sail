<script lang="ts">
	import Commands from './lib/Commands.svelte';
	import History from './lib/History.svelte';
	import Pair from './lib/Pair.svelte';
	import { sail, type Tab } from './lib/sail.svelte.ts';
	import Settings from './lib/Settings.svelte';
	import Talk from './lib/Talk.svelte';

	const TABS: { id: Tab; name: string }[] = [
		{ id: 'talk', name: 'Talk' },
		{ id: 'commands', name: 'Commands' },
		{ id: 'history', name: 'History' },
		{ id: 'settings', name: 'Settings' }
	];

	void sail.start();

	/** iOS lays its keyboard over the page, so the page gets as high as what is left. */
	let height = $state<number>();
	const fit = () => {
		height = window.visualViewport?.height;
		window.scrollTo(0, 0);
	};
	$effect(() => {
		window.visualViewport?.addEventListener('resize', fit);
		return () => window.visualViewport?.removeEventListener('resize', fit);
	});
</script>

<div class="app" style:height={height && `${height}px`}>
	{#if sail.connection === 'unpaired' || sail.connection === 'removed'}
		<Pair />
	{:else if sail.connection !== 'starting'}
		<main>
			{#if sail.tab === 'talk'}
				<Talk />
			{:else if sail.tab === 'commands'}
				<Commands />
			{:else if sail.tab === 'history'}
				<History />
			{:else}
				<Settings />
			{/if}
		</main>
		<nav aria-label="Lull Sail">
			{#each TABS as { id, name } (id)}
				<button
					class="plain"
					type="button"
					aria-current={sail.tab === id ? 'page' : undefined}
					onclick={() => (sail.tab = id)}>{name}</button
				>
			{/each}
		</nav>
	{/if}
</div>

<style>
	.app {
		display: flex;
		flex-direction: column;
		height: 100%;
		padding-top: var(--top);
		padding-bottom: var(--bottom);
	}

	main {
		flex: 1;
		min-height: 0;
	}

	nav {
		display: grid;
		grid-template-columns: repeat(4, 1fr);
		border-top: 1px solid var(--lull-elevated);
	}

	nav .plain {
		padding: 0;
		color: var(--lull-dim);
		font-size: 15px;
	}

	nav .plain[aria-current='page'] {
		color: var(--lull-silver);
	}
</style>
