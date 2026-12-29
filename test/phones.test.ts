import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseConfig } from '../src/core/config.ts';
import {
	codeText,
	inviteText,
	parseAddress,
	parseCode,
	parseInvite,
	PHONE_METHODS,
	phoneParams
} from '../src/core/phones.ts';
import type { ServerEvent } from '../src/core/protocol.ts';
import { fingerprint } from '../src/engine/phones/certificate.ts';
import { createPhoneLink, type PhoneLink } from '../src/engine/phones/link.ts';
import { firewallHint, isNear, reachableAt } from '../src/engine/phones/network.ts';

let dir: string;
let link: PhoneLink;
let settings: { enabled: boolean; port: number; host: string };
let problem: string | null;
let calls: { method: string; params: unknown }[];
let heard: number[];
let listeners: Set<(event: ServerEvent) => void>;
const clients: tls.TLSSocket[] = [];

beforeEach(() => {
	dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sail-phones-'));
	settings = { enabled: true, port: 0, host: '127.0.0.1' };
	problem = null;
	calls = [];
	heard = [];
	listeners = new Set();
	link = createPhoneLink({
		settings: () => settings,
		file: path.join(dir, 'phones.json'),
		setProblem: (m) => (problem = m),
		changed: () => {}
	});
});

afterEach(async () => {
	for (const c of clients.splice(0)) c.destroy();
	await link.stop();
	fs.rmSync(dir, { recursive: true, force: true });
});

const start = () =>
	link.start({
		async call(method, params, dictation) {
			calls.push({ method, params });
			if (method !== 'transcribe') return { did: method };
			const p = params as { audio: string; more?: boolean };
			return { text: await dictation.add(p.audio, p.more === true) };
		},
		subscribe(send) {
			listeners.add(send);
			return () => listeners.delete(send);
		},
		async transcribe(samples) {
			heard.push(samples.length);
			return 'how far away is the moon';
		}
	});

interface Answer {
	id?: unknown;
	result?: any;
	error?: { code: string };
	event?: string;
}

/** A phone: it checks the PC's key as the app does, and keeps what the PC says. */
async function dial(port: number, pin?: string) {
	const conn = tls.connect({ port, host: '127.0.0.1', rejectUnauthorized: false });
	clients.push(conn);
	const lines: Answer[] = [];
	const waiting = new Set<() => void>();
	let closed = false;
	const wake = () => waiting.forEach((w) => w());
	let buffer = '';
	conn.on('data', (d) => {
		buffer += d;
		const all = buffer.split('\n');
		buffer = all.pop()!;
		for (const l of all) lines.push(JSON.parse(l) as Answer);
		wake();
	});
	conn.on('error', () => {});
	conn.on('close', () => {
		closed = true;
		wake();
	});
	await new Promise<void>((resolve, reject) => {
		conn.once('secureConnect', resolve);
		conn.once('close', () => reject(new Error('refused')));
	});
	if (pin) {
		const der = conn.getPeerCertificate(true).raw.toString('base64');
		const cert = `-----BEGIN CERTIFICATE-----\n${der}\n-----END CERTIFICATE-----`;
		expect(fingerprint(cert).startsWith(pin)).toBe(true);
	}
	const until = (test: () => boolean) =>
		new Promise<void>((resolve, reject) => {
			const late = setTimeout(() => reject(new Error('nothing came')), 3000);
			const check = () => {
				if (!test()) return;
				clearTimeout(late);
				waiting.delete(check);
				resolve();
			};
			waiting.add(check);
			check();
		});
	let id = 0;
	return {
		conn,
		lines,
		write: (text: string) => conn.write(text),
		closed: () => until(() => closed),
		event: () => until(() => lines.some((l) => l.event)),
		async ask(method: string, params?: unknown): Promise<Answer> {
			const mine = ++id;
			conn.write(JSON.stringify({ id: mine, method, params }) + '\n');
			await until(() => closed || lines.some((l) => l.id === mine));
			return lines.find((l) => l.id === mine)!;
		}
	};
}

async function paired(name = 'Pixel') {
	const { code, port } = await link.pair();
	const { pin, secret } = parseCode(code)!;
	const phone = await dial(port, pin);
	const { result } = await phone.ask('pair', { code: secret, name });
	return { phone, port, key: result.key as string, hello: result };
}

describe('the pairing code', () => {
	const code = { pin: '1e7514f0c20a8acd61dc33a1c', secret: '7QK2M9XA' };

	it('survives being read out and typed', () => {
		const text = codeText(code);
		expect(text).toMatch(/^([0-9A-Z]{4}-){6}[0-9A-Z]{4}$/);
		expect(parseCode(text)).toEqual(code);
		expect(parseCode(text.toLowerCase().replaceAll('-', ' ').replaceAll('0', 'o'))).toEqual(code);
		expect(parseCode(text.slice(1))).toBeNull();
		expect(parseCode(text.replace(/.$/, 'U'))).toBeNull();
	});

	it('comes back from the QR code with every address', () => {
		const invite = { ...code, port: 47_800, hosts: ['192.168.1.20', '100.80.1.2', 'desk.local'] };
		expect(parseInvite(inviteText(invite))).toEqual(invite);
		for (const other of [
			'https://lull.software',
			'lull-sail:',
			`lull-sail:${codeText(code)}?p=1&h=x`
		])
			expect(parseInvite(other)).toBeNull();
	});

	it('takes a typed address with or without a port', () => {
		expect(parseAddress(' 192.168.1.20 ')).toEqual({ host: '192.168.1.20', port: 47_800 });
		expect(parseAddress('desk.local:5000')).toEqual({ host: 'desk.local', port: 5000 });
		for (const bad of ['', 'a b', 'desk:80', '-x', 'http://desk'])
			expect(parseAddress(bad)).toBeNull();
	});
});

describe('the phone link', () => {
	it('does not listen while it is off, and stops when it is turned off', async () => {
		settings.enabled = false;
		await start();
		await expect(link.pair()).rejects.toThrow('Turn on phones first');
		expect(fs.existsSync(path.join(dir, 'phones.json'))).toBe(false);

		settings.enabled = true;
		const { phone, port } = await paired();
		settings.enabled = false;
		await link.refresh();
		await phone.closed();
		await expect(dial(port)).rejects.toThrow('refused');
	});

	it('pairs a phone once and lets it back in with its own key', async () => {
		await start();
		const { phone, port, key, hello } = await paired();
		expect(hello).toMatchObject({ pc: os.hostname(), port, hosts: ['127.0.0.1'] });
		expect((await phone.ask('status')).result).toEqual({ did: 'status' });
		expect(link.list()).toMatchObject([{ name: 'Pixel', connected: true }]);
		phone.conn.destroy();
		const again = await dial(port);
		expect((await again.ask('hello', { key })).result.key).toBeUndefined();
		expect(link.count()).toEqual({ paired: 1, connected: 1 });
	});

	it('keeps the keys in a file only the user can read, and not the key itself', async () => {
		await start();
		const { key } = await paired();
		const file = path.join(dir, 'phones.json');
		expect(fs.statSync(file).mode & 0o777).toBe(0o600);
		expect(fs.readFileSync(file, 'utf8')).not.toContain(key);
		expect(JSON.stringify([link.list(), link.count()])).not.toMatch(/key/i);
	});

	it('hangs up on a wrong key, no key and a method before the key', async () => {
		await start();
		const { port } = await paired();
		for (const [method, params] of [
			['hello', { key: 'A'.repeat(43) }],
			['hello', {}],
			['status', undefined]
		] as const) {
			const stranger = await dial(port);
			expect((await stranger.ask(method, params)).error?.code).toBe('not_paired');
			await stranger.closed();
		}
		expect(calls).toEqual([]);
	});

	it('takes a code once, and drops it after ten wrong ones', async () => {
		await start();
		const first = await link.pair();
		const { secret } = parseCode(first.code)!;
		const good = await dial(first.port);
		expect((await good.ask('pair', { code: secret, name: 'A' })).result.key).toBeTruthy();
		const second = await dial(first.port);
		expect((await second.ask('pair', { code: secret, name: 'B' })).error?.code).toBe('no_pairing');

		const next = parseCode((await link.pair()).code)!;
		const wrong = next.secret === '00000000' ? '11111111' : '00000000';
		for (let i = 0; i < 10; i++) {
			const guess = await dial(first.port);
			expect((await guess.ask('pair', { code: wrong })).error?.code).toBe('wrong_code');
			await guess.closed();
		}
		const late = await dial(first.port);
		expect((await late.ask('pair', { code: next.secret })).error?.code).toBe('no_pairing');
		expect(link.list()).toHaveLength(1);
	});

	it('cuts a removed phone off at once', async () => {
		await start();
		const { phone, port, key } = await paired();
		await phone.ask('subscribe');
		expect(listeners.size).toBe(1);
		link.remove(link.list()[0]!.id);
		await phone.closed();
		expect(listeners.size).toBe(0);
		const again = await dial(port);
		expect((await again.ask('hello', { key })).error?.code).toBe('not_paired');
	});

	it('refuses what a phone may not do', async () => {
		await start();
		const { phone } = await paired();
		const never = ['configure', 'config', 'checkServers', 'signIn', 'ask', 'recent', 'teachVoice'];
		for (const method of [
			...never,
			'clearHistory',
			'phones',
			'pairPhone',
			'removePhone',
			'toString'
		])
			expect((await phone.ask(method, {})).error?.code).toBe('not_allowed');
		expect(calls).toEqual([]);
		for (const method of PHONE_METHODS.filter((m) => m !== 'transcribe'))
			expect((await phone.ask(method, { text: 'hi' })).error).toBeUndefined();
	});

	it('never lets a phone make the PC talk', () => {
		expect(phoneParams('say', { text: 'hi', route: 'ask', aloud: true })).toEqual({
			text: 'hi',
			route: 'ask'
		});
		expect(phoneParams('history', { limit: 1000 })).toEqual({ limit: 100 });
	});

	it('makes a phone say which question it answers', () => {
		expect(phoneParams('answer', { allow: true, question: 'q1' })).toEqual({
			allow: true,
			question: 'q1'
		});
		expect(phoneParams('answer', { allow: true })).toEqual({ allow: true, question: '' });
	});

	it('passes events on once the phone subscribed', async () => {
		await start();
		const { phone } = await paired();
		await phone.ask('subscribe');
		for (const send of listeners) send({ event: 'status', data: {} as never });
		await phone.event();
	});

	it('drops a line that is too long: 1 KB before the key, 256 KB after', async () => {
		await start();
		const { phone, port } = await paired();
		const stranger = await dial(port);
		stranger.write('x'.repeat(2000));
		await stranger.closed();
		expect(stranger.lines[0]?.error?.code).toBe('too_long');
		phone.write('x'.repeat(300 * 1024));
		await phone.closed();
	});

	it('slows down a phone that asks too much', async () => {
		await start();
		const { phone } = await paired();
		const answers = await Promise.all(Array.from({ length: 80 }, () => phone.ask('status')));
		const refused = answers.filter((a) => a.error?.code === 'too_fast').length;
		expect(refused).toBeGreaterThan(30);
		expect(refused).toBeLessThan(41);
	});

	it('writes down a press of the button in parts, up to a minute', async () => {
		await start();
		const { phone } = await paired();
		const second = Buffer.alloc(32_000).toString('base64');
		expect((await phone.ask('transcribe', { audio: second, more: true })).result).toEqual({
			text: null
		});
		expect((await phone.ask('transcribe', { audio: second })).result.text).toMatch(/moon/);
		expect(heard).toEqual([32_000]);

		const five = Buffer.alloc(5 * 32_000).toString('base64');
		for (let i = 0; i < 12; i++) await phone.ask('transcribe', { audio: five, more: true });
		expect((await phone.ask('transcribe', { audio: second })).error?.code).toBe('too_long');
		expect((await phone.ask('transcribe', { audio: 'no!' })).error?.code).toBe('bad_request');
		expect(heard).toHaveLength(1);
	});

	it('gets nothing from a recording of an earlier connection', async () => {
		await start();
		const { port, key } = await paired();
		// Someone on the same Wi-Fi who sees and repeats every byte.
		const sent: Buffer[] = [];
		let toPc: net.Socket | null = null;
		const wire = net.createServer((conn) => {
			toPc = net.connect(port, '127.0.0.1');
			conn.on('data', (d) => {
				sent.push(d);
				toPc!.write(d);
			});
			toPc.pipe(conn);
			for (const s of [conn, toPc]) s.on('error', () => {});
			toPc.on('close', () => conn.destroy());
		});
		await new Promise<void>((r) => wire.listen(0, '127.0.0.1', r));
		const phone = await dial((wire.address() as net.AddressInfo).port);
		await phone.ask('hello', { key });
		const before = sent.length;
		await phone.ask('say', { text: 'open the garage' });
		const said = Buffer.concat(sent.slice(before));
		expect(calls).toHaveLength(1);
		expect(Buffer.concat(sent).includes('garage')).toBe(false);

		toPc!.write(said);
		await phone.closed();
		const replay = net.connect(port, '127.0.0.1');
		replay.on('error', () => {}).resume();
		const gone = new Promise((r) => replay.on('close', r));
		for (const d of sent) replay.write(d);
		await gone;
		expect(calls).toHaveLength(1);
		wire.close();
	});

	it('speaks TLS 1.3 only', async () => {
		await start();
		const { port } = await link.pair();
		const old = tls.connect({
			port,
			host: '127.0.0.1',
			rejectUnauthorized: false,
			maxVersion: 'TLSv1.2'
		});
		await expect(
			new Promise((resolve, reject) => {
				old.on('secureConnect', resolve);
				old.on('error', reject);
			})
		).rejects.toThrow();
	});

	it('says so when the port is taken, and lets nobody in with a damaged file', async () => {
		const other = net.createServer();
		await new Promise<void>((r) => other.listen(0, '127.0.0.1', r));
		settings.port = (other.address() as net.AddressInfo).port;
		await start();
		expect(problem).toMatch(/another program uses port/);
		other.close();

		fs.writeFileSync(path.join(dir, 'phones.json'), '{"phones": [');
		const broken = createPhoneLink({
			settings: () => ({ enabled: true, port: 0, host: '127.0.0.1' }),
			file: path.join(dir, 'phones.json'),
			setProblem: (m) => (problem = m),
			changed: () => {}
		});
		await broken.start({
			call: async () => null,
			subscribe: () => () => {},
			transcribe: async () => ''
		});
		expect(problem).toMatch(/is damaged/);
		await expect(broken.pair()).rejects.toThrow();
	});
});

describe('the network', () => {
	it('is only near addresses', () => {
		for (const a of ['192.168.1.4', '::ffff:10.0.0.4', '100.101.1.1', 'fe80::1', '127.0.0.1'])
			expect(isNear(a)).toBe(true);
		for (const a of ['8.8.8.8', '::ffff:8.8.8.8', '2a02:1810::1', '172.32.0.1', '', undefined])
			expect(isNear(a)).toBe(false);
	});

	it('offers the home network, then Tailscale, then the name', () => {
		const at = (address: string, internal = false) =>
			[{ address, family: 'IPv4', internal }] as os.NetworkInterfaceInfo[];
		const found = reachableAt(
			{
				lo: at('127.0.0.1', true),
				tailscale0: at('100.80.1.2'),
				docker0: at('172.17.0.1'),
				wan0: at('81.82.83.84'),
				wlan0: at('192.168.1.20')
			},
			true
		);
		expect(found.slice(0, 2)).toEqual(['192.168.1.20', '100.80.1.2']);
		expect(found[2]).toMatch(/\.local$/);
	});

	it('names the command that opens a closed firewall', () => {
		const ufw = (conf: string, rules = '') => {
			fs.writeFileSync(path.join(dir, 'ufw.conf'), conf);
			fs.writeFileSync(path.join(dir, 'user.rules'), rules);
			return firewallHint(47_800, dir);
		};
		expect(ufw('ENABLED=no\n')).toBeNull();
		expect(ufw('ENABLED=yes\n')).toBe('sudo ufw allow 47800/tcp');
		expect(ufw('ENABLED=yes\n', '-A ufw-user-input -p tcp --dport 47800 -j ACCEPT\n')).toBeNull();
		expect(ufw('ENABLED=yes\n', '-A ufw-user-input -p tcp --dport 478 -j ACCEPT\n')).not.toBeNull();
	});
});

it('keeps phones off when the address to listen on is wrong', () => {
	const { config, problems } = parseConfig({ phone: { enabled: true, host: 'not an address' } });
	expect(config.phone).toMatchObject({ enabled: false, host: '' });
	expect(problems).toHaveLength(1);
	expect(parseConfig({}).config.phone.enabled).toBe(false);
});
