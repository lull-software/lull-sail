import type { Routines } from './routine.ts';

/** Commands to start from. The user changes them before they are saved. */
export const EXAMPLES: Routines = {
	"Let's get to work": {
		enabled: true,
		phrases: ["Wake up! Let's get to work"],
		steps: [
			{ do: 'open', app: 'Firefox' },
			{ do: 'music', play: 'Focus' },
			{ do: 'say', text: 'Everything is open. Good luck today.' }
		]
	},
	Workout: {
		enabled: true,
		phrases: ['Start my workout'],
		steps: [
			{ do: 'say', text: "Let's go. Three exercises." },
			{ do: 'exercise', name: 'Squats', sets: 3, reps: 12, rest: 60 },
			{ do: 'exercise', name: 'Push-ups', sets: 3, reps: 10, rest: 60 },
			{ do: 'exercise', name: 'Plank', sets: 2, seconds: 45, rest: 30 },
			{ do: 'say', text: 'Well done. Drink some water.' }
		]
	},
	'Take a break': {
		enabled: true,
		phrases: ["I'm taking a break"],
		steps: [
			{ do: 'music', play: 'pause' },
			{ do: 'say', text: 'Enjoy your break. I will call you in ten minutes.' },
			{ do: 'wait', seconds: 600 },
			{ do: 'say', text: 'Your ten minutes are over.' }
		]
	},
	'Good night': {
		enabled: true,
		phrases: ['Good night, see you tomorrow'],
		steps: [
			{ do: 'music', play: 'pause' },
			{ do: 'ask', request: 'What is in my calendar tomorrow morning?' },
			{ do: 'volume', percent: 20 }
		]
	}
};
