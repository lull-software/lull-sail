import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';

// The three native parts of the app, written for each system in android/ and ios/. A failed call
// rejects with a `code`.

/** The encrypted connection to the PC. It keeps the phone's key and never gives it out. */
export interface LinkPlugin {
	/** `pc` is the name of the PC this phone is paired with. Missing when there is none. */
	saved(): Promise<{ pc?: string }>;
	pair(options: {
		hosts: string[];
		port: number;
		pin: string;
		secret: string;
	}): Promise<{ pc: string }>;
	connect(): Promise<{ pc: string }>;
	send(options: { line: string }): Promise<void>;
	close(): Promise<void>;
	forget(): Promise<void>;
	addListener(
		event: 'line',
		listener: (data: { line: string }) => void
	): Promise<PluginListenerHandle>;
	addListener(event: 'closed', listener: () => void): Promise<PluginListenerHandle>;
}

export type Permission = 'granted' | 'denied' | 'prompt' | 'prompt-with-rationale';

/** The microphone, the recognizer on the phone itself and the phone's own voice. */
export interface VoicePlugin {
	microphone(): Promise<{ state: Permission }>;
	askMicrophone(): Promise<{ state: Permission }>;
	openSettings(): Promise<void>;
	/** `by` says who writes it down. "pc" when this phone has no recognizer of its own. */
	start(options: { lang: string }): Promise<{ by: 'phone' | 'pc' }>;
	/** The words, or base64 of 16 kHz mono 16-bit sound for the PC. */
	stop(): Promise<{ text: string } | { audio: string }>;
	drop(): Promise<void>;
	speak(options: { text: string; lang: string }): Promise<void>;
	hush(): Promise<void>;
	/** Keeps the screen on, for a workout. */
	awake(options: { on: boolean }): Promise<void>;
	addListener(
		event: 'heard',
		listener: (data: { text: string }) => void
	): Promise<PluginListenerHandle>;
	/** The recognizer stopped while the button was held. */
	addListener(event: 'failed', listener: () => void): Promise<PluginListenerHandle>;
}

/** Rings when a timer is up, also when the app is closed by then. */
export interface TimersPlugin {
	/** Whether Sail may show notifications. */
	allowed(): Promise<{ state: Permission }>;
	ask(): Promise<{ state: Permission }>;
	/** All the timers that run, in place of the ones before. `at` is in ms since 1970. */
	plan(options: { timers: { id: number; title: string; at: number }[] }): Promise<void>;
	/** Ends the ring of these timers. */
	hush(options: { ids: number[] }): Promise<void>;
}

export const SailLink = registerPlugin<LinkPlugin>('SailLink');
export const SailVoice = registerPlugin<VoicePlugin>('SailVoice');
export const SailTimers = registerPlugin<TimersPlugin>('SailTimers');

export const codeOf = (e: unknown): string => (e as { code?: string } | null)?.code ?? 'failed';
