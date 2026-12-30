<script lang="ts">
	import { blocks } from '../../../app/src/renderer/lib/format.ts';

	let { reply }: { reply: string } = $props();
</script>

<div class="answer">
	{#each blocks(reply) as { kind, text }, i (i)}
		<p class={kind}>{text}</p>
	{/each}
</div>

<style>
	.answer {
		display: grid;
		gap: 10px;
		font-size: 19px;
		color: var(--lull-silver);
		user-select: text;
		-webkit-user-select: text;
	}

	.title {
		font-size: 24px;
		font-weight: 300;
		line-height: 1.35;
	}

	.item {
		padding-left: 18px;
		text-indent: -18px;
	}

	.item::before {
		content: '–';
		display: inline-block;
		width: 18px;
		text-indent: 0;
		color: var(--lull-soft);
	}

	.draft {
		padding: 14px 16px;
		background: var(--lull-elevated);
		white-space: pre-wrap;
		font-size: 17px;
	}
</style>
