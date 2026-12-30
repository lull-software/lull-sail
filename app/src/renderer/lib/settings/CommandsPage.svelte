<script lang="ts">
	import type { Config } from '../../../../../src/core/config.ts';
	import { stepLabel } from '../../../../../src/core/routines/beats.ts';
	import { EXAMPLES } from '../../../../../src/core/routines/examples.ts';
	import type { Routine } from '../../../../../src/core/routines/routine.ts';
	import { whereIn } from '../format.ts';
	import { lull } from '../state.svelte.ts';
	import Check from './Check.svelte';
	import CommandEditor from './CommandEditor.svelte';
	import Section from './Section.svelte';

	let { config }: { config: Config } = $props();

	const commands = $derived(Object.entries(config.routines));
	const examples = $derived(Object.entries(EXAMPLES).filter(([name]) => !config.routines[name]));
	const running = $derived(lull.status?.routine ?? null);

	const EMPTY: Routine = { enabled: true, phrases: [''], steps: [] };
	/** What is in the editor. `saved` is the name of the command it changes, null for a new one. */
	let editing = $state.raw<{ saved: string | null; name: string; routine: Routine } | null>(null);
	const close = () => (editing = null);

	const setEnabled = (name: string, enabled: boolean) =>
		lull.configure({ routines: { [name]: { ...config.routines[name]!, enabled } } });

	const said = ({ phrases }: Routine) =>
		phrases.length ? phrases.map((p) => `"${p}"`).join(' or ') : 'Starts only from here';

	const SHOWN = 4;
	function short({ steps }: Routine) {
		const more = steps.length - SHOWN;
		const first = steps.slice(0, more === 1 ? SHOWN + 1 : SHOWN).map(stepLabel);
		return [...first, ...(more > 1 ? [`${more} more steps`] : [])].join(' · ');
	}
</script>

<Section id="commands" title="Your own commands">
	<p class="dim small">
		Say a sentence of your own and Sail does what you chose.
		{#if config.provider === 'claude'}
			You can also ask for one: "Hey {lull.status?.name || 'Sail'}, make a command for when I start
			work".
		{/if}
	</p>

	{#if running}
		<div class="running" role="status">
			<div class="words">
				<span class="name">{running.name}</span>
				<span class="small">{whereIn(running)}</span>
			</div>
			<button class="ghost" type="button" onclick={() => lull.steerRoutine('stop')}>Stop</button>
		</div>
	{/if}

	{#each commands as [name, routine] (name)}
		{#if editing?.saved === name}
			<CommandEditor {...editing} onclose={close} />
		{:else}
			<div class="command">
				<Check
					title={name}
					about={said(routine)}
					checked={routine.enabled}
					onchange={(on) => setEnabled(name, on)}
				>
					<span class="dim small block">{short(routine)}</span>
				</Check>
				<div class="buttons">
					<button
						class="ghost"
						type="button"
						aria-label={`Do ${name} now`}
						title="Does every step for real"
						disabled={running !== null}
						onclick={() => lull.runRoutine(name)}>Do it now</button
					>
					<button
						class="ghost"
						type="button"
						aria-label={`Change ${name}`}
						onclick={() => (editing = { saved: name, name, routine })}>Change</button
					>
				</div>
			</div>
		{/if}
	{/each}

	{#if editing && editing.saved === null}
		<CommandEditor {...editing} onclose={close} />
	{:else}
		<div>
			<button
				class="voice"
				type="button"
				onclick={() => (editing = { saved: null, name: '', routine: EMPTY })}>Make a command</button
			>
		</div>
	{/if}
</Section>

{#if examples.length && !editing}
	<Section id="examples" title="Examples to start from">
		<p class="dim small">Pick one and change it. Nothing is saved until you choose Save.</p>
		<div class="examples">
			{#each examples as [name, routine] (name)}
				<button
					type="button"
					class="voice"
					onclick={() => (editing = { saved: null, name, routine })}
				>
					<span class="name">{name}</span>
					<span class="dim small block">{said(routine)}</span>
					<span class="dim small block">{short(routine)}</span>
				</button>
			{/each}
		</div>
	</Section>
{/if}

<style>
	.command,
	.running {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 4px 12px;
	}

	.running {
		align-items: center;
		padding: 12px 8px 12px 16px;
		border-radius: var(--lull-radius);
		background: var(--lull-surface);
	}

	.words {
		display: grid;
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.name {
		color: var(--lull-silver);
	}

	.buttons {
		display: flex;
		flex: none;
	}

	.command .buttons {
		margin-top: -6px;
	}

	.examples {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
		gap: 8px;
	}

	.examples .voice {
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: 12px 16px;
		text-align: left;
	}

	@media (max-width: 640px) {
		.command {
			flex-direction: column;
		}

		/* Below the words, in line with them. */
		.command .buttons {
			margin: 0 0 0 14px;
		}
	}
</style>
