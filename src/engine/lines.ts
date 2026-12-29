import type net from 'node:net';
import { MAX_LINE, type Request, type Response, type ServerEvent } from '../core/protocol.ts';

// Requests on a connection, one JSON object per line. The Unix socket and a paired phone's
// connection both speak this.

/** A client that stops reading gets dropped once this much is waiting for it. */
const MAX_BACKLOG = 4 * 1024 * 1024;

export class BadRequest extends Error {
	readonly code: string;
	/** Close the connection after saying so. */
	readonly hangUp: boolean;
	constructor(code: string, message: string, { hangUp = false } = {}) {
		super(message);
		this.code = code;
		this.hangUp = hangUp;
	}
}

export function answerLines(
	conn: net.Socket,
	opts: {
		call(method: string, params: unknown): Promise<unknown>;
		subscribe(send: (event: ServerEvent) => void): () => void;
		maxLine?(): number;
	}
) {
	const { call, subscribe, maxLine = () => MAX_LINE } = opts;
	let buffer = '';
	let unsubscribe: (() => void) | null = null;
	const send = (message: Response | ServerEvent) => {
		if (conn.destroyed) return;
		if (conn.writableLength > MAX_BACKLOG) return void conn.destroy();
		conn.write(JSON.stringify(message) + '\n');
	};
	const tooLong = () => {
		send({ id: null, error: { code: 'too_long', message: 'Line too long.' } });
		conn.destroy();
	};
	conn.setEncoding('utf8');
	conn.on('data', (chunk: string) => {
		buffer += chunk;
		let nl: number;
		while (!conn.destroyed && (nl = buffer.indexOf('\n')) !== -1) {
			if (nl > maxLine()) return tooLong();
			const line = buffer.slice(0, nl).trim();
			buffer = buffer.slice(nl + 1);
			if (line) void handle(line);
		}
		if (buffer.length > maxLine()) tooLong();
	});
	conn.on('close', () => unsubscribe?.());
	// Node keeps a TLS connection open after a record that does not decrypt.
	conn.on('error', () => conn.destroy());

	async function handle(line: string) {
		let request: Request;
		try {
			request = JSON.parse(line) as Request;
			if (!request || typeof request !== 'object' || typeof request.method !== 'string') throw 0;
		} catch {
			return send({
				id: null,
				error: { code: 'bad_request', message: 'Expected a JSON request.' }
			});
		}
		const id = typeof request.id === 'number' || typeof request.id === 'string' ? request.id : 0;
		try {
			const result = await call(request.method, request.params);
			send({ id, result });
			if (request.method === 'subscribe' && !unsubscribe && !conn.destroyed)
				unsubscribe = subscribe(send);
		} catch (e) {
			const code = e instanceof BadRequest ? e.code : 'failed';
			send({ id, error: { code, message: (e as Error).message } });
			if (e instanceof BadRequest && e.hangUp) conn.end();
		}
	}
}
