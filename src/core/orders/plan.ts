import type { Amount, QuickCommand } from './command.ts';

// What an order comes down to, from what plays now and how loud it is.

/** Points of volume. The provider's instructions name the same steps. */
const STEP: Record<Amount, number> = { bit: 8, normal: 15, lot: 30 };

/** The volume an order asks for, from where it stands. Null when that changes nothing. */
export function volumeStep(command: QuickCommand, volume: number): number | null {
	if (Number.isNaN(volume)) return null;
	if (command.do === 'volume_set') return command.percent;
	if (command.do !== 'volume_up' && command.do !== 'volume_down') return null;
	const step = command.do === 'volume_up' ? STEP[command.amount] : -STEP[command.amount];
	const wanted = Math.max(0, Math.min(100, volume + step));
	return wanted === volume ? null : wanted;
}

export interface QuickPlan {
	/** Lull Music's tools to run, in order. None for a question about the song. */
	calls: [tool: string, args: Record<string, unknown>][];
	reply: string;
	/** For the provider, which was not asked. Never a song title: those come from other people. */
	note: string;
}

/**
 * How to carry out a command, from what Lull Music's `now_playing` says. Null when it does not fit
 * how things stand, such as "louder" while nothing plays: the user may mean something else.
 */
export function quickPlan(command: QuickCommand, nowPlaying: string): QuickPlan | null {
	const now = /^(Playing|Starting|Paused on|Stopped on) (".*"(?: by .*)?), on [^,]+\.$/m.exec(
		nowPlaying
	);
	if (!now) return null;
	const nl = command.lang === 'nl';
	if (command.do === 'song') {
		const song = nl ? now[2]!.replace(/" by (?!.*" by )/, '" van ') : now[2]!;
		return { calls: [], reply: `${song}.`, note: 'told them which song it is' };
	}
	const plays = now[1] === 'Playing' || now[1] === 'Starting';
	if (plays === (command.do === 'resume')) return null;
	switch (command.do) {
		case 'pause':
			return {
				calls: [['pause', {}]],
				reply: nl ? '✓ Muziek op pauze.' : '✓ Music paused.',
				note: 'paused the music'
			};
		case 'resume':
			return {
				calls: [['resume', {}]],
				reply: nl ? '✓ De muziek speelt weer.' : '✓ Music playing again.',
				note: 'resumed the music'
			};
		case 'next':
			return {
				calls: [['next_track', {}]],
				reply: nl ? '✓ Volgend nummer.' : '✓ Next song.',
				note: 'skipped to the next song'
			};
		case 'previous': {
			// Further than three seconds in, the first step back only goes to the start of the song.
			const at = /^At (\d+(?::\d+)+)/m.exec(nowPlaying)?.[1] ?? '0:00';
			const back: QuickPlan['calls'][0] = ['previous_track', {}];
			return {
				calls: at > '0:02' || at.length > 4 ? [back, back] : [back],
				reply: nl ? '✓ Vorig nummer.' : '✓ Previous song.',
				note: 'went back to the previous song'
			};
		}
		case 'volume_set':
		case 'volume_up':
		case 'volume_down': {
			const volume = Number(/^Volume (\d+) %/m.exec(nowPlaying)?.[1] ?? NaN);
			const percent = volumeStep(command, volume);
			if (percent === null) return null;
			return {
				calls: [['set_volume', { percent }]],
				reply: nl ? `✓ Muziek op ${percent}%.` : `✓ Music at ${percent}%.`,
				note: `changed the music's volume from ${volume}% to ${percent}%`
			};
		}
	}
}
