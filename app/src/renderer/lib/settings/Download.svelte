<script lang="ts">
	let {
		what,
		meanwhile,
		done,
		total
	}: { what: string; meanwhile: string; done: number; total: number } = $props();

	const mb = (bytes: number) => Math.round(bytes / 2 ** 20);
</script>

<div role="status">
	<progress max={total || undefined} value={done}></progress>
	<p class="small">
		{total && done >= total
			? `Unpacking ${what}.`
			: `Downloading ${what}, ${mb(done)}${total ? ` of ${mb(total)}` : ''} MB.`}
		Until it is done, {meanwhile}.
	</p>
</div>

<style>
	div {
		display: grid;
		gap: 8px;
	}

	progress {
		width: 100%;
		height: 4px;
		border: 0;
		border-radius: var(--lull-radius);
		appearance: none;
		background: var(--lull-track);
	}

	progress::-webkit-progress-bar {
		background: var(--lull-track);
	}

	progress::-webkit-progress-value {
		background: var(--lull-silver);
	}
</style>
