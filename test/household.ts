import { machineSettings, type Config } from '../src/core/config.ts';
import { NONE, ruleGate } from '../src/core/gate.ts';
import { step } from '../src/core/machine/machine.ts';
import { guideIn, phraseIn } from '../src/core/machine/routine.ts';
import { shown } from '../src/core/machine/shown.ts';
import {
	initialState,
	room,
	type Effect,
	type Event,
	type MachineSettings,
	type State
} from '../src/core/machine/state.ts';
import type { Alike } from '../src/core/routines/phrase.ts';
import type { GateVerdict } from '../src/core/types.ts';

const S = 1000;

/** A room: what is said in it goes through the gate and the machine, as in the daemon. */
export function household(config: Config, settings: Partial<MachineSettings> = {}, alike?: Alike) {
	let state: State = initialState(
		{ ...machineSettings(config, true), talkOver: null, ...settings },
		false
	);
	let n = 0;
	let id = 0;
	let now = 1_000 * S;
	let effects: Effect[] = [];
	const timers = new Map<string, number>();
	const apply = (event: Event) => {
		const next = step(state, event, { now, newId: () => `id${++n}` });
		state = next.state;
		effects.push(...next.effects);
		for (const e of next.effects) {
			if (e.type === 'timer') timers.set(e.timer, e.at);
			if (e.type === 'clearTimer') timers.delete(e.timer);
		}
	};
	const pass = (seconds: number) => {
		const until = now + seconds * S;
		for (;;) {
			const due = [...timers].filter(([, at]) => at <= until).sort((a, b) => a[1] - b[1])[0];
			if (!due) break;
			timers.delete(due[0]);
			now = Math.max(now, due[1]);
			apply({ type: 'timeout', timer: due[0] as never });
		}
		now = until;
	};
	return {
		apply,
		pass,
		/** Says something that takes a second. */
		say(text: string) {
			const start = now;
			apply({ type: 'speechStart' });
			now += S;
			const guide = guideIn(state, text);
			const phrase = phraseIn(state, text, start, alike);
			let verdict: GateVerdict | null;
			if (guide) verdict = { route: 'ask', complete: true, by: 'routine', steer: guide };
			else if (phrase && 'routine' in phrase) {
				verdict = { route: 'ask', complete: true, by: 'routine', routine: phrase };
			} else {
				const { phase } = state;
				const gated = phase.kind === 'listening' || phase.kind === 'followup';
				const rule = gated
					? (ruleGate(text, state.settings.wake, false, room(state, now)) as GateVerdict)
					: null;
				verdict = phrase ? { ...(rule ?? NONE), begun: phrase.begun } : rule;
			}
			apply({ type: 'heard', utterance: { id: ++id, text, at: now }, verdict });
		},
		/** What Sail was asked to do since the last look. */
		did() {
			const seen = effects;
			effects = [];
			return seen.flatMap((e) =>
				e.type === 'act'
					? [`${e.act.do} ${Object.values(e.act)[1]}`]
					: e.type === 'speak'
						? [`say ${e.text}`]
						: e.type === 'run'
							? [`ask ${e.turn.heard}`]
							: e.type === 'timeUp'
								? [`time up ${e.timer.seconds}`]
								: e.type === 'sound' && e.sound === 'ring'
									? ['ring']
									: []
			);
		},
		acted() {
			const doing = state.routine?.doing;
			if (doing?.kind === 'act') apply({ type: 'acted', id: doing.id });
		},
		spoken() {
			if (state.phase.kind === 'talking') apply({ type: 'spoken', id: state.phase.id });
		},
		get state() {
			return state;
		},
		get routine() {
			return shown(state).routine;
		},
		get now() {
			return now;
		}
	};
}
