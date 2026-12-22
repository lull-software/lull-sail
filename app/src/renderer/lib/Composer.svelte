<script lang="ts">
	import type { RouteId } from '../../../../src/core/types.ts';
	import { EFFORT_NAMES } from './format.ts';
	import ModelChoice from './ModelChoice.svelte';
	import { lull } from './state.svelte.ts';

	const busy = $derived(
		lull.status?.phase === 'thinking' || lull.status?.turn?.status === 'thinking'
	);

	const chosen = $derived(lull.config && lull.config.config.providers[lull.config.config.provider]);
	const model = $derived(
		lull.models?.find((m) => m.id === chosen?.model)?.name ?? chosen?.model ?? 'Default model'
	);

	let route = $state<RouteId>('ask');
	let text = $state('');

	async function submit(event: Event) {
		event.preventDefault();
		const value = text.trim();
		if (!value || busy) return;
		await lull.say(value, route);
		if (!lull.error) text = '';
	}

	function keydown(event: KeyboardEvent) {
		if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) void submit(event);
	}
</script>

<form onsubmit={submit}>
	<div class="box">
		<textarea
			bind:value={text}
			onkeydown={keydown}
			placeholder={route === 'ask' ? 'Ask Sail anything' : 'Type an idea to keep'}
			aria-label={route === 'ask' ? 'Question' : 'Idea'}
			maxlength="8000"
			rows="1"
			{@attach (field) => field.focus()}
		></textarea>
		<div class="bar">
			<div class="routes" role="group" aria-label="What to send">
				<button
					class="ghost"
					type="button"
					aria-pressed={route === 'ask'}
					onclick={() => (route = 'ask')}>Ask</button
				>
				<button
					class="ghost"
					type="button"
					aria-pressed={route === 'idea'}
					onclick={() => (route = 'idea')}>Idea</button
				>
			</div>
			<button class="ghost model" type="button" popovertarget="model" title="Choose the model">
				<span>{model}</span>
				{#if chosen?.effort}<span class="dim">{EFFORT_NAMES[chosen.effort]}</span>{/if}
				<svg
					width="14"
					height="14"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
					stroke-linejoin="round"
					aria-hidden="true"
				>
					<path d="m6 9 6 6 6-6" />
				</svg>
			</button>
			<!-- Lucide's chevron-down, square and arrow-up icons (ISC License, Copyright (c) Lucide Icons and Contributors). -->
			{#if busy}
				<button class="send" type="button" title="Stop" aria-label="Stop" onclick={lull.cancel}>
					<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
						<rect width="14" height="14" x="5" y="5" rx="1" />
					</svg>
				</button>
			{:else}
				<button class="send" type="submit" title="Send" aria-label="Send" disabled={!text.trim()}>
					<svg
						width="18"
						height="18"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
						aria-hidden="true"
					>
						<path d="m5 12 7-7 7 7" />
						<path d="M12 19V5" />
					</svg>
				</button>
			{/if}
		</div>
	</div>
</form>

<div class="menu" id="model" popover="auto" role="dialog" aria-label="Model">
	<ModelChoice />
</div>

<style>
	form {
		position: sticky;
		bottom: 0;
		margin-top: auto;
		padding: 8px 0 20px;
		background: var(--lull-bg);
	}

	.box {
		anchor-name: --box;
		display: grid;
		gap: 6px;
		padding: 6px 8px 8px;
		border-radius: var(--lull-radius);
		background: var(--lull-elevated);
		box-shadow: inset 0 0 0 1px var(--lull-track);
	}

	.box:focus-within {
		box-shadow: inset 0 0 0 1px var(--lull-check-border);
	}

	textarea {
		width: 100%;
		max-height: 40vh;
		padding: 10px 8px 4px;
		border: 0;
		outline: 0;
		background: transparent;
		color: var(--lull-silver);
		resize: none;
		field-sizing: content;
	}

	textarea::placeholder {
		color: var(--lull-dim);
	}

	.bar {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.routes {
		display: flex;
		gap: 4px;
		margin-right: auto;
	}

	.model {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
		height: 36px;
		padding: 0 10px;
		font-size: 13px;
	}

	.model span:first-child {
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.menu {
		position-anchor: --box;
		position-area: top span-left;
		inset: auto;
		width: 320px;
		max-height: calc(100% - 16px);
		overflow: auto;
		margin: 0 0 8px;
		padding: 12px;
		border: 0;
		border-radius: var(--lull-radius);
		background: var(--lull-surface);
		box-shadow:
			inset 0 0 0 1px var(--lull-track),
			0 12px 32px rgb(0 0 0 / 0.5);
		color: var(--lull-mid);
	}

	.routes .ghost {
		height: 36px;
		padding: 0 12px;
		font-size: 13px;
	}

	.send {
		display: grid;
		place-items: center;
		width: 36px;
		height: 36px;
		border: 0;
		border-radius: var(--lull-radius);
		background: var(--lull-brushed);
		color: var(--lull-bg);
	}

	.send:disabled {
		background: var(--lull-hover);
		color: var(--lull-check-border);
	}
</style>
