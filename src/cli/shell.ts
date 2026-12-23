import { connect, DaemonError, type Client } from '../client.ts';

// What every command shares: printing, stopping with a message, and talking to the daemon.

export const out = (line = '') => process.stdout.write(`${line}\n`);

export const fail = (message: string): never => {
	process.stderr.write(`${message}\n`);
	process.exit(1);
};

export const connectOrFail = (): Promise<Client> => connect().catch((e: Error) => fail(e.message));

export async function withClient<T>(fn: (c: Client) => Promise<T>): Promise<T> {
	const client = await connectOrFail();
	try {
		return await fn(client);
	} catch (e) {
		return fail(e instanceof DaemonError ? e.message : String(e));
	} finally {
		client.close();
	}
}
