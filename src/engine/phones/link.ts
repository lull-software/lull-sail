import crypto from 'node:crypto';
import net from 'node:net';
import os from 'node:os';
import tls from 'node:tls';
import type { Config } from '../../core/config.ts';
import {
	codeText,
	inviteText,
	isPhoneMethod,
	PHONE_METHODS,
	PIN_HEX,
	phoneParams,
	randomSecret,
	type PhoneMethod
} from '../../core/phones.ts';
import {
	MAX_LINE,
	PROTOCOL_VERSION,
	type PairingInvite,
	type Phone,
	type ServerEvent
} from '../../core/protocol.ts';
import { createDictation, type Dictation } from '../dictation.ts';
import { answerLines, BadRequest } from '../lines.ts';
import { fingerprint } from './certificate.ts';
import { firewallHint, isNear, reachableAt } from './network.ts';
import { openPhoneStore, type PairedPhone, type PhoneStore } from './store.ts';

// Lets paired phones in over the network. TLS 1.3 does the encryption: the phone checks the PC's
// key against the one in the pairing code, and then proves itself with a key of its own. Until it
// did, a connection can say one short line and gets a few seconds for it.

const PAIRING_MS = 5 * 60_000;
const MAX_WRONG_CODES = 10;
const MAX_PHONES = 20;
const PROVE_WITHIN_MS = 5000;
const MAX_STRANGERS = 32;
const MAX_STRANGERS_PER_ADDRESS = 6;
const MAX_STRANGER_LINE = 1024;
/** A phone asks for the status every few seconds, so a silent one is gone. */
const SILENT_MS = 60_000;
const REQUESTS_BURST = 40;
const REQUESTS_PER_S = 10;

export type PhoneCall = (
	method: PhoneMethod,
	params: unknown,
	dictation: Dictation
) => Promise<unknown>;

export interface PhoneLink {
	/** From here on phones can get in, while the settings let them. */
	start(api: {
		call: PhoneCall;
		subscribe(send: (event: ServerEvent) => void): () => void;
		transcribe(samples: Float32Array): Promise<string>;
	}): Promise<void>;
	/** Follows the settings: opens, moves or closes the port. */
	refresh(): Promise<void>;
	count(): { paired: number; connected: number };
	list(): Phone[];
	pair(): Promise<PairingInvite>;
	remove(id: string): void;
	stop(): Promise<void>;
}

export function createPhoneLink(opts: {
	settings(): Config['phone'];
	file: string;
	setProblem(message: string | null): void;
	changed(): void;
}): PhoneLink {
	const { settings, file, setProblem, changed } = opts;
	let api: Parameters<PhoneLink['start']>[0] | null = null;
	let store: PhoneStore | null = null;
	let open: { server: net.Server; key: string; port: number } | null = null;
	let pairing: { secret: string; wrong: number; expiresAt: number } | null = null;
	const strangers = new Map<net.Socket, string>();
	const connected = new Map<string, net.Socket>();

	const theStore = () => (store ??= openPhoneStore(file));

	/** One change of the port at a time, or two could hold it at once. */
	let turning: Promise<void> = Promise.resolve();
	const refresh = () => (turning = turning.then(follow, follow));

	async function follow() {
		const { enabled, port, host } = settings();
		const wanted = api && enabled ? `${host}:${port}` : null;
		if (open?.key === wanted) return;
		await close();
		if (!wanted) return setProblem(null);
		try {
			const server = await listen(port, host);
			open = { server, key: wanted, port: (server.address() as net.AddressInfo).port };
			setProblem(null);
		} catch (e) {
			const { code, message } = e as NodeJS.ErrnoException;
			setProblem(
				code === 'EADDRINUSE'
					? `Phones cannot connect: another program uses port ${port}. Pick another in phone.port.`
					: `Phones cannot connect: ${message}`
			);
		}
	}

	async function listen(port: number, host: string): Promise<net.Server> {
		const secure = tls.createServer(
			{ ...theStore().identity(), minVersion: 'TLSv1.3', handshakeTimeout: PROVE_WITHIN_MS },
			welcome
		);
		secure.on('tlsClientError', (_, conn) => conn.destroy());
		const server = net.createServer((conn) => {
			const from = conn.remoteAddress ?? '';
			const same = [...strangers.values()].filter((a) => a === from).length;
			if (!isNear(from) || same >= MAX_STRANGERS_PER_ADDRESS || strangers.size >= MAX_STRANGERS)
				return void conn.destroy();
			strangers.set(conn, from);
			conn.on('error', () => {});
			const late = setTimeout(() => strangers.has(conn) && conn.destroy(), PROVE_WITHIN_MS);
			conn.on('close', () => {
				clearTimeout(late);
				strangers.delete(conn);
			});
			secure.emit('connection', conn);
		});
		await new Promise<void>((resolve, reject) => {
			server.once('error', reject);
			server.listen({ port, host: host || undefined }, () => {
				server.off('error', reject);
				resolve();
			});
		});
		server.on('error', (e) => setProblem(`Phones cannot connect: ${e.message}`));
		return server;
	}

	async function close() {
		pairing = null;
		const was = open?.server;
		open = null;
		for (const conn of [...strangers.keys(), ...connected.values()]) conn.destroy();
		if (was) await new Promise<void>((resolve) => was.close(() => resolve()));
	}

	function welcome(conn: tls.TLSSocket) {
		const raw = [...strangers.keys()].find(
			(s) => s.remotePort === conn.remotePort && s.remoteAddress === conn.remoteAddress
		);
		let phone: PairedPhone | null = null;
		const dictation = createDictation((samples) => api!.transcribe(samples));
		let budget = REQUESTS_BURST;
		let countedAt = Date.now();

		answerLines(conn, {
			maxLine: () => (phone ? MAX_LINE : MAX_STRANGER_LINE),
			subscribe: (send) => api!.subscribe(send),
			async call(method, params) {
				if (!phone) {
					const p = (params && typeof params === 'object' ? params : {}) as Record<string, unknown>;
					const { found, key } = method === 'pair' ? letIn(p) : { found: prove(method, p) };
					if (connected.get(found.id) !== conn) admit(found);
					return {
						...(key && { key }),
						pc: os.hostname(),
						protocol: PROTOCOL_VERSION,
						port: open?.port ?? settings().port,
						hosts: hosts()
					};
				}
				const now = Date.now();
				budget = Math.min(REQUESTS_BURST, budget + ((now - countedAt) / 1000) * REQUESTS_PER_S);
				countedAt = now;
				if (budget < 1) throw new BadRequest('too_fast', 'Too many requests. Wait a moment.');
				budget--;
				if (!isPhoneMethod(method))
					throw new BadRequest('not_allowed', `A phone may only use ${PHONE_METHODS.join(', ')}.`);
				return api!.call(method, phoneParams(method, params), dictation);
			}
		});

		function admit(found: PairedPhone) {
			phone = found;
			if (raw) strangers.delete(raw);
			connected.get(found.id)?.destroy();
			connected.set(found.id, conn);
			conn.setTimeout(SILENT_MS, () => conn.destroy());
			changed();
		}
		conn.on('close', () => {
			dictation.drop();
			if (!phone || connected.get(phone.id) !== conn) return;
			connected.delete(phone.id);
			changed();
		});
	}

	function prove(method: string, params: Record<string, unknown>): PairedPhone {
		const found = method === 'hello' ? theStore().withKey(params.key) : null;
		if (!found)
			throw new BadRequest('not_paired', 'This phone is not paired with this PC.', {
				hangUp: true
			});
		return found;
	}

	function letIn(params: Record<string, unknown>): { found: PairedPhone; key: string } {
		const refuse = (code: string, message: string) =>
			new BadRequest(code, message, { hangUp: true });
		if (!pairing || Date.now() > pairing.expiresAt)
			throw refuse('no_pairing', 'This code is no longer valid. Make a new one on the PC.');
		const said = Buffer.from(typeof params.code === 'string' ? params.code : '');
		const secret = Buffer.from(pairing.secret);
		if (said.length !== secret.length || !crypto.timingSafeEqual(said, secret)) {
			if (++pairing.wrong >= MAX_WRONG_CODES) pairing = null;
			throw refuse('wrong_code', 'That is not the code on the PC.');
		}
		if (theStore().list().length >= MAX_PHONES)
			throw refuse('too_many', `At most ${MAX_PHONES} phones. Remove one on the PC first.`);
		pairing = null;
		const { phone, key } = theStore().add(cleanName(params.name));
		return { found: phone, key };
	}

	const hosts = () => (settings().host ? [settings().host] : reachableAt());

	return {
		start(given) {
			api = given;
			return refresh();
		},
		refresh,
		// A damaged file is a problem on screen, not a status that fails.
		count: () => ({ paired: store?.list().length ?? 0, connected: connected.size }),
		list: () =>
			theStore()
				.list()
				.map(({ id, name, addedAt }) => ({ id, name, addedAt, connected: connected.has(id) })),
		async pair() {
			await refresh();
			if (!open) throw new BadRequest('phones_off', 'Turn on phones first.');
			const reachable = hosts();
			if (!reachable.length)
				throw new BadRequest('no_network', 'This PC is on no home network and not on Tailscale.');
			const expiresAt = Date.now() + PAIRING_MS;
			const secret = randomSecret(crypto.randomBytes(8));
			pairing = { secret, wrong: 0, expiresAt };
			const pin = fingerprint(theStore().identity().cert).slice(0, PIN_HEX);
			return {
				code: codeText({ pin, secret }),
				qr: inviteText({ pin, secret, port: open.port, hosts: reachable }),
				hosts: reachable,
				port: open.port,
				expiresAt,
				firewall: firewallHint(open.port)
			};
		},
		remove(id) {
			theStore().remove(id);
			connected.get(id)?.destroy();
			changed();
		},
		async stop() {
			api = null;
			await refresh();
		}
	};
}

function cleanName(name: unknown): string {
	const plain = typeof name === 'string' ? name.replace(/\p{C}/gu, '').trim().slice(0, 40) : '';
	return plain || 'Phone';
}
