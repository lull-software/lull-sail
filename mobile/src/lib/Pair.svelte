<script lang="ts">
	import {
		parseAddress,
		parseCode,
		type Invite,
		type PairingCode
	} from '../../../src/core/phones.ts';
	import { codeOf } from './native.ts';
	import { sail } from './sail.svelte.ts';
	import { scan } from './scan.ts';

	const PROBLEMS: Record<string, string> = {
		unreachable:
			'Cannot reach the PC. Are both on the same Wi-Fi or Tailscale, and is its firewall open?',
		wrong_pc: 'That address belongs to another computer, or the code is wrong.',
		wrong_code: 'That code is wrong.',
		no_pairing: 'That code is no longer valid. Make a new one on the PC.'
	};

	let step = $state<'start' | 'scan' | 'type' | 'pairing'>('start');
	let problem = $state('');
	let address = $state('');
	let code = $state('');

	async function pair(at: PairingCode & Pick<Invite, 'hosts' | 'port'>, back: 'start' | 'type') {
		step = 'pairing';
		problem = '';
		try {
			await sail.pair(at);
		} catch (e) {
			problem = PROBLEMS[codeOf(e)] ?? (e as Error).message;
			step = back;
		}
	}

	function typed(event: Event) {
		event.preventDefault();
		const where = parseAddress(address);
		const what = parseCode(code);
		if (!where) problem = 'The address looks like 192.168.1.20.';
		else if (!what) problem = 'The code has seven groups of four.';
		else void pair({ ...what, hosts: [where.host], port: where.port }, 'type');
	}

	function show(next: typeof step) {
		problem = '';
		step = next;
	}

	function camera(video: HTMLVideoElement) {
		let gone = false;
		let stop: (() => void) | undefined;
		scan(video, (invite) => pair(invite, 'start')).then(
			(end) => (gone ? end() : (stop = end)),
			() => {
				step = 'type';
				problem = 'The camera is not available. Type the code instead.';
			}
		);
		return () => {
			gone = true;
			stop?.();
		};
	}
</script>

<div class="screen pair">
	{#if step === 'scan'}
		<!-- svelte-ignore a11y_media_has_caption -->
		<video {@attach camera} playsinline muted></video>
		<p>Point it at the code on your PC.</p>
		<div class="buttons">
			<button class="plain" type="button" onclick={() => show('type')}>Type it</button>
			<button class="plain" type="button" onclick={() => show('start')}>Back</button>
		</div>
	{:else if step === 'type'}
		<h1>Type the code</h1>
		<p class="problem" role="status">{problem}</p>
		<form onsubmit={typed}>
			<label>
				<span class="small soft">Address</span>
				<input
					class="field"
					bind:value={address}
					placeholder="192.168.1.20"
					autocapitalize="off"
					autocomplete="off"
					spellcheck="false"
					inputmode="url"
				/>
			</label>
			<label>
				<span class="small soft">Code</span>
				<input
					class="field code"
					bind:value={code}
					placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
					autocapitalize="characters"
					autocomplete="off"
					spellcheck="false"
				/>
			</label>
			<div class="buttons">
				<button class="primary" type="submit">Pair</button>
				<button class="plain" type="button" onclick={() => show('start')}>Back</button>
			</div>
		</form>
	{:else if step === 'pairing'}
		<h1>Pairing</h1>
		<p class="soft">Looking for your PC.</p>
	{:else}
		<svg width="58" height="48" viewBox="80.5398 118.364 438.8762 363.636" aria-hidden="true">
			<path
				d="M122.443 118.364V482H80.5398V118.364H122.443ZM177.885 482L278.738 209.273H321.351L422.203 482H376.749L301.465 264.67H298.624L223.34 482H177.885ZM519.416 118.364V482H477.512V118.364H519.416Z"
				fill="currentColor"
			/>
		</svg>
		<h1>{sail.connection === 'removed' ? 'Your PC removed this phone' : 'Pair with your PC'}</h1>
		<p class="soft">
			On your PC, open Lull Sail, Settings, Phone. Or run <code>lull-sail phone</code>.
		</p>
		{#if problem}<p class="problem" role="status">{problem}</p>{/if}
		<div class="buttons">
			<button class="primary" type="button" onclick={() => show('scan')}>Scan the code</button>
			<button class="plain" type="button" onclick={() => show('type')}>Type it</button>
		</div>
	{/if}
</div>

<style>
	.pair {
		display: grid;
		align-content: start;
		gap: 16px;
		padding-top: 48px;
	}

	svg {
		color: var(--lull-silver);
		margin-bottom: 16px;
	}

	code {
		font-family: var(--lull-font-mono);
		color: var(--lull-silver);
		white-space: nowrap;
	}

	.problem {
		color: var(--lull-silver);
	}

	.buttons {
		display: flex;
		gap: 8px;
		margin-top: 12px;
	}

	form,
	label {
		display: grid;
		gap: 6px;
	}

	form {
		gap: 16px;
	}

	.code {
		font-family: var(--lull-font-mono);
		font-size: 14px;
		letter-spacing: -0.02em;
		padding: 0 12px;
		text-transform: uppercase;
	}

	video {
		width: 100%;
		aspect-ratio: 1;
		object-fit: cover;
		border-radius: var(--lull-radius);
		background: var(--lull-surface);
	}
</style>
