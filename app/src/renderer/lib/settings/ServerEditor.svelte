<script lang="ts">
	import { untrack } from 'svelte';
	import {
		CATEGORIES,
		CATEGORY_IDS,
		type CategoryId
	} from '../../../../../src/core/servers/categories.ts';
	import { ABOUT_MAX, launchOf, type McpServer } from '../../../../../src/core/servers/server.ts';
	import { KEY_FIELD } from '../../../../../src/core/servers/known.ts';
	import { toFields, withFields, type Field } from '../../../../../src/core/servers/pasted.ts';
	import type { ServerCheck } from '../../../../../src/core/servers/check.ts';
	import { lull, reason } from '../state.svelte.ts';
	import FreeTools from './FreeTools.svelte';
	import KeyFields from './KeyFields.svelte';

	let { saved, onclose }: { saved: { name: string; server: McpServer }; onclose: () => void } =
		$props();

	// The editor opens for one tool and closes after it, so it copies what is saved once.
	const start = untrack(() => $state.snapshot(saved)) as typeof saved;
	const { name } = start;

	let fields = $state<Field[]>(toFields(start.server));
	let category = $state<CategoryId>(start.server.category);
	let about = $state(start.server.about);
	let allow = $state<string[]>(start.server.allow);
	let unasked = $state<string[]>(start.server.unasked);

	const base = launchOf(start.server);
	const launch = $derived(withFields(base, fields));

	let busy = $state<'check' | 'signIn' | null>(null);
	let problem = $state<string | null>(null);
	let removing = $state(false);

	// What was checked, so a change to a key asks for a new check.
	const key = $derived(JSON.stringify(launch));
	let found = $state<{ key: string; check: ServerCheck } | null>(null);
	const check = $derived(found?.key === key ? found.check : null);
	const tools = $derived(check?.state === 'ready' ? check.tools : []);
	const ready = $derived(check?.state === 'ready');

	const server = (enabled: boolean): McpServer => ({
		...launch,
		enabled,
		allow,
		unasked,
		category,
		about: about.trim()
	});

	function useKey() {
		problem = null;
		fields = [{ ...KEY_FIELD }];
	}

	async function runCheck() {
		const mine = key;
		busy = 'check';
		problem = null;
		try {
			const result = (await lull.checkServers({ [name]: server(true) }))[name]!;
			if (mine !== key) return;
			found = { key: mine, check: result };
			if (result.state === 'wantsKey' && !fields.length) useKey();
		} catch (e) {
			problem = reason(e);
		} finally {
			busy = null;
		}
	}
	void runCheck();

	async function signIn() {
		busy = 'signIn';
		problem = null;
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
		if (busy === 'signIn') void lull.signOut(name);
		onclose();
	}

	async function save() {
		await lull.configure({
			tools: { servers: { [name]: server(start.server.enabled) } }
		});
		if (!lull.error) onclose();
	}

	async function remove() {
		await lull.configure({ tools: { servers: { [name]: null } } });
		if (!lull.error) onclose();
	}

	const host = $derived('url' in launch ? URL.parse(launch.url)?.host : null);
</script>

<form
	class="editor"
	aria-label={`Change ${name}`}
	onsubmit={(e) => {
		e.preventDefault();
		if (!busy) void save();
	}}
>
	<p class="title">{name}</p>
	<KeyFields bind:fields named={toFields(start.server).map((f) => f.key)} />

	<div class="status" aria-live="polite">
		{#if problem}
			<p class="wrong small">{problem}</p>
		{:else if busy === 'check'}
			<p class="small">Looking at what it can do.</p>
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
		{/if}
	</div>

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

	{#if tools.length}
		<FreeTools {tools} {category} bind:allow bind:unasked />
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
			<button class="primary" type="submit" disabled={busy !== null}>Save</button>
			{#if !ready && check?.state !== 'signIn'}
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
			<button class="ghost end" type="button" onclick={() => (removing = true)}>Remove</button>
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
