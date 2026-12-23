<script lang="ts">
	import type { Snippet } from 'svelte';

	let { id, title, children }: { id: string; title: string; children: Snippet } = $props();
</script>

<section aria-labelledby={id}>
	<h2 {id}>{title}</h2>
	{@render children()}
</section>

<style>
	section {
		display: grid;
		gap: 14px;
	}

	h2 {
		font-size: 15px;
		font-weight: 400;
		color: var(--lull-soft);
	}
</style>
