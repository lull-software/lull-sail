<script lang="ts">
	import { CATEGORIES } from '../../../../../src/core/servers/categories.ts';
	import type { McpServer } from '../../../../../src/core/servers/server.ts';
	import type { ServerCheck } from '../../../../../src/core/servers/check.ts';
	import { lull } from '../state.svelte.ts';
	import AddServer from './AddServer.svelte';
	import Check from './Check.svelte';
	import Section from './Section.svelte';
	import ServerEditor from './ServerEditor.svelte';

	const servers = $derived(Object.entries(lull.config?.config.tools.servers ?? {}));
	const removed = $derived(
		Object.keys(lull.removed).filter((name) => !lull.config?.config.tools.servers[name])
	);
	const on = $derived(JSON.stringify(servers.filter(([, s]) => s.enabled)));

	/** The tool being changed. */
	let open = $state<string | null>(null);
	let adding = $state(false);
	let added = $state<string | null>(null);

	// A sign-in runs out and a program moves, so each look at this page finds out what works.
	$effect(() => {
		if (on !== '[]') void lull.checkServers().catch(() => {});
	});

	/** The button that takes the place of the one just pressed, so the keyboard stays in the list. */
	let next = '';
	const focusNext = (id: string) => (button: HTMLButtonElement) => {
		if (next !== id) return;
		next = '';
		button.focus();
	};

	function remove(name: string, server: McpServer) {
		next = `undo ${name}`;
		added = null;
		void lull.removeServer(name, server);
	}

	function undo(name: string) {
		next = `change ${name}`;
		void lull.undoRemove(name);
	}

	const setEnabled = (name: string, server: McpServer, enabled: boolean) =>
		lull.configure({ tools: { servers: { [name]: { ...server, enabled } } } });

	function whatItDoes({ allow }: McpServer, check: ServerCheck | undefined): string {
		const changes = check?.state === 'ready' && check.tools.length > allow.length;
		if (!allow.length) return 'Added. It asks you each time. Choose Change to let it do more.';
		if (!changes) return 'Added. It looks things up without asking.';
		return 'Added. It looks things up without asking, and asks before it changes something.';
	}

	function trouble(check: ServerCheck | undefined): string | null {
		if (check?.state === 'failed') return `Does not work now. ${check.reason}`;
		if (check?.state === 'signIn') return 'Wants you to sign in. Choose Change to do that.';
		if (check?.state === 'wantsKey') return 'Wants a key. Choose Change to fill it in.';
		return null;
	}
</script>

<Section id="own-tools" title="Your own tools">
	<p class="dim small">
		Connect anything that has an MCP server, such as Notion, GitHub or Home Assistant.
	</p>
	{#each servers as [name, server] (name)}
		{#if open === name}
			<ServerEditor saved={{ name, server }} onclose={() => (open = null)} />
		{:else}
			{@const wrong = server.enabled ? trouble(lull.checks[name]) : null}
			<div class="server">
				<Check
					title={name}
					about={[CATEGORIES[server.category].label, server.about].filter(Boolean).join(', ')}
					checked={server.enabled}
					onchange={(on) => setEnabled(name, server, on)}
				>
					{#if wrong}
						<span class="wrong small block">{wrong}</span>
					{:else if added === name}
						<span class="small block" role="status">{whatItDoes(server, lull.checks[name])}</span>
					{/if}
				</Check>
				<div class="buttons">
					<button
						class="ghost"
						type="button"
						aria-label={`Change ${name}`}
						onclick={() => (open = name)}
						{@attach focusNext(`change ${name}`)}>Change</button
					>
					<button
						class="ghost"
						type="button"
						aria-label={`Remove ${name}`}
						onclick={() => remove(name, server)}>Remove</button
					>
				</div>
			</div>
		{/if}
	{/each}
	{#each removed as name (name)}
		<div class="removed">
			<span role="status">Removed {name}. You can undo this for five minutes.</span>
			<button
				class="ghost"
				type="button"
				aria-label={`Undo removing ${name}`}
				onclick={() => undo(name)}
				{@attach focusNext(`undo ${name}`)}>Undo</button
			>
		</div>
	{/each}
	{#if adding}
		<AddServer
			onadded={(name) => {
				adding = false;
				added = name;
			}}
			onclose={() => (adding = false)}
		/>
	{:else}
		<div>
			<button
				class="voice"
				type="button"
				onclick={() => {
					adding = true;
					added = null;
				}}>Add a tool</button
			>
		</div>
	{/if}
</Section>

<style>
	.server {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
	}

	/* No red: a problem is silver at weight 500. */
	.wrong {
		color: var(--lull-silver);
		font-weight: 500;
	}

	.buttons {
		display: flex;
		flex: none;
		margin-top: -6px;
	}

	.removed {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 4px 0 4px 16px;
		border-radius: var(--lull-radius);
		background: var(--lull-surface);
		overflow-wrap: anywhere;
	}

	/* Below the words, or a problem would run over many short lines. */
	@media (max-width: 640px) {
		.server {
			display: grid;
			gap: 0;
		}

		.buttons {
			margin: 0 0 0 14px;
		}
	}
</style>
