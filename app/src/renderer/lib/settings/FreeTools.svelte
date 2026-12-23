<script lang="ts">
	import { CATEGORIES, type CategoryId } from '../../../../../src/core/servers/categories.ts';
	import type { ServerTool } from '../../../../../src/core/servers/check.ts';
	import Check from './Check.svelte';

	// What a tool may do without asking: per kind, and for each one apart.

	let {
		tools,
		category,
		allow = $bindable(),
		unasked = $bindable()
	}: {
		tools: ServerTool[];
		category: CategoryId;
		/** The ones that only look things up. */
		allow: string[];
		/** The ones that change something. */
		unasked: string[];
	} = $props();

	const groups = $derived(
		[
			{ label: 'Look things up without asking', tools: tools.filter((t) => t.reads) },
			{ label: 'Change things without asking', tools: tools.filter((t) => !t.reads) }
		].filter((g) => g.tools.length)
	);
	const free = (tool: ServerTool) => allow.includes(tool.name) || unasked.includes(tool.name);
	const changes = $derived(tools.some((t) => !t.reads && free(t)));
	const trusted = $derived('ownWords' in CATEGORIES[category]);

	function setFree(which: ServerTool[], on: boolean) {
		const names = which.map((t) => t.name);
		const others = (list: string[]) => list.filter((n) => !names.includes(n));
		const added = (reads: boolean) =>
			on ? which.filter((t) => t.reads === reads).map((t) => t.name) : [];
		allow = [...others(allow), ...added(true)];
		unasked = [...others(unasked), ...added(false)];
	}
</script>

<div>
	{#each groups as group (group.label)}
		{@const all = group.tools.every(free)}
		<Check
			title={group.label}
			about={group.tools.map((t) => t.name).join(', ')}
			checked={all}
			some={!all && group.tools.some(free)}
			onchange={(on) => setFree(group.tools, on)}
		/>
	{/each}
	{#if changes}
		<p class="dim small">
			{trusted
				? 'It still asks after Claude read a web page or an email in the same conversation.'
				: 'It still asks when you leave out the name, and after Claude read something other people wrote, such as a web page or an email.'}
		</p>
	{/if}
	{#if tools.length > 1}
		<details>
			<summary class="small">Choose for each one</summary>
			{#each tools as tool (tool.name)}
				<Check title={tool.name} checked={free(tool)} onchange={(on) => setFree([tool], on)} />
			{/each}
		</details>
	{/if}
</div>

<style>
	div {
		display: grid;
		gap: 12px;
	}

	details {
		display: grid;
		gap: 4px;
	}

	summary {
		padding: 6px 0;
		color: var(--lull-soft);
		cursor: pointer;
	}
</style>
