<script lang="ts">
	import Composer from './Composer.svelte';
	import Question from './Question.svelte';
	import { lull } from './state.svelte.ts';
	import TurnView from './TurnView.svelte';

	const current = $derived(lull.status?.turn ?? null);
	const question = $derived(lull.status?.question ?? null);
	const midnight = new Date().setHours(0, 0, 0, 0);
	const today = $derived(
		[...lull.history.filter((t) => t.id !== current?.id), ...(current ? [current] : [])]
			.filter((t) => t.startedAt >= midnight)
			.sort((a, b) => a.startedAt - b.startedAt)
	);

	$effect(() => {
		if (today.length || question) window.scrollTo(0, document.documentElement.scrollHeight);
	});
</script>

<main>
	<h2 class="small dim">Today</h2>
	{#if today.length}
		<ol>
			{#each today as turn (turn.id)}
				<li class="card"><TurnView {turn} /></li>
			{/each}
		</ol>
	{:else}
		<div class="empty">
			<p>Nothing yet today.</p>
			<p class="dim">
				Type a question or an idea below, or say it out loud. The answers show up here.
			</p>
		</div>
	{/if}
	<Question />
	<Composer />
</main>

<style>
	main {
		flex: 1;
		display: flex;
		flex-direction: column;
		gap: 16px;
	}

	h2 {
		font-weight: 400;
	}

	ol {
		display: grid;
		gap: 12px;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.empty {
		display: grid;
		gap: 4px;
		padding: 8px 0 16px;
	}
</style>
