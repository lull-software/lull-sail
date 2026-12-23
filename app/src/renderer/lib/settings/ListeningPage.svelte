<script lang="ts">
	import {
		DEFAULT_CONFIG,
		hearsDutch,
		PARAKEET_THREADS,
		VOICE_MODEL,
		type Config,
		type SpeechConfig
	} from '../../../../../src/core/config.ts';
	import { lull } from '../state.svelte.ts';
	import Check from './Check.svelte';
	import Choices from './Choices.svelte';
	import Download from './Download.svelte';
	import Section from './Section.svelte';

	let { config }: { config: Config } = $props();

	let wake = $derived(config.wakeWords.join(', '));
	const sail = $derived(config.wakeWords.some((name) => name.trim().toLowerCase() === 'sail'));

	function saveWake() {
		const words = wake
			.split(',')
			.map((w) => w.trim())
			.filter(Boolean);
		if (words.length && words.join(',') !== config.wakeWords.join(',')) {
			void lull.configure({ wakeWords: words });
		}
	}

	const LANGUAGES: { id: 'en' | 'nl'; name: string; about: string }[] = [
		{
			id: 'en',
			name: 'English',
			about: 'Moonshine tiny. About 100 MB of memory.'
		},
		{
			id: 'nl',
			name: 'English and Dutch',
			about:
				'Parakeet, a 464 MB download. About 1 GB of memory and eleven times the processor time per sentence.'
		}
	];
	const MODEL: Record<'en' | 'nl', SpeechConfig> = {
		en: DEFAULT_CONFIG.listen,
		nl: { engine: 'parakeet-v3', threads: PARAKEET_THREADS }
	};

	const download = $derived(
		lull.status?.download?.model === VOICE_MODEL ? null : lull.status?.download
	);
	const downloadFailed = $derived(
		lull.status?.problems.some((p) => p.code === 'download') ?? false
	);
</script>

<Section id="listening" title="Listening">
	<label class="text">
		<span>Name to call it</span>
		<input
			class="field"
			bind:value={wake}
			onchange={saveWake}
			aria-describedby="wake-help"
			spellcheck="false"
		/>
		<span id="wake-help" class="dim small">
			Separate names with commas. A name can be more than one word, like "mister AI".{sail
				? ' "Sail" also counts when the speech model writes "sale".'
				: ''}
		</span>
	</label>
	<Check
		title="Talk to it without the name"
		about={'"What\'s the weather tomorrow?" is enough, in English, when nobody has spoken for a few seconds. In the middle of a conversation, say the name first.'}
		checked={config.withoutName}
		onchange={(withoutName) => lull.configure({ withoutName })}
	/>
	<Check
		title="Wake it with a greeting"
		about={'"Wake up, daddy\'s home" works at any time. When nobody has spoken for five minutes, "I\'m back" or "are you there?" is enough.'}
		checked={config.wakeUp}
		onchange={(wakeUp) => lull.configure({ wakeUp })}
	/>
	<Check
		title="Go on without the name after an answer"
		about={`For a few seconds, "and what about..." needs no "Hey ${lull.status?.name || 'Sail'}".`}
		checked={config.timing.followUpMs > 0}
		onchange={(on) =>
			lull.configure({ timing: { followUpMs: on ? DEFAULT_CONFIG.timing.followUpMs : 0 } })}
	/>
	<Check
		title="Start muted"
		checked={config.startMuted}
		onchange={(startMuted) => lull.configure({ startMuted })}
	/>
</Section>

<Section id="language" title="Language">
	<Choices
		labelledby="language"
		choices={LANGUAGES}
		chosen={hearsDutch(config.listen) ? 'nl' : 'en'}
		onpick={(id) => lull.configure({ listen: MODEL[id] })}
	/>
	{#if download}
		<Download
			what="the speech model for Dutch"
			meanwhile="Sail listens in English"
			done={download.done}
			total={download.total}
		/>
	{:else if downloadFailed}
		<p class="small" role="status">
			Sail could not set up the speech model for Dutch, so it listens in English. Choose English and
			Dutch again to try once more.
		</p>
	{:else}
		<p class="dim small">Sail answers in the language you speak.</p>
	{/if}
</Section>

<style>
	.text {
		display: grid;
		gap: 6px;
	}
</style>
