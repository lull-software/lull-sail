<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		title,
		about = '',
		checked,
		some = false,
		onchange,
		children
	}: {
		title: string;
		/** More about it, below the title. */
		about?: string;
		checked: boolean;
		/** Neither on nor off: some of what it stands for is on. */
		some?: boolean;
		onchange: (on: boolean, input: HTMLInputElement) => void;
		children?: Snippet;
	} = $props();
</script>

<label class="check">
	<input
		type="checkbox"
		{checked}
		indeterminate={some}
		onchange={(e) => onchange(e.currentTarget.checked, e.currentTarget)}
	/>
	<span class="words">
		{title}
		{#if about}
			<span class="dim small block">{about}</span>
		{/if}
		{@render children?.()}
	</span>
</label>

<style>
	.words {
		overflow-wrap: anywhere;
	}
</style>
