import crypto from 'node:crypto';

// The certificate the PC shows a phone. The phone knows the key in it from the pairing code and
// checks nothing else, so this is only the envelope TLS wants around that key.

const tlv = (tag: number, ...parts: Buffer[]): Buffer => {
	const body = Buffer.concat(parts);
	const n = body.length;
	const length = n < 0x80 ? [n] : n < 0x100 ? [0x81, n] : [0x82, n >> 8, n & 0xff];
	return Buffer.concat([Buffer.from([tag, ...length]), body]);
};
const SEQUENCE = 0x30;
const SET = 0x31;
const INTEGER = 0x02;
const BIT_STRING = 0x03;
const UTF8 = 0x0c;
const UTC_TIME = 0x17;
const GENERALIZED_TIME = 0x18;
const COMMON_NAME = Buffer.from('0603550403', 'hex');
const ECDSA_WITH_SHA256 = tlv(SEQUENCE, Buffer.from('06082a8648ce3d040302', 'hex'));

export interface Identity {
	/** PEM. The private key and the certificate for it. */
	key: string;
	cert: string;
}

export function createIdentity(): Identity {
	const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
	const name = tlv(
		SEQUENCE,
		tlv(SET, tlv(SEQUENCE, COMMON_NAME, tlv(UTF8, Buffer.from('Lull Sail'))))
	);
	const body = tlv(
		SEQUENCE,
		tlv(INTEGER, Buffer.from([1])),
		ECDSA_WITH_SHA256,
		name,
		tlv(
			SEQUENCE,
			tlv(UTC_TIME, Buffer.from('000101000000Z')),
			tlv(GENERALIZED_TIME, Buffer.from('99991231235959Z'))
		),
		name,
		publicKey.export({ type: 'spki', format: 'der' })
	);
	const signature = crypto.sign('sha256', body, privateKey);
	const der = tlv(SEQUENCE, body, ECDSA_WITH_SHA256, tlv(BIT_STRING, Buffer.from([0]), signature));
	return {
		key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
		cert: `-----BEGIN CERTIFICATE-----\n${der.toString('base64').replace(/(.{64})/g, '$1\n')}\n-----END CERTIFICATE-----\n`
	};
}

/** What a phone recognises the PC by: the SHA-256 of its public key, in hex. */
export function fingerprint(cert: string): string {
	const spki = new crypto.X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' });
	return crypto.createHash('sha256').update(spki).digest('hex');
}
