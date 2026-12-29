import { parseArgs } from 'node:util';
import type { Status } from '../core/protocol.ts';
import { startDaemon, type Daemon } from '../engine/daemon.ts';
import { paths } from '../engine/paths.ts';
import { fakeProvider } from '../engine/providers/fake.ts';
import { serve } from '../engine/server.ts';
import { fail, out } from './shell.ts';

const log = (line: string) => process.stderr.write(`${line}\n`);

export async function daemonCommand(args: string[]) {
	const { values } = parseArgs({
		args,
		options: {
			'audio-file': { type: 'string' },
			realtime: { type: 'boolean', default: false },
			'fake-provider': { type: 'boolean', default: false },
			'speak-to': { type: 'string' },
			'exit-when-done': { type: 'boolean', default: false },
			'no-socket': { type: 'boolean', default: false }
		}
	});
	const file = values['audio-file'];
	let daemon: Daemon;
	try {
		daemon = await startDaemon({
			input: file ? { kind: 'file', file, realtime: values.realtime } : { kind: 'mic' },
			provider: values['fake-provider'] ? fakeProvider() : undefined,
			speakTo: values['speak-to'],
			log
		});
	} catch (e) {
		return fail((e as Error).message);
	}
	let server: { close(): void } | null = null;
	if (!values['no-socket']) {
		try {
			server = await serve(daemon, paths.socket, log);
		} catch (e) {
			await daemon.stop();
			return fail((e as Error).message);
		}
	}
	logStart(daemon.status());
	if (process.env.LULL_SAIL_TRACE) trace(daemon);

	let stopping = false;
	const stop = async (code: number) => {
		if (stopping) return;
		stopping = true;
		server?.close();
		await daemon.stop();
		process.exit(code);
	};
	process.on('SIGINT', () => void stop(0));
	process.on('SIGTERM', () => void stop(0));

	if (!file) return;
	try {
		await daemon.finished;
	} catch (e) {
		log(`audio file: ${(e as Error).message}`);
		return stop(1);
	}
	showReplay(daemon);
	if (values['exit-when-done']) return stop(0);
}

function logStart({ version, muted, engines, provider, problems }: Status) {
	log(`Lull Sail ${version} is ${muted ? 'muted' : 'listening'}.`);
	log(`  speech: ${engines.listen}${engines.request ? `, requests: ${engines.request}` : ''}`);
	log(`  gate: ${engines.gate ?? 'wake word and idea phrases only'}, provider: ${provider}`);
	log(`  voice: ${engines.voice ?? 'answers are not read aloud'}`);
	for (const p of problems) log(`  problem: ${p.message}`);
}

function trace(daemon: Daemon) {
	daemon.subscribe((e) => {
		if (e.event === 'turn') return log(`turn ${JSON.stringify(e.data)}`);
		const { phase, muted, speaking, routine } = e.data;
		const at = routine
			? ` ${routine.label} ${routine.set?.at ?? ''}${routine.paused ? ' paused' : ''}`
			: '';
		log(`status ${phase}${muted ? ' muted' : ''}${speaking ? ' speaking' : ''}${at}`);
	});
}

/** What came of an audio file: the counts, then each turn. */
function showReplay(daemon: Daemon) {
	const { audioSeconds, vadSeconds, utterances, gated, modelCalls, turns, cpuSeconds } =
		daemon.status().stats;
	log(
		JSON.stringify({
			audioSeconds,
			vadSeconds,
			utterances,
			gated,
			modelCalls,
			turns,
			cpuSeconds
		})
	);
	if (turns) for (const t of daemon.history(turns).slice(-turns)) out(JSON.stringify(t));
}
