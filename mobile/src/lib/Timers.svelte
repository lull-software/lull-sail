<script lang="ts">
	import { clock, when } from '../../../app/src/renderer/lib/format.ts';
	import { leftOf, ticking } from '../../../app/src/renderer/lib/time-left.svelte.ts';
	import { timerTitle } from '../../../src/core/timers/plan.ts';
	import { sail, type ShownTimer } from './sail.svelte.ts';

	// The timers of this phone, and those of the PC.

	const time = ticking(() => sail.timerList.some((t) => t.endsAt !== null));

	function about(t: ShownTimer): string {
		const state = t.ringing ? '' : t.endsAt === null ? 'Paused' : `Rings at ${when(t.endsAt)}`;
		const where = t.here ? '' : `on ${sail.pcName}`;
		return [state, where].filter(Boolean).join(', ');
	}
</script>

<section aria-label="Timers">
	{#each sail.timerList as t (`${t.here} ${t.id}`)}
		<div class="timer" role="group" aria-label={timerTitle(t)}>
			<div class="what">
				<h2>{timerTitle(t)}</h2>
				<p class="small dim">{about(t)}</p>
			</div>
			<p class={['left', { up: t.ringing }]} role={t.ringing ? 'alert' : 'timer'}>
				{t.ringing ? 'Time is up' : clock(leftOf(t, time.now) ?? 0)}
			</p>
			<div class={['buttons', { up: t.ringing }]}>
				{#if !t.ringing}
					<button
						class="plain"
						type="button"
						onclick={() => sail.steerTimer(t, t.endsAt === null ? 'resume' : 'pause')}
						>{t.endsAt === null ? 'Go on' : 'Pause'}</button
					>
				{/if}
				<button
					class={t.ringing ? 'primary' : 'plain'}
					type="button"
					onclick={() => sail.steerTimer(t, 'stop')}>Stop</button
				>
			</div>
		</div>
	{/each}
	{#if sail.timers.notify === 'denied' && sail.timers.shown.length}
		<p class="small soft">
			Sail may not send notifications, so a timer rings only while this app is open.
		</p>
		<div>
			<button class="plain settings" type="button" onclick={sail.openSettings}>Open settings</button
			>
		</div>
	{/if}
</section>

<style>
	section {
		display: grid;
		gap: 12px;
		margin-bottom: 12px;
	}

	.timer {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: center;
		column-gap: 16px;
	}

	h2 {
		font-size: 19px;
		font-weight: 400;
		color: var(--lull-silver);
	}

	.left {
		font-size: 44px;
		font-weight: 200;
		line-height: 1.1;
		color: var(--lull-silver);
		font-variant-numeric: tabular-nums;
	}

	.left.up {
		font-size: 28px;
	}

	.buttons {
		grid-column: 1 / -1;
		display: flex;
		margin-left: -20px;
	}

	.buttons.up {
		margin: 8px 0;
	}

	.settings {
		margin-left: -20px;
	}
</style>
