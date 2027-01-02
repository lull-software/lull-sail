import { isObject, type Json } from './json.ts';
import type { MachineSettings } from './machine/state.ts';
import { parseRoutines, type Routines } from './routines/routine.ts';
import { parseSources, type Source } from './lookup/sources.ts';
import { normalize } from './text.ts';
import { wakeWords } from './wake-name.ts';
import { EFFORTS, type Effort } from './provider-models.ts';
import { parseServers, type McpServer } from './servers/server.ts';
import { isHost, isPort, PHONE_PORT } from './phones.ts';
import { unaskedTools } from './tools.ts';
import { PROVIDERS, type Echo, type ProviderId } from './types.ts';

/** A speech model that runs inside the daemon (sherpa-onnx), or whisper.cpp's server on the GPU. */
export type SpeechConfig =
	| { engine: 'moonshine-tiny-en' | 'moonshine-base-en' | 'parakeet-v3'; threads: number }
	| {
			engine: 'whisper.cpp';
			/** whisper-server, found on PATH when it is just a name. */
			server: string;
			model: 'whisper-large-v3-turbo' | 'whisper-small' | 'whisper-base';
			/** A language code such as 'en' or 'nl', or 'auto'. */
			language: string;
			threads: number;
	  };

/** Whether a listening model understands Dutch. Moonshine is English only. */
export function hearsDutch(listen: SpeechConfig): boolean {
	return listen.engine === 'parakeet-v3' || listen.engine === 'whisper.cpp';
}

/** Supertonic 3's preset voices, in the order of its speaker ids. */
export const VOICES = ['F1', 'F2', 'F3', 'F4', 'F5', 'M1', 'M2', 'M3', 'M4', 'M5'] as const;
export type VoiceId = (typeof VOICES)[number];

export const VOICE_MODEL = 'supertonic-3';
/** Sail's own model, which tells what is for it (bench/intent). */
export const INTENT_MODEL = 'intent-3';
/** The best first. An older one works until the new one is downloaded. */
export const INTENT_MODELS = [INTENT_MODEL, 'intent-1'] as const;
const SPEED_RANGE = { min: 0.85, max: 1.3 } as const;
const MATCH_RANGE = { min: 0.3, max: 0.9 } as const;

export interface Config {
	/** Names the assistant answers to. After a greeting, "Sail" also matches sale, sell, ... */
	wakeWords: string[];
	/** "Wake up, daddy's home" also wakes it. */
	wakeUp: boolean;
	/** Requests in English count without the name when nobody was talking just before. */
	withoutName: boolean;
	provider: ProviderId;
	providers: {
		claude: {
			command: string;
			model: string;
			/** How long it thinks. Null leaves it to the CLI, as does a null model below. */
			effort: Effort | null;
			tools: string[];
			/** Keep a Claude Code started for the next question. */
			ready: boolean;
		};
		codex: { command: string; model: string | null; effort: Effort | null };
		antigravity: { command: string; model: string | null; effort: Effort | null };
	};
	/** Transcribes every stretch of speech while idle. Cheap. */
	listen: SpeechConfig;
	/** Transcribes a request again before it is sent. Null reuses the listening transcript. */
	request: SpeechConfig | null;
	/** The local "dumb" model that decides whether a sentence is for the assistant. */
	gate: {
		/** 'ollama' for Ollama's own API, 'openai' for any OpenAI-compatible server. */
		api: 'ollama' | 'openai';
		url: string;
		/** Null turns the model off: only the wake word and the idea phrases trigger. */
		model: string | null;
		/** How long Ollama keeps the model loaded between calls. */
		keepAlive: string;
	};
	/** Finished requests kept in the history file. 0 keeps none. */
	historySize: number;
	timing: Omit<
		MachineSettings,
		'wake' | 'wakeUp' | 'provider' | 'speak' | 'talkOver' | 'recall' | 'unasked' | 'routines'
	>;
	sounds: boolean;
	/** How loud the chimes are, 1 to 100. */
	soundVolume: number;
	notifications: boolean;
	speak: {
		/** Say the answer to a spoken request. Typed requests stay quiet. */
		enabled: boolean;
		voice: VoiceId;
		/** 1 is the voice's own pace, 1.25 a quarter faster. */
		speed: number;
		threads: number;
		/** Talking over the voice pauses it. Only on headphones, or with the echo cancelled. */
		talkOver: boolean;
	};
	/** Answer only the user, once `lull-sail my-voice teach` taught Sail their voice. */
	myVoice: {
		only: boolean;
		/** How much speech must sound like the user, up to 1. Higher keeps more people out. */
		match: number;
	};
	/** A PipeWire source name, or null for the default microphone. */
	microphone: string | null;
	/** PipeWire sink names Sail talks and chimes on, all at once. Empty plays on the default output. */
	speakers: string[];
	startMuted: boolean;
	/** What Sail says once after the computer starts. Nothing while `items` is empty. */
	welcome: {
		enabled: boolean;
		/** One thing each, in the user's words, such as "The weather in Antwerp". */
		items: string[];
	};
	/** Lets phones the user paired reach Sail over the network. Nothing listens while it is off. */
	phone: {
		enabled: boolean;
		port: number;
		/** The one address to listen on. Empty listens on every network, for near addresses only. */
		host: string;
	};
	/** The user's own commands by name: a phrase, and the steps Sail then takes. */
	routines: Routines;
	tools: {
		/** MCP servers by name, in Claude Code's format plus Sail's own fields. */
		servers: Record<string, McpServer>;
		/** Markdown and text files Claude may read. A path in the home folder starts with ~/. */
		files: string[];
		/** Where to look something up: the town for the weather, the file with the tasks. */
		sources: Source[];
		t3: boolean;
		desktop: boolean;
		/** Lull Music's MCP server, `lull-music-mcp`. */
		music: boolean;
		/** Claude may look up what was said in the two minutes before a request. */
		recall: boolean;
	};
}

/** Sail's own small model hears requests without the name, short orders, plain questions and commands. */
export const usesIntent = (c: Config): boolean =>
	c.withoutName ||
	c.tools.music ||
	c.tools.desktop ||
	c.tools.sources.length > 0 ||
	Object.keys(c.routines).length > 0;

export const DEFAULT_CONFIG: Config = {
	wakeWords: ['sail'],
	wakeUp: true,
	withoutName: true,
	provider: 'claude',
	providers: {
		claude: {
			command: 'claude',
			model: 'sonnet',
			effort: null,
			tools: ['WebSearch', 'WebFetch'],
			ready: true
		},
		codex: { command: 'codex', model: null, effort: null },
		antigravity: { command: 'agy', model: null, effort: null }
	},
	listen: { engine: 'moonshine-tiny-en', threads: 1 },
	request: null,
	gate: {
		api: 'ollama',
		url: 'http://127.0.0.1:11434',
		model: null,
		keepAlive: '30m'
	},
	historySize: 500,
	timing: {
		endSilenceMs: 1400,
		openerWaitMs: 7000,
		maxCaptureMs: 60_000,
		followUpMs: 8000,
		conversationMs: 5 * 60_000
	},
	sounds: true,
	soundVolume: 50,
	notifications: true,
	speak: { enabled: true, voice: 'F1', speed: 1, threads: 2, talkOver: true },
	myVoice: { only: false, match: 0.6 },
	microphone: null,
	speakers: [],
	startMuted: false,
	welcome: { enabled: true, items: [] },
	phone: { enabled: false, port: PHONE_PORT, host: '' },
	routines: {},
	tools: {
		servers: {},
		files: [],
		sources: [],
		t3: false,
		desktop: false,
		music: false,
		recall: false
	}
};

const TALK_OVER = { none: 'words', removed: 'pastEcho', heard: null } as const;

export function machineSettings(
	config: Config,
	canSpeak: boolean,
	echo: Echo = 'heard'
): MachineSettings {
	return {
		wake: wakeWords(config.wakeWords),
		wakeUp: config.wakeUp,
		provider: config.provider,
		speak: config.speak.enabled && canSpeak,
		talkOver: config.speak.talkOver ? TALK_OVER[echo] : null,
		recall: config.tools.recall && config.provider === 'claude',
		unasked: unaskedTools(config.tools),
		routines: config.routines,
		...config.timing
	};
}

/** Lays the user's JSON over the defaults. Values of the wrong type are skipped and reported. */
export function parseConfig(raw: unknown): { config: Config; problems: string[] } {
	const problems: string[] = [];
	const merged = merge(DEFAULT_CONFIG as unknown as Json, raw, '', problems) as unknown as Config;
	if (!PROVIDERS.includes(merged.provider)) {
		problems.push(`provider: "${merged.provider}" is not one of ${PROVIDERS.join(', ')}`);
		merged.provider = DEFAULT_CONFIG.provider;
	}
	for (const id of PROVIDERS) {
		const own = merged.providers[id];
		if (own.effort === null || EFFORTS.includes(own.effort)) continue;
		problems.push(`providers.${id}.effort: "${own.effort}" is not one of ${EFFORTS.join(', ')}`);
		own.effort = null;
	}
	const isName = (w: unknown) => typeof w === 'string' && normalize(w) && w.trim().length <= 40;
	if (!merged.wakeWords.every(isName)) {
		problems.push('wakeWords: every entry must be a name of at most 40 characters');
		merged.wakeWords = DEFAULT_CONFIG.wakeWords;
	}
	const listen = parseSpeech(merged.listen, 'listen', problems);
	merged.listen = listen ?? DEFAULT_CONFIG.listen;
	merged.request = parseSpeech(merged.request, 'request', problems);
	merged.tools.servers = parseServers(merged.tools.servers, problems);
	if (!merged.tools.files.every((f) => typeof f === 'string' && /^(~\/|\/)/.test(f))) {
		problems.push('tools.files: every entry must be a path that starts with / or ~/');
		merged.tools.files = [];
	}
	merged.tools.sources = parseSources(merged.tools.sources, problems);
	if (!VOICES.includes(merged.speak.voice)) {
		problems.push(`speak.voice: "${merged.speak.voice}" is not one of ${VOICES.join(', ')}`);
		merged.speak.voice = DEFAULT_CONFIG.speak.voice;
	}
	const { min, max } = SPEED_RANGE;
	if (!(merged.speak.speed >= min && merged.speak.speed <= max)) {
		problems.push(`speak.speed: ${merged.speak.speed} is not between ${min} and ${max}`);
		merged.speak.speed = DEFAULT_CONFIG.speak.speed;
	}
	if (!(merged.soundVolume >= 1 && merged.soundVolume <= 100)) {
		problems.push(`soundVolume: ${merged.soundVolume} is not between 1 and 100`);
		merged.soundVolume = DEFAULT_CONFIG.soundVolume;
	}
	const { match } = merged.myVoice;
	if (!(match >= MATCH_RANGE.min && match <= MATCH_RANGE.max)) {
		problems.push(
			`myVoice.match: ${match} is not between ${MATCH_RANGE.min} and ${MATCH_RANGE.max}`
		);
		merged.myVoice.match = DEFAULT_CONFIG.myVoice.match;
	}
	merged.speak.threads = Math.max(1, Math.floor(merged.speak.threads) || 1);
	if (!merged.speakers.every((s) => typeof s === 'string' && s.trim())) {
		problems.push('speakers: every entry must be the name of an output device');
		merged.speakers = [];
	}
	merged.speakers = [...new Set(merged.speakers)];
	const { items } = merged.welcome;
	const isItem = (i: unknown) => typeof i === 'string' && !!i.trim() && i.length <= 300;
	if (items.length > 12 || !items.every(isItem)) {
		problems.push('welcome.items: at most 12 lines of text, each at most 300 characters');
		merged.welcome.items = [];
	}
	if (!isPort(merged.phone.port)) {
		problems.push(`phone.port: ${merged.phone.port} is not between 1024 and 65535`);
		merged.phone.port = DEFAULT_CONFIG.phone.port;
	}
	// Falling back to every network would open more than was asked for.
	if (merged.phone.host && !isHost(merged.phone.host)) {
		problems.push(`phone.host: "${merged.phone.host}" is not an address, so phones are off`);
		merged.phone = { ...merged.phone, host: '', enabled: false };
	}
	merged.routines = parseRoutines(merged.routines, problems);
	return { config: merged, problems };
}

const SHERPA_ENGINES = ['moonshine-tiny-en', 'moonshine-base-en', 'parakeet-v3'] as const;
const WHISPER_MODELS = ['whisper-large-v3-turbo', 'whisper-small', 'whisper-base'] as const;
/** A second thread hears a sentence about 150 ms sooner, for a third more processor time. */
export const PARAKEET_THREADS = 2;

function parseSpeech(v: unknown, where: string, problems: string[]): SpeechConfig | null {
	if (v === null) return null;
	if (!isObject(v)) {
		problems.push(`${where}: expected an object or null`);
		return null;
	}
	const threads = typeof v.threads === 'number' && v.threads >= 1 ? Math.floor(v.threads) : null;
	if ((SHERPA_ENGINES as readonly unknown[]).includes(v.engine)) {
		const engine = v.engine as (typeof SHERPA_ENGINES)[number];
		return { engine, threads: threads ?? (engine === 'parakeet-v3' ? PARAKEET_THREADS : 1) };
	}
	if (v.engine === 'whisper.cpp') {
		const model = (WHISPER_MODELS as readonly unknown[]).includes(v.model)
			? (v.model as (typeof WHISPER_MODELS)[number])
			: 'whisper-large-v3-turbo';
		return {
			engine: 'whisper.cpp',
			server: typeof v.server === 'string' && v.server ? v.server : 'whisper-server',
			model,
			language: typeof v.language === 'string' && v.language ? v.language : 'auto',
			threads: threads ?? 4
		};
	}
	problems.push(
		`${where}.engine: "${String(v.engine)}" is not one of ${[...SHERPA_ENGINES, 'whisper.cpp'].join(', ')}`
	);
	return null;
}

/** Settings replaced as a whole rather than merged key by key. */
const WHOLE = new Set([
	'listen',
	'request',
	'gate.model',
	'microphone',
	'providers.claude.effort',
	'providers.codex.model',
	'providers.codex.effort',
	'providers.antigravity.model',
	'providers.antigravity.effort',
	'tools.servers',
	'routines'
]);

function merge(base: Json, over: unknown, at: string, problems: string[]): Json {
	if (over === undefined) return structuredClone(base);
	if (!isObject(over)) {
		problems.push(`${at || 'config'}: expected an object`);
		return structuredClone(base);
	}
	const out: Json = structuredClone(base);
	for (const [key, value] of Object.entries(over)) {
		const where = at ? `${at}.${key}` : key;
		if (!(key in base)) {
			problems.push(`${where}: unknown setting, ignored`);
			continue;
		}
		const current = base[key];
		if (WHOLE.has(where)) {
			out[key] = structuredClone(value);
		} else if (isObject(current)) {
			out[key] = merge(current, value, where, problems);
		} else if (Array.isArray(current) ? Array.isArray(value) : typeof value === typeof current) {
			out[key] = structuredClone(value);
		} else {
			problems.push(
				`${where}: expected ${Array.isArray(current) ? 'a list' : typeof current}, ignored`
			);
		}
	}
	return out;
}
