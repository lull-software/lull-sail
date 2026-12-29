import { KNOWN_SERVERS, type KnownServer } from '../../src/core/servers/known.ts';

// Whether the servers in src/core/servers/known.ts still answer as the app expects. It signs in to
// nothing and sends no key. Usage: node bench/tools/known.ts

const get = async (url: string) => {
	const answer = await fetch(url, { signal: AbortSignal.timeout(15_000) });
	return answer.ok ? ((await answer.json()) as Record<string, any>) : null;
};

const HELLO = {
	jsonrpc: '2.0',
	id: 1,
	method: 'initialize',
	params: {
		protocolVersion: '2025-06-18',
		capabilities: {},
		clientInfo: { name: 'check', version: '1' }
	}
};

/** Whether Claude Code can sign in without an app the maker registered by hand. */
async function takesSignIn(url: string): Promise<boolean> {
	const { origin, pathname } = new URL(url);
	const at = pathname.replace(/\/$/, '');
	const resource = await get(`${origin}/.well-known/oauth-protected-resource${at}`);
	const issuer = new URL(resource?.authorization_servers?.[0] ?? origin);
	const path = issuer.pathname.replace(/\/$/, '');
	const auth = await get(`${issuer.origin}/.well-known/oauth-authorization-server${path}`);
	return Boolean(auth?.registration_endpoint || auth?.client_id_metadata_document_supported);
}

async function problem({ launch, asks }: KnownServer): Promise<string | null> {
	if ('command' in launch) {
		const name = launch.args.find((a) => a.startsWith('@'))!;
		const found = await get(`https://registry.npmjs.org/${name}/latest`);
		if (!found) return `npm has no ${name}`;
		return found.deprecated ? `${name} is deprecated: ${found.deprecated}` : null;
	}
	const { status } = await fetch(launch.url, {
		method: 'POST',
		headers: {
			'content-type': 'application/json',
			accept: 'application/json, text/event-stream'
		},
		body: JSON.stringify(HELLO),
		signal: AbortSignal.timeout(15_000)
	});
	if (status !== 401) return `answered ${status}, not 401`;
	const signIn = await takesSignIn(launch.url);
	if (asks === 'signIn' && !signIn) return 'takes no sign-in any more';
	if (asks === 'key' && signIn) return 'takes a sign-in now, so the key can go';
	return null;
}

const results = await Promise.all(
	KNOWN_SERVERS.map(async (server) => {
		if (server.asks === 'address') return `skip  ${server.label}: runs at the user's home`;
		const wrong = await problem(server).catch((e: Error) => e.message);
		if (wrong) process.exitCode = 1;
		return wrong ? `wrong ${server.label}: ${wrong}. See ${server.docs}` : `ok    ${server.label}`;
	})
);
console.log(results.join('\n'));
