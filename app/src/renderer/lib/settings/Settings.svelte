<script lang="ts">
	import type { Component } from 'svelte';
	import { lull, type SettingsPage } from '../state.svelte.ts';
	import AnswersPage from './AnswersPage.svelte';
	import CommandsPage from './CommandsPage.svelte';
	import HistoryPage from './HistoryPage.svelte';
	import ListeningPage from './ListeningPage.svelte';
	import PhonePage from './PhonePage.svelte';
	import SoundPage from './SoundPage.svelte';
	import StatusPage from './StatusPage.svelte';
	import ToolsPage from './ToolsPage.svelte';
	import VoicePage from './VoicePage.svelte';
	import WelcomePage from './WelcomePage.svelte';

	// Each page gets the config. Status needs none, so the type of the props is open.
	const PAGES: Record<SettingsPage, { label: string; Page: Component<any> }> = {
		answers: { label: 'Answers', Page: AnswersPage },
		welcome: { label: 'Welcome', Page: WelcomePage },
		commands: { label: 'Commands', Page: CommandsPage },
		listening: { label: 'Listening', Page: ListeningPage },
		voice: { label: 'Voice', Page: VoicePage },
		sound: { label: 'Sound', Page: SoundPage },
		tools: { label: 'Tools', Page: ToolsPage },
		phone: { label: 'Phone', Page: PhonePage },
		history: { label: 'History', Page: HistoryPage },
		status: { label: 'Status', Page: StatusPage }
	};
	const ids = Object.keys(PAGES) as SettingsPage[];
	const { Page } = $derived(PAGES[lull.settingsPage]);

	function show(id: SettingsPage) {
		lull.settingsPage = id;
		window.scrollTo(0, 0);
	}
</script>

{#if lull.config}
	<div class="settings">
		<h1>Settings</h1>

		<nav aria-label="Settings">
			{#each ids as id (id)}
				<button
					class="ghost"
					type="button"
					aria-current={lull.settingsPage === id ? 'page' : undefined}
					onclick={() => show(id)}>{PAGES[id].label}</button
				>
			{/each}
		</nav>

		<div class="page">
			<Page config={lull.config.config} />
		</div>
	</div>
{/if}

<style>
	.settings {
		display: grid;
		grid-template-columns: 132px minmax(0, 1fr);
		gap: 20px 36px;
		align-items: start;
	}

	h1 {
		font-size: 32px;
		font-weight: 300;
		color: var(--lull-silver);
		grid-column: 1 / -1;
	}

	nav {
		position: sticky;
		/* Below the top bar. */
		top: 82px;
		display: grid;
		gap: 2px;
		margin-left: -16px;
	}

	nav .ghost {
		text-align: left;
	}

	nav .ghost[aria-current='page'] {
		background: var(--lull-hover);
		color: var(--lull-silver);
	}

	.page {
		display: grid;
		gap: 36px;
		padding-top: 7px;
	}

	@media (max-width: 640px) {
		.settings {
			grid-template-columns: minmax(0, 1fr);
		}

		nav {
			position: static;
			grid-template-columns: repeat(3, 1fr);
			margin-left: 0;
		}

		nav .ghost {
			padding: 0;
			font-size: 14px;
			text-align: center;
		}
	}
</style>
