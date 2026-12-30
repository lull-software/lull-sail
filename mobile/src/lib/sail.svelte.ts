import { failureReason } from '../../../src/core/messages.ts';
import type { PairingCode } from '../../../src/core/phones.ts';
import type { Steering } from '../../../src/core/machine/state.ts';
import { stopsRing } from '../../../src/core/machine/timers.ts';
import type { RunningTimer, ServerEvent, Status } from '../../../src/core/protocol.ts';
import { languageOf, quietReply, spokenAnswer } from '../../../src/core/spoken.ts';
import type { TimerSteering } from '../../../src/core/timers/timers.ts';
import type { Turn, TurnRecord } from '../../../src/core/types.ts';
import { Commands } from './commands.svelte.ts';
import { codeOf, SailLink, SailVoice, type Permission } from './native.ts';
import * as pc from './pc.ts';
import { Timers } from './timers.svelte.ts';

// What the app knows: the PC, what it last said, and the button.

const RETRY_MS = 3000;
const ALIVE_MS = 15_000;
/** The native side gives up before this. A call it never answers ends here. */
const CONNECT_MS = 15_000;
/** A shorter press is a tap by someone who does not know to hold it. */
const TAP_MS = 350;
const MAX_PRESS_MS = 60_000;

export type Connection = 'starting' | 'unpaired' | 'connecting' | 'connected' | 'away' | 'removed';
export type Tab = 'talk' | 'commands' | 'history' | 'settings';
export type Lang = 'en' | 'nl';
/** A timer of this phone, or of the PC. */
export type ShownTimer = RunningTimer & { here: boolean };
const TAGS: Record<Lang, string> = { en: 'en-US', nl: 'nl-NL' };

/** Nothing secret goes here: web storage is not for keys. */
function stored<T extends string>(name: string, values: readonly T[], fallback: T): T {
	const value = localStorage.getItem(name) as T | null;
	return value && values.includes(value) ? value : fallback;
}

class Sail {
	connection = $state<Connection>('starting');
	pcName = $state('');
	status = $state.raw<Status | null>(null);
	history = $state.raw<TurnRecord[]>([]);
	tab = $state<Tab>('talk');
	/** The button: idle, held, or the PC is writing down what was said. */
	button = $state<'idle' | 'held' | 'writing'>('idle');
	/** The words so far while the button is held, when the phone writes them down. */
	heard = $state('');
	microphone = $state<Permission>('prompt');
	speaking = $state(false);
	/** One line for the user, gone at the next thing they do. */
	notice = $state('');
	readAloud = $state(stored('voice', ['on', 'off'], 'on') === 'on');
	lang = $state<Lang>(
		stored('lang', ['en', 'nl'], navigator.language.startsWith('nl') ? 'nl' : 'en')
	);

	/** The last exchange, on this phone or on the PC. */
	turn = $derived<Turn | null>(this.status?.turn ?? null);
	question = $derived(this.status?.question ?? null);
	commands = new Commands(
		{
			on: () => this.readAloud,
			hush: () => void this.hush(),
			speak: (text, lang) => this.#say(text, lang)
		},
		(on) => void SailVoice.awake({ on })
	);
	timers = new Timers();
	timerList = $derived.by((): ShownTimer[] => {
		// A PC with an older Sail has none.
		const there = (this.connection === 'connected' && this.status?.timers) || [];
		return [
			...this.timers.shown.map((t) => ({ ...t, here: true })),
			...there.map((t) => ({ ...t, endsAt: this.#here(t.endsAt), here: false }))
		];
	});
	/** The command under way, on this phone or on the PC. */
	running = $derived.by(() => {
		if (this.commands.running) return { ...this.commands.running, here: true };
		const there = this.connection === 'connected' ? this.status?.routine : null;
		if (!there) return null;
		return { ...there, endsAt: this.#here(there.endsAt), here: false };
	});
	/** A time on the PC's clock, on this phone's. */
	#here = (at: number | null) => at && at - this.commands.ahead;
	busy = $derived(this.turn?.status === 'thinking' || this.turn?.status === 'transcribing');

	/** The request this phone sent. Only its answer is read out here. */
	#mine: string | null = null;
	#retry: ReturnType<typeof setTimeout> | undefined;
	/** The attempt to connect that is under way. */
	#attempt: Promise<void> | null = null;
	#alive: ReturnType<typeof setInterval> | undefined;
	#release: ReturnType<typeof setTimeout> | undefined;
	#opening: Promise<boolean> | null = null;
	#pressedAt = 0;

	async start() {
		await pc.listen({ onEvent: (e) => this.#onEvent(e), onClosed: () => this.#lost() });
		await SailVoice.addListener('heard', ({ text }) => {
			if (this.button === 'held') this.heard = text;
		});
		await SailVoice.addListener('failed', () => {
			this.button = 'idle';
			this.notice = 'Say that again.';
		});
		document.addEventListener('visibilitychange', () =>
			document.hidden ? this.#leave() : void this.#back()
		);
		const { pc: name } = await SailLink.saved();
		if (name) void this.commands.start();
		await this.timers.start();
		if (!name) {
			this.connection = 'unpaired';
			return;
		}
		this.pcName = name;
		await this.#back();
	}

	// ---- the connection ----

	/** The screen went off or another app came up: no microphone, no voice, no connection. */
	#leave() {
		this.#stopTrying();
		this.#dropPress();
		if (this.commands.running && !this.commands.running.paused) {
			this.commands.steer('pause');
			this.notice = 'Paused while the app was away.';
		}
		void this.hush();
		pc.dropAll();
		void SailLink.close();
		if (this.connection === 'connected') this.connection = 'connecting';
	}

	async #back() {
		void this.timers.back();
		void SailVoice.microphone().then(({ state }) => (this.microphone = state));
		if (this.connection !== 'unpaired' && this.connection !== 'removed') await this.connect();
	}

	#stopTrying() {
		clearTimeout(this.#retry);
		clearInterval(this.#alive);
	}

	connect = async () => {
		this.#stopTrying();
		if (this.connection !== 'away') this.connection = 'connecting';
		const mine = (this.#attempt = this.#reach());
		try {
			await mine;
		} catch (e) {
			// A later attempt goes on.
			if (this.#attempt !== mine) return;
			if (codeOf(e) === 'not_paired') this.#removed();
			else this.#lost();
		} finally {
			if (this.#attempt === mine) this.#attempt = null;
		}
	};

	async #reach() {
		let limit: ReturnType<typeof setTimeout> | undefined;
		const stuck = new Promise<never>((_, reject) => {
			limit = setTimeout(() => reject(new Error('No answer.')), CONNECT_MS);
		});
		const pc = await Promise.race([SailLink.connect(), stuck]).finally(() => clearTimeout(limit));
		await this.#connected(pc);
	}

	/** Whether the PC is there, once an attempt that is under way has ended. */
	async #isThere(): Promise<boolean> {
		if (this.connection === 'connecting') {
			this.notice = `Connecting to ${this.pcName}.`;
			await (this.#attempt?.catch(() => {}) ?? this.connect());
		}
		return this.connection === 'connected';
	}

	async #connected({ pc: name }: { pc: string }) {
		this.pcName = name;
		this.status = await pc.call('subscribe');
		this.history = await pc.call('history', { limit: 100 });
		this.connection = 'connected';
		if (!this.commands.running) this.notice = '';
		void this.syncCommands();
		clearInterval(this.#alive);
		this.#alive = setInterval(() => {
			pc.call('status').catch(() => {
				void SailLink.close();
				this.#lost();
			});
		}, ALIVE_MS);
	}

	#lost() {
		if (this.connection === 'unpaired' || this.connection === 'removed') return;
		this.#stopTrying();
		if (document.hidden) return;
		if (this.connection !== 'away') {
			this.connection = 'away';
			if (!this.commands.running) this.notice = '';
			if (this.button === 'writing') this.button = 'idle';
		}
		this.#retry = setTimeout(this.connect, RETRY_MS);
	}

	#removed() {
		this.#stopTrying();
		this.#clear();
		this.connection = 'removed';
		void SailLink.forget();
	}

	pair = async (at: PairingCode & { hosts: string[]; port: number }) => {
		const paired = await SailLink.pair({ ...at });
		this.tab = 'talk';
		await this.#connected(paired);
		this.microphone = (await SailVoice.microphone()).state;
	};

	forget = async () => {
		this.#stopTrying();
		this.connection = 'unpaired';
		this.#clear();
		await SailLink.forget();
	};

	#clear() {
		this.#dropPress();
		void this.commands.forget();
		void this.hush();
		pc.dropAll();
		this.status = null;
		this.history = [];
		this.pcName = this.notice = '';
		this.#mine = null;
		this.tab = 'talk';
	}

	#onEvent(event: ServerEvent) {
		if (event.event === 'status') {
			this.status = event.data;
			return;
		}
		const turn = event.data;
		this.history = [...this.history.filter((t) => t.id !== turn.id), turn].slice(-100);
		// It may have made a command.
		void this.syncCommands();
		if (turn.id !== this.#mine) return;
		this.#mine = null;
		void this.#readOut(turn);
	}

	// ---- the button ----

	press = async () => {
		if (this.button !== 'idle' || !this.canTalk) return;
		this.notice = this.heard = '';
		void this.hush();
		this.timers.hush();
		if (this.microphone !== 'granted') {
			this.microphone = (await SailVoice.askMicrophone()).state;
			this.notice =
				this.microphone === 'granted'
					? 'Hold the button and talk.'
					: 'Without the microphone you can still type.';
			return;
		}
		this.button = 'held';
		this.#pressedAt = Date.now();
		this.#release = setTimeout(this.release, MAX_PRESS_MS);
		this.#opening = SailVoice.start({ lang: TAGS[this.lang] }).then(
			({ by }) => {
				if (by === 'phone' || this.connection === 'connected') return true;
				this.#dropPress();
				this.notice = 'Without your PC this phone cannot write down speech. Type it instead.';
				return false;
			},
			async (e) => {
				this.button = 'idle';
				this.notice = 'The microphone did not open.';
				if (codeOf(e) === 'no_microphone') this.microphone = (await SailVoice.microphone()).state;
				return false;
			}
		);
	};

	release = async () => {
		if (this.button !== 'held') return;
		clearTimeout(this.#release);
		const tapped = Date.now() - this.#pressedAt < TAP_MS;
		this.button = 'writing';
		try {
			if (!(await this.#opening)) return;
			if (tapped) {
				await SailVoice.drop();
				this.notice = 'Hold the button while you talk.';
				return;
			}
			const said = await SailVoice.stop();
			const text = 'text' in said ? said.text : await pc.transcribe(said.audio);
			if (text.trim()) await this.said(text.trim());
			else this.notice = 'Sail heard nothing. Try again.';
		} catch (e) {
			this.notice = codeOf(e) === 'unreachable' ? 'The PC did not get that.' : (e as Error).message;
		} finally {
			if (this.button === 'writing') this.button = 'idle';
			this.heard = '';
		}
	};

	#dropPress() {
		clearTimeout(this.#release);
		if (this.button === 'idle') return;
		this.button = 'idle';
		this.heard = '';
		void SailVoice.drop();
	}

	/** Timers and some commands also work while the PC is away. */
	get canTalk() {
		return this.connection === 'connected' || this.connection === 'away';
	}

	syncCommands = () => this.commands.sync().catch(() => {});

	run = async (name: string) => {
		this.notice = '';
		this.tab = 'talk';
		if (this.commands.fits(name)) return this.commands.run(name);
		if (await this.#isThere()) return this.#try(pc.call('runRoutine', { name }));
		this.notice = `"${name}" needs ${this.pcName}, and that is away.`;
	};

	steer = (how: Steering) =>
		this.commands.running
			? this.commands.steer(how)
			: void this.#try(pc.call('steerRoutine', { do: how }));

	steerTimer = (timer: ShownTimer, how: TimerSteering) =>
		timer.here
			? this.timers.steer([timer.id], how)
			: void this.#try(pc.call('steerTimer', { do: how, id: timer.id }));

	/** "Stop" while a timer rings, here or on the PC. */
	#ringStopped(text: string): boolean {
		const stops = this.timerList.some((t) => t.ringing) && stopsRing(text, this.commands.wake);
		if (!stops) return false;
		for (const timer of this.timerList)
			if (timer.ringing || (stops === 'all' && timer.here)) this.steerTimer(timer, 'stop');
		return true;
	}

	/** "Next" or "pause" to the command under way. */
	#guided(text: string): boolean {
		if (this.commands.said(text)) return true;
		const how = this.running && this.commands.guide(text);
		if (!how) return false;
		if (how !== 'left') this.steer(how === 'skip' || how === 'leave' ? 'next' : how);
		return true;
	}

	/**
	 * Everything the user says or types here passes through this. The user's own commands and the
	 * timers go in front of the PC's provider.
	 */
	said = async (text: string) => {
		this.notice = '';
		if (this.#ringStopped(text) || this.#guided(text)) return;
		const command = await this.commands
			.meant(text, this.connection === 'connected')
			.catch(() => null);
		if (command !== null) return this.run(command);
		const timer = this.timers.order(text, this.commands.wake);
		if (timer) {
			const quiet = quietReply(timer.reply);
			this.notice = quiet ?? timer.reply;
			if (quiet === null && this.readAloud)
				void this.#say(timer.reply, languageOf(timer.reply, this.lang));
			return;
		}
		if (!(await this.#isThere())) {
			this.notice = `That needs ${this.pcName}, and that is away.`;
			throw new pc.PcError('away', this.notice);
		}
		try {
			this.#mine = (await pc.call('say', { text })).turnId;
		} catch (e) {
			this.notice = (e as Error).message;
			throw e;
		}
	};

	// ---- answers ----

	async #readOut(turn: TurnRecord) {
		if (!this.readAloud || document.hidden || this.button !== 'idle') return;
		const words =
			turn.status === 'failed'
				? failureReason(turn)
				: turn.status === 'done' && quietReply(turn.reply) === null
					? spokenAnswer(turn)
					: '';
		if (!words) return;
		this.speaking = true;
		await this.#say(words, languageOf(words, this.lang));
		this.speaking = false;
	}

	/** One after the other: the answer first, then what a command says. Never into a held button. */
	#say(text: string, lang: Lang): Promise<void> {
		return (this.#talk = this.#talk.then(async () => {
			if (this.button !== 'idle' || document.hidden) return;
			await SailVoice.speak({ text, lang: TAGS[lang] }).catch((e: Error) => {
				this.notice = e.message;
			});
		}));
	}
	#talk: Promise<void> = Promise.resolve();

	hush = () => SailVoice.hush();

	#try = async (request: Promise<Status>) => {
		this.notice = '';
		try {
			this.status = await request;
		} catch (e) {
			this.notice = (e as Error).message;
		}
	};
	answer = (allow: boolean, choice?: number) =>
		this.#try(pc.call('answer', { allow, choice, question: this.question?.id }));
	cancel = () => this.#try(pc.call('cancel'));
	setMuted = (muted: boolean) => this.#try(pc.call(muted ? 'mute' : 'unmute'));

	setReadAloud(on: boolean) {
		this.readAloud = on;
		localStorage.setItem('voice', on ? 'on' : 'off');
		if (!on) void this.hush();
	}

	setLang(lang: Lang) {
		this.lang = lang;
		localStorage.setItem('lang', lang);
	}

	openSettings = () => SailVoice.openSettings();
}

export const sail = new Sail();
