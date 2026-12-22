export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
/** How long a model thinks before it answers. */
export type Effort = (typeof EFFORTS)[number];

export interface ProviderModel {
	/** What the provider's CLI takes after --model. */
	id: string;
	name: string;
	/** One short line on what it is for. May be empty. */
	about: string;
	/** Empty when the model has no levels to choose from. */
	efforts: Effort[];
}

/** Claude Code has no command that lists models. Each alias means the newest model of its kind. */
export const CLAUDE_MODELS: ProviderModel[] = [
	{ id: 'haiku', name: 'Haiku', about: 'For quick answers', efforts: [...EFFORTS] },
	{ id: 'sonnet', name: 'Sonnet', about: 'For most questions', efforts: [...EFFORTS] },
	{ id: 'opus', name: 'Opus', about: 'For hard questions', efforts: [...EFFORTS] },
	{ id: 'fable', name: 'Fable', about: 'The most capable', efforts: [...EFFORTS] }
];

/** Reads `codex debug models`: one line of JSON, after what a version manager may print. */
export function codexModels(out: string): ProviderModel[] {
	const line = out.split('\n').find((l) => l.startsWith('{'));
	if (!line) return [];
	const { models } = JSON.parse(line) as {
		models: {
			slug: string;
			display_name: string;
			description?: string;
			visibility: string;
			supported_reasoning_levels: { effort: string }[];
		}[];
	};
	return models
		.filter((m) => m.visibility === 'list')
		.map((m) => ({
			id: m.slug,
			name: m.display_name,
			about: (m.description ?? '').replace(/\.$/, ''),
			efforts: EFFORTS.filter((e) => m.supported_reasoning_levels.some((l) => l.effort === e))
		}));
}

/** Reads `agy models`: "gemini-4-neon-low<tab>Gemini Neon (Low)", one line for each level. */
export function antigravityModels(out: string): ProviderModel[] {
	const models = new Map<string, ProviderModel>();
	for (const line of out.split('\n')) {
		const [slug, title] = line.split('\t');
		if (!slug || !title) continue;
		const effort = EFFORTS.find((e) => slug.endsWith(`-${e}`));
		const id = effort ? slug.slice(0, -effort.length - 1) : slug;
		const name = effort ? title.replace(/ \([^)]*\)$/, '') : title;
		const model = models.get(id) ?? { id, name, about: '', efforts: [] };
		if (effort) model.efforts = EFFORTS.filter((e) => e === effort || model.efforts.includes(e));
		models.set(id, model);
	}
	return [...models.values()];
}

/** The levels a model takes. For the provider's own default (null), those every model takes. */
export function effortsOf(models: ProviderModel[], id: string | null): Effort[] {
	const model = models.find((m) => m.id === id);
	if (model) return model.efforts;
	const known = models.filter((m) => m.efforts.length);
	return known.length ? EFFORTS.filter((e) => known.every((m) => m.efforts.includes(e))) : [];
}
