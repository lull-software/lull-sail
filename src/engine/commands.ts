import { callDaemon } from '../client.ts';
import { isObject } from '../core/json.ts';
import { describeStep } from '../core/routines/beats.ts';
import { needsName } from '../core/routines/phrase.ts';
import { parseRoutines, type Routine, type Routines } from '../core/routines/routine.ts';
import { LULL_SERVER } from '../core/servers/server.ts';
import type { Described, Tool } from './mcp.ts';

// The user's own commands, for Claude to make and change by voice. In the code each is a routine.

const SET = `mcp__${LULL_SERVER}__set_command`;
/** What the daemon's `ask` takes. The user must see all of it, so nothing is cut. */
const MAX_DETAIL = 4000;

type Load = () => Promise<Routines>;
type Configure = (patch: Record<string, unknown>) => Promise<unknown>;

const load: Load = async () => (await callDaemon('config')).config.routines;

/** What a call comes down to: the command as it will be saved, or null to remove it. */
function read(input: Record<string, unknown>, saved: Routines): [name: string, Routine | null] {
	const name = typeof input.name === 'string' ? input.name.replace(/\s+/g, ' ').trim() : '';
	const known = Object.keys(saved).find((n) => n.toLowerCase() === name.toLowerCase());
	const current = known ? saved[known]! : null;
	if (input.remove === true) {
		if (!known) throw new Error(`The user has no command called "${name}".`);
		return [known, null];
	}
	const as = known ?? name;
	const next = {
		phrases: input.phrases ?? current?.phrases,
		steps: input.steps ?? current?.steps,
		enabled: typeof input.enabled === 'boolean' ? input.enabled : (current?.enabled ?? true)
	};
	if (!next.phrases || !next.steps) throw new Error('A new command needs phrases and steps.');
	const problems: string[] = [];
	const others = Object.fromEntries(Object.entries(saved).filter(([n]) => n !== as));
	const parsed = parseRoutines({ ...others, [as]: next }, problems)[as];
	if (!parsed) throw new Error(problems.join('; '));
	return [as, parsed];
}

/** The whole command in words, for the user to say yes or no to. */
function described(name: string, routine: Routine | null, saved: Routines): Described {
	if (!routine) return { title: `Remove your command "${name}"`, detail: '' };
	const said = routine.phrases.map(
		(p) => `"${p}"${needsName(p) ? ' (after "Hey Sail", because it is short)' : ''}`
	);
	const detail = [
		...(routine.enabled ? [] : ['It is turned off.']),
		said.length ? `When you say:\n${said.join('\n')}` : 'It starts only from the app.',
		`Sail does this:\n${routine.steps.map((s, i) => `${i + 1}. ${describeStep(s)}`).join('\n')}`
	].join('\n\n');
	if (detail.length > MAX_DETAIL) {
		throw new Error(
			'This command is too long to show in a question. The user can make it in the app.'
		);
	}
	return { title: `${name in saved ? 'Change' : 'Save'} your command "${name}"`, detail };
}

export const describeCommand =
	(routines: Load = load) =>
	async (tool: string, input: Record<string, unknown>): Promise<Described | null> => {
		if (tool !== SET) return null;
		const saved = await routines();
		return described(...read(input, saved), saved);
	};

const STEP = {
	type: 'object',
	properties: {
		do: {
			type: 'string',
			enum: ['say', 'open', 'music', 'volume', 'ask', 'wait', 'exercise'],
			description:
				'say: text. open: app. music: play. volume: percent. ask: request. wait: seconds. ' +
				'exercise: name, sets, reps or seconds, rest.'
		},
		text: { type: 'string', description: 'What Sail says aloud.' },
		app: { type: 'string', description: 'The name of an installed app, as the launcher shows it.' },
		play: {
			type: 'string',
			description: 'A vibe or playlist in Lull Music by its exact name, or "pause" or "resume".'
		},
		percent: { type: 'integer', description: 'The volume of the computer, 0 to 100.' },
		request: {
			type: 'string',
			description: 'A request for you, as the user would say it, with every detail it needs.'
		},
		name: { type: 'string', description: 'The exercise, such as "Squats".' },
		sets: { type: 'integer' },
		reps: { type: 'integer', description: 'Per set. Give this or seconds, never both.' },
		seconds: { type: 'integer', description: 'How long to wait, or how long one set takes.' },
		rest: { type: 'integer', description: 'Seconds of rest after each set.' }
	},
	required: ['do']
};

export function commandTools(
	configure: Configure = (patch) => callDaemon('configure', { patch }),
	routines: Load = load
): Tool[] {
	return [
		{
			name: 'list_commands',
			description: "Lists the user's own commands, each with its phrases and steps.",
			inputSchema: { type: 'object', properties: {} },
			annotations: { readOnlyHint: true },
			call: async () => JSON.stringify(await routines())
		},
		{
			name: 'set_command',
			description:
				"Saves, changes or removes one of the user's own commands. The user sees every phrase and " +
				'step and approves them first.',
			inputSchema: {
				type: 'object',
				properties: {
					name: { type: 'string', description: 'A short name for it, such as "Morning".' },
					phrases: {
						type: 'array',
						items: { type: 'string' },
						description:
							"What the user says to start it, in their own words. All of them, also when it changes. One of four words or more also counts without Sail's name. Two or three ways to say it help Sail understand others."
					},
					steps: { type: 'array', items: STEP, description: 'All the steps, in order.' },
					enabled: { type: 'boolean', description: 'false turns it off and keeps it.' },
					remove: { type: 'boolean', description: 'true removes it.' }
				},
				required: ['name']
			},
			async call(args) {
				if (!isObject(args)) throw new Error('Give a name.');
				const [name, routine] = read(args, await routines());
				await configure({ routines: { [name]: routine } });
				if (!routine) return `Removed "${name}".`;
				const first = routine.phrases[0];
				return first ? `Saved. The user starts it with "${first}".` : 'Saved.';
			}
		}
	];
}
