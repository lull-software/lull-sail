<script lang="ts" generics="Id extends string">
	let {
		labelledby,
		choices,
		chosen,
		onpick
	}: {
		labelledby: string;
		choices: { id: Id; name: string; about: string }[];
		chosen: Id;
		onpick: (id: Id) => void;
	} = $props();
</script>

<div class="choices" role="radiogroup" aria-labelledby={labelledby}>
	{#each choices as { id, name, about } (id)}
		<button type="button" role="radio" aria-checked={chosen === id} onclick={() => onpick(id)}>
			<span class="name">{name}</span>
			<span class="dim small">{about}</span>
		</button>
	{/each}
</div>

<style>
	.choices {
		display: grid;
		gap: 4px;
	}

	button {
		display: grid;
		gap: 2px;
		padding: 12px 16px;
		border: 0;
		border-radius: var(--lull-radius);
		background: var(--lull-surface);
		text-align: left;
		color: var(--lull-mid);
	}

	button:hover {
		background: var(--lull-hover);
	}

	button[aria-checked='true'] {
		background: var(--lull-elevated);
		box-shadow: inset 2px 0 0 var(--lull-silver);
	}

	button[aria-checked='true'] .name {
		color: var(--lull-silver);
		font-weight: 500;
	}
</style>
