<script lang="ts">
	import { CATEGORIES } from '../../../../src/core/servers/categories.ts';
	import type { McpServer } from '../../../../src/core/servers/server.ts';
	import type { ServerCheck } from '../../../../src/core/servers/check.ts';
	import { lull } from './state.svelte.ts';
	import ServerEditor from './ServerEditor.svelte';

	const servers = $derived(Object.entries(lull.config?.config.tools.servers ?? {}));
	const on = $derived(JSON.stringify(servers.filter(([, s]) => s.enabled)));

	/** The tool being changed, or "" for a new one. */
	let open = $state<string | null>(null);

	// A sign-in runs out and a program moves, so each look at this page finds out what works.
	$effect(() => {
		if (on !== '[]') void lull.checkServers().catch(() => {});
	});

	const setEnabled = (name: string, server: McpServer, enabled: boolean) =>
		lull.configure({ tools: { servers: { [name]: { ...server, enabled } } } });

	function trouble(check: ServerCheck | undefined): string | null {
		if (check?.state === 'failed') return `Does not work now. ${check.reason}`;
		if (check?.state === 'signIn') return 'Wants you to sign in. Choose Change to do that.';
		if (check?.state === 'wantsKey') return 'Wants a key. Choose Change to fill it in.';
		return null;
	}
</script>

<section aria-labelledby="own-tools">
	<h2 id="own-tools">Your own tools</h2>
	<p class="dim small">
		Connect anything that has an MCP server, such as Notion, GitHub or Home Assistant.
	</p>
	{#each servers as [name, server] (name)}
		{#if open === name}
			<ServerEditor saved={{ name, server }} onclose={() => (open = null)} />
		{:else}
			{@const wrong = server.enabled ? trouble(lull.checks[name]) : null}
			<div class="server">
				<label class="check">
					<input
						type="checkbox"
						checked={server.enabled}
						onchange={(e) => setEnabled(name, server, e.currentTarget.checked)}
					/>
					<span class="words">
						{name}
						<span class="dim small block">
							{CATEGORIES[server.category].label}{server.about ? `, ${server.about}` : ''}
						</span>
						{#if wrong}
							<span class="wrong small block">{wrong}</span>
						{/if}
					</span>
				</label>
				<button
					class="ghost"
					type="button"
					aria-label={`Change ${name}`}
					onclick={() => (open = name)}>Change</button
				>
			</div>
		{/if}
	{/each}
	{#if open === ''}
		<ServerEditor onclose={() => (open = null)} />
	{:else}
		<div>
			<button class="voice" type="button" onclick={() => (open = '')}>Add a tool</button>
		</div>
	{/if}
</section>

<style>
	section {
		display: grid;
		gap: 14px;
	}

	h2 {
		font-size: 15px;
		font-weight: 400;
		color: var(--lull-soft);
	}

	.server {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: 12px;
	}

	.words {
		overflow-wrap: anywhere;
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
