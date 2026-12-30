<script lang="ts">
	import { MAX_TIMER_NAME, MAX_TIMER_SECONDS } from '../../../src/core/timers/timers.ts';
	import { sail } from './sail.svelte.ts';

	// Starts a timer with a tap.

	let { done }: { done: () => void } = $props();

	const QUICK = [1, 3, 5, 10, 15, 30];
	let minutes = $state<number>();
	let name = $state('');

	function start(length: number) {
		sail.timers.set(Math.round(length * 60), name.trim() || null);
		done();
	}
	function custom(event: Event) {
		event.preventDefault();
		if (minutes) start(minutes);
	}
</script>

<form aria-label="New timer" onsubmit={custom}>
	<input
		class="field"
		bind:value={name}
		placeholder="What for, if you like"
		aria-label="What for, if you like"
		maxlength={MAX_TIMER_NAME}
		autocomplete="off"
	/>
	<div class="quick">
		{#each QUICK as length (length)}
			<button class="choice" type="button" onclick={() => start(length)}>{length} min</button>
		{/each}
	</div>
	<div class="own">
		<input
			class="field"
			type="number"
			inputmode="decimal"
			bind:value={minutes}
			placeholder="Minutes"
			aria-label="Minutes"
			min="0.1"
			max={MAX_TIMER_SECONDS / 60}
			step="any"
			required
		/>
		<button class="primary" type="submit" disabled={!minutes}>Start</button>
	</div>
</form>

<style>
	form {
		display: grid;
		gap: 8px;
		width: 100%;
	}

	.quick {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 8px;
	}

	.choice {
		min-height: 52px;
		border: 0;
		border-radius: var(--lull-radius);
		background: var(--lull-elevated);
		color: var(--lull-silver);
	}

	.own {
		display: flex;
		gap: 8px;
	}
</style>
