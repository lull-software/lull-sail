<script lang="ts">
	import { sail } from './sail.svelte.ts';

	$effect(() => {
		if (sail.connection === 'connected') void sail.syncCommands();
	});
	const away = $derived(sail.connection !== 'connected');
</script>

<div class="screen">
	<h1>Your commands</h1>
	{#if sail.commands.list.length}
		<ul>
			{#each sail.commands.list as { name, phrases, here } (name)}
				<li>
					<div class="what">
						<h2>{name}</h2>
						{#if phrases[0]}<p class="soft">Say "{phrases[0]}"</p>{/if}
						<p class="small dim">
							{here ? 'Runs on this phone' : `Runs on ${sail.pcName}`}{!here && away
								? ', which is away'
								: ''}
						</p>
					</div>
					<button
						class="plain"
						type="button"
						aria-label={`Start ${name}`}
						disabled={!here && away}
						onclick={() => sail.run(name)}>Start</button
					>
				</li>
			{/each}
		</ul>
	{:else}
		<p class="soft empty">
			None yet. Make one on your PC, in Settings, Commands. Or ask Sail for it: "Make a workout with
			three sets of squats."
		</p>
	{/if}
</div>

<style>
	ul {
		display: grid;
		gap: 20px;
		margin: 24px 0 0;
		padding: 0;
		list-style: none;
	}

	li {
		display: flex;
		align-items: center;
		gap: 12px;
	}

	.what {
		flex: 1;
		min-width: 0;
	}

	h2 {
		font-size: 19px;
		font-weight: 400;
		color: var(--lull-silver);
	}

	li .plain {
		margin-right: -20px;
		color: var(--lull-silver);
	}

	.empty {
		margin-top: 16px;
	}
</style>
