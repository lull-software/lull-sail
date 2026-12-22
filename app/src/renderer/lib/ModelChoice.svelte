<script lang="ts">
	import { PROVIDER_NAMES } from '../../../../src/core/messages.ts';
	import { effortsOf } from '../../../../src/core/provider-models.ts';
	import { EFFORT_NAMES } from './format.ts';
	import { lull } from './state.svelte.ts';

	const provider = $derived(lull.config?.config.provider ?? 'claude');
	const chosen = $derived(lull.config?.config.providers[provider] ?? null);
	const listed = $derived(lull.models ?? []);
	const choices = $derived([
		...(provider === 'claude'
			? []
			: [{ id: null, name: 'Default', about: `What ${PROVIDER_NAMES[provider]} is set to` }]),
		...listed,
		...(chosen?.model && lull.models && !listed.some((m) => m.id === chosen.model)
			? [{ id: chosen.model, name: chosen.model, about: 'From your settings file' }]
			: [])
	]);
	const efforts = $derived(effortsOf(listed, chosen?.model ?? null));

	function pickModel(id: string | null) {
		const effort = chosen?.effort ?? null;
		const keeps = effort && effortsOf(listed, id).includes(effort);
		void lull.configure({
			providers: { [provider]: { model: id, effort: keeps ? effort : null } }
		});
	}
</script>

<div class="choice">
	{#if lull.modelsError}
		<p class="small" role="status">Sail could not list the models. {lull.modelsError}</p>
	{:else if !lull.models}
		<p class="dim small">Looking up the models.</p>
	{/if}
	<div class="models" role="radiogroup" aria-label="Model">
		{#each choices as model (model.id)}
			<button
				type="button"
				role="radio"
				aria-checked={chosen?.model === model.id}
				onclick={() => pickModel(model.id)}
			>
				<span class="name">{model.name}</span>
				<span class="dim small">{model.about}</span>
			</button>
		{/each}
	</div>
	{#if efforts.length}
		<div class="efforts">
			<span class="dim small">Thinking</span>
			<div class="levels" role="radiogroup" aria-label="Thinking">
				{#each [null, ...efforts] as effort (effort)}
					<button
						type="button"
						role="radio"
						aria-checked={chosen?.effort === effort}
						onclick={() => lull.configure({ providers: { [provider]: { effort } } })}
						>{effort ? EFFORT_NAMES[effort] : 'Default'}</button
					>
				{/each}
			</div>
		</div>
	{/if}
	<p class="dim small">
		A higher level thinks longer before it answers. This also counts for what you ask out loud.
	</p>
</div>

<style>
	.choice,
	.efforts {
		display: grid;
		gap: 8px;
	}

	.choice {
		gap: 14px;
	}

	.models {
		display: grid;
		gap: 2px;
	}

	button {
		border: 0;
		border-radius: var(--lull-radius);
		background: var(--lull-surface);
		color: var(--lull-mid);
	}

	button:hover {
		background: var(--lull-hover);
	}

	.models button {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: 0 12px;
		padding: 9px 14px;
		text-align: left;
	}

	.levels {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 2px;
	}

	.levels button {
		padding: 8px 4px;
		font-size: 14px;
	}

	button[aria-checked='true'] {
		background: var(--lull-hover-strong);
		box-shadow: inset 2px 0 0 var(--lull-silver);
		color: var(--lull-silver);
		font-weight: 500;
	}

	.levels button[aria-checked='true'] {
		box-shadow: inset 0 -2px 0 var(--lull-silver);
	}

	button .dim {
		font-weight: 400;
	}
</style>
