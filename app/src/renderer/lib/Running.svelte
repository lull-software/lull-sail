<script lang="ts">
	import type { RunningRoutine } from '../../../../src/core/protocol.ts';
	import { clock } from './format.ts';
	import { lull } from './state.svelte.ts';

	// The command under way: the step, the time that is left, and the buttons to steer it.

	let { running }: { running: RunningRoutine } = $props();

	let now = $state(Date.now());
	$effect(() => {
		if (running.endsAt === null) return;
		now = Date.now();
		const tick = setInterval(() => (now = Date.now()), 200);
		return () => clearInterval(tick);
	});

	const total = $derived((running.seconds ?? 0) * 1000);
	const left = $derived(
		running.endsAt === null ? running.left : Math.max(0, Math.min(running.endsAt - now, total))
	);
	/** The time, or before it starts the whole of it. A set of reps shows those. */
	const big = $derived(total ? clock(left ?? total) : (running.set?.each ?? null));
	const set = $derived(running.set && running.set.of > 1 ? running.set : null);
</script>

<section class="card running" aria-label={running.name}>
	<div class="head">
		<h2>{running.label}</h2>
		<span class="dim small">
			{#if running.paused}Paused ·{/if}
			Step {running.step} of {running.steps}
		</span>
	</div>
	{#if big}
		<p class="big" role={total ? 'timer' : undefined}>{big}</p>
	{/if}
	{#if set}
		<div class="sets">
			<span>Set {set.at} of {set.of}</span>
			<span class="marks" aria-hidden="true">
				{#each { length: set.of } as _, i (i)}
					<span class:on={i < set.at}></span>
				{/each}
			</span>
		</div>
	{/if}
	{#if total}
		<div class="track" aria-hidden="true">
			<div style:width={`${(1 - (left ?? total) / total) * 100}%`}></div>
		</div>
	{/if}
	{#if running.next}
		<p class="dim small">Then {running.next}</p>
	{/if}
	<div class="buttons">
		{#if running.paused}
			<button class="primary" type="button" onclick={() => lull.steerRoutine('resume')}
				>Go on</button
			>
		{:else if running.waiting}
			<button class="primary" type="button" onclick={() => lull.steerRoutine('next')}>Done</button>
		{/if}
		{#if !running.paused}
			<button class="ghost" type="button" onclick={() => lull.steerRoutine('pause')}>Pause</button>
		{/if}
		{#if running.workout}
			<button class="ghost" type="button" onclick={() => lull.steerRoutine('back')}>Back</button>
		{/if}
		{#if !running.waiting || running.paused}
			<button class="ghost" type="button" onclick={() => lull.steerRoutine('next')}>Next</button>
		{/if}
		<button class="ghost" type="button" onclick={() => lull.steerRoutine('stop')}>Stop</button>
	</div>
	{#if running.workout}
		<p class="dim small">
			Or say "next", "pause", "go on", "skip", "back", "how long left" or "stop the workout".
		</p>
	{/if}
</section>

<style>
	.running {
		display: grid;
		gap: 14px;
	}

	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: 0 16px;
		/* Clear of the cut corner. */
		padding-right: 8px;
	}

	h2 {
		font-size: 20px;
		font-weight: 400;
		color: var(--lull-silver);
		overflow-wrap: anywhere;
	}

	.big {
		font-size: 64px;
		font-weight: 200;
		line-height: 1.1;
		color: var(--lull-silver);
		font-variant-numeric: tabular-nums;
	}

	.sets {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 14px;
	}

	.marks {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}

	.marks span {
		width: 18px;
		height: 4px;
		background: var(--lull-track);
	}

	.marks .on {
		background: var(--lull-soft);
	}

	.track {
		height: 2px;
		background: var(--lull-track);
	}

	.track div {
		height: 100%;
		background: var(--lull-silver);
	}

	.buttons {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}

	/* The first button lines up with the text when it has no ground of its own. */
	.buttons > .ghost:first-child {
		margin-left: -16px;
	}

	@media (max-width: 520px) {
		.buttons {
			gap: 8px 0;
		}

		.buttons .ghost {
			padding: 0 10px;
		}

		.buttons > .ghost:first-child {
			margin-left: -10px;
		}
	}
</style>
