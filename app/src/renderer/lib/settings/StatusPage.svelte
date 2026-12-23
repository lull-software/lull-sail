<script lang="ts">
	import { lull } from '../state.svelte.ts';
	import Section from './Section.svelte';

	const status = $derived(lull.status);
</script>

{#if status}
	{@const { engines, stats } = status}
	<Section id="running" title="Running">
		<dl>
			<dt>Speech</dt>
			<dd>{engines.listen}{engines.request ? `, requests: ${engines.request}` : ''}</dd>
			<dt>Local model</dt>
			<dd>{engines.gate ?? 'Off: only the name and idea phrases count'}</dd>
			<dt>Voice</dt>
			<dd>{engines.voice ?? 'Off'}</dd>
			<dt>Processor</dt>
			<dd>{stats.cpuPercent}% of one core</dd>
			<dt>Memory</dt>
			<dd>{stats.rssMb} MB</dd>
			<dt>Heard</dt>
			<dd>{stats.utterances} times someone spoke, {stats.gated} for Sail</dd>
		</dl>
	</Section>
{/if}

<style>
	dl {
		display: grid;
		grid-template-columns: max-content 1fr;
		gap: 6px 20px;
		margin: 0;
	}

	dt {
		color: var(--lull-dim);
	}

	dd {
		margin: 0;
		color: var(--lull-mid);
	}
</style>
