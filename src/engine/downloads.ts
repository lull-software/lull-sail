import { installModel, type ModelId } from './models.ts';

// Fetches the models the config wants while Sail already listens, one at a time.

export interface Downloads {
	/** The one under way, in bytes. */
	current(): { id: ModelId; done: number; total: number } | null;
	/** Fetches what is missing. A call during a run starts another run after it. */
	fetch(): void;
	/** Resolves once nothing half-downloaded is left behind. */
	stop(): Promise<void>;
}

export function createDownloads(opts: {
	missing(): ModelId[];
	/** What a model is, and what Sail does without it. */
	about(id: ModelId): [name: string, without: string];
	/** Takes a model that just came in into use. */
	installed(id: ModelId): Promise<void>;
	setProblem(id: ModelId, message: string | null): void;
	changed(): void;
	log(line: string): void;
}): Downloads {
	let current: { id: ModelId; done: number; total: number; stop: AbortController } | null = null;
	let running: Promise<void> | null = null;
	let again = false;
	let stopped = false;

	function fetch() {
		if (stopped) return;
		if (current && !opts.missing().includes(current.id)) current.stop.abort();
		if (running) {
			again = true;
			return;
		}
		running = fetchAll().finally(() => {
			running = null;
			opts.changed();
			if (again) {
				again = false;
				fetch();
			}
		});
	}

	async function fetchAll() {
		const tried = new Set<ModelId>();
		for (;;) {
			const id = opts.missing().find((m) => !tried.has(m));
			if (!id || stopped) return;
			tried.add(id);
			await fetchOne(id);
			opts.changed();
		}
	}

	async function fetchOne(id: ModelId) {
		const mine = { id, done: 0, total: 0, stop: new AbortController() };
		current = mine;
		opts.setProblem(id, null);
		const [name, without] = opts.about(id);
		opts.log(`Downloading the ${name}. Meanwhile Sail ${without}.`);
		opts.changed();
		const onProgress = (done: number, total: number) => {
			const step = Math.floor(done / 1e6) !== Math.floor(mine.done / 1e6);
			mine.done = done;
			mine.total = total;
			if (step) opts.changed();
		};
		const failed = (what: string, e: Error) => {
			const message = `The ${name} did not ${what} (${e.message}). Sail ${without} and tries again when it restarts.`;
			opts.log(message);
			opts.setProblem(id, message);
		};
		try {
			await installModel(id, onProgress, mine.stop.signal);
		} catch (e) {
			if (!mine.stop.signal.aborted) failed('download', e as Error);
			return;
		} finally {
			current = null;
		}
		await opts.installed(id).catch((e: Error) => failed('load', e));
	}

	return {
		current: () => current,
		fetch,
		async stop() {
			stopped = true;
			current?.stop.abort();
			await running;
		}
	};
}
