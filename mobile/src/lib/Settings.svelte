<script lang="ts">
	import { sail, type Lang } from './sail.svelte.ts';

	let removing = $state(false);

	const LANGS: { id: Lang; name: string }[] = [
		{ id: 'en', name: 'English' },
		{ id: 'nl', name: 'Dutch' }
	];
	const connected = $derived(sail.connection === 'connected');
</script>

{#snippet toggle(name: string, on: boolean, change: (on: boolean) => void, disabled = false)}
	<label class={{ disabled }}>
		<span>{name}</span>
		<input
			type="checkbox"
			role="switch"
			checked={on}
			{disabled}
			onchange={(e) => change(e.currentTarget.checked)}
		/>
	</label>
{/snippet}

<div class="screen">
	<h1>Settings</h1>

	<section>
		{@render toggle('Read answers aloud', sail.readAloud, (on) => sail.setReadAloud(on))}
		<div class="langs" role="radiogroup" aria-label="You speak">
			<span>You speak</span>
			{#each LANGS as { id, name } (id)}
				<button
					class="plain"
					type="button"
					role="radio"
					aria-checked={sail.lang === id}
					onclick={() => sail.setLang(id)}>{name}</button
				>
			{/each}
		</div>
	</section>

	<section>
		<h2 class="small soft">Your PC</h2>
		<p class="pc">
			<span>{sail.pcName}</span>
			<span class="small dim">{connected ? 'Connected' : 'Not reachable'}</span>
		</p>
		{@render toggle(
			'Its microphone',
			connected && !sail.status?.muted,
			(on) => void sail.setMuted(!on),
			!connected
		)}
		{#if sail.commands.list.length}
			<p class="pc">
				<span>Commands in other words</span>
				<span class="small dim">
					{#if sail.commands.model === 'phone'}Understood here
					{:else if sail.commands.model === 'loading'}Fetching the model
					{:else}Asks your PC{/if}
				</span>
			</p>
		{/if}
		{#if removing}
			<p>Forget {sail.pcName}? You can pair again with a new code.</p>
			<div class="row">
				<button class="primary" type="button" onclick={sail.forget}>Forget it</button>
				<button class="plain" type="button" onclick={() => (removing = false)}>Keep it</button>
			</div>
		{:else}
			<div>
				<button class="plain forget" type="button" onclick={() => (removing = true)}
					>Forget this PC</button
				>
			</div>
		{/if}
	</section>
</div>

<style>
	section {
		display: grid;
		gap: 8px;
		margin-top: 28px;
	}

	h2 {
		margin: 0;
		font-weight: 400;
	}

	label,
	.langs,
	.pc {
		display: flex;
		align-items: center;
		min-height: 52px;
	}

	label > span,
	.langs > span,
	.pc > span:first-child {
		flex: 1;
		color: var(--lull-silver);
	}

	.disabled {
		opacity: 0.5;
	}

	.langs .plain {
		padding: 0 14px;
		color: var(--lull-dim);
	}

	.langs .plain[aria-checked='true'] {
		color: var(--lull-silver);
		box-shadow: inset 0 -2px 0 var(--lull-silver);
	}

	input[type='checkbox'] {
		appearance: none;
		position: relative;
		width: 52px;
		height: 30px;
		margin: 0;
		border-radius: 15px;
		background: var(--lull-track);
		transition: background 150ms ease;
	}

	input[type='checkbox']::before {
		content: '';
		position: absolute;
		top: 4px;
		left: 4px;
		width: 22px;
		height: 22px;
		border-radius: 50%;
		background: var(--lull-check-border);
		transition: transform 150ms ease;
	}

	input[type='checkbox']:checked {
		background: var(--lull-check-fill);
	}

	input[type='checkbox']:checked::before {
		background: var(--lull-bg);
		transform: translateX(22px);
	}

	.forget {
		margin-left: -20px;
	}

	.row {
		display: flex;
		gap: 8px;
	}
</style>
