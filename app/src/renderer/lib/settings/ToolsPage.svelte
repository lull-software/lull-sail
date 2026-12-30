<script lang="ts">
	import type { Config } from '../../../../../src/core/config.ts';
	import { lull } from '../state.svelte.ts';
	import Check from './Check.svelte';
	import Places from './Places.svelte';
	import Section from './Section.svelte';
	import Servers from './Servers.svelte';

	let { config }: { config: Config } = $props();

	const TOOLS: { id: 't3' | 'desktop' | 'music' | 'recall'; title: string; about: string }[] = [
		{
			id: 't3',
			title: 'T3 Code',
			about:
				'Sees your T3 Code projects and threads, and starts a thread or sends a message when you ask. After a web page, an email or music in the same conversation, it asks you first.'
		},
		{
			id: 'desktop',
			title: 'Apps and sound',
			about:
				'Opens apps and sets the volume when you ask. Claude asks you first after a web page, an email or music in the same conversation.'
		},
		{
			id: 'music',
			title: 'Lull Music',
			about:
				'Plays your vibes and playlists, pauses, skips and says what plays, without asking first. Needs the Lull Music app on this computer.'
		},
		{
			id: 'recall',
			title: 'What was just said',
			about:
				'Lets you say "Sail, do this" right after you talked about something. Sail keeps the words of the last two minutes in memory, also those of people near you. Claude gets them only when your request needs them, and then asks before it changes something.'
		}
	];

	/** Sail may no longer read it, so it is no place to look either. */
	const forget = (file: string) =>
		lull.configure({
			tools: {
				files: config.tools.files.filter((f) => f !== file),
				sources: config.tools.sources.filter((s) => s.in !== file)
			}
		});
</script>

<Places {config} />

<Section id="tools" title="Tools">
	{#each TOOLS as { id, title, about } (id)}
		<Check
			{title}
			{about}
			checked={config.tools[id]}
			onchange={(on) => lull.configure({ tools: { [id]: on } })}
		/>
	{/each}
	{#if config.provider !== 'claude'}
		<p class="small">Only Claude can use tools when it answers.</p>
	{/if}
</Section>

<Servers />

<Section id="files" title="Files it may read">
	<div class="files">
		{#each config.tools.files as file (file)}
			<div class="file">
				<span>{file}</span>
				<button
					class="ghost"
					type="button"
					aria-label={`Remove ${file}`}
					onclick={() => forget(file)}>Remove</button
				>
			</div>
		{/each}
		<p class="dim small">
			Ask Sail about a Markdown or text file, such as your todo list. It asks before it reads a new
			one.
		</p>
	</div>
</Section>

<style>
	.files {
		display: grid;
		gap: 4px;
	}

	.file {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 4px 0 4px 16px;
		border-radius: var(--lull-radius);
		background: var(--lull-surface);
		overflow-wrap: anywhere;
	}
</style>
