import { callDaemon } from '../client.ts';
import type { RunningTimer, Status } from '../core/protocol.ts';
import { duration } from '../core/timers/countdown.ts';
import { timerTitle } from '../core/timers/plan.ts';
import { TIMER_STEERING, type TimerSteering } from '../core/timers/timers.ts';
import type { Tool } from './mcp.ts';

// The timers for Claude, for what Sail does not read itself: "stop the music and set a timer".

interface Daemon {
	status(): Promise<Status>;
	set(params: { seconds: number; name?: string }): Promise<Status>;
	steer(params: { do: TimerSteering; id?: string }): Promise<Status>;
}

const socket: Daemon = {
	status: () => callDaemon('status'),
	set: (params) => callDaemon('setTimer', params),
	steer: (params) => callDaemon('steerTimer', params)
};

const clock = (ms: number) =>
	new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

function line(t: RunningTimer, now: number): string {
	const left = duration(Math.max(0, Math.ceil(((t.endsAt ?? now) - now) / 1000)));
	const state = t.ringing
		? 'rings now'
		: t.endsAt === null
			? `paused with ${duration(Math.ceil(t.left! / 1000))} left`
			: `${left} left, rings at ${clock(t.endsAt)}`;
	return `${t.id}: ${timerTitle(t)}, set to ${duration(t.seconds)}, ${state}`;
}

const list = ({ timers }: Status) =>
	timers.length ? timers.map((t) => line(t, Date.now())).join('\n') : 'No timer runs.';

export const timerTools = (daemon: Daemon = socket): Tool[] => [
	{
		name: 'list_timers',
		description: 'Lists the timers that run on this computer, each with its id.',
		inputSchema: { type: 'object', properties: {} },
		annotations: { readOnlyHint: true },
		call: async () => `It is ${clock(Date.now())}.\n${list(await daemon.status())}`
	},
	{
		name: 'set_timer',
		description: 'Starts a timer that rings on this computer when its time is up.',
		inputSchema: {
			type: 'object',
			properties: {
				seconds: { type: 'integer', description: 'How long, from 1 second to 24 hours.' },
				name: { type: 'string', description: 'What it is for in a word or two, such as "pasta".' }
			},
			required: ['seconds']
		},
		call: async ({ seconds, name }) =>
			list(await daemon.set({ seconds: seconds as number, name: name as string | undefined }))
	},
	{
		name: 'change_timer',
		description: 'Pauses a timer, lets it go on or stops it. Without an id, all of them.',
		inputSchema: {
			type: 'object',
			properties: {
				do: { type: 'string', enum: TIMER_STEERING },
				id: { type: 'string', description: 'From list_timers.' }
			},
			required: ['do']
		},
		call: async ({ do: how, id }) =>
			list(await daemon.steer({ do: how as TimerSteering, id: id as string | undefined }))
	}
];
