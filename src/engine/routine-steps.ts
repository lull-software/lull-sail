import type { Act } from '../core/routines/beats.ts';
import { openApp, setLevel } from './desktop.ts';
import { playNamed } from './music.ts';

/** Carries out a step of a routine that needs no provider. Throws what the user can fix. */
export async function carryOut(act: Act): Promise<void> {
	switch (act.do) {
		case 'open':
			return void (await openApp(act.app));
		case 'volume':
			return setLevel(act.percent);
		case 'music':
			return playNamed(act.play, () => openApp('Lull Music'));
	}
}
