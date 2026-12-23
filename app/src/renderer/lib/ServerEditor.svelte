<script lang="ts">
	import { untrack } from 'svelte';
	import {
		CATEGORIES,
		CATEGORY_IDS,
		guessCategory,
		type CategoryId
	} from '../../../../src/core/categories.ts';
	import { ABOUT_MAX, type McpServer } from '../../../../src/core/config.ts';
	import {
		readPasted,
		serverName,
		toFields,
		withFields,
		type Field
	} from '../../../../src/core/pasted-server.ts';
	import type { ServerCheck, ServerTool } from '../../../../src/core/server-tools.ts';
	import { launchOf } from '../../../../src/core/tools.ts';
	import { lull, reason } from './state.svelte.ts';

	let {
		saved = null,
		onclose
	}: { saved?: { name: string; server: McpServer } | null; onclose: () => void } = $props();

	// The editor opens for one tool and closes after it, so it copies what is saved once.
	const start = untrack(() => $state.snapshot(saved)) as typeof saved;
	const taken = $derived(Object.keys(lull.config?.config.tools.servers ?? {}));

	let pasted = $state('');
	let pick = $state(0);
	const options = $derived(readPasted(pasted));
	const chosen = $derived(options[pick] ?? null);

	let name = $state(start?.name ?? '');
	let fields = $state<Field[]>(start ? toFields(start.server) : []);
	let category = $state<CategoryId>(start?.server.category ?? 'other');
	let about = $state(start?.server.about ?? '');
	let allow = $state<string[]>(start?.server.allow ?? []);
	let unasked = $state<string[]>(start?.server.unasked ?? []);

	const base = $derived(start ? launchOf(start.server) : (chosen?.launch ?? null));
	const launch = $derived(base && withFields(base, fields));
	const nameTaken = $derived(!start && taken.includes(name));

	let busy = $state<'check' | 'signIn' | null>(null);
	let problem = $state<string | null>(null);
	let removing = $state(false);
	/** The sign-in to forget when a new tool is not added after all. */
	let signedIn: string | null = null;

	// What was checked, so a change to the name, the address or a key asks for a new check.
	const key = $derived(JSON.stringify([name, launch]));
	let found = $state<{ key: string; check: ServerCheck } | null>(null);
	const check = $derived(found?.key === key ? found.check : null);
	const tools = $derived(check?.state === 'ready' ? check.tools : []);
	const ready = $derived(check?.state === 'ready');

	const freeName = (wanted: string) => {
		let free = wanted;
		for (let n = 2; taken.includes(free); n++) free = `${wanted}-${n}`;
		return free;
	};

	function read(option: number) {
		pick = option;
		problem = null;
		name = chosen ? freeName(chosen.name) : '';
		fields = chosen?.fields ?? [];
	}

	const server = (enabled: boolean): McpServer => ({
		...launch!,
		enabled,
		allow,
		unasked,
		category,
		about: about.trim()
	});

	function useKey() {
		problem = null;
		fields = [{ key: 'Authorization', value: '', prefix: 'Bearer ' }];
	}

	async function runCheck() {
		if (!launch) return;
		const mine = key;
		busy = 'check';
		problem = null;
		try {
			const result = (await lull.checkServers({ [name]: server(true) }))[name]!;
			if (mine !== key) return;
			found = { key: mine, check: result };
			if (result.state === 'wantsKey' && !fields.length) useKey();
			if (result.state === 'ready' && !start) {
				const names = result.tools.map((t) => t.name);
				category = guessCategory(name, names);
				allow = result.tools.filter((t) => t.reads).map((t) => t.name);
				unasked = [];
			}
		} catch (e) {
			problem = reason(e);
		} finally {
			busy = null;
		}
	}
	if (start) void runCheck();

	async function signIn() {
		busy = 'signIn';
		problem = null;
		signedIn = name;
		try {
			await lull.signIn(name, server(true));
		} catch (e) {
			problem = reason(e);
			busy = null;
			return;
		}
		await runCheck();
	}

	function cancel() {
		if (signedIn && (busy === 'signIn' || !start)) void lull.signOut(signedIn);
		onclose();
	}

	async function save() {
		await lull.configure({
			tools: { servers: { [name]: server(start?.server.enabled ?? true) } }
		});
		if (!lull.error) onclose();
	}

	async function remove() {
		await lull.configure({ tools: { servers: { [name]: null } } });
		if (!lull.error) onclose();
	}

	// ---- what it may do without asking ----

	const groups = $derived(
		[
			{ label: 'Look things up without asking', tools: tools.filter((t) => t.reads) },
			{ label: 'Change things without asking', tools: tools.filter((t) => !t.reads) }
		].filter((g) => g.tools.length)
	);
	const free = (tool: ServerTool) => allow.includes(tool.name) || unasked.includes(tool.name);

	function setFree(which: ServerTool[], on: boolean) {
		const names = which.map((t) => t.name);
		const others = (list: string[]) => list.filter((n) => !names.includes(n));
		const added = (reads: boolean) =>
			on ? which.filter((t) => t.reads === reads).map((t) => t.name) : [];
		allow = [...others(allow), ...added(true)];
		unasked = [...others(unasked), ...added(false)];
	}

	const changes = $derived(tools.some((t) => !t.reads && free(t)));
	const trusted = $derived('ownWords' in CATEGORIES[category]);
	const host = $derived(launch && 'url' in launch ? URL.parse(launch.url)?.host : null);
</script>

<form
	class="editor"
	aria-label={start ? `Change ${start.name}` : 'Add a tool'}
	onsubmit={(e) => {
		e.preventDefault();
		if (busy) return;
		if (ready || start) void save();
		else void runCheck();
	}}
>
	{#if start}
		<p class="title">{start.name}</p>
	{:else}
		<label class="text">
			<span>Paste what the page of the tool says</span>
			<textarea
				class="field"
				bind:value={pasted}
				oninput={() => read(0)}
				placeholder="https://mcp.example.com/mcp"
				rows="3"
				spellcheck="false"
				aria-describedby="paste-help"
				{@attach (field) => field.focus()}
			></textarea>
			<span id="paste-help" class="dim small">
				Its link, its command or its JSON. Look for "MCP server" or "Claude Code" on that page.
			</span>
		</label>
		{#if pasted.trim() && !chosen}
			<p class="wrong small" role="status">
				Sail cannot read this. Copy the whole piece, with every bracket.
			</p>
		{/if}
		{#if options.length > 1}
			<div class="text">
				<span id="which">Which one?</span>
				<div class="row" role="radiogroup" aria-labelledby="which">
					{#each options as option, i (i)}
						<button
							type="button"
							class="voice"
							role="radio"
							aria-checked={pick === i}
							onclick={() => read(i)}>{option.name}</button
						>
					{/each}
				</div>
			</div>
		{/if}
		{#if chosen}
			<label class="text">
				<span>Name</span>
				<input
					class="field"
					bind:value={name}
					onchange={() => (name = serverName(name))}
					maxlength="40"
					spellcheck="false"
				/>
				{#if nameTaken}
					<span class="wrong small">You already have a tool with this name.</span>
				{/if}
			</label>
		{/if}
	{/if}

	{#if launch}
		{#each fields as field, i (i)}
			<div class="text">
				{#if base && 'command' in base && !(field.key in base.env) && !chosen?.fields.some((f) => f.key === field.key)}
					<label class="text">
						<span>Name of the key</span>
						<input class="field" bind:value={field.key} placeholder="API_KEY" spellcheck="false" />
					</label>
				{/if}
				<label class="text">
					<span>{field.key === 'Authorization' || !field.key ? 'Key' : field.key}</span>
					<input
						class="field"
						type="password"
						bind:value={field.value}
						autocomplete="off"
						spellcheck="false"
					/>
				</label>
			</div>
		{/each}
		{#if chosen?.blanks.length}
			<p class="wrong small" role="status">
				First replace {chosen.blanks.join(' and ')} in the text above with your own.
			</p>
		{/if}
	{/if}

	<div class="status" aria-live="polite">
		{#if problem}
			<p class="wrong small">{problem}</p>
		{:else if busy === 'check'}
			<p class="small">
				{start ? 'Looking at what it can do.' : 'Starting it. The first time can take a minute.'}
			</p>
		{:else if busy === 'signIn'}
			<p class="small">Sign in in your browser. This page goes on when you are done.</p>
		{:else if check?.state === 'signIn'}
			<p class="small">
				It wants you to sign in. Your browser opens, and Claude Code keeps the sign-in. Sail never
				sees it.
			</p>
		{:else if check?.state === 'wantsKey'}
			<p class="wrong small">It wants a key. The page of the tool says how to get one.</p>
		{:else if check?.state === 'failed'}
			<p class="wrong small">{check.reason}</p>
		{:else if launch && !ready}
			<p class="dim small">
				{host
					? `Sail connects to ${host}. What you ask of this tool goes there.`
					: 'Sail starts this program on your computer. Only add one you trust.'}
			</p>
		{/if}
	</div>

	{#if ready || start}
		<div class="text">
			<span id="kind">What is it for?</span>
			<div class="row" role="radiogroup" aria-labelledby="kind">
				{#each CATEGORY_IDS as id (id)}
					<button
						type="button"
						class="voice"
						role="radio"
						aria-checked={category === id}
						onclick={() => (category = id)}>{CATEGORIES[id].label}</button
					>
				{/each}
			</div>
		</div>
		<label class="text">
			<span>In your own words</span>
			<input
				class="field"
				bind:value={about}
				maxlength={ABOUT_MAX}
				placeholder="My mail at work"
				aria-describedby="about-help"
			/>
			<span id="about-help" class="dim small">
				Claude reads this with every question, so it knows at once when to use the tool.
			</span>
		</label>
	{/if}

	{#if groups.length}
		<div class="free">
			{#each groups as group (group.label)}
				{@const all = group.tools.every(free)}
				<label class="check">
					<input
						type="checkbox"
						checked={all}
						indeterminate={!all && group.tools.some(free)}
						onchange={(e) => setFree(group.tools, e.currentTarget.checked)}
					/>
					<span>
						{group.label}
						<span class="dim small block names">{group.tools.map((t) => t.name).join(', ')}</span>
					</span>
				</label>
			{/each}
			{#if changes}
				<p class="dim small">
					{trusted
						? 'It still asks after Claude read a web page or an email in the same conversation.'
						: 'It still asks when you leave out the name, and after Claude read something other people wrote, such as a web page or an email.'}
				</p>
			{/if}
			{#if tools.length > 1}
				<details>
					<summary class="small">Choose for each one</summary>
					{#each tools as tool (tool.name)}
						<label class="check">
							<input
								type="checkbox"
								checked={free(tool)}
								onchange={(e) => setFree([tool], e.currentTarget.checked)}
							/>
							<span class="names">{tool.name}</span>
						</label>
					{/each}
				</details>
			{/if}
		</div>
	{/if}

	{#if removing}
		<div class="confirm" role="group" aria-labelledby="remove-question">
			<p id="remove-question">Remove {name}? Its key and your choices go with it.</p>
			<div class="buttons">
				<button class="ghost" type="button" onclick={remove}>Remove</button>
				<button class="ghost" type="button" onclick={() => (removing = false)}>Keep it</button>
			</div>
		</div>
	{:else}
		<div class="buttons">
			{#if check?.state === 'signIn' || busy === 'signIn'}
				<button class="primary" type="button" disabled={busy !== null} onclick={signIn}
					>Sign in</button
				>
				{#if busy === null}
					<button class="ghost" type="button" onclick={useKey}>Use a key</button>
				{/if}
			{/if}
			{#if start || ready}
				<button class="primary" type="submit" disabled={busy !== null || nameTaken}
					>{start ? 'Save' : 'Add'}</button
				>
			{:else if check?.state !== 'signIn' && busy !== 'signIn'}
				<button
					class="primary"
					type="submit"
					disabled={!launch || !name || nameTaken || !!chosen?.blanks.length || busy !== null}
					>{check ? 'Check it again' : 'Check it'}</button
				>
			{/if}
			{#if start && !ready && check?.state !== 'signIn'}
				<button class="ghost" type="button" disabled={busy !== null} onclick={runCheck}
					>Check it again</button
				>
			{/if}
			{#if check?.state === 'failed' && !host}
				<button
					class="ghost"
					type="button"
					onclick={() => (fields = [...fields, { key: '', value: '', prefix: '' }])}
					>Add a key</button
				>
			{/if}
			<button class="ghost" type="button" onclick={cancel}>Cancel</button>
			{#if start}
				<button class="ghost end" type="button" onclick={() => (removing = true)}>Remove</button>
			{/if}
		</div>
	{/if}
</form>

<style>
	.editor {
		display: grid;
		gap: 18px;
		padding: 18px;
		border-radius: var(--lull-radius);
		background: var(--lull-surface);
	}

	.title {
		color: var(--lull-silver);
		font-weight: 500;
		overflow-wrap: anywhere;
	}

	.text {
		display: grid;
		gap: 6px;
	}

	textarea {
		height: auto;
		max-height: 260px;
		padding: 10px 14px;
		resize: none;
		field-sizing: content;
		overflow-wrap: anywhere;
	}

	.row {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
		gap: 4px;
	}

	.editor .voice {
		background: var(--lull-elevated);
	}

	.editor .voice:hover:not(:disabled) {
		background: var(--lull-hover);
	}

	.editor .voice[aria-checked='true'] {
		background: var(--lull-hover);
	}

	/* No red: a problem is silver at weight 500. */
	.wrong {
		color: var(--lull-silver);
		font-weight: 500;
		overflow-wrap: anywhere;
	}

	.status:empty {
		display: none;
	}

	.free {
		display: grid;
		gap: 12px;
	}

	.names {
		overflow-wrap: anywhere;
	}

	details {
		display: grid;
		gap: 4px;
	}

	summary {
		padding: 6px 0;
		color: var(--lull-soft);
		cursor: pointer;
	}

	.confirm {
		display: grid;
		gap: 10px;
		color: var(--lull-silver);
		font-weight: 500;
	}

	.buttons {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}

	.end {
		margin-left: auto;
	}
</style>
