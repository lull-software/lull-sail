import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isObject } from '../../core/json.ts';
import { createIdentity, type Identity } from './certificate.ts';

// The PC's own key and the phones it lets in, in a file only the user can read. A phone's key is
// kept as its SHA-256, so the file does not hold what a phone needs to get in.

export interface PairedPhone {
	id: string;
	name: string;
	keyHash: string;
	addedAt: number;
}

export interface PhoneStore {
	identity(): Identity;
	list(): readonly PairedPhone[];
	add(name: string): { phone: PairedPhone; key: string };
	remove(id: string): void;
	withKey(key: unknown): PairedPhone | null;
}

const hash = (key: string) => crypto.createHash('sha256').update(key).digest('hex');

const isPhone = (v: unknown): v is PairedPhone =>
	isObject(v) &&
	[v.id, v.name, v.keyHash].every((s) => typeof s === 'string' && s) &&
	typeof v.addedAt === 'number';

function read(file: string): { identity: Identity | null; phones: PairedPhone[] } {
	let text: string;
	try {
		text = fs.readFileSync(file, 'utf8');
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { identity: null, phones: [] };
		throw e;
	}
	const broken = () => new Error(`${file} is damaged. Delete it and pair your phones again.`);
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch {
		throw broken();
	}
	if (!isObject(raw) || typeof raw.key !== 'string' || typeof raw.cert !== 'string') throw broken();
	if (!Array.isArray(raw.phones) || !raw.phones.every(isPhone)) throw broken();
	return { identity: { key: raw.key, cert: raw.cert }, phones: raw.phones };
}

/** Throws when the file is there but cannot be read, so a damaged one lets nobody in. */
export function openPhoneStore(file: string): PhoneStore {
	let { identity, phones } = read(file);

	function save() {
		fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
		const tmp = `${file}.tmp`;
		fs.rmSync(tmp, { force: true });
		fs.writeFileSync(tmp, JSON.stringify({ ...identity, phones }), { mode: 0o600 });
		fs.renameSync(tmp, file);
	}

	return {
		identity() {
			if (!identity) {
				identity = createIdentity();
				save();
			}
			return identity;
		},
		list: () => phones,
		add(name) {
			const key = crypto.randomBytes(32).toString('base64url');
			const phone = {
				id: crypto.randomBytes(4).toString('hex'),
				name,
				keyHash: hash(key),
				addedAt: Date.now()
			};
			phones = [...phones, phone];
			save();
			return { phone, key };
		},
		remove(id) {
			phones = phones.filter((p) => p.id !== id);
			save();
		},
		withKey(key) {
			if (typeof key !== 'string') return null;
			const keyHash = hash(key);
			return phones.find((p) => p.keyHash === keyHash) ?? null;
		}
	};
}
