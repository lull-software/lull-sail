<script lang="ts">
	import type { Config } from '../../../../../src/core/config.ts';
	import { PROVIDER_NAMES } from '../../../../../src/core/messages.ts';
	import { PROVIDERS, type ProviderId } from '../../../../../src/core/types.ts';
	import ModelChoice from '../ModelChoice.svelte';
	import { lull } from '../state.svelte.ts';
	import Choices from './Choices.svelte';
	import Section from './Section.svelte';

	let { config }: { config: Config } = $props();

	const PLANS: Record<ProviderId, string> = {
		claude: 'Your Claude plan, through Claude Code.',
		codex: 'Your ChatGPT plan, through Codex.',
		antigravity: 'Your Google AI plan, through Antigravity.'
	};
	const choices = PROVIDERS.map((id) => ({ id, name: PROVIDER_NAMES[id], about: PLANS[id] }));
</script>

<Section id="provider" title="Answers come from">
	<Choices
		labelledby="provider"
		{choices}
		chosen={config.provider}
		onpick={(provider) => lull.configure({ provider })}
	/>
	<p class="dim small">
		Sail starts the app you are signed in to. It never sees your password or a key.
	</p>
</Section>

<Section id="model" title="Model">
	<ModelChoice />
</Section>
