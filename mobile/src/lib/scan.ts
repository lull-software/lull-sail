import jsQR from 'jsqr';
import { parseInvite, type Invite } from '../../../src/core/phones.ts';

const LOOK_EVERY_MS = 150;
/** Smaller pictures are read faster, and a code that fills the frame stays sharp. */
const WIDTH = 640;

/** Shows the camera in the video until it sees a pairing code. Returns what turns it off. */
export async function scan(
	video: HTMLVideoElement,
	found: (invite: Invite) => void
): Promise<() => void> {
	const stream = await navigator.mediaDevices.getUserMedia({
		video: { facingMode: 'environment', width: { ideal: 1280 } }
	});
	let timer: ReturnType<typeof setTimeout> | undefined;
	const stop = () => {
		clearTimeout(timer);
		for (const track of stream.getTracks()) track.stop();
		video.srcObject = null;
	};
	video.srcObject = stream;
	await video.play();
	const canvas = document.createElement('canvas');
	const picture = canvas.getContext('2d', { willReadFrequently: true })!;
	const look = () => {
		canvas.width = WIDTH;
		canvas.height = Math.round((WIDTH * video.videoHeight) / video.videoWidth) || WIDTH;
		picture.drawImage(video, 0, 0, canvas.width, canvas.height);
		const { data, width, height } = picture.getImageData(0, 0, canvas.width, canvas.height);
		const invite = parseInvite(jsQR(data, width, height)?.data ?? '');
		if (!invite) return void (timer = setTimeout(look, LOOK_EVERY_MS));
		stop();
		found(invite);
	};
	look();
	return stop;
}
