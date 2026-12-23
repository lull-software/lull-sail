<script lang="ts">
	import { PROVIDER_NAMES } from '../../../../src/core/messages.ts';
	import { lull } from './state.svelte.ts';

	const question = $derived(lull.status?.question ?? null);
	const provider = $derived(PROVIDER_NAMES[lull.status?.provider ?? 'claude']);
</script>

{#if question}
	<section aria-labelledby="question-title">
		<p class="small dim">{provider} wants to</p>
		<h2 id="question-title">{question.title}</h2>
		{#if question.detail}
			<p class="detail">{question.detail}</p>
		{/if}
		<div class="answers">
			<button class="primary" type="button" onclick={() => lull.answer(true)}>Allow</button>
			<button class="ghost" type="button" onclick={() => lull.answer(false)}>Don't</button>
		</div>
		<p class="small dim">With no answer, Sail says no after a minute.</p>
	</section>
{/if}

<style>
	section {
		display: grid;
		gap: 8px;
		padding: 16px 18px;
		border-radius: var(--lull-radius);
		background: var(--lull-elevated);
		box-shadow: inset 2px 0 0 var(--lull-silver);
	}

	h2 {
		font-size: 18px;
		font-weight: 500;
		color: var(--lull-silver);
	}

	.detail {
		color: var(--lull-mid);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		max-height: 240px;
		overflow: auto;
	}

	.answers {
		display: flex;
		gap: 8px;
		margin-top: 6px;
	}
</style>
