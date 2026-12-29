<script lang="ts">
	import { encode } from 'uqr';
	import type { Config } from '../../../../../src/core/config.ts';
	import type { PairingInvite, Phone } from '../../../../../src/core/protocol.ts';
	import { lull } from '../state.svelte.ts';
	import Check from './Check.svelte';
	import Section from './Section.svelte';

	let { config }: { config: Config } = $props();

	let invite = $state.raw<PairingInvite | null>(null);
	let expired = $state(false);
	let removing = $state<string | null>(null);

	const count = $derived(lull.status?.phones);
	const problem = $derived(lull.status?.problems.find((p) => p.code === 'phones') ?? null);
	const qr = $derived(invite && drawn(invite.qr));

	/** Dark modules as one path. The white border is part of the code. */
	function drawn(text: string) {
		const { data, size } = encode(text, { border: 3 });
		const path = data
			.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : '')))
			.join('');
		return { path, size };
	}

	$effect(() => {
		void [count?.paired, count?.connected];
		void lull.listPhones();
	});

	let known = 0;
	$effect(() => {
		const paired = lull.phones.length;
		if (paired > known) invite = null;
		known = paired;
	});

	$effect(() => {
		if (!invite) return;
		const timer = setTimeout(() => {
			invite = null;
			expired = true;
		}, invite.expiresAt - Date.now());
		return () => clearTimeout(timer);
	});

	async function turn(enabled: boolean) {
		invite = null;
		await lull.configure({ phone: { enabled } });
		await lull.listPhones();
	}

	async function pair() {
		expired = false;
		invite = await lull.pairPhone();
	}

	async function remove({ id }: Phone) {
		removing = null;
		await lull.removePhone(id);
	}
</script>

<Section id="phone" title="Phone">
	<Check
		title="Let your phone reach Sail"
		about="Over your own Wi-Fi or Tailscale, encrypted, and only phones you pair here."
		checked={config.phone.enabled}
		onchange={turn}
	/>
	{#if problem}
		<p class="warning" role="status">{problem.message}</p>
	{:else if config.phone.enabled}
		{#if invite && qr}
			<div class="pairing">
				<svg viewBox="0 0 {qr.size} {qr.size}" role="img" aria-label="Pairing code">
					<rect width={qr.size} height={qr.size} fill="#fff" />
					<path d={qr.path} fill="#000" />
				</svg>
				<div class="by-hand">
					<p>Scan this with Lull Sail on your phone.</p>
					<dl class="small">
						<dt class="dim">Or type the address</dt>
						{#each invite.hosts as host (host)}
							<dd>{host}:{invite.port}</dd>
						{/each}
						<dt class="dim">and the code</dt>
						<dd class="code">{invite.code}</dd>
					</dl>
					<div>
						<button class="ghost cancel" type="button" onclick={() => (invite = null)}
							>Cancel</button
						>
					</div>
				</div>
			</div>
			{#if invite.firewall}
				<p class="small">
					Your firewall may keep the phone out. Run this once in a terminal:
					<code>{invite.firewall}</code>
				</p>
			{/if}
		{:else}
			{#if expired}<p class="small" role="status">That code is no longer valid.</p>{/if}
			<div><button class="primary" type="button" onclick={pair}>Pair a phone</button></div>
		{/if}
	{/if}
</Section>

{#if lull.phones.length}
	<Section id="phones" title="Paired phones">
		<ul>
			{#each lull.phones as phone (phone.id)}
				<li>
					{#if removing === phone.id}
						<span>Remove {phone.name}?</span>
						<button class="ghost" type="button" onclick={() => remove(phone)}>Remove</button>
						<button class="ghost" type="button" onclick={() => (removing = null)}>Keep it</button>
					{:else}
						<span>
							{phone.name}
							<span class="dim small block">
								{phone.connected
									? 'Connected'
									: `Paired ${new Date(phone.addedAt).toLocaleDateString()}`}
							</span>
						</span>
						<button
							class="ghost"
							type="button"
							aria-label={`Remove ${phone.name}`}
							onclick={() => (removing = phone.id)}>Remove</button
						>
					{/if}
				</li>
			{/each}
		</ul>
	</Section>
{/if}

<style>
	.warning {
		color: var(--lull-silver);
		font-weight: 500;
	}

	.pairing {
		display: flex;
		flex-wrap: wrap;
		gap: 24px;
	}

	svg {
		width: 220px;
		height: 220px;
		border-radius: var(--lull-radius);
		shape-rendering: crispEdges;
	}

	.by-hand {
		flex: 1 1 220px;
		display: grid;
		align-content: start;
		gap: 12px;
	}

	dl,
	dd {
		margin: 0;
	}

	dt:not(:first-child) {
		margin-top: 8px;
	}

	dd,
	code {
		font-family: var(--lull-font-mono);
		color: var(--lull-silver);
	}

	code {
		display: block;
		user-select: all;
	}

	.cancel {
		margin-left: -16px;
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
		align-items: center;
		gap: 4px;
		min-height: 48px;
	}

	li > span {
		flex: 1;
		overflow-wrap: anywhere;
	}
</style>
