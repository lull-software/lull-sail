import { failureReason } from '../../../src/core/messages.ts';
import type { PairingCode } from '../../../src/core/phones.ts';
import type { ServerEvent, Status } from '../../../src/core/protocol.ts';
import { languageOf, quietReply, spokenAnswer } from '../../../src/core/spoken.ts';
import type { Turn, TurnRecord } from '../../../src/core/types.ts';
import { codeOf, SailLink, SailVoice, type Microphone } from './native.ts';
import * as pc from './pc.ts';

// What the app knows: the PC, what it last said, and the button.

const RETRY_MS = 3000;
const ALIVE_MS = 15_000;
/** A shorter press is a tap by someone who does not know to hold it. */
const TAP_MS = 350;
const MAX_PRESS_MS = 60_000;

export type Connection = 'starting' | 'unpaired' | 'connecting' | 'connected' | 'away' | 'removed';
export type Tab = 'talk' | 'history' | 'settings';
export type Lang = 'en' | 'nl';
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
	microphone = $state<Microphone>('prompt');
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
	busy = $derived(this.turn?.status === 'thinking' || this.turn?.status === 'transcribing');

	/** The request this phone sent. Only its answer is read out here. */
	#mine: string | null = null;
	#retry: ReturnType<typeof setTimeout> | undefined;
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
		void this.hush();
		pc.dropAll();
		void SailLink.close();
		if (this.connection === 'connected') this.connection = 'connecting';
	}

	async #back() {
		this.microphone = (await SailVoice.microphone()).state;
		if (this.connection !== 'unpaired' && this.connection !== 'removed') await this.connect();
	}

	#stopTrying() {
		clearTimeout(this.#retry);
		clearInterval(this.#alive);
	}

	connect = async () => {
		this.#stopTrying();
		if (this.connection !== 'away') this.connection = 'connecting';
		try {
			await this.#connected(await SailLink.connect());
		} catch (e) {
			if (codeOf(e) === 'not_paired') return this.#removed();
			this.#lost();
		}
	};

	async #connected({ pc: name }: { pc: string }) {
		this.pcName = name;
		this.status = await pc.call('subscribe');
		this.history = await pc.call('history', { limit: 100 });
		this.connection = 'connected';
		this.notice = '';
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
		this.connection = 'away';
		this.notice = '';
		if (this.button === 'writing') this.button = 'idle';
		this.#retry = setTimeout(this.connect, RETRY_MS);
	}

	#removed() {
		this.#stopTrying();
		this.#clear();
		this.connection = 'removed';
		void SailLink.forget();
	}

	pair = async (at: PairingCode & { hosts: string[]; port: number }) => {
		await this.#connected(await SailLink.pair({ ...at }));
		this.microphone = (await SailVoice.microphone()).state;
		this.tab = 'talk';
	};

	forget = async () => {
		this.#stopTrying();
		this.connection = 'unpaired';
		this.#clear();
		await SailLink.forget();
	};

	#clear() {
		this.#dropPress();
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
		if (turn.id !== this.#mine) return;
		this.#mine = null;
		void this.#readOut(turn);
	}

	// ---- the button ----

	press = async () => {
		if (this.button !== 'idle' || this.connection !== 'connected') return;
		this.notice = this.heard = '';
		void this.hush();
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
			() => true,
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

	/**
	 * Everything the user says or types here passes through this. Orders the phone can carry out
	 * by itself go in front of the PC.
	 */
	said = async (text: string) => {
		this.notice = '';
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
		try {
			await SailVoice.speak({ text: words, lang: TAGS[languageOf(words, this.lang)] });
		} catch (e) {
			this.notice = (e as Error).message;
		} finally {
			this.speaking = false;
		}
	}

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
