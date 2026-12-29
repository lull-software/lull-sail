<script lang="ts">
	import type { Field } from '../../../../../src/core/servers/pasted.ts';

	let {
		fields = $bindable(),
		named
	}: {
		fields: Field[];
		/** The keys that came with a name. The user names the others. */
		named: string[];
	} = $props();
</script>

{#each fields as field, i (i)}
	{#if !named.includes(field.key) && field.key !== 'Authorization'}
		<label class="text">
			<span>Name of the key</span>
			<input
				class="field"
				value={field.key}
				onchange={(e) => (field.key = e.currentTarget.value)}
				placeholder="API_KEY"
				spellcheck="false"
			/>
		</label>
	{/if}
	<label class="text">
		<span>{field.key === 'Authorization' || !field.key ? 'Key' : field.key}</span>
		<input
			class="field"
			type="password"
			bind:value={field.value}
			autocomplete="off"
			spellcheck="false"
		/>
	</label>
{/each}

<style>
	.text {
		display: grid;
		gap: 6px;
	}
</style>
