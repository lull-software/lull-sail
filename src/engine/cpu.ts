export interface CpuMeter {
	/** CPU time since the start in seconds, and how much of one core the last minute took. */
	read(): { seconds: number; percent: number };
	stop(): void;
}

/**
 * CPU over the last minute, from a sample every 15 s. Loading the models at start would make an
 * average since start look busy for a long time.
 */
export function createCpuMeter(): CpuMeter {
	const sample = () => {
		const { user, system } = process.cpuUsage();
		return { at: performance.now(), cpu: (user + system) / 1000 };
	};
	const samples = [sample()];
	const timer = setInterval(() => {
		samples.push(sample());
		if (samples.length > 5) samples.shift();
	}, 15_000).unref();
	return {
		read() {
			const now = sample();
			const since = samples[0]!;
			const ms = now.at - since.at;
			return {
				seconds: now.cpu / 1000,
				percent: ms > 1000 ? Math.round((1000 * (now.cpu - since.cpu)) / ms) / 10 : 0
			};
		},
		stop: () => clearInterval(timer)
	};
}
