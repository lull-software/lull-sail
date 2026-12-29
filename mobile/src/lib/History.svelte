<script lang="ts">
	import { when } from '../../../app/src/renderer/lib/format.ts';
	import { failureReason } from '../../../src/core/messages.ts';
	import { isWelcomeRequest } from '../../../src/core/prompts.ts';
	import type { TurnRecord } from '../../../src/core/types.ts';
	import Answer from './Answer.svelte';
	import { sail } from './sail.svelte.ts';

	let open = $state<string | null>(null);

	const turns = $derived([...sail.history].reverse());
	const asked = (t: TurnRecord) => {
		const said = t.request ?? t.heard;
		return isWelcomeRequest(said) ? 'Your welcome' : said;
	};
</script>

<div class="screen">
	<h1>History</h1>
	{#if turns.length}
		<ul>
			{#each turns as turn (turn.id)}
				<li>
					<button
						type="button"
						aria-expanded={open === turn.id}
						onclick={() => (open = open === turn.id ? null : turn.id)}
					>
						<span class="small dim">{when(turn.startedAt)}</span>
						<span class={{ clamp: open !== turn.id }}>{asked(turn)}</span>
					</button>
					{#if open === turn.id}
						{#if turn.status === 'failed'}
							<p>{failureReason(turn)}</p>
						{:else if turn.status === 'cancelled'}
							<p class="dim">Cancelled</p>
						{:else}
							<Answer reply={turn.reply} />
						{/if}
					{/if}
				</li>
			{/each}
		</ul>
	{:else}
		<p class="soft empty">Nothing yet.</p>
	{/if}
</div>

<style>
	ul {
		display: grid;
		gap: 4px;
		margin: 16px 0 0;
		padding: 0;
		list-style: none;
	}

	li {
		display: grid;
		gap: 8px;
		padding-bottom: 8px;
	}

	button {
		display: grid;
		width: 100%;
		min-height: 60px;
		padding: 8px 0;
		border: 0;
		background: transparent;
		text-align: left;
		overflow-wrap: anywhere;
	}

	.clamp {
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}

	.empty {
		margin-top: 16px;
	}
</style>
