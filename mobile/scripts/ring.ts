import fs from 'node:fs';
import path from 'node:path';
import { encodeWav } from '../../src/engine/audio.ts';
import { RATE, samplesOf } from '../../src/engine/feedback.ts';

// Makes the ring of a timer from the PC's: one for the app, and one that goes on for the
// notification, which plays its sound only once. Part of the build, so no sound is in the repo.

const EVERY_S = 3;
/** iOS plays its own sound in place of one over 30 s. */
const RINGS = 10;
const LOUDEST = 0.9;

const root = path.join(import.meta.dirname, '..');
const ring = samplesOf('ring', 100);
const peak = ring.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
const loud = ring.map((v) => (v / peak) * LOUDEST);

const long = new Float32Array((RINGS - 1) * EVERY_S * RATE + loud.length);
for (let i = 0; i < RINGS; i++) long.set(loud, i * EVERY_S * RATE);

for (const [file, samples] of [
	['src/ring.wav', loud],
	['android/app/src/main/res/raw/ring.wav', long],
	['ios/App/App/ring.wav', long]
] as const) {
	const to = path.join(root, file);
	fs.mkdirSync(path.dirname(to), { recursive: true });
	fs.writeFileSync(to, encodeWav(samples, RATE));
}
