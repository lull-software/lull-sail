<script lang="ts">
	import { PROVIDER_NAMES } from '../../../../../src/core/messages.ts';
	import { duration } from '../../../../../src/core/timers/countdown.ts';
	import {
		ROUTINE_LIMITS as MAX,
		type RoutineStep
	} from '../../../../../src/core/routines/routine.ts';
	import { lull } from '../state.svelte.ts';

	let { step = $bindable() }: { step: RoutineStep } = $props();

	const provider = $derived(lull.status ? PROVIDER_NAMES[lull.status.provider] : 'the provider');

	const MUSIC = [
		{ id: 'name', label: 'Play', play: '' },
		{ id: 'pause', label: 'Pause', play: 'pause' },
		{ id: 'resume', label: 'Go on', play: 'resume' }
	];
	const music = $derived(
		step.do === 'music' && (step.play === 'pause' || step.play === 'resume') ? step.play : 'name'
	);

	/** A set is a number of times or a length, never both. */
	function count(by: 'reps' | 'seconds') {
		if (step.do !== 'exercise') return;
		const { name, sets, rest } = step;
		step = {
			do: 'exercise',
			name,
			sets,
			rest,
			...(by === 'reps' ? { reps: 10 } : { seconds: 30 })
		};
	}
</script>

{#snippet choice(label: string, on: boolean, pick: () => void)}
	<button type="button" class="voice" role="radio" aria-checked={on} onclick={pick}>{label}</button>
{/snippet}

{#if step.do === 'say'}
	<textarea
		class="field"
		bind:value={step.text}
		maxlength={MAX.say}
		rows="1"
		placeholder="Good luck today."
		aria-label="What Sail says"
	></textarea>
{:else if step.do === 'open'}
	<input
		class="field"
		bind:value={step.app}
		maxlength={MAX.app}
		placeholder="Firefox"
		aria-label="Name of the app"
	/>
	<span class="dim small">The name in your launcher.</span>
{:else if step.do === 'music'}
	<div class="row" role="radiogroup" aria-label="What the music does">
		{#each MUSIC as { id, label, play } (id)}
			{@render choice(label, music === id, () => {
				if (music !== id) step = { do: 'music', play };
			})}
		{/each}
	</div>
	{#if music === 'name'}
		<input
			class="field"
			bind:value={step.play}
			maxlength={MAX.play}
			placeholder="Focus"
			aria-label="Name of the vibe or playlist"
		/>
		<span class="dim small">A vibe or a playlist in Lull Music, by its name there.</span>
	{/if}
{:else if step.do === 'volume'}
	<label class="number">
		<input class="field" type="number" min="0" max="100" bind:value={step.percent} />
		<span>percent, for the whole computer</span>
	</label>
{:else if step.do === 'ask'}
	<textarea
		class="field"
		bind:value={step.request}
		maxlength={MAX.request}
		rows="1"
		placeholder="What is in my calendar today?"
		aria-label="What to ask"
	></textarea>
	<span class="dim small">Goes to {provider}, as if you asked it. Sail reads the answer.</span>
{:else if step.do === 'wait'}
	<label class="number">
		<input class="field" type="number" min="1" max={MAX.wait} bind:value={step.seconds} />
		<span>seconds{step.seconds > 119 ? `, so ${duration(step.seconds)}` : ''}</span>
	</label>
{:else}
	<input
		class="field"
		bind:value={step.name}
		maxlength={MAX.exercise}
		placeholder="Squats"
		aria-label="Name of the exercise"
	/>
	<div class="row" role="radiogroup" aria-label="How a set is counted">
		{@render choice('Count reps', step.reps !== undefined, () => count('reps'))}
		{@render choice('Count seconds', step.reps === undefined, () => count('seconds'))}
	</div>
	<div class="numbers">
		<label>
			<span class="small">Sets</span>
			<input class="field" type="number" min="1" max={MAX.sets} bind:value={step.sets} />
		</label>
		<label>
			{#if step.reps !== undefined}
				<span class="small">Reps</span>
				<input class="field" type="number" min="1" max={MAX.reps} bind:value={step.reps} />
			{:else}
				<span class="small">Seconds</span>
				<input class="field" type="number" min="1" max={MAX.wait} bind:value={step.seconds} />
			{/if}
		</label>
		<label>
			<span class="small">Rest (sec)</span>
			<input class="field" type="number" min="0" max={MAX.rest} bind:value={step.rest} />
		</label>
	</div>
	<span class="dim small">
		Sail counts the time down. Say "next" after a set, or "pause", "skip", "back" or "how long
		left".
	</span>
{/if}

<style>
	.field {
		background: var(--lull-bg);
	}

	textarea {
		height: auto;
		padding: 10px 14px;
		resize: none;
		field-sizing: content;
		overflow-wrap: anywhere;
	}

	.row {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}

	.row .voice[aria-checked='true'] {
		background: var(--lull-hover);
	}

	.number {
		display: flex;
		align-items: center;
		gap: 12px;
	}

	.number .field {
		flex: none;
		width: 96px;
	}

	.numbers {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		align-items: end;
		gap: 8px;
	}

	/* The arrows of a number field do not match the app, and typing or the keys do the same. */
	input[type='number'] {
		appearance: textfield;
	}

	input[type='number']::-webkit-inner-spin-button {
		display: none;
	}
</style>
