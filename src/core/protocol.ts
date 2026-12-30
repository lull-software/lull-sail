import type { Config } from './config.ts';
import type { McpServer } from './servers/server.ts';
import type { RecentSpeech, Steering } from './machine/state.ts';
import type { TimerSteering } from './timers/timers.ts';
import type { Routines } from './routines/routine.ts';
import type { ProviderModel } from './provider-models.ts';
import type { ServerCheck } from './servers/check.ts';
import type { ProviderId, Question, RouteId, Turn, TurnRecord } from './types.ts';

// The daemon's API: JSON objects, one per line, over a Unix socket only the user can open
// ($XDG_RUNTIME_DIR/lull-sail/daemon.sock). The app, the bar widget and the CLI all
// use it. See docs/protocol.md.

export const PROTOCOL_VERSION = 1;

/** Something the user may need to fix: a missing model, a microphone that failed, ... */
export interface Problem {
	code: string;
	message: string;
}

export type PhaseName = 'listening' | 'capturing' | 'thinking' | 'followup' | 'talking';

export interface Stats {
	startedAt: number;
	/** Audio received, in seconds. */
	audioSeconds: number;
	/** Audio the loudness gate passed on to voice detection. The rest cost almost nothing. */
	vadSeconds: number;
	/** Stretches of speech transcribed. */
	utterances: number;
	speechSeconds: number;
	/** Utterances the gate sent on: the wake word, an idea phrase or the local model said yes. */
	gated: number;
	/** Utterances that needed the local model. */
	modelCalls: number;
	/** Requests sent to a provider. */
	turns: number;
	/** The daemon's own CPU time since it started, and its share of one core over the last minute. */
	cpuSeconds: number;
	cpuPercent: number;
	rssMb: number;
}

export interface Status {
	version: string;
	protocol: number;
	pid: number;
	name: string;
	muted: boolean;
	/** Someone is talking right now (voice detected). Never says what. */
	speaking: boolean;
	phase: PhaseName;
	route: RouteId | null;
	provider: ProviderId;
	/** The request being captured, as heard so far. */
	draft: { route: RouteId; text: string } | null;
	/** The turn in progress, or else the last one. */
	turn: Turn | null;
	question: Question | null;
	routine: RunningRoutine | null;
	/** The user's timers, the one that is up first at the top. */
	timers: RunningTimer[];
	myVoice: MyVoice;
	/** How many phones are paired, and how many are connected now. */
	phones: { paired: number; connected: number };
	problems: Problem[];
	/** voice: the model and voice that read answers aloud, or null when answers are not read. */
	engines: { listen: string; request: string | null; gate: string | null; voice: string | null };
	/** A model the daemon is downloading, in bytes: a listening model or the voice. */
	download: { model: string; done: number; total: number } | null;
	stats: Stats;
}

/** One of the user's own commands, while Sail carries it out. */
export interface RunningRoutine {
	name: string;
	/** The step it is at, from 1, out of `steps`. */
	step: number;
	steps: number;
	/** The step in a few words. */
	label: string;
	/** When the time of this step is up, in ms since 1970. Null when it has none, or is paused. */
	endsAt: number | null;
	/** How much of that time is left while it is paused, in ms. Null when it is not. */
	left: number | null;
	/** How long this step takes in all, in seconds, or null. */
	seconds: number | null;
	paused: boolean;
	/** It goes on once the user says that they are ready, or with `next`. */
	waiting: boolean;
	/** It has an exercise in it, so the user steers it by voice without the name. */
	workout: boolean;
	/** The set of an exercise it is at, from 1. `each` is what one set takes: "12 reps". */
	set: { at: number; of: number; each: string } | null;
	/** What comes after this in a few words, or null when this is the end. */
	next: string | null;
}

/** A timer the user set. */
export interface RunningTimer {
	id: string;
	/** What it is for, or null. */
	name: string | null;
	/** What it was set to. */
	seconds: number;
	/** When its time is up, in ms since 1970. Null while it is paused. */
	endsAt: number | null;
	/** How much time is left while it is paused, in ms. Null when it is not. */
	left: number | null;
	/** Its time is up, and it rings until it is stopped or for a minute. */
	ringing: boolean;
}

/** Whether Sail answers only the user. No sound, no words and no voiceprint, only numbers. */
export interface MyVoice {
	only: boolean;
	/** Sail knows the user's voice, and one it must never take for it. */
	taught: boolean;
	other: boolean;
	/** The user is reading sentences out. */
	teaching: { who: Speaking; done: number; total: number } | null;
	/** The last speech Sail compared: `score` is up to 1, and `match` says Sail took it for the user. */
	last: { score: number; match: boolean; at: number } | null;
}

export type Speaking = 'me' | 'other';

/** An output device: a PipeWire sink. */
export interface Speaker {
	/** The node name, as `speakers` in the config holds it. */
	name: string;
	/** The name people know it by, such as "Scarlett 4i4 4th Gen Analog Surround 2.1". */
	description: string;
	/** It is the system's default output right now. */
	default: boolean;
	/** False for a picked device that is not there now, such as a speaker that is switched off. */
	connected: boolean;
}

/** A T3 Code thread, as `t3 thread list` describes it. */
export interface T3Thread {
	id: string;
	title: string;
	/** The title of its project in T3 Code. */
	project: string;
	/** As T3 Code says it, such as `running`, `idle`, `completed`, `failed` or `interrupted`. */
	status: string;
	/** The agent asked the user something and waits for the answer. */
	waitingForInput: boolean;
	/** The user marked it done. */
	settled: boolean;
	snoozed: boolean;
	/** In ms since 1970. */
	updatedAt: number;
	/** Opens the thread in T3 Code. Always https. */
	link: string | null;
}

/** A phone that may reach Sail over the network. */
export interface Phone {
	id: string;
	name: string;
	/** In ms since 1970. */
	addedAt: number;
	connected: boolean;
}

export const MODEL_FILES = ['weights.bin', 'vocab.txt'] as const;
export type ModelFile = (typeof MODEL_FILES)[number];

export interface PhoneCommands {
	/** The user's own commands that are on. */
	routines: Routines;
	/** What Sail is called. */
	names: string[];
	/** The model the PC tells commands apart with, or null while it has none. */
	model: string | null;
	/** The PC's clock, which `endsAt` in a running command follows. */
	now: number;
}

/** What pairs one phone, once, until `expiresAt`. Show it to nobody else. */
export interface PairingInvite {
	/** To type by hand, with one of `hosts`. */
	code: string;
	/** What the QR code holds: the code and every address. */
	qr: string;
	hosts: string[];
	port: number;
	expiresAt: number;
	/** The command that opens the port, when the firewall looks closed. */
	firewall: string | null;
}

export interface Methods {
	status: { params: void; result: Status };
	/** Answers with the status, then sends events on the same connection. */
	subscribe: { params: void; result: Status };
	mute: { params: void; result: Status };
	unmute: { params: void; result: Status };
	toggle: { params: void; result: Status };
	cancel: { params: void; result: Status };
	/**
	 * A typed request. With `aloud`, it starts a conversation as if it was spoken: Sail reads the
	 * answer aloud and listens for a follow-up.
	 */
	say: { params: { text: string; route?: RouteId; aloud?: boolean }; result: { turnId: string } };
	/** Says the welcome now, as Sail does once after the computer starts. */
	welcome: { params: void; result: { turnId: string } };
	/**
	 * Starts one of the user's own commands, also one that is off. It ends the one under way. `busy`
	 * while Sail works on a request.
	 */
	runRoutine: { params: { name: string }; result: Status };
	/** Steers the command under way. Does nothing while there is none. */
	steerRoutine: { params: { do: Steering }; result: Status };
	/** Starts a timer of 1 second to 24 hours. `busy` when 20 run already. */
	setTimer: { params: { seconds: number; name?: string }; result: Status };
	/** Pauses a timer, lets it go on or ends it. Without `id`, all of them. */
	steerTimer: { params: { do: TimerSteering; id?: string }; result: Status };
	history: { params: { limit?: number } | void; result: TurnRecord[] };
	clearHistory: { params: void; result: null };
	config: { params: void; result: ConfigInfo };
	/**
	 * Merges settings into the config file and applies them. A server in `tools.servers` and a
	 * routine in `routines` replace the one with their name, and null removes it.
	 */
	configure: { params: { patch: Record<string, unknown> }; result: ConfigInfo };
	/** Reads the config file again. */
	reload: { params: void; result: ConfigInfo };
	/** Asks the user before a tool changes something. Answers once the user did, or after a minute. */
	ask: {
		params: { title: string; detail: string; tool?: string; choices?: string[] };
		/** `choice` is the one the user picked, counted from 1. */
		result: { allow: boolean; reason: string; choice?: number };
	};
	/** `question` is the id of the one the user saw, so a late answer never lands on the next. */
	answer: { params: { allow: boolean; choice?: number; question?: string }; result: Status };
	/** Says a sample sentence in the configured voice. `cancel` stops it. */
	previewVoice: { params: void; result: Status };
	/** Plays the listening chime at `soundVolume`. Silent while `sounds` is off. */
	previewSound: { params: void; result: Status };
	/**
	 * Learns a voice from the next sentences it hears, and answers once it has enough. `status` tells
	 * how far it is, and `cancel` stops it. After `me`, Sail answers only that voice.
	 */
	teachVoice: { params: { who?: Speaking } | void; result: Status };
	/** Deletes what Sail learned and turns `myVoice.only` off. */
	forgetVoice: { params: void; result: Status };
	/** The output devices connected now and the picked ones that are not, by description. */
	speakers: { params: void; result: Speaker[] };
	/** Towns by that name for the weather in `tools.sources`, the best known first. */
	towns: { params: { name: string }; result: string[] };
	/** The models the provider in use offers, for `providers.<provider>.model`. */
	models: { params: void; result: ProviderModel[] };
	/** The T3 Code threads that changed in the last week, newest first. Needs `tools.t3`. */
	threads: { params: void; result: T3Thread[] };
	/**
	 * Starts MCP servers and tells what they offer. Takes up to 90 seconds, because a server may
	 * have to be downloaded first. Without `servers`, checks the ones that are on in the config.
	 */
	checkServers: {
		params: { servers?: Record<string, McpServer> };
		result: Record<string, ServerCheck>;
	};
	/** Signs in to an MCP server on the web, in the browser. Answers when the user is done. */
	signIn: { params: { name: string; server: McpServer }; result: null };
	/** Forgets that sign-in, or stops one under way. */
	signOut: { params: { name: string }; result: null };
	/**
	 * For Sail's MCP server, with `tools.recall`: what was said in the two minutes before the
	 * request Sail works on. Fails while it works on none.
	 */
	recent: { params: void; result: RecentSpeech[] };
	/**
	 * Writes down one press of the button on a phone: base64 of 16 kHz mono 16-bit sound, at most
	 * 60 seconds, in parts. `more` says another part follows, and only the last answers with text.
	 */
	transcribe: { params: { audio: string; more?: boolean }; result: { text: string | null } };
	/** What a phone needs to know to start the user's own commands. */
	commands: { params: void; result: PhoneCommands };
	/** The command a sentence means, for a phone that cannot run the model itself. */
	whichCommand: { params: { text: string }; result: { name: string | null } };
	/** A part of the model that tells which command was meant, for a phone to run it. */
	modelFile: {
		params: { model: string; file: ModelFile; from: number };
		/** `size` is that of the whole file in bytes, and `data` base64. */
		result: { size: number; data: string };
	};
	phones: { params: void; result: Phone[] };
	/** Starts pairing one phone. Needs `phone.enabled`. A new code replaces the last. */
	pairPhone: { params: void; result: PairingInvite };
	/** Lets a phone in no longer and cuts it off at once. */
	removePhone: { params: { id: string }; result: null };
}

export type Method = keyof Methods;

export interface ConfigInfo {
	path: string;
	config: Config;
	problems: string[];
}

export interface Request {
	id: number | string;
	method: Method;
	params?: unknown;
}

export type Response =
	{ id: number | string; result: unknown } | { id: number | string | null; error: Problem };

export type ServerEvent =
	| { event: 'status'; data: Status }
	/** A turn finished: answered, failed or cancelled. */
	| { event: 'turn'; data: TurnRecord };

/** The longest line either side may send. */
export const MAX_LINE = 256 * 1024;
