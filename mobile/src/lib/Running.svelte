<script lang="ts">
	import { clock } from '../../../app/src/renderer/lib/format.ts';
	import type { RunningRoutine } from '../../../src/core/protocol.ts';
	import { sail } from './sail.svelte.ts';

	// The command under way, to read from a few steps away.

	let { running }: { running: RunningRoutine & { here: boolean } } = $props();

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
	const big = $derived(total ? clock(left ?? total) : (running.set?.each ?? null));
</script>

<section aria-label={running.name}>
	<p class="soft">{running.name}{running.here ? '' : `, on ${sail.pcName}`}</p>
	<h1>{running.label}</h1>
	{#if big}<p class="big" role={total ? 'timer' : undefined}>{big}</p>{/if}
	<p class="soft">
		{#if running.paused}Paused.{/if}
		{#if running.set && running.set.of > 1}
			Set {running.set.at} of {running.set.of}
		{:else}
			Step {running.step} of {running.steps}
		{/if}
	</p>
	{#if running.next}<p class="dim small">Then {running.next}</p>{/if}
	<div class="buttons">
		{#if running.paused}
			<button class="primary" type="button" onclick={() => sail.steer('resume')}>Go on</button>
		{:else}
			<button class="primary" type="button" onclick={() => sail.steer('next')}
				>{running.waiting ? 'Done' : 'Next'}</button
			>
			<button class="plain" type="button" onclick={() => sail.steer('pause')}>Pause</button>
		{/if}
		{#if running.workout}
			<button class="plain" type="button" onclick={() => sail.steer('back')}>Back</button>
		{/if}
		<button class="plain" type="button" onclick={() => sail.steer('stop')}>Stop</button>
	</div>
</section>

<style>
	section {
		display: grid;
		gap: 10px;
	}

	.big {
		font-size: 88px;
		font-weight: 200;
		line-height: 1.1;
		color: var(--lull-silver);
		font-variant-numeric: tabular-nums;
	}

	.buttons {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
		margin-top: 12px;
	}

	.plain {
		padding: 0 14px;
	}
</style>
