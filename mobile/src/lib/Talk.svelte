<script lang="ts">
	import { failureReason, PROVIDER_NAMES } from '../../../src/core/messages.ts';
	import { isWelcomeRequest } from '../../../src/core/prompts.ts';
	import { quietReply } from '../../../src/core/spoken.ts';
	import Answer from './Answer.svelte';
	import NewTimer from './NewTimer.svelte';
	import Running from './Running.svelte';
	import { sail } from './sail.svelte.ts';
	import Timers from './Timers.svelte';

	let below = $state<'hold' | 'type' | 'timer'>('hold');
	let text = $state('');
	let sending = $state(false);

	const away = $derived(sail.connection === 'away');
	const ready = $derived(sail.connection === 'connected');
	const denied = $derived(sail.microphone === 'denied');
	const turn = $derived(sail.turn);
	const asked = $derived(turn ? (turn.request ?? turn.heard) : '');
	const label = $derived(
		sail.button === 'held'
			? 'Let go to send'
			: sail.button === 'writing'
				? 'Writing it down'
				: 'Hold to talk'
	);

	async function send(event: Event) {
		event.preventDefault();
		if (sending || !text.trim()) return;
		// Closes the keyboard, which lies over the answer.
		(document.activeElement as HTMLElement | null)?.blur();
		sending = true;
		await sail.said(text.trim()).then(
			() => (text = ''),
			() => {}
		);
		sending = false;
	}

	/** Keeps the button held while the finger slides off it. */
	function down(event: PointerEvent) {
		(event.currentTarget as Element).setPointerCapture(event.pointerId);
		void sail.press();
	}
</script>

<div class="talk">
	<div class="said" aria-live="polite">
		{#if sail.timerList.length && sail.button === 'idle'}<Timers />{/if}
		{#if sail.button !== 'idle'}
			<h1>{sail.heard || (sail.button === 'held' ? 'Listening' : '')}</h1>
		{:else if sail.running && !sail.question}
			<Running running={sail.running} />
		{:else if away}
			<h1>Cannot reach {sail.pcName}</h1>
			<p class="soft">Is it on, and on the same Wi-Fi or Tailscale? Sail keeps trying.</p>
			<p class="soft">
				Timers{sail.commands.list.some((c) => c.here) ? ' and the commands of this phone' : ''} still
				work.
			</p>
			<div><button class="plain try" type="button" onclick={sail.connect}>Try now</button></div>
		{:else if sail.question}
			<p class="soft small">{PROVIDER_NAMES[sail.status!.provider]} wants to</p>
			<h1>{sail.question.title}</h1>
			{#if sail.question.detail}<p class="detail">{sail.question.detail}</p>{/if}
			{#if sail.question.choices}
				{#each sail.question.choices as choice, i (choice)}
					<button class="choice" type="button" onclick={() => sail.answer(true, i + 1)}
						>{choice}</button
					>
				{/each}
				<div>
					<button class="plain try" type="button" onclick={() => sail.answer(false)}
						>None of these</button
					>
				</div>
			{:else}
				<div class="answers">
					<button class="primary" type="button" onclick={() => sail.answer(true)}>Yes</button>
					<button class="plain" type="button" onclick={() => sail.answer(false)}>No</button>
				</div>
			{/if}
		{:else if turn}
			<p class="soft">{isWelcomeRequest(asked) ? 'Your welcome' : asked}</p>
			{#if turn.status === 'failed'}
				<h1>{failureReason(turn)}</h1>
			{:else if turn.status === 'cancelled'}
				<p class="dim">Cancelled</p>
			{:else if turn.reply}
				<Answer reply={quietReply(turn.reply) ?? turn.reply} />
			{:else if sail.busy}
				<p class="dim">Asking {PROVIDER_NAMES[turn.provider]}</p>
			{/if}
		{:else if ready}
			<h1>What can I do for you?</h1>
		{:else}
			<p class="dim">Connecting to {sail.pcName}</p>
		{/if}
	</div>

	<div class="bottom">
		{#if denied && below === 'hold' && !away}
			<p class="notice">Sail may not use the microphone.</p>
			<button class="primary" type="button" onclick={sail.openSettings}>Open settings</button>
		{:else}
			<p class="notice" role="status">{sail.notice}</p>
			{#if below === 'timer'}
				<NewTimer done={() => (below = 'hold')} />
			{:else if below === 'type'}
				<form onsubmit={send}>
					<input
						class="field"
						bind:value={text}
						placeholder="Ask Sail"
						aria-label="Ask Sail"
						maxlength="8000"
						enterkeyhint="send"
						autocomplete="off"
					/>
					<button class="primary" type="submit" disabled={sending || !text.trim()}>Send</button>
				</form>
			{:else}
				<button
					class="hold {sail.button}"
					type="button"
					aria-label={label}
					disabled={!sail.canTalk || sail.button === 'writing'}
					onpointerdown={down}
					onpointerup={sail.release}
					onpointercancel={sail.release}
					oncontextmenu={(e) => e.preventDefault()}
				>
					<!-- Lucide's mic icon (ISC License, Copyright (c) Lucide Icons and Contributors). -->
					<svg
						width="36"
						height="36"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="1.5"
						stroke-linecap="round"
						stroke-linejoin="round"
						aria-hidden="true"
					>
						<path d="M12 19v3" />
						<path d="M19 10v2a7 7 0 0 1-14 0v-2" />
						<rect x="9" y="2" width="6" height="13" rx="3" />
					</svg>
				</button>
				<p class="small dim" aria-hidden="true">{label}</p>
			{/if}
		{/if}
		<div class="row">
			{#if below === 'hold'}
				<button class="plain" type="button" onclick={() => (below = 'type')}>Type</button>
				<button class="plain" type="button" onclick={() => (below = 'timer')}>Timer</button>
			{:else}
				<button class="plain" type="button" onclick={() => (below = 'hold')}>Talk</button>
			{/if}
			{#if sail.speaking}
				<button class="plain" type="button" onclick={sail.hush}>Quiet</button>
			{:else if sail.busy && !away}
				<button class="plain" type="button" onclick={sail.cancel}>Stop</button>
			{/if}
		</div>
	</div>
</div>

<style>
	.talk {
		display: flex;
		flex-direction: column;
		height: 100%;
	}

	.said {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		display: grid;
		align-content: start;
		gap: 12px;
		padding: 28px 24px 16px;
	}

	.detail {
		white-space: pre-wrap;
	}

	.answers {
		display: flex;
		gap: 8px;
		margin-top: 12px;
	}

	.answers .primary {
		min-width: 128px;
	}

	.choice {
		min-height: 56px;
		padding: 10px 16px;
		border: 0;
		border-radius: var(--lull-radius);
		background: var(--lull-elevated);
		color: var(--lull-silver);
		text-align: left;
		overflow-wrap: anywhere;
	}

	.try {
		margin-left: -20px;
	}

	.bottom {
		display: grid;
		justify-items: center;
		gap: 12px;
		padding: 0 24px 8px;
	}

	.notice {
		min-height: 26px;
		color: var(--lull-silver);
		text-align: center;
	}

	.hold {
		display: grid;
		place-items: center;
		width: 128px;
		height: 128px;
		border: 0;
		border-radius: 50%;
		background: radial-gradient(circle at 50% 35%, var(--lull-quiet), var(--lull-elevated) 72%);
		color: var(--lull-silver);
		touch-action: none;
		user-select: none;
		-webkit-user-select: none;
		-webkit-touch-callout: none;
		transition:
			transform 200ms ease,
			box-shadow 200ms ease;
	}

	.hold:disabled {
		opacity: 0.4;
	}

	.hold.held {
		background: radial-gradient(circle at 50% 30%, #f2f3f5, var(--lull-mid) 60%, var(--lull-soft));
		color: var(--lull-bg);
		transform: scale(1.08);
		box-shadow: 0 0 64px rgba(230, 231, 234, 0.22);
	}

	form {
		display: flex;
		gap: 8px;
		width: 100%;
	}

	.row {
		display: flex;
		justify-content: center;
		min-height: 52px;
	}
</style>
