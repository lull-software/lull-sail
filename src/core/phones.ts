import { isObject } from './json.ts';
import type { Method } from './protocol.ts';

// What a paired phone may ask of the daemon, and the code that pairs one.

export const PHONE_PORT = 47_800;

/** The part of the socket's API that reaches a phone. Anything else is refused. */
export const PHONE_METHODS = [
	'status',
	'subscribe',
	'say',
	'cancel',
	'mute',
	'unmute',
	'answer',
	'history',
	'transcribe',
	'commands',
	'whichCommand',
	'modelFile',
	'runRoutine',
	'steerRoutine',
	'steerTimer'
] as const satisfies readonly Method[];
export type PhoneMethod = (typeof PHONE_METHODS)[number];

export const isPhoneMethod = (method: unknown): method is PhoneMethod =>
	(PHONE_METHODS as readonly unknown[]).includes(method);

const MAX_PHONE_HISTORY = 100;

/** The parameters of a phone's request, without the ones a phone may not set. */
export function phoneParams(method: PhoneMethod, params: unknown): unknown {
	const p = isObject(params) ? params : {};
	switch (method) {
		// Without `aloud`: the phone reads the answer out, not the speakers in another room.
		case 'say':
			return { text: p.text, route: p.route };
		// A phone sees a question late, so it has to say which one it answers.
		case 'answer':
			return { ...p, question: typeof p.question === 'string' ? p.question : '' };
		case 'history': {
			const limit = typeof p.limit === 'number' && p.limit > 0 ? p.limit : 50;
			return { limit: Math.min(limit, MAX_PHONE_HISTORY) };
		}
		default:
			return p;
	}
}

// ---- the pairing code ----

/** Crockford's base32: no I, L, O or U, so a code read from a screen is typed right. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** 100 bits of the PC's fingerprint. Nobody can make a key that starts the same. */
const PIN_CHARS = 20;
export const PIN_HEX = (PIN_CHARS * 5) / 4;
/** 40 bits, used once and gone after a few minutes or a few wrong guesses. */
const SECRET_CHARS = 8;

export interface PairingCode {
	/** The first PIN_HEX digits of the PC's fingerprint, in hex. */
	pin: string;
	/** Proves to the PC that the phone saw the code. */
	secret: string;
}

export interface Invite extends PairingCode {
	port: number;
	/** Where the PC may be reached, likeliest first. */
	hosts: string[];
}

/** One character of ALPHABET for the low five bits of each byte. */
export const randomSecret = (bytes: Uint8Array): string =>
	Array.from(bytes.subarray(0, SECRET_CHARS), (b) => ALPHABET[b & 31]).join('');

/** As shown on screen: seven groups of four. */
export function codeText({ pin, secret }: PairingCode): string {
	const bits = BigInt(`0x${pin.slice(0, PIN_HEX)}`);
	let text = '';
	for (let i = PIN_CHARS - 1; i >= 0; i--) text += ALPHABET[Number((bits >> BigInt(i * 5)) & 31n)];
	return (text + secret).match(/.{4}/g)!.join('-');
}

export function parseCode(text: string): PairingCode | null {
	const chars = text.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
	if (chars.length !== PIN_CHARS + SECRET_CHARS) return null;
	if ([...chars].some((c) => !ALPHABET.includes(c))) return null;
	let bits = 0n;
	for (const c of chars.slice(0, PIN_CHARS)) bits = (bits << 5n) | BigInt(ALPHABET.indexOf(c));
	return { pin: bits.toString(16).padStart(PIN_HEX, '0'), secret: chars.slice(PIN_CHARS) };
}

const SCHEME = 'lull-sail:';

/** What the QR code holds. */
export const inviteText = (invite: Invite): string =>
	`${SCHEME}${codeText(invite)}?${new URLSearchParams({
		p: String(invite.port),
		h: invite.hosts.join(',')
	})}`;

export function parseInvite(text: string): Invite | null {
	if (!text.startsWith(SCHEME)) return null;
	const [code, query] = text.slice(SCHEME.length).split('?', 2) as [string, string | undefined];
	const pair = parseCode(code);
	const params = new URLSearchParams(query);
	const port = Number(params.get('p'));
	const hosts = (params.get('h') ?? '').split(',').filter(isHost);
	if (!pair || !isPort(port) || !hosts.length) return null;
	return { ...pair, port, hosts };
}

/** What someone typed as the PC's address: "192.168.1.20", "desk.local" or with ":47800". */
export function parseAddress(text: string): { host: string; port: number } | null {
	const [, host, port] = /^([^:\s]+)(?::(\d+))?$/.exec(text.trim()) ?? [];
	const at = port === undefined ? PHONE_PORT : Number(port);
	return host && isHost(host) && isPort(at) ? { host, port: at } : null;
}

export const isPort = (n: number): boolean => Number.isInteger(n) && n >= 1024 && n <= 65_535;
export const isHost = (host: string): boolean =>
	host.length <= 253 && /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i.test(host);
