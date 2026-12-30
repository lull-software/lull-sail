<script lang="ts">
	import type { RunningTimer } from '../../../../src/core/protocol.ts';
	import { MAX_TIMER_NAME, MAX_TIMER_SECONDS } from '../../../../src/core/timers/timers.ts';
	import { timerTitle } from '../../../../src/core/timers/plan.ts';
	import { clock, when } from './format.ts';
	import { lull } from './state.svelte.ts';
	import { leftOf, ticking } from './time-left.svelte.ts';

	// The timers that run, and the form to start one.

	let { timers, adding = $bindable() }: { timers: RunningTimer[]; adding: boolean } = $props();

	const time = ticking(() => timers.some((t) => t.endsAt !== null));
	let minutes = $state(10);
	let name = $state('');

	async function start(event: Event) {
		event.preventDefault();
		await lull.setTimer(Math.round(minutes * 60), name.trim());
		if (lull.error) return;
		adding = false;
		name = '';
	}
	const about = (t: RunningTimer) =>
		t.ringing ? '' : t.endsAt === null ? 'Paused' : `Rings at ${when(t.endsAt)}`;
</script>

{#if timers.length || adding}
	<section class="card timers" aria-labelledby="timers">
		<h2 id="timers" class="small">{timers.length > 1 ? 'Timers' : 'Timer'}</h2>
		{#each timers as t (t.id)}
			<div class="timer" role="group" aria-label={timerTitle(t)}>
				<div class="what">
					<p class="name">{timerTitle(t)}</p>
					<p class="dim small">{about(t)}</p>
				</div>
				<p class="left" class:up={t.ringing} role={t.ringing ? 'alert' : 'timer'}>
					{t.ringing ? 'Time is up' : clock(leftOf(t, time.now) ?? 0)}
				</p>
				<div class="buttons">
					{#if !t.ringing}
						<button
							class="ghost"
							type="button"
							onclick={() => lull.steerTimer(t.id, t.endsAt === null ? 'resume' : 'pause')}
							>{t.endsAt === null ? 'Go on' : 'Pause'}</button
						>
					{/if}
					<button
						class={t.ringing ? 'primary' : 'ghost'}
						type="button"
						onclick={() => lull.steerTimer(t.id, 'stop')}>Stop</button
					>
				</div>
			</div>
		{/each}
		{#if adding}
			<form onsubmit={start}>
				<label>
					<span class="small">Minutes</span>
					<input
						type="number"
						bind:value={minutes}
						min="0.1"
						max={MAX_TIMER_SECONDS / 60}
						step="any"
						required
					/>
				</label>
				<label class="for">
					<span class="small">What for, if you like</span>
					<input type="text" bind:value={name} maxlength={MAX_TIMER_NAME} placeholder="Pasta" />
				</label>
				<button class="primary" type="submit">Start</button>
				<button class="ghost" type="button" onclick={() => (adding = false)}>Close</button>
			</form>
		{/if}
	</section>
{/if}

<style>
	.timers {
		display: grid;
		gap: 16px;
	}

	h2 {
		font-weight: 400;
		color: var(--lull-dim);
	}

	.timer {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto auto;
		align-items: center;
		gap: 4px 24px;
	}

	.name {
		color: var(--lull-silver);
		overflow-wrap: anywhere;
	}

	.left {
		font-size: 40px;
		font-weight: 200;
		line-height: 1.1;
		color: var(--lull-silver);
		font-variant-numeric: tabular-nums;
	}

	.up {
		font-size: 24px;
	}

	.buttons {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
		min-width: 176px;
	}

	form {
		display: flex;
		flex-wrap: wrap;
		align-items: end;
		gap: 12px;
	}

	label {
		display: grid;
		gap: 4px;
	}

	input[type='number'] {
		width: 96px;
	}

	.for {
		flex: 1;
		min-width: 160px;
	}

	.for input {
		width: 100%;
	}

	@media (max-width: 520px) {
		.timer {
			grid-template-columns: minmax(0, 1fr) auto;
		}

		.for {
			flex-basis: 100%;
		}

		.buttons {
			grid-column: 1 / -1;
			justify-content: flex-start;
			min-width: 0;
		}

		/* The first button lines up with the text when it has no ground of its own. */
		.buttons > .ghost:first-child {
			margin-left: -16px;
		}
	}
</style>
