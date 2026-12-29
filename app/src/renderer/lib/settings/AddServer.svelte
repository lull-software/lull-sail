<script lang="ts">
	import { onDestroy } from 'svelte';
	import { firstRules, type ServerCheck } from '../../../../../src/core/servers/check.ts';
	import {
		KEY_FIELD,
		KNOWN_SERVERS,
		type KnownServer
	} from '../../../../../src/core/servers/known.ts';
	import {
		readPasted,
		serverName,
		withFields,
		type Field
	} from '../../../../../src/core/servers/pasted.ts';
	import {
		ABOUT_MAX,
		launchOf,
		type McpServer,
		type ServerLaunch
	} from '../../../../../src/core/servers/server.ts';
	import type { FoundServer } from '../../../../../src/engine/other-apps.ts';
	import { lull, reason } from '../state.svelte.ts';
	import KeyFields from './KeyFields.svelte';

	let { onadded, onclose }: { onadded: (name: string) => void; onclose: () => void } = $props();

	const HOW: Record<KnownServer['asks'], string> = {
		signIn: 'Wants a sign-in',
		key: 'Wants a key',
		address: 'Wants its address',
		folder: 'Pick one'
	};

	let known = $state.raw<KnownServer | null>(null);
	let address = $state('');
	let folder = $state('');
	/** The tools of other apps, once the user asked for them, and the one picked. */
	let others = $state.raw<FoundServer[] | null>(null);
	let other = $state.raw<FoundServer | null>(null);
	let pasted = $state('');
	let pick = $state(0);
	const options = $derived(readPasted(pasted));
	const chosen = $derived(other ?? options[pick] ?? null);

	let name = $state('');
	let fields = $state<Field[]>([]);
	let step = $state<'fill' | 'check' | 'signIn'>('fill');
	let problem = $state<string | null>(null);
	let failed = $state(false);

	const taken = $derived(Object.keys(lull.config?.config.tools.servers ?? {}));
	const nameTaken = $derived(taken.includes(name));
	const base = $derived.by((): ServerLaunch | null => {
		if (!known) return chosen?.launch ?? null;
		const { launch } = known;
		if ('url' in launch) return { ...launch, url: address.trim() };
		return { ...launch, args: [...launch.args, folder] };
	});
	const launch = $derived(base && withFields(base, fields));
	const url = $derived(launch && 'url' in launch ? URL.parse(launch.url) : null);
	const keyMissing = $derived(
		known !== null &&
			fields.some((f) => !f.value.trim()) &&
			!(known.asks === 'address' && url?.protocol === 'https:')
	);
	const complete = $derived(
		launch !== null &&
			(!('url' in launch) || url !== null) &&
			name !== '' &&
			!nameTaken &&
			!keyMissing &&
			!(chosen && !known && chosen.blanks.length)
	);

	const freeName = (wanted: string) => {
		let free = wanted;
		for (let n = 2; taken.includes(free); n++) free = `${wanted}-${n}`;
		return free;
	};

	function read(option: number) {
		pick = option;
		problem = null;
		failed = false;
		name = chosen ? freeName(chosen.name) : '';
		fields = chosen?.fields ?? [];
	}

	async function choose(server: KnownServer) {
		if (server.asks === 'folder') {
			const picked = await lull.chooseFolder();
			if (!picked) return;
			folder = picked;
		}
		known = server;
		name = freeName(folder ? serverName(folder.split('/').at(-1) ?? '') : server.name);
		address = 'url' in server.launch ? server.launch.url : '';
		const wantsKey = server.asks === 'key' || server.asks === 'address';
		fields = wantsKey ? [{ ...KEY_FIELD }] : [];
		if (!wantsKey) void add();
	}

	const starts = (launch: ServerLaunch) =>
		'url' in launch ? launch.url : [launch.command, ...launch.args].join(' ');
	/** With its keys, because a second account is the same program with another key. */
	const same = (launch: ServerLaunch) => JSON.stringify(launch);
	const have = $derived(
		Object.values(lull.config?.config.tools.servers ?? {}).map((server) => same(launchOf(server)))
	);

	async function lookAround() {
		problem = null;
		try {
			others = await lull.otherServers();
		} catch (e) {
			problem = reason(e);
		}
	}

	function takeOver(server: FoundServer) {
		other = server;
		read(0);
		if (complete && fields.every((f) => f.value)) void add();
	}

	/** Goes up when the user stops, so what still runs does nothing more. */
	let run = 0;
	/** The sign-in to forget when the tool is not added after all. */
	let signedIn: string | null = null;

	function stop() {
		run++;
		if (signedIn) void lull.signOut(signedIn);
		signedIn = null;
		step = 'fill';
	}
	onDestroy(stop);

	function useKey() {
		stop();
		problem = null;
		failed = false;
		fields = [{ ...KEY_FIELD }];
	}

	/** Starts it, signs in when it wants that, and adds it with what a new tool may do. */
	async function add() {
		if (!launch || step !== 'fill') return;
		const mine = ++run;
		const adding = $state.snapshot(launch) as ServerLaunch;
		const about = folder ? `the files in ${folder}`.slice(0, ABOUT_MAX) : '';
		const server: McpServer = { ...adding, ...firstRules(name, [], known?.category), about };
		const check = async () => {
			step = 'check';
			return (await lull.checkServers({ [name]: server }))[name]!;
		};
		problem = null;
		failed = false;
		try {
			let found: ServerCheck = await check();
			if (mine !== run) return;
			if (found.state === 'signIn') {
				step = 'signIn';
				signedIn = name;
				await lull.signIn(name, server);
				if (mine !== run) return;
				found = await check();
				if (mine !== run) return;
			}
			if (found.state === 'ready') {
				const rules = firstRules(name, found.tools, known?.category);
				await lull.configure({
					tools: { servers: { [name]: { ...adding, ...rules, about } } }
				});
				if (!lull.error) {
					signedIn = null;
					return onadded(name);
				}
			} else if (found.state === 'wantsKey') {
				if (!fields.length) fields = [{ ...KEY_FIELD }];
				problem = 'It wants a key. The page of the tool says how to get one.';
			} else {
				failed = true;
				problem =
					found.state === 'failed' ? found.reason : 'The sign-in did not work. Try it again.';
			}
		} catch (e) {
			if (mine !== run) return;
			failed = true;
			problem = reason(e);
		}
		step = 'fill';
	}
</script>

<form
	class="editor"
	aria-label="Add a tool"
	onsubmit={(e) => {
		e.preventDefault();
		if (complete) void add();
	}}
>
	{#if known}
		<p class="title" tabindex="-1" {@attach (title) => title.focus()}>
			{folder || known.label}
		</p>
		{#if known.help}
			<p class="dim small">{known.help}</p>
		{/if}
		{#if known.asks === 'address'}
			<label class="text">
				<span>Address</span>
				<input class="field" bind:value={address} disabled={step !== 'fill'} spellcheck="false" />
			</label>
		{/if}
	{:else if other}
		<p class="title" tabindex="-1" {@attach (title) => title.focus()}>{other.name}</p>
		<p class="dim small command">{starts(other.launch)}</p>
	{:else}
		<div class="known" role="group" aria-label="Known tools">
			{#each KNOWN_SERVERS as server, i (server.label)}
				{@const added = server.asks !== 'folder' && taken.includes(server.name)}
				<button
					type="button"
					class="voice"
					disabled={added || step !== 'fill'}
					onclick={() => choose(server)}
					{@attach (button) => {
						if (i === 0) button.focus();
					}}
				>
					{server.label}
					<span class="dim small block">{added ? 'Added' : HOW[server.asks]}</span>
				</button>
			{/each}
		</div>
		<label class="text">
			<span>Or paste what the page of another tool says</span>
			<textarea
				class="field"
				bind:value={pasted}
				oninput={() => read(0)}
				disabled={step !== 'fill'}
				placeholder="https://mcp.example.com/mcp"
				rows="2"
				spellcheck="false"
				aria-describedby="paste-help"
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
				<div class="known" role="radiogroup" aria-labelledby="which">
					{#each options as option, i (i)}
						<button
							type="button"
							class="voice"
							role="radio"
							aria-checked={pick === i}
							disabled={step !== 'fill'}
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
					disabled={step !== 'fill'}
					maxlength="40"
					spellcheck="false"
				/>
				{#if nameTaken && step === 'fill'}
					<span class="wrong small">You already have a tool with this name.</span>
				{/if}
			</label>
		{/if}
		{#if !chosen}
			<div class="text">
				{#if others?.length}
					<span id="others">Tools in your other apps</span>
					<ul aria-labelledby="others">
						{#each others as server (server)}
							{@const added = have.includes(same(withFields(server.launch, server.fields)))}
							<li>
								<span>
									{server.name}
									<span class="dim small block">{server.from.join(', ')}</span>
									<span class="dim small block command">{starts(server.launch)}</span>
								</span>
								<button
									class="ghost"
									type="button"
									aria-label={`Add ${server.name} from ${server.from.join(', ')}`}
									disabled={added}
									onclick={() => takeOver(server)}>{added ? 'Added' : 'Add'}</button
								>
							</li>
						{/each}
					</ul>
				{:else if others}
					<p class="small" role="status">
						Found no tools in Claude Code, Claude, Gemini CLI or Antigravity.
					</p>
				{:else}
					<div>
						<button class="voice" type="button" onclick={lookAround}>Look in your other apps</button
						>
					</div>
					<span class="dim small">
						Reads the tools you set up in Claude Code, Claude, Gemini CLI and Antigravity on this
						computer, with their keys. They stay here until you add one.
					</span>
				{/if}
			</div>
		{/if}
	{/if}

	{#if launch && step === 'fill'}
		<KeyFields bind:fields named={(chosen?.fields ?? []).map((f) => f.key)} />
		{#if known?.keyPage}
			<div>
				<button class="voice" type="button" onclick={() => lull.openLink(known!.keyPage!)}
					>Make a key in your browser</button
				>
			</div>
		{/if}
		{#if !known && chosen?.blanks.length}
			<p class="wrong small" role="status">
				{other
					? `Sail does not know what ${chosen.blanks.join(' and ')} stands for. Paste it with your own instead.`
					: `First replace ${chosen.blanks.join(' and ')} in the text above with your own.`}
			</p>
		{/if}
	{/if}

	<div class="status small" aria-live="polite">
		{#if step === 'signIn'}
			<p>
				Sign in in your browser, and Sail adds it. Claude Code keeps the sign-in. Sail never sees
				it.
			</p>
		{:else if step === 'check'}
			<p>{url ? `Connecting to ${url.host}.` : 'Starting it. The first time can take a minute.'}</p>
		{:else if problem}
			<p class="wrong">{problem}</p>
		{:else if launch && 'command' in launch}
			<p class="dim">Sail starts this program on your computer. Only add one you trust.</p>
		{:else if url}
			<p class="dim">
				Sail connects to {url.host}. What you ask of this tool goes there.
				{#if !fields.length}If it wants a sign-in, your browser opens.{/if}
			</p>
		{/if}
	</div>

	<div class="buttons">
		{#if launch && step === 'fill'}
			<button class="primary" type="submit" disabled={!complete}
				>{failed ? 'Try again' : 'Add'}</button
			>
		{/if}
		{#if step === 'signIn' || (failed && url && !fields.length)}
			<button class="ghost" type="button" onclick={useKey}>Use a key</button>
		{/if}
		{#if failed && !url && !known}
			<button
				class="ghost"
				type="button"
				onclick={() => (fields = [...fields, { key: '', value: '', prefix: '' }])}>Add a key</button
			>
		{/if}
		<button class="ghost" type="button" onclick={onclose}>Cancel</button>
	</div>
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
		outline: none;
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

	.known {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
		gap: 4px;
	}

	.known .voice {
		text-align: left;
	}

	.voice {
		background: var(--lull-elevated);
	}

	.voice:hover:not(:disabled),
	.voice[aria-checked='true'] {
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

	ul {
		display: grid;
		gap: 4px;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	li {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
		padding: 8px 0 8px 12px;
		border-radius: var(--lull-radius);
		background: var(--lull-elevated);
	}

	.command {
		overflow-wrap: anywhere;
	}

	.buttons {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}
</style>
