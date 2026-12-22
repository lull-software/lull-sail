<script lang="ts">
	import { lull } from './state.svelte.ts';

	const config = $derived(lull.config?.config ?? null);
	const items = $derived(config?.welcome.items ?? []);

	let editing = $state<string | null>(null);
	let draft = $state('');
	let wanted = $state('');

	function edit(item: string) {
		editing = item;
		draft = item;
	}

	async function change(event: SubmitEvent) {
		event.preventDefault();
		const text = draft.trim();
		if (!text) return;
		await lull.configure({ welcome: { items: items.map((i) => (i === editing ? text : i)) } });
		if (!lull.error) editing = null;
	}

	async function add(event: SubmitEvent) {
		event.preventDefault();
		const text = wanted.trim();
		if (!text) return;
		await lull.configure({ welcome: { enabled: true, items: [...items, text] } });
		if (!lull.error) wanted = '';
	}

	async function addFile() {
		const file = await lull.chooseFile();
		if (!file || !config) return;
		await lull.configure({
			tools: { files: [...new Set([...config.tools.files, file])] },
			welcome: { enabled: true, items: [...items, `The open tasks in ${file}`] }
		});
	}
</script>

{#if items.length}
	<ul>
		{#each items as item, i (i)}
			<li>
				{#if editing === item}
					<form onsubmit={change}>
						<textarea
							class="field"
							bind:value={draft}
							aria-label="What Sail tells you"
							maxlength="300"
							rows="2"
							{@attach (field) => field.focus()}
						></textarea>
						<div class="buttons">
							<button class="ghost" type="submit" disabled={!draft.trim()}>Save</button>
							<button class="ghost" type="button" onclick={() => (editing = null)}>Cancel</button>
						</div>
					</form>
				{:else}
					<span>{item}</span>
					<div class="buttons">
						<button
							class="ghost"
							type="button"
							aria-label={`Edit ${item}`}
							onclick={() => edit(item)}>Edit</button
						>
						<button
							class="ghost"
							type="button"
							aria-label={`Delete ${item}`}
							onclick={() =>
								lull.configure({ welcome: { items: items.filter((_, at) => at !== i) } })}
							>Delete</button
						>
					</div>
				{/if}
			</li>
		{/each}
	</ul>
{/if}
<form class="add" onsubmit={add}>
	<input
		class="field"
		bind:value={wanted}
		placeholder="The weather in Antwerp"
		aria-label="Something Sail tells you when your computer starts"
		maxlength="300"
	/>
	<button class="ghost filled" type="submit" disabled={!wanted.trim()}>Add</button>
	{#if config?.provider === 'claude'}
		<button class="ghost filled" type="button" onclick={addFile}>Tasks from a file</button>
	{/if}
</form>

<style>
	ul {
		display: grid;
		gap: 4px;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 4px 0 4px 16px;
		border-radius: var(--lull-radius);
		background: var(--lull-elevated);
		color: var(--lull-silver);
		overflow-wrap: anywhere;
	}

	li:has(form) {
		padding: 8px;
	}

	li form {
		display: grid;
		gap: 8px;
		flex: 1;
	}

	textarea {
		height: auto;
		padding: 10px 14px;
		background: var(--lull-bg);
		resize: none;
		field-sizing: content;
	}

	.buttons {
		display: flex;
		flex: none;
	}

	.add {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}

	.add input {
		flex: 1 1 200px;
		width: auto;
		min-width: 0;
	}

	.filled {
		height: 44px;
		background: var(--lull-elevated);
	}
</style>
