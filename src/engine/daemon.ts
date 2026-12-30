import crypto from 'node:crypto';
import fs from 'node:fs';
import {
	DEFAULT_CONFIG,
	hearsDutch,
	INTENT_MODEL,
	INTENT_MODELS,
	machineSettings,
	usesIntent,
	VOICE_MODEL,
	type Config,
	type SpeechConfig
} from '../core/config.ts';
import type { McpServer, WebServer } from '../core/servers/server.ts';
import { requestIn } from '../core/intent.ts';
import { spokenTo, withoutTheName } from '../core/orders/command.ts';
import { shortOrder } from '../core/orders/heard.ts';
import { quickCommand } from '../core/orders/rules.ts';
import {
	initialState,
	recentSpeech,
	workingOn,
	type Effect,
	type Event,
	type RecentSpeech,
	type Steering
} from '../core/machine/state.ts';
import { startEffects, step } from '../core/machine/machine.ts';
import { rings } from '../core/machine/timers.ts';
import { displayName, findLaterWake, spokenNames } from '../core/wake-name.ts';
import {
	afterQuick,
	withFound,
	instructionsFor,
	maybeNotForSail,
	outputsNote,
	welcomeRequest
} from '../core/prompts.ts';
import { isWorkout, stepLabel } from '../core/routines/beats.ts';
import { meantPhrase } from '../core/routines/phrase.ts';
import { shown } from '../core/machine/shown.ts';
import { timerHeard } from '../core/timers/heard.ts';
import { timerOrder } from '../core/timers/order.ts';
import { timerPlan } from '../core/timers/plan.ts';
import { MAX_TIMERS, type TimerSteering } from '../core/timers/timers.ts';
import type { ProviderModel } from '../core/provider-models.ts';
import type { ServerCheck } from '../core/servers/check.ts';
import { VOICE_SAMPLE } from '../core/spoken.ts';
import {
	PROTOCOL_VERSION,
	type ConfigInfo,
	type Methods,
	type ModelFile,
	type PhoneCommands,
	type Problem,
	type ServerEvent,
	type Speaker,
	type Speaking,
	type Stats,
	type Status,
	type T3Thread
} from '../core/protocol.ts';
import { ROUTES, type Echo, type RouteId, type Turn, type TurnRecord } from '../core/types.ts';
import { concat, FRAME, SAMPLE_RATE } from './audio.ts';
import { audioClock, wallClock, type Clock } from './clock.ts';
import { readConfig, writeConfig } from './config-file.ts';
import { createCpuMeter } from './cpu.ts';
import { createDownloads } from './downloads.ts';
import { createFeedback } from './feedback.ts';
import { createGateModel, type GateModel } from './gate-model.ts';
import { createHearing } from './hearing.ts';
import { createHistory } from './history.ts';
import { createInput, removesEcho, type AudioInput } from './input.ts';
import type { IntentModel } from './intent.ts';
import { loadIntentModel } from './intent-files.ts';
import { isInstalled, modelFile, type ModelId } from './models.ts';
import { ideasDir } from './database.ts';
import { createVoiceCheck } from './my-voice.ts';
import { createNotes } from './notes.ts';
import { createLookUps } from './lookups.ts';
import { createOrders } from './orders.ts';
import { weatherService } from './weather.ts';
import { paths } from './paths.ts';
import { createPhoneLink, type PhoneLink } from './phones/link.ts';
import { carryOut } from './routine-steps.ts';
import { createProviders, ProviderError, type Provider } from './providers/index.ts';
import { checkServers, signIn, signOut } from './servers.ts';
import { signOuts } from './sign-outs.ts';
import { createSpeakerList } from './speakers.ts';
import { createTalking } from './talking.ts';
import { createThreadList } from './t3.ts';
import { readTimers, saveTimers } from './timer-file.ts';
import type { ProviderRun } from './providers/provider.ts';
import {
	MissingModelError,
	createSpeechEngine,
	lazySpeechEngine,
	speechModelId,
	type SpeechEngine
} from './speech.ts';
import { SPEAKER_MODEL } from './speaker-model.ts';
import { VERSION } from './version.ts';
import { createVoice, findPlayer, TAIL_MS, type VoiceOutput } from './voice.ts';
import { firstStart, userIsThere } from './welcome.ts';

// The daemon wires the parts together:
//   microphone → loudness gate → voice detection → listening model → gate → state machine
// and carries out what the state machine asks for: run a provider, play a chime, save a note.

const FRAME_MS = (FRAME / SAMPLE_RATE) * 1000;
const WELCOME_CHECK_MS = 2000;
/** Bytes of the model in one answer to a phone. Small, so that others are not kept waiting. */
const MODEL_PART = 384 * 1024;

export interface DaemonOptions {
	input: AudioInput;
	/** Answers every request instead of the configured CLI. For tests and demos. */
	provider?: Provider;
	configFile?: string;
	/** Writes what Sail says to this WAV file instead of the speakers. For tests and demos. */
	speakTo?: string;
	log?: (line: string) => void;
}

export interface Daemon {
	status(): Status;
	dispatch(event: 'mute' | 'unmute' | 'toggle' | 'cancel'): Status;
	say(text: string, route: RouteId, aloud?: boolean): string | null;
	/** Says the welcome. Null while Sail is busy. */
	welcome(): string | null;
	/** Starts one of the user's own commands. Null while Sail works on a request. */
	runRoutine(name: string): Status | null;
	steerRoutine(how: Steering): Status;
	/** Null when too many run already. */
	setTimer(seconds: number, name: string | null): Status | null;
	/** Without an id, all of them. */
	steerTimer(how: TimerSteering, id?: string): Status;
	ask(question: Methods['ask']['params']): Promise<Methods['ask']['result']>;
	answer(allow: boolean, choice?: number, question?: string): Status;
	previewVoice(): Status;
	previewSound(): Status;
	teachVoice(who: Speaking): Promise<Status>;
	forgetVoice(): Promise<Status>;
	speakers(): Promise<Speaker[]>;
	towns(name: string): Promise<string[]>;
	models(): Promise<ProviderModel[]>;
	threads(): Promise<T3Thread[]>;
	/** Without `servers`, the ones that are on in the config. */
	checkServers(servers?: Record<string, McpServer>): Promise<Record<string, ServerCheck>>;
	signIn(name: string, server: WebServer): Promise<void>;
	signOut(name: string): Promise<void>;
	recent(): RecentSpeech[] | null;
	/** Writes down sound from a phone's button. It is not kept. */
	transcribe(samples: Float32Array): Promise<string>;
	commands(): PhoneCommands;
	whichCommand(text: string): string | null;
	/** Null when Sail uses another model by now. */
	modelPart(
		model: unknown,
		file: ModelFile,
		from: number
	): Promise<Methods['modelFile']['result'] | null>;
	readonly phones: PhoneLink;
	history(limit?: number): TurnRecord[];
	clearHistory(): void;
	config(): ConfigInfo;
	configure(patch: Record<string, unknown>): Promise<ConfigInfo>;
	reload(): Promise<ConfigInfo>;
	subscribe(listener: (event: ServerEvent) => void): () => void;
	/** For a file: resolves once the file was heard and every request settled. */
	finished: Promise<void>;
	stop(): Promise<void>;
}

export async function startDaemon(options: DaemonOptions): Promise<Daemon> {
	const log = options.log ?? ((line: string) => process.stderr.write(`${line}\n`));
	const configFile = options.configFile ?? paths.config;
	let loaded = readConfig(configFile);
	let config: Config = loaded.config;
	const problems = new Map<string, Problem>();
	const setProblem = (key: string, message: string | null) => {
		if (message === null) problems.delete(key);
		else problems.set(key, { code: key, message });
	};
	if (loaded.problems.length) setProblem('config', loaded.problems.join('; '));

	if (!isInstalled('silero-vad')) {
		throw new MissingModelError('The voice detection model is not installed. Run: lull-sail setup');
	}
	// The listening model in use: the configured one, or Moonshine tiny while that one downloads.
	let listening: SpeechConfig =
		isInstalled(speechModelId(config.listen)) || !isInstalled(speechModelId(DEFAULT_CONFIG.listen))
			? config.listen
			: DEFAULT_CONFIG.listen;
	let listen: SpeechEngine = await createSpeechEngine(listening, config.wakeWords);
	let request: SpeechEngine | null = config.request
		? lazySpeechEngine(config.request, config.wakeWords)
		: null;
	const newGateModel = () =>
		createGateModel(config.gate, {
			names: spokenNames(config.wakeWords),
			dutch: hearsDutch(listening)
		});
	let gateModel: GateModel | null = newGateModel();
	let intent: (IntentModel & { id: ModelId }) | null = null;
	const loadIntent = () => {
		const id = usesIntent(config) && INTENT_MODELS.find(isInstalled);
		if (!id) intent = null;
		else if (intent?.id !== id)
			intent = {
				id,
				...loadIntentModel(modelFile(id, 'weights.bin'), modelFile(id, 'vocab.txt'))
			};
	};
	loadIntent();
	let providers = options.provider ? only(options.provider) : createProviders(config);
	const notes = createNotes(ideasDir);
	const history = createHistory(paths.history, () => config.historySize);
	const feedback = createFeedback(
		paths.sounds,
		() => config,
		() => config.speakers
	);
	const speakers = createSpeakerList();
	const threads = createThreadList();
	fs.mkdirSync(paths.workspace, { recursive: true, mode: 0o700 });
	// A file replay speaks only into a file, so a test never makes a sound.
	const output: VoiceOutput | null = options.speakTo
		? { kind: 'file', file: options.speakTo }
		: options.input.kind === 'file'
			? null
			: { kind: 'speakers', speakers: () => config.speakers };
	const voice = output ? createVoice(() => config.speak, output) : null;
	const canPlay = () => output?.kind === 'file' || findPlayer() !== null;
	const canSpeak = () => !!voice && isInstalled(VOICE_MODEL) && canPlay();
	const checkPlayer = () =>
		setProblem(
			'player',
			config.speak.enabled && voice && !canPlay()
				? 'Sail found no pw-play, paplay or aplay to play sound with, so answers are only shown.'
				: null
		);
	checkPlayer();

	const warmGate = () => {
		const model = gateModel;
		model
			?.warm()
			.then(() => gateModel === model && setProblem('gate', null))
			.catch((e: Error) => {
				if (gateModel !== model) return;
				setProblem('gate', `The local model at ${config.gate.url} did not answer (${e.message}).`);
				publishSoon();
			});
	};
	// The names of the picked speakers. A bluetooth one has its name only once PipeWire saw it.
	let myOutputs: string[] = [];
	const findMyOutputs = async (): Promise<boolean> => {
		if (!config.tools.music) return false;
		const list = await speakers(config.speakers).catch(() => []);
		const names = list
			.filter((s) => config.speakers.includes(s.name) && s.description !== s.name)
			.map((s) => s.description);
		if (!list.length || names.join('\n') === myOutputs.join('\n')) return false;
		myOutputs = names;
		return true;
	};
	const refreshMyOutputs = () => void findMyOutputs().then((found) => found && readyProvider());
	const instructions = (route: RouteId) =>
		instructionsFor(route, spokenNames(config.wakeWords), config.welcome.items) +
		(route === 'ask' && config.tools.music && config.provider === 'claude'
			? outputsNote(myOutputs)
			: '');
	const readyProvider = () =>
		providers[config.provider].ready?.(instructions('ask'), paths.workspace);
	await findMyOutputs();
	readyProvider();
	if (request && config.request && !isInstalled(speechModelId(config.request))) {
		setProblem('request', 'The request model is not installed. Run: lull-sail setup');
	}

	const fileMode = options.input.kind === 'file';
	/** What the microphone heard of the last talk. */
	let echo: Echo = 'heard';
	let state = initialState(
		machineSettings(config, canSpeak(), echo),
		config.startMuted,
		fileMode ? [] : readTimers(paths.timers)
	);

	const stats: Stats = {
		startedAt: Date.now(),
		audioSeconds: 0,
		vadSeconds: 0,
		utterances: 0,
		speechSeconds: 0,
		gated: 0,
		modelCalls: 0,
		turns: 0,
		cpuSeconds: 0,
		cpuPercent: 0,
		rssMb: 0
	};
	let frames = 0;
	const cpu = createCpuMeter();

	const running = new Set<Promise<void>>();
	const active = new Map<string, ProviderRun>();
	const listeners = new Set<(event: ServerEvent) => void>();
	const questions = new Map<string, (answer: Methods['ask']['result']) => void>();

	let fileEnded: (error: Error | null) => void = () => {};
	const finished = new Promise<void>((resolve, reject) => {
		fileEnded = (error) => (error ? reject(error) : settle().then(resolve, reject));
	});
	if (!fileMode) finished.catch(() => {});

	const input = createInput({
		from: options.input,
		config: () => config,
		muted: () => state.muted,
		onFrame,
		onBreak: () => listener.reset(),
		onEnd: fileEnded,
		setProblem: (message) => setProblem('mic', message),
		changed: publishSoon,
		log
	});
	const clock: Clock = input.audioClock ? audioClock() : wallClock();
	const voices = createVoiceCheck({
		settings: () => config.myVoice,
		setProblem: (message) => setProblem('myVoice', message),
		changed: publishSoon
	});
	const phones = createPhoneLink({
		settings: () => config.phone,
		file: paths.phones,
		setProblem: (message) => setProblem('phones', message),
		changed: publishSoon
	});
	const hearing = createHearing({
		clock,
		config: () => config,
		state: () => state,
		apply,
		engine: () => listen,
		intent: () => intent,
		gateModel: () => gateModel,
		voices,
		talking: () => talking.busy,
		stats,
		setProblem,
		changed: publishSoon,
		log
	});
	const { listener } = hearing;
	const talking = createTalking({
		voice,
		hearing,
		cancelsEcho: input.cancelsEcho,
		onEcho(now) {
			if (now === 'heard') void input.followEcho();
			if (echo === now) return;
			echo = now;
			applySettings();
		},
		tailMs: fileMode ? 0 : TAIL_MS,
		spoken: (id) => apply({ type: 'spoken', id }),
		setProblem: (message) => setProblem('voice', message)
	});
	const weather = weatherService();
	const orders = createOrders({
		tools: () => config.tools,
		timerIn(text) {
			const { wake } = state.settings;
			const order =
				timerOrder(text, wake) ??
				(intent && requestIn(intent.judge(withoutTheName(text, wake))) === 'timer'
					? timerHeard(text, wake)
					: null);
			return order && timerPlan(order, state.timers, clock.now(), { silent: !config.sounds });
		},
		orderIn: (text) => shortOrder(text, state.settings.wake, intent?.judge),
		isOne: (text) =>
			(timerOrder(text, state.settings.wake) ?? quickCommand(text, state.settings.wake)) !== null,
		called: (text) => spokenTo(text, state.settings.wake).called,
		lookUp: createLookUps({
			tools: () => config.tools,
			wake: () => state.settings.wake,
			judge: () => intent?.judge ?? null,
			weather,
			now: () => new Date()
		}).lookUp,
		worksOn: thinkingAbout,
		apply
	});

	function onFrame(frame: Float32Array): Promise<void> | void {
		frames++;
		// A muted file replay keeps going; the microphone itself is closed while muted.
		if (!state.muted) {
			const was = listener.speaking;
			listener.push(frame);
			if (listener.speaking !== was) publishSoon();
		}
		clock.advance?.(FRAME_MS);
		// A fast replay waits for transcription and for the provider, so it never runs ahead of
		// what was heard and the answer lands where it would live: before the next words.
		if (input.audioClock) {
			const heard = hearing.caughtUp();
			return running.size ? Promise.all([heard, ...running]).then(() => {}) : heard;
		}
	}

	// ---- the state machine and its effects ----

	function apply(event: Event) {
		const result = step(state, event, { now: clock.now(), newId: () => crypto.randomUUID() });
		const { timers } = state;
		state = result.state;
		hearing.listener.forWords(
			rings(state) || (state.routine !== null && isWorkout(state.routine.beats))
		);
		if (state.timers !== timers) keepTimers();
		for (const effect of result.effects) perform(effect);
		publishSoon();
	}

	function keepTimers() {
		if (fileMode) return;
		try {
			saveTimers(paths.timers, state.timers);
			setProblem('timers', null);
		} catch (e) {
			setProblem('timers', `The timers would not survive a restart: ${(e as Error).message}`);
		}
	}

	const applySettings = () =>
		apply({ type: 'settings', settings: machineSettings(config, canSpeak(), echo) });

	/** Work that a file replay and the end of the daemon wait for. */
	function track(work: Promise<void> | null, what: string) {
		if (!work) return;
		const tracked = work.catch((e) => log(`${what}: ${String(e)}`));
		running.add(tracked);
		void tracked.finally(() => running.delete(tracked));
	}

	function perform(effect: Effect) {
		switch (effect.type) {
			case 'mic':
				return effect.on ? input.on() : input.off();
			case 'sound':
				return feedback.play(effect.sound);
			case 'timer':
				return clock.set(effect.timer, effect.at, () =>
					apply({ type: 'timeout', timer: effect.timer })
				);
			case 'clearTimer':
				return clock.clear(effect.timer);
			case 'run':
				if (state.settings.speak && !effect.turn.typed) voice?.warm();
				return track(runTurn(effect), 'turn');
			case 'abort':
				return active.get(effect.turnId)?.abort();
			case 'finished':
				refreshMyOutputs();
				orders.ended(effect.turn);
				return record(effect.turn);
			case 'timeUp':
				return feedback.timeUp(effect.timer);
			case 'release':
				return hearing.release(effect.utteranceIds);
			case 'asked':
				return feedback.ask(effect.question);
			case 'answered':
				questions.get(effect.id)?.({
					allow: effect.allow,
					reason: effect.reason,
					choice: effect.choice
				});
				questions.delete(effect.id);
				return;
			case 'speak':
				return track(talking.say(effect), 'voice');
			case 'hush':
				return talking.hush(effect.id, effect.over === true);
			case 'pause':
				return talking.pause(effect.id);
			case 'resume':
				return talking.resume(effect.id);
			case 'prepare':
				return voice?.prepare(effect.text, effect.lang);
			case 'act':
				return track(act(effect), 'routine');
		}
	}

	async function act({ id, routine, act }: Extract<Effect, { type: 'act' }>) {
		try {
			await carryOut(act);
			setProblem('routine', null);
		} catch (e) {
			const message = `"${routine}" could not ${lowerFirst(stepLabel(act))}. ${(e as Error).message}`;
			setProblem('routine', message);
			feedback.warn('A step did not work', message);
		}
		apply({ type: 'acted', id });
	}

	// ---- turns ----

	const closeProviders = () => {
		for (const p of new Set(Object.values(providers))) p.close?.();
	};
	const restartProviders = () => {
		closeProviders();
		providers = createProviders(config);
	};

	function thinkingAbout(turnId: string): boolean {
		return workingOn(state)?.id === turnId;
	}

	/** The last CLI may still be saving its session after its answer. The next one waits. */
	let lastCli: Promise<void> = Promise.resolve();

	async function runTurn(effect: Extract<Effect, { type: 'run' }>) {
		const { turn, utteranceIds, resume } = effect;
		let text = turn.request ?? turn.heard;
		const { parts, called } = hearing.recorded(utteranceIds);
		const { done, found } = await orders.carryOut(turn);
		if (done) {
			stats.turns++;
			return;
		}
		if (!turn.typed) {
			if (!thinkingAbout(turn.id)) return;
			if (request && parts.length) {
				try {
					const accurate = await request.transcribe(concat(parts));
					// The audio also holds the talk before the name, which must not be sent.
					const said = called ? findLaterWake(accurate, state.settings.wake)?.said : accurate;
					if (said) text = said;
					if (problems.has('request')) setProblem('request', null);
				} catch (e) {
					// The listening transcript is still a fair request.
					setProblem('request', `The request model failed: ${(e as Error).message}`);
				}
			}
			apply({ type: 'transcribed', turnId: turn.id, text });
			if (!thinkingAbout(turn.id)) return;
		}
		await lastCli;
		if (!thinkingAbout(turn.id)) return;
		stats.turns++;
		const untold = orders.untold(turn.conversationId);
		const run = providers[turn.provider].run(
			{
				prompt: afterQuick(untold, withFound(found, effect.unnamed ? maybeNotForSail(text) : text)),
				instructions: instructions(turn.route),
				resume,
				cwd: paths.workspace,
				onTool: (name) => apply({ type: 'toolUsed', turnId: turn.id, name })
			},
			(reply, sessionId) => apply({ type: 'replyDelta', turnId: turn.id, text: reply, sessionId })
		);
		active.set(turn.id, run);
		lastCli = run.exited;
		try {
			const reply = await run.done;
			orders.told(untold);
			apply({ type: 'replyDone', turnId: turn.id, text: reply.text, sessionId: reply.sessionId });
		} catch (e) {
			const error =
				e instanceof ProviderError
					? e.toTurnError()
					: { code: 'failed', message: (e as Error).message ?? String(e) };
			if (error.code !== 'aborted') apply({ type: 'replyFailed', turnId: turn.id, error });
		} finally {
			active.delete(turn.id);
		}
	}

	function record(turn: Turn) {
		let note: string | null = null;
		try {
			note = notes.save(turn);
			if (note) setProblem('notes', null);
		} catch (e) {
			setProblem('notes', `The idea could not be saved: ${(e as Error).message}`);
		}
		const done: TurnRecord = { ...turn, note };
		try {
			history.add(done);
		} catch (e) {
			log(`history: ${(e as Error).message}`);
		}
		feedback.notify(done);
		emit({ event: 'turn', data: done });
	}

	// ---- status for clients ----

	function status(): Status {
		const { seconds, percent } = cpu.read();
		const download = downloads.current();
		stats.audioSeconds = (frames * FRAME_MS) / 1000;
		stats.vadSeconds = (listener.stats().vadFrames * FRAME_MS) / 1000;
		stats.cpuSeconds = seconds;
		stats.cpuPercent = percent;
		stats.rssMb = Math.round(process.memoryUsage.rss() / 1e6);
		return {
			version: VERSION,
			protocol: PROTOCOL_VERSION,
			pid: process.pid,
			name: displayName(config.wakeWords),
			...shown(state),
			speaking: !state.muted && listener.speaking,
			myVoice: voices.status(),
			phones: phones.count(),
			problems: [...problems.values()],
			engines: {
				listen: listen.label,
				request: request?.label ?? null,
				gate: [intent?.id, gateModel?.label].filter(Boolean).join(', ') || null,
				voice: state.settings.speak ? (voice?.label ?? null) : null
			},
			download: download && { model: download.id, done: download.done, total: download.total },
			stats: { ...stats }
		};
	}

	function emit(event: ServerEvent) {
		for (const l of listeners) l(event);
	}

	let publishTimer: NodeJS.Timeout | undefined;
	let lastPublished = '';
	function publishSoon() {
		if (publishTimer || !listeners.size) return;
		publishTimer = setTimeout(() => {
			publishTimer = undefined;
			const s = status();
			const key = JSON.stringify({ ...s, stats: null });
			if (key === lastPublished) return;
			lastPublished = key;
			emit({ event: 'status', data: s });
		}, 40);
	}

	// ---- models that are not installed yet ----

	const missingModels = (): ModelId[] => {
		const ids: ModelId[] = [speechModelId(config.listen)];
		if (config.myVoice.only) ids.push(SPEAKER_MODEL);
		if (usesIntent(config)) ids.push(INTENT_MODEL);
		if (config.speak.enabled && voice && canPlay()) ids.push(VOICE_MODEL);
		return ids.filter((id) => !isInstalled(id));
	};
	const problemKey = (id: ModelId) =>
		id === VOICE_MODEL
			? 'voice'
			: id === INTENT_MODEL
				? 'intent'
				: id === SPEAKER_MODEL
					? 'speaker'
					: 'download';
	/** What a model is, and what Sail does without it. */
	const about = (id: ModelId): [name: string, without: string] =>
		id === VOICE_MODEL
			? [`${id} voice`, 'shows answers without reading them']
			: id === INTENT_MODEL
				? [`${id} model`, intent ? `uses ${intent.id}` : 'hears requests only with its name']
				: id === SPEAKER_MODEL
					? [`${id} model`, 'cannot tell your voice from others, so it ignores everyone']
					: [`${id} speech model`, `listens with ${listen.label}`];

	const downloads = createDownloads({
		missing: missingModels,
		about,
		installed,
		setProblem: (id, message) => setProblem(problemKey(id), message),
		changed: publishSoon,
		log
	});

	async function installed(id: ModelId) {
		if (id === VOICE_MODEL) {
			log(`Answers are read aloud with ${voice?.label}.`);
			applySettings();
		} else if (id === INTENT_MODEL) {
			loadIntent();
			log('Sail hears requests without its name.');
		} else if (id === SPEAKER_MODEL) {
			voices.refresh();
			log('Sail can tell your voice from others.');
		} else if (speechModelId(config.listen) === id) {
			await useListen(config.listen);
		}
	}

	async function useListen(cfg: SpeechConfig) {
		const engine = await createSpeechEngine(cfg, config.wakeWords);
		log(`Listening with ${engine.label}.`);
		const dutchBefore = hearsDutch(listening);
		listen.close();
		listen = engine;
		listening = cfg;
		if (hearsDutch(listening) !== dutchBefore) {
			gateModel = newGateModel();
			warmGate();
		}
	}

	// ---- settings ----

	const forget = signOuts(
		paths.signOuts,
		(name) => void signOut(name, config.providers.claude.command)
	);
	for (const name of Object.keys(config.tools.servers)) forget.drop(name);

	async function applyConfig(next: Config, nextProblems: string[]) {
		const before = config;
		const changed = (pick: (c: Config) => unknown) =>
			JSON.stringify(pick(before)) !== JSON.stringify(pick(next));
		const wanted = speechModelId(next.listen);
		const dutchBefore = hearsDutch(listening);
		if (changed((c) => c.listen) && isInstalled(wanted)) {
			const engine = await createSpeechEngine(next.listen, next.wakeWords);
			listen.close();
			listen = engine;
			listening = next.listen;
		}
		config = next;
		if (isInstalled(wanted)) setProblem('download', null);
		if (!next.speak.enabled) setProblem('voice', null);
		if (!usesIntent(next)) setProblem('intent', null);
		if (!next.myVoice.only) setProblem('speaker', null);
		loadIntent();
		voices.refresh();
		checkPlayer();
		downloads.fetch();
		if (changed((c) => [c.request, c.wakeWords])) {
			request?.close();
			request = next.request ? lazySpeechEngine(next.request, next.wakeWords) : null;
			setProblem(
				'request',
				next.request && !isInstalled(speechModelId(next.request))
					? 'The request model is not installed. Run: lull-sail setup'
					: null
			);
		}
		if (changed((c) => [c.gate, c.wakeWords]) || hearsDutch(listening) !== dutchBefore) {
			gateModel = newGateModel();
			setProblem('gate', null);
			warmGate();
		}
		if (!options.provider && changed((c) => [c.provider, c.providers, c.tools])) {
			restartProviders();
		}
		readyProvider();
		// Claude Code keeps the sign-in to a server until it is told to forget it.
		for (const [name, old] of Object.entries(before.tools.servers)) {
			const now = next.tools.servers[name];
			if (!('url' in old) || (now && 'url' in now && now.url === old.url)) continue;
			if (now) void signOut(name, next.providers.claude.command);
			else forget.later(name, old.url);
		}
		for (const [name, now] of Object.entries(next.tools.servers)) {
			forget.back(name, 'url' in now ? now.url : null);
		}
		if (changed((c) => [c.speakers, c.tools.music])) refreshMyOutputs();
		setProblem('config', nextProblems.length ? nextProblems.join('; ') : null);
		applySettings();
		await phones.refresh();
		if (changed((c) => [c.microphone, removesEcho(c) && c.speakers])) input.renew();
	}

	const configInfo = (): ConfigInfo => ({
		path: configFile,
		config,
		problems: loaded.problems
	});

	async function configure(patch: Record<string, unknown>): Promise<ConfigInfo> {
		const written = writeConfig(patch, configFile);
		loaded = { ...readConfig(configFile) };
		await applyConfig(written.config, loaded.problems);
		return configInfo();
	}

	// ---- the end of a file replay ----

	async function settle() {
		listener.flush();
		for (let guard = 0; guard < 10_000; guard++) {
			await hearing.caughtUp();
			if (running.size) {
				await Promise.allSettled([...running]);
				continue;
			}
			if (clock.skip) {
				if (!clock.skip()) break;
			} else {
				if (state.phase.kind === 'listening' && !state.routine) break;
				await new Promise((r) => setTimeout(r, 100));
			}
		}
	}

	// ---- requests that were not spoken ----

	function say(text: string, route: RouteId, aloud = false): string | null {
		if (!ROUTES.includes(route)) return null;
		const before = workingOn(state)?.id;
		apply({ type: 'typed', text, route, aloud });
		const id = workingOn(state)?.id;
		return id && id !== before ? id : null;
	}

	const welcome = () => say(welcomeRequest(new Date()), 'ask', true);

	let welcomeTimer: NodeJS.Timeout | undefined;
	async function welcomeOnceThere() {
		const { enabled, items } = config.welcome;
		if (!enabled || !items.length) return;
		const there = await userIsThere();
		const free = state.phase.kind === 'listening' && !state.routine && !listener.speaking;
		if (there && free) return void welcome();
		welcomeTimer = setTimeout(welcomeOnceThere, WELCOME_CHECK_MS);
	}

	for (const effect of startEffects(state)) perform(effect);
	warmGate();
	downloads.fetch();
	if (!fileMode && firstStart(paths.boot)) void welcomeOnceThere();

	return {
		status,
		dispatch(type) {
			if (type !== 'unmute') voices.stopLesson('Stopped. Nothing was saved.');
			apply({ type });
			return status();
		},
		say,
		welcome,
		runRoutine(name) {
			if (state.phase.kind === 'capturing' || state.phase.kind === 'thinking') return null;
			setProblem('routine', null);
			apply({ type: 'routine', name });
			return status();
		},
		steerRoutine(how) {
			apply({ type: 'steer', do: how });
			return status();
		},
		setTimer(seconds, name) {
			if (state.timers.length >= MAX_TIMERS) return null;
			apply({ type: 'setTimer', seconds, name });
			return status();
		},
		steerTimer(how, id) {
			const ids = id === undefined ? state.timers.map((t) => t.id) : [id];
			apply({ type: 'steerTimer', do: how, ids });
			return status();
		},
		ask(question) {
			const id = crypto.randomUUID();
			return new Promise((resolve) => {
				questions.set(id, resolve);
				apply({ type: 'ask', id, ...question });
			});
		},
		answer(allow, choice, question) {
			apply({ type: 'answer', allow, choice, question });
			return status();
		},
		previewVoice() {
			if (!canSpeak()) return status();
			const { en, nl } = VOICE_SAMPLE;
			apply({ type: 'preview', text: hearsDutch(listening) ? `${en} ${nl}` : en });
			return status();
		},
		previewSound() {
			feedback.play('wake');
			return status();
		},
		async teachVoice(who) {
			if (state.muted) throw new Error('Sail is muted. Unmute it first.');
			if (state.phase.kind !== 'listening') throw new Error('Sail is busy. Try again in a moment.');
			await voices.teach(who);
			if (who === 'me') await configure({ myVoice: { only: true } });
			return status();
		},
		async forgetVoice() {
			voices.forget();
			await configure({ myVoice: { only: false } });
			return status();
		},
		speakers: () => speakers(config.speakers),
		towns: async (name) => (await weather.towns(name)).map((t) => t.label),
		models: () => providers[config.provider].models(),
		threads: () =>
			config.tools.t3
				? threads()
				: Promise.reject(new Error('T3 Code is off. Turn it on in Settings, under Tools.')),
		checkServers: (servers = config.tools.servers) =>
			checkServers(
				Object.fromEntries(Object.entries(servers).filter(([, s]) => s.enabled)),
				config.providers.claude.command
			),
		async signIn(name, server) {
			forget.drop(name);
			await signIn(name, server, config.providers.claude.command);
			// The Claude Code that waits for the next question started without the sign-in.
			if (config.tools.servers[name] && !options.provider) restartProviders();
		},
		signOut(name) {
			forget.drop(name);
			return signOut(name, config.providers.claude.command);
		},
		recent: () => recentSpeech(state),
		transcribe: (samples) => (request ?? listen).transcribe(samples),
		commands: () => ({
			routines: Object.fromEntries(
				Object.entries(config.routines).filter(([, routine]) => routine.enabled)
			),
			names: config.wakeWords,
			model: intent?.id ?? null,
			now: Date.now()
		}),
		whichCommand: (text) => meantPhrase(text, config.routines, state.settings.wake, intent?.alike),
		async modelPart(model, file, from) {
			if (!intent || intent.id !== model) return null;
			const handle = await fs.promises.open(modelFile(intent.id, file));
			try {
				const { size } = await handle.stat();
				const { buffer, bytesRead } = await handle.read(
					Buffer.alloc(MODEL_PART),
					0,
					MODEL_PART,
					from
				);
				return { size, data: buffer.toString('base64', 0, bytesRead) };
			} finally {
				await handle.close();
			}
		},
		phones,
		history: (limit) => history.list(limit),
		clearHistory: () => history.clear(),
		config: configInfo,
		configure,
		async reload() {
			loaded = readConfig(configFile);
			await applyConfig(loaded.config, loaded.problems);
			return configInfo();
		},
		subscribe(l) {
			listeners.add(l);
			return () => listeners.delete(l);
		},
		finished,
		async stop() {
			cpu.stop();
			clearTimeout(publishTimer);
			clearTimeout(welcomeTimer);
			forget.stop();
			input.stop();
			await phones.stop();
			const downloadsStopped = downloads.stop();
			talking.stop();
			voices.stopLesson('Sail stopped.');
			for (const run of active.values()) run.abort();
			for (const resolve of questions.values()) resolve({ allow: false, reason: 'Sail stopped.' });
			questions.clear();
			await Promise.allSettled([...running, downloadsStopped]);
			closeProviders();
			listen.close();
			request?.close();
			voice?.close();
			listeners.clear();
		}
	};
}

const lowerFirst = (text: string) => text[0]!.toLowerCase() + text.slice(1);

function only(provider: Provider): Record<'claude' | 'codex' | 'antigravity', Provider> {
	return { claude: provider, codex: provider, antigravity: provider };
}
