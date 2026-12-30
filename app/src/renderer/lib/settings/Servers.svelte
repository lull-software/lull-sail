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
	const on = $derived(JSON.stringify(servers.filter(([, s]) => s.enabled)));

	/** The tool being changed. */
	let open = $state<string | null>(null);
	let adding = $state(false);
	let added = $state<string | null>(null);

	// A sign-in runs out and a program moves, so each look at this page finds out what works.
	$effect(() => {
		if (on !== '[]') void lull.checkServers().catch(() => {});
	});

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
				<button
					class="ghost"
					type="button"
					aria-label={`Change ${name}`}
					onclick={() => (open = name)}>Change</button
				>
			</div>
		{/if}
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

	.server .ghost {
		margin-top: -6px;
	}
</style>
