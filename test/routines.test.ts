import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, machineSettings, parseConfig } from '../src/core/config.ts';
import { NONE, ruleGate } from '../src/core/gate.ts';
import { step } from '../src/core/machine/machine.ts';
import { phraseIn } from '../src/core/machine/routine.ts';
import { shown } from '../src/core/machine/shown.ts';
import {
	initialState,
	room,
	type Effect,
	type Event,
	type MachineSettings,
	type State
} from '../src/core/machine/state.ts';
import type { Routine } from '../src/core/routines/routine.ts';
import type { GateVerdict } from '../src/core/types.ts';
import { mergePatch } from '../src/engine/config-file.ts';

const S = 1000;
const { config, problems } = parseConfig({
	routines: {
		work: {
			phrases: ["Wake up! Let's get to work", 'focus time'],
			steps: [
				{ do: 'open', app: 'Firefox' },
				{ do: 'music', play: 'Focus' },
				{ do: 'say', text: 'Good luck today.' }
			]
		},
		workout: {
			phrases: ['start my workout'],
			steps: [
				{ do: 'exercise', name: 'Squats', sets: 2, reps: 10, rest: 60 },
				{ do: 'wait', seconds: 5 },
				{ do: 'exercise', name: 'Plank', sets: 1, seconds: 30, rest: 20 }
			]
		},
		news: {
			phrases: ['tell me what is new'],
			steps: [
				{ do: 'ask', request: 'What is the news?' },
				{ do: 'open', app: 'Mail' }
			]
		},
		off: {
			enabled: false,
			phrases: ['this one is turned off'],
			steps: [{ do: 'wait', seconds: 1 }]
		}
	}
});

/** A room: what is said in it goes through the gate and the machine, as in the daemon. */
function household(settings: Partial<MachineSettings> = {}) {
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
			const phrase = phraseIn(state, text, start);
			let verdict: GateVerdict | null;
			if (phrase && 'routine' in phrase) {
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

const talked = (r: ReturnType<typeof household>) => {
	r.say('We were just talking about dinner.');
	r.pass(1);
};

describe('the phrase of a routine', () => {
	it('starts its steps, one after the other', () => {
		const r = household();
		talked(r);
		r.say("Wake up! Let's get to work.");
		expect(r.did()).toEqual(['open Firefox']);
		expect(r.routine).toMatchObject({ name: 'work', step: 1, steps: 3, label: 'Open Firefox' });
		r.acted();
		expect(r.did()).toEqual(['music Focus']);
		r.acted();
		expect(r.did()).toEqual(['say Good luck today.']);
		expect(shown(r.state).phase).toBe('talking');
		r.spoken();
		expect(r.routine).toBeNull();
		expect(r.state.phase.kind).toBe('listening');
	});

	it('counts when a pause cuts it in two, also when the first half is a call by itself', () => {
		for (const quiet of [false, true]) {
			for (const pause of [0.6, 2, 3.5]) {
				const r = household();
				if (!quiet) talked(r);
				r.say('Wake up!');
				r.pass(pause);
				expect(r.did()).toEqual([]);
				r.say("Let's get to work.");
				expect(r.did()).toEqual(['open Firefox']);
				expect(r.state.phase.kind).toBe('listening');
			}
		}
	});

	it('leaves the first half alone when the rest does not follow in time', () => {
		const talking = household();
		talked(talking);
		talking.say('Wake up!');
		talking.pass(6);
		talking.say("Let's get to work.");
		expect(talking.did()).toEqual([]);

		const quiet = household();
		quiet.say('Wake up!');
		quiet.pass(5);
		expect(quiet.did()).toEqual(['ask Wake up!']);
	});

	it('counts after the name, in one breath, after a pause and in front of it', () => {
		for (const said of [
			["Hey Sail, wake up, let's get to work"],
			['Hey Sail', "wake up let's get to work"],
			['Hey Sail, wake up', "let's get to work"],
			['Sale, focus time'],
			['Focus time, Sail'],
			['Hey Sail, focus time please'],
			['We should go. Hey Sail, focus time']
		]) {
			const r = household();
			talked(r);
			for (const part of said) {
				r.say(part);
				r.pass(1);
			}
			expect(r.did(), said.join(' ... ')).toEqual(['open Firefox']);
		}
	});

	it('needs the name when it is short, and some silence when it is not long', () => {
		const r = household();
		talked(r);
		r.say('Focus time.');
		r.say('Start my workout.');
		expect(r.did()).toEqual([]);
		r.pass(4);
		r.say('Focus time.');
		expect(r.did()).toEqual([]);
		r.pass(4);
		r.say('Start my workout.');
		expect(r.did()).toEqual(['say Squats, set 1 of 2. 10 reps.']);
	});

	it('does not count inside other words, or when the routine is off', () => {
		const r = household({ wakeUp: false });
		for (const said of [
			"Wake up, let's get to work on time tomorrow",
			"I said wake up let's get to work",
			"Let's get to work",
			'Wake up, let us get to work',
			'This one is turned off'
		]) {
			r.pass(10);
			r.say(said);
		}
		r.pass(10);
		expect(r.did()).toEqual([]);
	});

	it('starts from a follow-up, and is not heard while Sail talks on speakers', () => {
		const r = household();
		r.apply({ type: 'typed', text: 'how far is the moon', route: 'ask', aloud: true });
		const { phase } = r.state;
		const turnId = phase.kind === 'thinking' ? phase.turn.id : '';
		r.apply({ type: 'replyDone', turnId, text: 'Far away.', sessionId: 's' });
		r.did();
		expect(r.state.phase.kind).toBe('talking');
		r.spoken();
		expect(r.state.phase.kind).toBe('followup');
		r.say("Wake up, let's get to work");
		expect(r.did()).toEqual(['open Firefox']);
	});
});

describe('a routine under way', () => {
	it('stops on "stop", on cancel and on mute', () => {
		const stops: ((r: ReturnType<typeof household>) => void)[] = [
			(r) => r.say('Stop.'),
			(r) => r.say('Sail, stop'),
			(r) => r.apply({ type: 'cancel' }),
			(r) => r.apply({ type: 'mute' }),
			(r) => r.apply({ type: 'steer', do: 'stop' })
		];
		for (const stop of stops) {
			for (const talking of [true, false]) {
				const r = household();
				r.apply({ type: 'routine', name: 'workout' });
				if (!talking) r.spoken();
				stop(r);
				expect(r.routine).toBeNull();
				expect(r.state.phase.kind).toBe('listening');
				r.did();
				r.pass(600);
				expect(r.did()).toEqual([]);
			}
		}
	});

	it('waits with its next step until a request of the user is over', () => {
		const r = household();
		r.apply({ type: 'steer', do: 'next' });
		r.apply({ type: 'routine', name: 'workout' });
		r.spoken();
		r.apply({ type: 'steer', do: 'next' });
		r.spoken();
		expect(r.routine).toMatchObject({ label: 'Rest', endsAt: r.now + 60 * S });
		r.pass(55);
		r.did();
		r.say('Hey Sail, how far is the moon?');
		r.pass(10);
		expect(r.did()).toEqual(['ask Hey Sail, how far is the moon?']);
		const { phase } = r.state;
		const turnId = phase.kind === 'thinking' ? phase.turn.id : '';
		r.apply({ type: 'replyDone', turnId, text: 'Far away.', sessionId: 's' });
		expect(r.did()).toEqual(['say Far away.']);
		r.spoken();
		expect(r.did()).toEqual(['say Squats, set 2 of 2. 10 reps.']);
	});

	it('cancels a request of the user before it stops the routine', () => {
		const r = household();
		r.apply({ type: 'routine', name: 'workout' });
		r.spoken();
		r.say('Hey Sail, how far is the moon?');
		r.say('Never mind.');
		expect(r.state.phase.kind).toBe('listening');
		expect(r.routine).toMatchObject({ name: 'workout', waiting: true });
	});

	it('pauses, goes on with the time that was left, and goes back', () => {
		const r = household();
		r.apply({ type: 'routine', name: 'workout' });
		r.apply({ type: 'steer', do: 'next' });
		r.spoken();
		r.pass(20);
		r.apply({ type: 'steer', do: 'pause' });
		expect(r.routine).toMatchObject({ label: 'Rest', paused: true, endsAt: null });
		r.pass(300);
		r.apply({ type: 'steer', do: 'resume' });
		expect(r.routine).toMatchObject({ paused: false, endsAt: r.now + 40 * S });
		r.did();
		r.apply({ type: 'steer', do: 'back' });
		expect(r.did()).toEqual(['say Squats, set 1 of 2. 10 reps.']);
		expect(r.routine).toMatchObject({ step: 1, waiting: true });
	});

	it('goes on when a step never answers, and ends by itself', () => {
		const r = household({ speak: false });
		r.apply({ type: 'routine', name: 'work' });
		r.pass(45);
		expect(r.did()).toEqual(['open Firefox', 'music Focus']);
		r.pass(45);
		expect(r.routine).toBeNull();
	});

	it('has no rest after the last set of all', () => {
		const r = household({ speak: false });
		r.apply({ type: 'routine', name: 'workout' });
		r.apply({ type: 'steer', do: 'next' });
		r.pass(60);
		r.apply({ type: 'steer', do: 'next' });
		expect(r.routine).toMatchObject({ step: 1, label: 'Rest' });
		r.pass(65);
		expect(r.routine).toMatchObject({ step: 3, label: 'Plank', endsAt: r.now + 30 * S });
		r.pass(30);
		expect(r.routine).toBeNull();
	});
});

describe('a step that asks the provider', () => {
	const asks = (start: (r: ReturnType<typeof household>) => void) => {
		const r = household();
		talked(r);
		start(r);
		const { phase } = r.state;
		const turnId = phase.kind === 'thinking' ? phase.turn.id : '';
		r.apply({
			type: 'ask',
			id: 'q',
			title: 'Open an app',
			detail: '',
			tool: 'mcp__lull__open_app'
		});
		return { r, turnId, question: shown(r.state).question };
	};

	it('lets tools that change something ask first when it began without the name', () => {
		expect(asks((r) => r.say('Tell me what is new')).question).not.toBeNull();
		expect(asks((r) => r.say('Hey Sail, tell me what is new')).question).toBeNull();
		expect(asks((r) => r.apply({ type: 'routine', name: 'news' })).question).toBeNull();
	});

	it('goes on with the next step after the answer, also after a failure', () => {
		const { r, turnId } = asks((x) => x.apply({ type: 'routine', name: 'news' }));
		expect(r.did()).toEqual(['ask What is the news?']);
		r.apply({ type: 'replyDone', turnId, text: 'Nothing new.', sessionId: 's' });
		expect(r.did()).toEqual(['say Nothing new.']);
		r.spoken();
		expect(r.did()).toEqual(['open Mail']);

		const failed = asks((x) => x.apply({ type: 'routine', name: 'news' }));
		failed.r.did();
		const error = { code: 'limit', message: '' };
		failed.r.apply({ type: 'replyFailed', turnId: failed.turnId, error });
		expect(failed.r.did()).toEqual(['open Mail']);
	});

	it('stops with the routine', () => {
		const { r } = asks((x) => x.apply({ type: 'routine', name: 'news' }));
		r.apply({ type: 'cancel' });
		expect(r.state.phase.kind).toBe('listening');
		expect(r.routine).toBeNull();
	});
});

describe('routines in the config', () => {
	const good: Routine = {
		enabled: true,
		phrases: ['good night house'],
		steps: [{ do: 'volume', percent: 20 }]
	};
	const wrong = (routines: unknown) => {
		const parsed = parseConfig({ routines });
		expect(parsed.config.routines).toEqual({});
		return parsed.problems.join('; ');
	};

	it('are read, with nothing in them by default', () => {
		expect(problems).toEqual([]);
		expect(DEFAULT_CONFIG.routines).toEqual({});
		expect(parseConfig({ routines: { bed: good } }).config.routines).toEqual({ bed: good });
	});

	it('are left out and reported when something is wrong with them', () => {
		expect(wrong([])).toContain('expected an object');
		expect(wrong({ x: { ...good, steps: [] } })).toContain('steps');
		expect(wrong({ x: { ...good, steps: [{ do: 'run', command: 'rm' }] } })).toContain('step 1');
		expect(wrong({ x: { ...good, steps: [{ do: 'volume', percent: 101 }] } })).toContain('percent');
		expect(wrong({ x: { ...good, phrases: ['?!'] } })).toContain('phrases');
		expect(wrong({ x: { ...good, phrases: ['Stop!'] } })).toContain('Sail needs "Stop!" itself');
		const both = { do: 'exercise', name: 'Plank', reps: 1, seconds: 1 };
		expect(wrong({ x: { ...good, steps: [both] } })).toContain('either reps or seconds');
	});

	it('cannot share a phrase', () => {
		const twice = parseConfig({
			routines: { a: good, b: { ...good, phrases: ['Good night, house!'] } }
		});
		expect(Object.keys(twice.config.routines)).toEqual(['a']);
		expect(twice.problems.join()).toContain('already belongs to "a"');
	});

	it('are replaced as a whole by a patch, and removed by null', () => {
		const raw = { routines: { a: { ...good }, b: { ...good } } };
		const next = { phrases: ['x y z'], steps: good.steps };
		expect(mergePatch(raw, { routines: { a: next, b: null } })).toEqual({ routines: { a: next } });
	});
});
