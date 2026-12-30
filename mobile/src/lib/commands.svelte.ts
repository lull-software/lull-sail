import { DEFAULT_CONFIG, machineSettings } from '../../../src/core/config.ts';
import { step } from '../../../src/core/machine/machine.ts';
import {
	initialState,
	type Effect,
	type Event,
	type State,
	type Steering,
	type TimerName
} from '../../../src/core/machine/state.ts';
import { shownRoutine } from '../../../src/core/machine/routine.ts';
import type { PhoneCommands, RunningRoutine } from '../../../src/core/protocol.ts';
import { meantPhrase } from '../../../src/core/routines/phrase.ts';
import { fitsPhone } from '../../../src/core/routines/routine.ts';
import { isHush } from '../../../src/core/phrases.ts';
import { guideWord, type Guide } from '../../../src/core/routines/steering.ts';
import { wakeWords } from '../../../src/core/wake-name.ts';
import type { IntentModel } from '../../../src/engine/intent.ts';
import { forgetModel, loadModel } from './model.ts';
import { call, PcError } from './pc.ts';

// The user's own commands on this phone: which one a sentence means, and the ones that need no
// PC, led by the same state machine as on the PC.

const SAVED = 'commands';
const NONE: PhoneCommands = { routines: {}, names: [], model: null, now: 0 };

interface Voice {
	/** The user wants to hear it. */
	on(): boolean;
	/** Resolves once it was said, or cut off. */
	speak(text: string, lang: 'en' | 'nl'): Promise<void>;
	hush(): void;
}

export class Commands {
	#known = $state.raw<PhoneCommands>(NONE);
	list = $derived(
		Object.entries(this.#known.routines).map(([name, routine]) => ({
			name,
			phrases: routine.phrases,
			here: fitsPhone(routine)
		}))
	);
	/** The command this phone leads now. */
	running = $state.raw<RunningRoutine | null>(null);
	/** Where commands in other words are understood. */
	model = $state<'phone' | 'loading' | 'pc'>('pc');
	/** How far the PC's clock is ahead of this one. */
	ahead = 0;

	#intent: IntentModel | null = null;
	#state: State | null = null;
	#timers = new Map<TimerName, ReturnType<typeof setTimeout>>();
	#lastId = 0;
	#voice: Voice;
	#changed: (running: boolean) => void;

	constructor(voice: Voice, changed: (running: boolean) => void) {
		this.#voice = voice;
		this.#changed = changed;
	}

	/** What the PC said last time, for while it is away. */
	async start() {
		try {
			this.#known = { ...NONE, ...JSON.parse(localStorage.getItem(SAVED) ?? '{}') };
			await this.#load(false);
		} catch {
			// The PC tells again once it is there.
		}
	}

	/** Asks the PC what the commands are now, and for its model when this phone has another one. */
	async sync() {
		this.#known = await call('commands');
		this.ahead = this.#known.now - Date.now();
		localStorage.setItem(SAVED, JSON.stringify(this.#known));
		if (this.model !== 'loading') await this.#load(true);
	}

	async forget() {
		this.stop();
		this.#known = NONE;
		this.#intent = null;
		this.#loaded = null;
		this.model = 'pc';
		localStorage.removeItem(SAVED);
		await forgetModel().catch(() => {});
	}

	/** The model that was tried. One that failed for another reason than the PC stays that way. */
	#loaded: string | null = null;
	async #load(pc: boolean) {
		const { model } = this.#known;
		if (model !== null && this.#loaded === model) return;
		this.model = 'loading';
		try {
			this.#intent = await loadModel(model, { pc });
			this.#loaded = this.#intent && model;
		} catch (e) {
			this.#intent = null;
			this.#loaded = e instanceof PcError ? null : model;
			console.warn('No model on this phone:', (e as Error).message);
		}
		this.model = this.#intent ? 'phone' : 'pc';
	}

	/** What Sail is called. */
	get wake() {
		return wakeWords(this.#known.names);
	}

	/** The command a sentence means, asking the PC when this phone cannot tell. */
	async meant(text: string, pc: boolean): Promise<string | null> {
		if (!this.list.length) return null;
		const found = meantPhrase(text, this.#known.routines, this.wake, this.#intent?.alike);
		if (found || this.#intent || !pc) return found;
		return (await call('whichCommand', { text })).name;
	}

	fits = (name: string): boolean => {
		const routine = this.#known.routines[name];
		return routine !== undefined && fitsPhone(routine);
	};

	/** What a sentence such as "next" or "pause" does to the command under way. */
	guide = (text: string): Guide | null =>
		guideWord(text, this.wake)?.guide ?? (isHush(text, this.wake) ? 'stop' : null);

	run(name: string) {
		const config = { ...DEFAULT_CONFIG, routines: this.#known.routines };
		this.stop();
		this.#state = initialState(
			{ ...machineSettings(config, this.#voice.on()), wake: this.wake },
			false
		);
		this.#apply({ type: 'routine', name });
	}

	steer = (how: Steering) => this.#apply({ type: 'steer', do: how });

	/** True when the sentence was for the command this phone leads. */
	said(text: string): boolean {
		const steer = this.guide(text);
		if (!this.running || !steer) return false;
		this.#apply({
			type: 'heard',
			utterance: { id: ++this.#lastId, text, at: Date.now() },
			verdict: { route: 'ask', complete: true, by: 'routine', steer }
		});
		return true;
	}

	stop() {
		if (this.running) this.steer('stop');
	}

	#apply(event: Event) {
		if (!this.#state) return;
		const { state, effects } = step(this.#state, event, {
			now: Date.now(),
			newId: () => String(++this.#lastId)
		});
		this.#state = state;
		for (const effect of effects) this.#perform(effect);
		this.running = this.#state && shownRoutine(this.#state);
		this.#changed(this.running !== null && !this.running.paused);
	}

	#perform(effect: Effect) {
		switch (effect.type) {
			case 'timer':
				clearTimeout(this.#timers.get(effect.timer));
				this.#timers.set(
					effect.timer,
					setTimeout(
						() => this.#apply({ type: 'timeout', timer: effect.timer }),
						effect.at - Date.now()
					)
				);
				return;
			case 'clearTimer':
				return clearTimeout(this.#timers.get(effect.timer));
			case 'speak':
				void this.#voice
					.speak(effect.text, effect.lang)
					.then(() => this.#apply({ type: 'spoken', id: effect.id }));
				return;
			case 'hush':
				return this.#voice.hush();
		}
	}
}
