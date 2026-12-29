<script lang="ts">
	import { untrack } from 'svelte';
	import { needsName } from '../../../../../src/core/routines/phrase.ts';
	import {
		parseRoutines,
		ROUTINE_LIMITS as MAX,
		type Routine,
		type RoutineStep
	} from '../../../../../src/core/routines/routine.ts';
	import { lull } from '../state.svelte.ts';
	import StepFields from './StepFields.svelte';
	import { newStep, STEPS, STEP_KINDS } from './steps.ts';

	let {
		saved,
		name: startName,
		routine,
		onclose
	}: {
		/** The name of the command it changes, or null for a new one. */
		saved: string | null;
		name: string;
		routine: Routine;
		onclose: () => void;
	} = $props();

	// The editor opens for one command and closes after it, so it copies what it starts from once.
	const start = untrack(() => $state.snapshot(routine)) as Routine;
	let name = $state(untrack(() => startName));
	let phrases = $state(start.phrases.length ? start.phrases : ['']);
	// Each step keeps an id, so its fields move along with it.
	let nextId = 0;
	const withId = (step: RoutineStep) => ({ id: nextId++, step });
	let steps = $state(start.steps.map(withId));

	let problem = $state<string | null>(null);
	let removing = $state(false);
	const called = $derived(lull.status?.name || 'Sail');

	function move(from: number, to: number) {
		const [moved] = steps.splice(from, 1);
		steps.splice(to, 0, moved!);
	}

	/** The command as it will be saved, or what is still wrong with it. */
	function read(): { as: string; made: Routine } | string {
		const as = name.replace(/\s+/g, ' ').trim();
		if (!as) return 'Give it a name.';
		const others = { ...lull.config?.config.routines };
		if (saved !== null) delete others[saved];
		if (Object.keys(others).some((n) => n.toLowerCase() === as.toLowerCase()))
			return 'You already have a command with this name.';
		if (!steps.length) return 'Add at least one step.';
		const problems: string[] = [];
		const wanted = {
			enabled: start.enabled,
			phrases: $state.snapshot(phrases).filter((p) => p.trim()),
			steps: steps.map(({ step }) => $state.snapshot(step))
		};
		const made = parseRoutines({ ...others, [as]: wanted }, problems)[as];
		if (made) return { as, made };
		const what = (problems.at(-1) ?? '').replace(`routines.${as}: `, '');
		const at = /^step (\d+): /.exec(what);
		const wrong = at && steps[Number(at[1]) - 1];
		return wrong ? `Step ${at[1]}: ${STEPS[wrong.step.do].needs}.` : `${what}.`;
	}

	async function save() {
		const now = read();
		problem = typeof now === 'string' ? now : null;
		if (typeof now === 'string') return;
		const renamed = saved !== null && saved !== now.as ? { [saved]: null } : {};
		await lull.configure({ routines: { ...renamed, [now.as]: now.made } });
		if (!lull.error) onclose();
	}

	async function remove() {
		await lull.configure({ routines: { [saved!]: null } });
		if (!lull.error) onclose();
	}
</script>

<form
	class="editor"
	aria-label={saved === null ? 'Make a command' : `Change ${saved}`}
	novalidate
	oninput={() => (problem = null)}
	onsubmit={(e) => {
		e.preventDefault();
		void save();
	}}
>
	<label class="text">
		<span>Name</span>
		<input
			class="field"
			bind:value={name}
			maxlength={MAX.name}
			placeholder="Let's get to work"
			{@attach (field) => field.focus({ preventScroll: saved !== null })}
		/>
	</label>

	<div class="text" role="group" aria-labelledby="say">
		<span id="say">When you say</span>
		{#each phrases as phrase, i (i)}
			<div class="phrase">
				<input
					class="field"
					bind:value={phrases[i]}
					maxlength={MAX.phrase}
					placeholder="Wake up! Let's get to work"
					aria-label={`Sentence ${i + 1}`}
				/>
				{#if phrases.length > 1}
					<button
						class="ghost"
						type="button"
						aria-label={`Remove sentence ${i + 1}`}
						onclick={() => phrases.splice(i, 1)}>Remove</button
					>
				{/if}
			</div>
			{#if phrase.trim() && needsName(phrase)}
				<span class="dim small">
					This one is short, so say "Hey {called}" first. Four words or more work without it.
				</span>
			{/if}
		{/each}
		{#if phrases.length < MAX.phrases}
			<div>
				<button class="voice" type="button" onclick={() => phrases.push('')}
					>Add another sentence</button
				>
			</div>
			<span class="dim small">
				In English, Sail also starts it when you say it a little differently. Two or three sentences
				help it.
			</span>
		{/if}
	</div>

	<div class="text" role="group" aria-labelledby="does">
		<span id="does">Sail does this</span>
		{#if steps.length}
			<ol>
				{#each steps as { id, step }, i (id)}
					<li>
						<div class="head">
							<span class="kind">{i + 1}. {STEPS[step.do].label}</span>
							<div class="moves">
								<button
									class="ghost"
									type="button"
									aria-label={`Move step ${i + 1} up`}
									disabled={i === 0}
									onclick={() => move(i, i - 1)}>Up</button
								>
								<button
									class="ghost"
									type="button"
									aria-label={`Move step ${i + 1} down`}
									disabled={i === steps.length - 1}
									onclick={() => move(i, i + 1)}>Down</button
								>
								<button
									class="ghost"
									type="button"
									aria-label={`Remove step ${i + 1}`}
									onclick={() => steps.splice(i, 1)}>Remove</button
								>
							</div>
						</div>
						<StepFields bind:step={steps[i]!.step} />
					</li>
				{/each}
			</ol>
		{/if}
		{#if steps.length < MAX.steps}
			<span class="dim small" id="add">Add a step</span>
			<div class="row" role="group" aria-labelledby="add">
				{#each STEP_KINDS as kind (kind)}
					<button
						class="voice"
						type="button"
						onclick={() => {
							steps.push(withId(newStep(kind)));
							problem = null;
						}}>{STEPS[kind].label}</button
					>
				{/each}
			</div>
		{/if}
	</div>

	{#if problem}
		<p class="wrong small" role="alert">{problem}</p>
	{/if}

	{#if removing}
		<div class="confirm" role="group" aria-labelledby="remove-command">
			<p id="remove-command">Remove {saved}?</p>
			<div class="buttons">
				<button class="ghost" type="button" onclick={remove}>Remove</button>
				<button class="ghost" type="button" onclick={() => (removing = false)}>Keep it</button>
			</div>
		</div>
	{:else}
		<div class="buttons">
			<button class="primary" type="submit">Save</button>
			<button class="ghost" type="button" onclick={onclose}>Cancel</button>
			{#if saved !== null}
				<button class="ghost end" type="button" onclick={() => (removing = true)}>Remove</button>
			{/if}
		</div>
	{/if}
</form>

<style>
	.editor {
		display: grid;
		gap: 24px;
		padding: 18px;
		border-radius: var(--lull-radius);
		background: var(--lull-surface);
	}

	.text {
		display: grid;
		gap: 8px;
	}

	.phrase {
		display: flex;
		align-items: center;
		gap: 4px;
	}

	ol {
		display: grid;
		gap: 8px;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	li {
		display: grid;
		gap: 8px;
		padding: 6px 14px 14px;
		border-radius: var(--lull-radius);
		background: var(--lull-elevated);
	}

	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0 8px;
	}

	.kind {
		color: var(--lull-silver);
	}

	.moves {
		display: flex;
		margin-right: -10px;
	}

	.moves .ghost {
		padding: 0 10px;
		font-size: 14px;
	}

	.row {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}

	.editor .voice {
		background: var(--lull-elevated);
	}

	.editor .voice:hover {
		background: var(--lull-hover);
	}

	/* No red: a problem is silver at weight 500. */
	.wrong,
	.confirm {
		color: var(--lull-silver);
		font-weight: 500;
		overflow-wrap: anywhere;
	}

	.confirm {
		display: grid;
		gap: 10px;
	}

	.buttons {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
	}

	.end {
		margin-left: auto;
	}
</style>
