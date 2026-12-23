import crypto from 'node:crypto';
import fs from 'node:fs';
import {
	DEFAULT_CONFIG,
	hearsDutch,
	INTENT_MODEL,
	machineSettings,
	usesIntent,
	VOICE_MODEL,
	type Config,
	type SpeechConfig
} from '../core/config.ts';
import type { McpServer, WebServer } from '../core/servers/server.ts';
import { NONE, ruleGate } from '../core/gate.ts';
import { isForSail } from '../core/intent.ts';
import { shortOrder, steersMusic } from '../core/orders/heard.ts';
import {
	initialState,
	recentSpeech,
	room,
	silenceBefore,
	workingOn,
	type Effect,
	type Event,
	type RecentSpeech
} from '../core/machine/state.ts';
import { startEffects, step } from '../core/machine/machine.ts';
import { after } from '../core/text.ts';
import { displayName, findLaterWake, spokenNames } from '../core/wake-name.ts';
import {
	afterQuick,
	instructionsFor,
	maybeNotForSail,
	outputsNote,
	welcomeRequest
} from '../core/prompts.ts';
import { namesMusic } from '../core/orders/song.ts';
import type { ProviderModel } from '../core/provider-models.ts';
import type { ServerCheck } from '../core/servers/check.ts';
import { languageOf, VOICE_SAMPLE } from '../core/spoken.ts';
import {
	PROTOCOL_VERSION,
	type ConfigInfo,
	type Methods,
	type Problem,
	type ServerEvent,
	type Speaker,
	type Stats,
	type Status,
	type T3Thread
} from '../core/protocol.ts';
import {
	ROUTES,
	type GateVerdict,
	type RouteId,
	type Turn,
	type TurnRecord
} from '../core/types.ts';
import {
	FRAME,
	SAMPLE_RATE,
	concat,
	microphone,
	wavFile,
	type AudioSource,
	type EchoRemoval
} from './audio.ts';
import { audioClock, wallClock, type Clock } from './clock.ts';
import { readConfig, writeConfig } from './config-file.ts';
import { createFeedback } from './feedback.ts';
import { createGateModel, type GateModel } from './gate-model.ts';
import { createHistory } from './history.ts';
import { loadIntentModel, type IntentModel } from './intent.ts';
import { createListener } from './listener.ts';
import { openNamed, quickVolume } from './desktop.ts';
import { musicPlays, runQuick } from './music.ts';
import { installModel, isInstalled, modelFile, type ModelId } from './models.ts';
import { ideasDir } from './database.ts';
import { createNotes } from './notes.ts';
import { paths } from './paths.ts';
import { createProviders, ProviderError, type Provider } from './providers/index.ts';
import { checkServers, signIn, signOut } from './servers.ts';
import { createSpeakerList, echoOutput } from './speakers.ts';
import { createThreadList } from './t3.ts';
import type { ProviderRun } from './providers/provider.ts';
import {
	MissingModelError,
	createSpeechEngine,
	lazySpeechEngine,
	speechModelId,
	type SpeechEngine
} from './speech.ts';
import {
	createVoice,
	findPlayer,
	TAIL_MS,
	type Script,
	type Talk,
	type VoiceOutput
} from './voice.ts';
import { firstStart, userIsThere } from './welcome.ts';

// The daemon wires the parts together:
//   microphone → loudness gate → voice detection → listening model → gate → state machine
// and carries out what the state machine asks for: run a provider, play a chime, save a note.

const FRAME_MS = (FRAME / SAMPLE_RATE) * 1000;
/** Silence put between the utterances of one request before it is transcribed again. */
const GAP = new Float32Array(SAMPLE_RATE / 4);
/** While Sail talks through the echo canceller: what is left of its voice must not open the gate. */
const ECHO_MARGIN_DB = 11;
const WELCOME_CHECK_MS = 2000;
const WITHOUT_NAME: GateVerdict = { route: 'ask', complete: true, by: 'intent' };

export const VERSION: string = JSON.parse(
	fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')
).version;

export type AudioInput = { kind: 'mic' } | { kind: 'file'; file: string; realtime: boolean };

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
	ask(question: Methods['ask']['params']): Promise<Methods['ask']['result']>;
	answer(allow: boolean, choice?: number): Status;
	previewVoice(): Status;
	previewSound(): Status;
	speakers(): Promise<Speaker[]>;
	models(): Promise<ProviderModel[]>;
	threads(): Promise<T3Thread[]>;
	/** Without `servers`, the ones that are on in the config. */
	checkServers(servers?: Record<string, McpServer>): Promise<Record<string, ServerCheck>>;
	signIn(name: string, server: WebServer): Promise<void>;
	signOut(name: string): Promise<void>;
	recent(): RecentSpeech[] | null;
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
	let download: { id: ModelId; done: number; total: number; stop: AbortController } | null = null;
	let request: SpeechEngine | null = config.request
		? lazySpeechEngine(config.request, config.wakeWords)
		: null;
	const newGateModel = () =>
		createGateModel(config.gate, {
			names: spokenNames(config.wakeWords),
			dutch: hearsDutch(listening)
		});
	let gateModel: GateModel | null = newGateModel();
	let intent: IntentModel | null = null;
	const loadIntent = () => {
		const wanted = usesIntent(config) && isInstalled(INTENT_MODEL);
		if (!wanted) intent = null;
		else
			intent ??= loadIntentModel(
				modelFile(INTENT_MODEL, 'weights.bin'),
				modelFile(INTENT_MODEL, 'vocab.txt')
			);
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
	warmGate();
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

	const input = options.input;
	const fileMode = input.kind === 'file';
	// Only while Sail may be talked over: the canceller costs about 1% of a core.
	let echoFailed = false;
	const echoRemoval = (c: Config): EchoRemoval | null =>
		c.speak.enabled && c.speak.talkOver
			? {
					output: () => echoOutput(c.speakers),
					file: paths.echoConfig,
					failed: (reason) => {
						echoFailed = true;
						log(`echo canceller: ${reason}. Sail can be talked over on headphones only.`);
					}
				}
			: null;
	/** A talk the microphone hears gets the canceller for its output, as after a switch to speakers. */
	const refreshEcho = async () => {
		if (fileMode || echoFailed || !echoRemoval(config)) return;
		const output = await echoOutput(config.speakers).catch(() => null);
		if (output && output !== source.cancels?.() && micRunning) {
			micOff();
			micOn();
		}
	};
	let source: AudioSource =
		input.kind === 'file'
			? wavFile(input.file, input.realtime)
			: microphone(config.microphone, echoRemoval(config));
	const clock: Clock = source.audioClock ? audioClock() : wallClock();
	/** The last talk played only where the microphone does not hear it. */
	let noEcho = false;
	let state = initialState(machineSettings(config, canSpeak(), noEcho), config.startMuted);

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
	// CPU over the last minute, from a sample every 15 s. Loading the models at start would
	// make an average since start look busy for a long time.
	const cpuNow = () => {
		const u = process.cpuUsage();
		return { at: performance.now(), cpu: (u.user + u.system) / 1000 };
	};
	const cpuSamples = [cpuNow()];
	const cpuTimer = setInterval(() => {
		cpuSamples.push(cpuNow());
		if (cpuSamples.length > 5) cpuSamples.shift();
	}, 15_000).unref();

	// Audio of recent utterances, kept in memory only until the state machine releases it.
	const audio = new Map<number, { samples: Float32Array; at: number; called: boolean }>();
	let utteranceSeq = 0;
	/** Goes up when Sail stops talking: speech heard before that was mostly its own voice. */
	let hearing = 0;
	let queue: Promise<void> = Promise.resolve();
	const running = new Set<Promise<void>>();
	const active = new Map<string, ProviderRun>();
	const listeners = new Set<(event: ServerEvent) => void>();
	const questions = new Map<string, (answer: Methods['ask']['result']) => void>();

	/** What was heard up to a pause in the speech that is under way. */
	interface Pause {
		text: string;
		/** The speaker went on, so there is more than `text`. */
		wentOn: boolean;
		/** Sail carried `text` out already. */
		acted: boolean;
	}
	let pause: Pause | null = null;

	const listener = createListener({
		vadModel: modelFile('silero-vad', 'silero_vad.onnx'),
		onSpeechStart: () => {
			pause = null;
			apply({ type: 'speechStart' });
		},
		onSegment: (samples) => {
			const at = clock.now();
			const heardDuring = hearing;
			const paused = pause;
			pause = null;
			queue = queue
				.then(() => heard(samples, at, heardDuring, paused))
				.catch((e) => log(`speech: ${String(e)}`));
		},
		onPause: (samples) => {
			// One order per breath: what follows one that was carried out comes with the whole.
			if (!awaitsRequest() || pause?.acted) return;
			const at = clock.now();
			const heardDuring = hearing;
			const mine: Pause = { text: '', wentOn: false, acted: false };
			pause = mine;
			queue = queue
				.then(() => heardSoFar(samples, at, heardDuring, mine))
				.catch((e) => log(`speech: ${String(e)}`));
		},
		onGoOn: () => {
			if (pause) pause.wentOn = true;
		}
	});

	// ---- audio in ----

	let micGeneration = 0;
	let micRunning = false;
	let micRetry: NodeJS.Timeout | undefined;
	let fileEnded: (error: Error | null) => void = () => {};
	const finished = new Promise<void>((resolve, reject) => {
		fileEnded = (error) => (error ? reject(error) : settle().then(resolve, reject));
	});
	if (!fileMode) finished.catch(() => {});

	const onFrame = (frame: Float32Array): Promise<void> | void => {
		frames++;
		if (problems.has('mic')) {
			setProblem('mic', null);
			publishSoon();
		}
		// A muted file replay keeps going; the microphone itself is closed while muted.
		if (!state.muted) {
			const was = listener.speaking;
			listener.push(frame);
			if (listener.speaking !== was) publishSoon();
		}
		clock.advance?.(FRAME_MS);
		// A fast replay waits for transcription and for the provider, so it never runs ahead of
		// what was heard and the answer lands where it would live: before the next words.
		if (source.audioClock) {
			return running.size ? Promise.all([queue, ...running]).then(() => {}) : queue;
		}
	};

	const micOn = () => {
		clearTimeout(micRetry);
		if (micRunning) return;
		micRunning = true;
		const generation = ++micGeneration;
		listener.reset();
		source.start(onFrame, (error) => {
			if (generation !== micGeneration) return;
			micRunning = false;
			if (fileMode) return fileEnded(error);
			if (!error) return;
			log(`microphone: ${error.message}`);
			setProblem('mic', error.message);
			publishSoon();
			// PipeWire restarts, a USB microphone comes back: try again while unmuted.
			micRetry = setTimeout(() => !state.muted && micOn(), 5000);
		});
	};

	const micOff = () => {
		clearTimeout(micRetry);
		// A file replay is never stopped by muting: its frames are ignored instead.
		if (fileMode || !micRunning) return;
		micGeneration++;
		micRunning = false;
		source.stop();
		listener.reset();
	};

	// ---- heard speech ----

	const awaitsRequest = () => {
		const { phase } = state;
		return (
			phase.kind === 'listening' ||
			phase.kind === 'followup' ||
			(phase.kind === 'capturing' && !phase.draft.hasContent)
		);
	};

	async function transcribe(samples: Float32Array): Promise<string> {
		try {
			const text = await listen.transcribe(samples);
			if (problems.has('listen')) setProblem('listen', null);
			return text;
		} catch (e) {
			setProblem('listen', `Transcription failed: ${(e as Error).message}`);
			return '';
		}
	}

	/** Carries a short order out in the pause after it, before it is sure that the user stopped. */
	async function heardSoFar(samples: Float32Array, at: number, heardDuring: number, mine: Pause) {
		if (mine.wentOn || heardDuring !== hearing) return;
		mine.text = await transcribe(samples);
		if (mine.wentOn || !mine.text || !awaitsRequest()) return;
		if (!shortOrder(mine.text, state.settings.wake, intent?.judge)) return;
		const start = at - (samples.length / SAMPLE_RATE) * 1000;
		const verdict = await gate(mine.text, at, start);
		if (mine.wentOn || heardDuring !== hearing || !awaitsRequest()) return;
		if (state.phase.kind === 'listening' && !(verdict?.route === 'ask' && verdict.complete)) return;
		mine.acted = true;
		understood(samples, mine.text, at, verdict);
	}

	async function heard(
		samples: Float32Array,
		at: number,
		heardDuring: number,
		paused: Pause | null
	) {
		if (heardDuring !== hearing) return;
		stats.utterances++;
		stats.speechSeconds += samples.length / SAMPLE_RATE;
		if (paused?.acted && !paused.wentOn) return;
		const all = (!paused?.wentOn && paused?.text) || (await transcribe(samples));
		const text = paused?.acted ? after(paused.text, all) : all;
		if (paused?.acted && !text) return;
		const start = at - (samples.length / SAMPLE_RATE) * 1000;
		let verdict = text ? await gate(text, at, start) : null;
		// "Turn it up", which was for Sail, "and open Firefox": the same breath, so also for Sail.
		if (
			paused?.acted &&
			verdict?.route === 'none' &&
			intent &&
			isForSail(intent.judge(all), Infinity)
		) {
			verdict = WITHOUT_NAME;
		}
		if (heardDuring === hearing) understood(samples, text, at, verdict);
	}

	function understood(
		samples: Float32Array,
		text: string,
		at: number,
		verdict: GateVerdict | null
	) {
		if (verdict && verdict.route !== 'none') stats.gated++;
		if (state.muted) return;
		const id = ++utteranceSeq;
		const stale = clock.now() - config.timing.maxCaptureMs - 60_000;
		for (const [key, a] of audio) if (a.at < stale) audio.delete(key);
		audio.set(id, { samples, at, called: !!verdict?.call });
		apply({ type: 'heard', utterance: { id, text, at }, verdict });
	}

	/**
	 * The gate runs while idle, after a reply to catch a switch to the other route, and while
	 * Sail talks with talking over on, to hear its name.
	 */
	async function gate(text: string, at: number, start: number): Promise<GateVerdict | null> {
		const phase = state.phase.kind;
		const talking = phase === 'talking' || (phase === 'thinking' && talk !== null);
		if (phase !== 'listening' && phase !== 'followup' && !(talking && state.settings.talkOver)) {
			return null;
		}
		const model = phase === 'listening' ? gateModel : null;
		const rule = ruleGate(text, state.settings.wake, model !== null, room(state, at));
		if (
			config.withoutName &&
			phase === 'listening' &&
			(rule === 'model' || rule.route === 'none')
		) {
			const chances = intent?.judge(text);
			if (
				chances &&
				(isForSail(chances, silenceBefore(state, start)) ||
					(config.tools.music && steersMusic(chances, text) && (await musicPlays())))
			) {
				return WITHOUT_NAME;
			}
		}
		if (rule !== 'model') return rule;
		stats.modelCalls++;
		try {
			const verdict = await model!.classify(text);
			if (problems.has('gate')) setProblem('gate', null);
			return verdict;
		} catch (e) {
			setProblem('gate', `The local model did not answer (${(e as Error).message}).`);
			publishSoon();
			return NONE;
		}
	}

	// ---- the state machine and its effects ----

	function apply(event: Event) {
		const result = step(state, event, { now: clock.now(), newId: () => crypto.randomUUID() });
		state = result.state;
		for (const effect of result.effects) perform(effect);
		publishSoon();
	}

	function perform(effect: Effect) {
		switch (effect.type) {
			case 'mic':
				return effect.on ? micOn() : micOff();
			case 'sound':
				return feedback.play(effect.sound);
			case 'timer':
				return clock.set(effect.timer, effect.at, () =>
					apply({ type: 'timeout', timer: effect.timer })
				);
			case 'clearTimer':
				return clock.clear(effect.timer);
			case 'run': {
				if (state.settings.speak && !effect.turn.typed) voice?.warm();
				const run = runTurn(effect).catch((e) => log(`turn: ${String(e)}`));
				running.add(run);
				void run.finally(() => running.delete(run));
				return;
			}
			case 'abort':
				return active.get(effect.turnId)?.abort();
			case 'finished':
				refreshMyOutputs();
				if (effect.turn.id !== lastQuick) lastAnswered = effect.turn.conversationId;
				return record(effect.turn);
			case 'release':
				for (const id of effect.utteranceIds) audio.delete(id);
				return;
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
			case 'speak': {
				if (talk?.id === effect.id) {
					talk.script.add(effect.text, effect.lang);
					if (!effect.more) talk.script.end();
					return;
				}
				const said = speak(effect).catch((e) => log(`voice: ${String(e)}`));
				running.add(said);
				void said.finally(() => running.delete(said));
				return;
			}
			case 'hush':
				if (talk?.id !== effect.id) return;
				talk.over = effect.over === true;
				talk.stop.abort();
				return;
			case 'pause':
				if (talk?.id === effect.id) talk.voice?.pause();
				return;
			case 'resume':
				if (talk?.id === effect.id) talk.voice?.resume();
				return;
			case 'prepare':
				return voice?.prepare(effect.text, effect.lang);
		}
	}

	// ---- reading aloud ----

	let talk: {
		id: string;
		stop: AbortController;
		script: Script;
		voice: Talk | null;
		over: boolean;
	} | null = null;

	async function speak(effect: Extract<Effect, { type: 'speak' }>) {
		const { id } = effect;
		listener.raise(source.cancels?.() ? ECHO_MARGIN_DB : 0);
		const stop = new AbortController();
		const mine = {
			id,
			stop,
			script: { add() {}, end() {} } as Script,
			voice: null as Talk | null,
			over: false
		};
		talk = mine;
		try {
			if (!voice) throw new Error('Sail has nowhere to play the voice.');
			mine.voice = voice.talk(stop.signal);
			mine.script = mine.voice.script;
			void mine.voice.echo.then((echo) => {
				if (echo) void refreshEcho();
				if (noEcho === !echo) return;
				noEcho = !echo;
				apply({ type: 'settings', settings: machineSettings(config, canSpeak(), noEcho) });
			});
			mine.script.add(effect.text, effect.lang);
			if (!effect.more) mine.script.end();
			await mine.voice.done;
			setProblem('voice', null);
		} catch (e) {
			setProblem('voice', `Sail could not read the answer aloud (${(e as Error).message}).`);
		}
		if (!stop.signal.aborted && !fileMode) await new Promise((r) => setTimeout(r, TAIL_MS));
		if (talk === mine) {
			talk = null;
			listener.raise(0);
		}
		// What the microphone hears after a talk was mostly the talk, unless the user talked over it.
		if (!mine.over) {
			listener.reset();
			hearing++;
		}
		if (!stop.signal.aborted) apply({ type: 'spoken', id });
	}

	const closeProviders = () => {
		for (const p of new Set(Object.values(providers))) p.close?.();
	};
	const restartProviders = () => {
		closeProviders();
		providers = createProviders(config);
	};

	const thinkingAbout = (turnId: string) => workingOn(state)?.id === turnId;

	/** The last CLI may still be saving its session after its answer. The next one waits. */
	let lastCli: Promise<void> = Promise.resolve();

	/** What Sail did by itself, until the provider of that conversation has heard of it. */
	let done: { conversationId: string; request: string; note: string }[] = [];
	let lastQuick: string | null = null;
	/** The conversation the provider spoke in last. */
	let lastAnswered: string | null = null;

	/** Carries out a short order right away. False when the provider has to. */
	async function quickly(turn: Turn): Promise<boolean> {
		const { music, desktop } = config.tools;
		if (turn.route !== 'ask' || !(music || desktop)) return false;
		const order = shortOrder(turn.heard, state.settings.wake, intent?.judge);
		if (!order) return false;
		if (order !== 'open_app' && !order.sure && lastAnswered === turn.conversationId) return false;
		const start = () => {
			// The user went on talking, and the whole request comes in a turn of its own.
			if (!thinkingAbout(turn.id)) return false;
			lastQuick = turn.id;
			apply({ type: 'transcribed', turnId: turn.id, text: turn.heard });
			apply({ type: 'quick', turnId: turn.id });
			return true;
		};
		let did = music && order !== 'open_app' ? await runQuick(order, start) : null;
		if (!did && desktop) {
			if (order === 'open_app') did = await openNamed(turn.heard, languageOf(turn.heard), start);
			else if (!namesMusic(turn.heard)) did = await quickVolume(order, start);
		}
		if (!did) return false;
		const { conversationId, heard: request } = turn;
		done = [...done, { conversationId, request, note: did.note }].slice(-10);
		if (did.reply === null) {
			lastQuick = null;
			return false;
		}
		stats.turns++;
		apply({ type: 'replyDone', turnId: turn.id, text: did.reply, sessionId: null });
		return true;
	}

	async function runTurn(effect: Extract<Effect, { type: 'run' }>) {
		const { turn, utteranceIds, resume } = effect;
		let text = turn.request ?? turn.heard;
		if (!turn.typed) {
			const parts: Float32Array[] = [];
			let called = false;
			for (const id of utteranceIds) {
				const a = audio.get(id);
				if (!a) continue;
				parts.push(...(parts.length ? [GAP] : []), a.samples);
				called ||= a.called;
			}
			if (await quickly(turn)) return;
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
		} else if (await quickly(turn)) {
			return;
		}
		await lastCli;
		if (!thinkingAbout(turn.id)) return;
		stats.turns++;
		const told = done.filter((d) => d.conversationId === turn.conversationId);
		const run = providers[turn.provider].run(
			{
				prompt: afterQuick(told, effect.unnamed ? maybeNotForSail(text) : text),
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
			done = done.filter((d) => !told.includes(d));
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
		const { phase } = state;
		const now = cpuNow();
		const since = cpuSamples[0]!;
		stats.audioSeconds = (frames * FRAME_MS) / 1000;
		stats.vadSeconds = (listener.stats().vadFrames * FRAME_MS) / 1000;
		stats.cpuSeconds = now.cpu / 1000;
		stats.cpuPercent =
			now.at - since.at > 1000
				? Math.round((1000 * (now.cpu - since.cpu)) / (now.at - since.at)) / 10
				: 0;
		stats.rssMb = Math.round(process.memoryUsage.rss() / 1e6);
		return {
			version: VERSION,
			protocol: PROTOCOL_VERSION,
			pid: process.pid,
			name: displayName(config.wakeWords),
			muted: state.muted,
			speaking: !state.muted && listener.speaking,
			// An answer read aloud while it still streams in is talking too. A question is not: it waits.
			phase:
				phase.kind === 'thinking' && phase.reading?.talk && !phase.question
					? 'talking'
					: phase.kind,
			route:
				phase.kind === 'capturing'
					? phase.draft.route
					: phase.kind === 'thinking'
						? phase.turn.route
						: phase.kind === 'followup'
							? phase.route
							: phase.kind === 'talking'
								? (phase.conversation?.route ?? null)
								: null,
			provider: state.settings.provider,
			draft:
				phase.kind === 'capturing'
					? {
							route: phase.draft.route,
							text: phase.draft.utterances
								.map((u) => u.text)
								.filter(Boolean)
								.join(' ')
						}
					: null,
			turn: phase.kind === 'thinking' ? phase.turn : state.lastTurn,
			question: phase.kind === 'thinking' ? phase.question : null,
			problems: [...problems.values()],
			engines: {
				listen: listen.label,
				request: request?.label ?? null,
				gate: [intent && INTENT_MODEL, gateModel?.label].filter(Boolean).join(', ') || null,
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
		if (usesIntent(config)) ids.push(INTENT_MODEL);
		if (config.speak.enabled && voice && canPlay()) ids.push(VOICE_MODEL);
		return ids.filter((id) => !isInstalled(id));
	};
	const problemKey = (id: ModelId) =>
		id === VOICE_MODEL ? 'voice' : id === INTENT_MODEL ? 'intent' : 'download';
	/** What a model is, and what Sail does without it. */
	const about = (id: ModelId): [name: string, without: string] =>
		id === VOICE_MODEL
			? [`${id} voice`, 'shows answers without reading them']
			: id === INTENT_MODEL
				? [`${id} model`, 'hears requests only with its name']
				: [`${id} speech model`, `listens with ${listen.label}`];

	let fetching: Promise<void> | null = null;
	let fetchAgain = false;

	/** One model at a time. A call during a run starts another run after it. */
	function fetchModels() {
		if (download && !missingModels().includes(download.id)) download.stop.abort();
		if (fetching) {
			fetchAgain = true;
			return;
		}
		fetching = fetchLoop().finally(() => {
			fetching = null;
			publishSoon();
			if (fetchAgain) {
				fetchAgain = false;
				fetchModels();
			}
		});
	}

	async function fetchLoop() {
		const tried = new Set<ModelId>();
		for (;;) {
			const id = missingModels().find((m) => !tried.has(m));
			if (!id) return;
			tried.add(id);
			const mine = { id, done: 0, total: 0, stop: new AbortController() };
			download = mine;
			setProblem(problemKey(id), null);
			const [name, without] = about(id);
			log(`Downloading the ${name}. Meanwhile Sail ${without}.`);
			publishSoon();
			const onProgress = (done: number, total: number) => {
				const step = Math.floor(done / 1e6) !== Math.floor(mine.done / 1e6);
				mine.done = done;
				mine.total = total;
				if (step) publishSoon();
			};
			const failed = (what: string, e: Error) => {
				const message = `The ${name} did not ${what} (${e.message}). Sail ${without} and tries again when it restarts.`;
				log(message);
				setProblem(problemKey(id), message);
			};
			try {
				await installModel(id, onProgress, mine.stop.signal);
			} catch (e) {
				download = null;
				if (!mine.stop.signal.aborted) failed('download', e as Error);
				publishSoon();
				continue;
			}
			download = null;
			await installed(id).catch((e: Error) => failed('load', e));
			publishSoon();
		}
	}

	async function installed(id: ModelId) {
		if (id === VOICE_MODEL) {
			log(`Answers are read aloud with ${voice?.label}.`);
			apply({ type: 'settings', settings: machineSettings(config, canSpeak(), noEcho) });
		} else if (id === INTENT_MODEL) {
			loadIntent();
			log('Sail hears requests without its name.');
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
		loadIntent();
		checkPlayer();
		fetchModels();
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
			if ('url' in old && !(now && 'url' in now && now.url === old.url)) {
				void signOut(name, next.providers.claude.command);
			}
		}
		if (changed((c) => [c.speakers, c.tools.music])) refreshMyOutputs();
		setProblem('config', nextProblems.length ? nextProblems.join('; ') : null);
		apply({ type: 'settings', settings: machineSettings(next, canSpeak(), noEcho) });
		if (!fileMode && changed((c) => [c.microphone, echoRemoval(c) && c.speakers])) {
			const wasOn = micRunning;
			micOff();
			echoFailed = false;
			source = microphone(next.microphone, echoRemoval(next));
			if (wasOn) micOn();
		}
	}

	const configInfo = (): ConfigInfo => ({
		path: configFile,
		config,
		problems: loaded.problems
	});

	// ---- the end of a file replay ----

	async function settle() {
		listener.flush();
		for (let guard = 0; guard < 10_000; guard++) {
			await queue;
			if (running.size) {
				await Promise.allSettled([...running]);
				continue;
			}
			if (clock.skip) {
				if (!clock.skip()) break;
			} else {
				if (state.phase.kind === 'listening') break;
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
		if (there && state.phase.kind === 'listening' && !listener.speaking) return void welcome();
		welcomeTimer = setTimeout(welcomeOnceThere, WELCOME_CHECK_MS);
	}

	for (const effect of startEffects(state)) perform(effect);
	fetchModels();
	if (!fileMode && firstStart(paths.boot)) void welcomeOnceThere();

	return {
		status,
		dispatch(type) {
			apply({ type });
			return status();
		},
		say,
		welcome,
		ask(question) {
			const id = crypto.randomUUID();
			return new Promise((resolve) => {
				questions.set(id, resolve);
				apply({ type: 'ask', id, ...question });
			});
		},
		answer(allow, choice) {
			apply({ type: 'answer', allow, choice });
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
		speakers: () => speakers(config.speakers),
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
			await signIn(name, server, config.providers.claude.command);
			// The Claude Code that waits for the next question started without the sign-in.
			if (config.tools.servers[name] && !options.provider) restartProviders();
		},
		signOut: (name) => signOut(name, config.providers.claude.command),
		recent: () => recentSpeech(state),
		history: (limit) => history.list(limit),
		clearHistory: () => history.clear(),
		config: configInfo,
		async configure(patch) {
			const written = writeConfig(patch, configFile);
			loaded = { ...readConfig(configFile) };
			await applyConfig(written.config, loaded.problems);
			return configInfo();
		},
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
			clearInterval(cpuTimer);
			clearTimeout(publishTimer);
			clearTimeout(micRetry);
			clearTimeout(welcomeTimer);
			micGeneration++;
			source.stop();
			download?.stop.abort();
			download = null;
			talk?.stop.abort();
			for (const run of active.values()) run.abort();
			for (const resolve of questions.values()) resolve({ allow: false, reason: 'Sail stopped.' });
			questions.clear();
			await Promise.allSettled([...running]);
			closeProviders();
			listen.close();
			request?.close();
			voice?.close();
			listeners.clear();
		}
	};
}

function only(provider: Provider): Record<'claude' | 'codex' | 'antigravity', Provider> {
	return { claude: provider, codex: provider, antigravity: provider };
}
