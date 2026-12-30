<script lang="ts">
	import type { Config } from '../../../../../src/core/config.ts';
	import {
		isFile,
		sourceProblem,
		withSource,
		type Source,
		type SourceKind
	} from '../../../../../src/core/lookup/sources.ts';
	import { lull } from '../state.svelte.ts';
	import Section from './Section.svelte';

	let { config }: { config: Config } = $props();

	const KINDS: { id: SourceKind; title: string; add: string; example: string }[] = [
		{ id: 'weather', title: 'Weather', add: 'Set town', example: '' },
		{ id: 'tasks', title: 'Tasks', add: 'Add', example: 'school' },
		{ id: 'email', title: 'Email', add: 'Add', example: 'work' },
		{ id: 'calendar', title: 'Calendar', add: 'Add', example: 'family' },
		{ id: 'other', title: 'Anything else', add: 'Add', example: 'the opening hours of my gym' }
	];
	const HINT: Record<SourceKind, string> = {
		weather: 'Set your town, and Sail tells you the weather by itself.',
		tasks: 'Pick the file with your to-do list, and Sail reads you what is open.',
		email: 'Connect your mail below, under Your own tools.',
		calendar: 'Connect your calendar below, under Your own tools.',
		other: 'A file, a tool or a web page, and what you find there.'
	};

	const sources = $derived(config.tools.sources);
	const servers = $derived(Object.entries(config.tools.servers).filter(([, s]) => s.enabled));

	let open = $state<SourceKind | null>(null);
	let about = $state('');
	let where = $state('');
	let towns = $state<string[] | null>(null);
	let busy = $state(false);

	/** Servers that say what they are for are found without a line here. */
	const found = (kind: SourceKind) =>
		servers.filter(([, s]) => s.category === kind).map(([name]) => name);
	const label = (s: Source) => (s.about ? `${s.about}: ${s.in}` : s.in);

	const draft = $derived<Source | null>(
		open && { for: open, about: about.trim(), in: where.trim() }
	);
	const ready = $derived(draft !== null && sourceProblem(draft) === null);

	function start(kind: SourceKind) {
		open = kind;
		about = where = '';
		towns = null;
	}

	async function save(source: Source) {
		await lull.configure({
			tools: {
				...(isFile(source.in) ? { files: [...new Set([...config.tools.files, source.in])] } : {}),
				sources: withSource(sources, source)
			}
		});
		if (!lull.error) open = null;
	}

	const remove = (source: Source) =>
		lull.configure({ tools: { sources: sources.filter((s) => s !== source) } });

	async function pickFile() {
		const file = await lull.chooseFile();
		if (file) where = file;
	}

	async function findTown(event: SubmitEvent) {
		event.preventDefault();
		if (!where.trim() || busy) return;
		busy = true;
		towns = await lull.findTowns(where.trim());
		busy = false;
	}

	function submit(event: SubmitEvent) {
		event.preventDefault();
		if (draft && ready) void save(draft);
	}

	const focus = (field: HTMLElement) => field.focus();
</script>

<Section id="places" title="Where to look">
	<p class="dim small">
		Sail answers the time, the weather and your open tasks by itself, in English and without asking
		Claude. For the rest, it tells Claude where to look.
	</p>
	<div class="kinds">
		{#each KINDS as { id, title, add, example } (id)}
			{@const mine = sources.filter((s) => s.for === id)}
			{@const auto = found(id)}
			<div class="kind">
				<div class="head">
					<div>
						<h3>{title}</h3>
						{#if !mine.length}
							<p class="dim small">
								{auto.length ? `From ${auto.join(' and ')}.` : HINT[id]}
							</p>
						{/if}
					</div>
					{#if open !== id && !(id === 'weather' && mine.length) && (servers.length || !['email', 'calendar'].includes(id))}
						<button
							class="ghost"
							type="button"
							aria-label={`${add}, ${title}`}
							onclick={() => start(id)}>{add}</button
						>
					{/if}
				</div>
				{#each mine as source (label(source))}
					<div class="place">
						<span>{label(source)}</span>
						<div class="buttons">
							{#if id === 'weather' && open !== id}
								<button class="ghost" type="button" onclick={() => start(id)}>Change</button>
							{/if}
							<button
								class="ghost"
								type="button"
								aria-label={`Remove ${label(source)}`}
								onclick={() => remove(source)}>Remove</button
							>
						</div>
					</div>
				{/each}
				{#if open === 'weather' && id === 'weather'}
					<form onsubmit={findTown}>
						<div class="line">
							<input
								class="field"
								bind:value={where}
								oninput={() => (towns = null)}
								aria-label="Your town"
								placeholder="Your town"
								maxlength="80"
								{@attach focus}
							/>
							<button class="ghost filled" type="submit" disabled={!where.trim() || busy}
								>Find</button
							>
							<button class="ghost" type="button" onclick={() => (open = null)}>Cancel</button>
						</div>
						{#if towns?.length}
							<div class="towns" role="group" aria-label="Which one?">
								{#each towns as town (town)}
									<button
										class="ghost filled"
										type="button"
										onclick={() => save({ for: 'weather', about: '', in: town })}>{town}</button
									>
								{/each}
							</div>
						{:else if towns}
							<p class="small" role="status">No town is called that.</p>
						{/if}
						<p class="dim small">The forecast comes from open-meteo.com, which gets the town.</p>
					</form>
				{:else if open === id}
					<form onsubmit={submit}>
						<fieldset>
							<legend class="small">Where</legend>
							<div class="line">
								{#if id === 'tasks' || id === 'other'}
									<button
										class="ghost filled"
										type="button"
										aria-pressed={isFile(where)}
										onclick={pickFile}>{isFile(where) ? where : 'Pick a file'}</button
									>
								{/if}
								{#each servers as [name] (name)}
									<button
										class="ghost filled"
										type="button"
										aria-pressed={where === name}
										onclick={() => (where = name)}>{name}</button
									>
								{/each}
							</div>
							{#if id === 'other'}
								<input
									class="field"
									bind:value={
										() => (isFile(where) || config.tools.servers[where] ? '' : where),
										(page) => (where = page)
									}
									aria-label="Address of a web page"
									placeholder="Or a web page: https://"
									maxlength="300"
								/>
							{/if}
						</fieldset>
						<label>
							<span class="small">
								{id === 'other'
									? 'What you find there'
									: 'Only for one thing? Leave it empty for all.'}
							</span>
							<input
								class="field"
								bind:value={about}
								placeholder={`Such as ${example}`}
								maxlength="80"
							/>
						</label>
						<div class="line">
							<button class="ghost filled" type="submit" disabled={!ready}>Save</button>
							<button class="ghost" type="button" onclick={() => (open = null)}>Cancel</button>
						</div>
					</form>
				{/if}
			</div>
		{/each}
	</div>
</Section>

<style>
	.kinds {
		display: grid;
		gap: 18px;
	}

	.kind,
	form,
	label {
		display: grid;
		gap: 6px;
	}

	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
	}

	h3 {
		font-size: inherit;
		font-weight: 400;
		color: var(--lull-silver);
	}

	.place {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 4px 0 4px 16px;
		border-radius: var(--lull-radius);
		background: var(--lull-surface);
		overflow-wrap: anywhere;
	}

	.buttons {
		display: flex;
		flex: none;
	}

	form {
		gap: 12px;
		padding: 16px;
		border-radius: var(--lull-radius);
		background: var(--lull-surface);
	}

	fieldset {
		display: grid;
		gap: 8px;
		margin: 0;
		padding: 0;
		border: 0;
	}

	legend {
		padding: 0 0 6px;
	}

	.line {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}

	.line input {
		flex: 1 1 200px;
		width: auto;
		min-width: 0;
	}

	.towns {
		display: grid;
		gap: 8px;
	}

	.towns button {
		justify-self: start;
	}

	.filled {
		min-height: 44px;
		height: auto;
		background: var(--lull-elevated);
		overflow-wrap: anywhere;
	}

	.filled[aria-pressed='true'] {
		box-shadow: inset 0 0 0 1px var(--lull-silver);
	}
</style>
