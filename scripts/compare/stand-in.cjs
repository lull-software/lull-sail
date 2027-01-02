// Plays the CLI of a provider for scripts/compare/providers.ts. case.json next to it says what to do. It writes down how it was started.
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
const at = (name) => path.join(path.dirname(process.argv[1]), name);
const input = JSON.parse(fs.readFileSync(at('case.json'), 'utf8'));
const [, , group, session] = fs
	.readFileSync('/proc/self/stat', 'utf8')
	.split(') ')
	.at(-1)
	.split(' ');
const own = (id) => Number(id) === process.pid;
const typed = fs.fstatSync(0);
const write = (stdin, more) =>
	fs.appendFileSync(
		at('seen'),
		JSON.stringify({
			args,
			env: process.env,
			folder: process.cwd(),
			alone: [own(group), own(session)],
			reads: typed.isSocket() ? 'a line' : typed.isCharacterDevice() ? 'nothing' : 'else',
			stdin,
			...more
		}) + '\n'
	);

async function say() {
	for (const piece of input.pieces) {
		await new Promise((done) => process.stdout.write(Buffer.from(piece, 'base64'), done));
		await new Promise((done) => setImmediate(done));
	}
}
async function end() {
	await new Promise((done) => process.stderr.write(input.err, done));
	if (input.code === 'SIGKILL') process.kill(process.pid, 'SIGKILL');
	process.exit(input.code);
}
/** Not with readline, which also ends a line at U+2028. */
function lines(hear) {
	let rest = '';
	process.stdin.setEncoding('utf8').on('data', (more) => {
		const all = (rest + more).split('\n');
		rest = all.pop();
		all.forEach(hear);
	});
}

if (input.kind === 'turn' && input.provider === 'claude') {
	lines(async (line) => {
		write(line);
		await say();
		await end();
	});
} else if (input.kind === 'turn' || input.kind === 'models') {
	const stdin =
		input.provider === 'codex' && input.kind === 'turn' ? fs.readFileSync(0, 'utf8') : null;
	write(stdin, input.kind === 'models' && { reads: null, alone: null });
	void say().then(end);
} else if (input.kind === 'sign') {
	write(null, process.stdin.isTTY && { env: null, alone: null });
	if (args[1] === 'login' && input.how !== 'signs') {
		if (input.how === 'noapps') console.log('Error: does not support Dynamic Client Registration');
		process.exit(1);
	}
} else {
	let asked = 0;
	let first = '';
	const servers = JSON.parse(fs.readFileSync(args.at(-1), 'utf8'));
	lines((line) => {
		const { request_id, request } = JSON.parse(line);
		if (asked < 2) first += line;
		if (++asked === 2) write(first, { servers, mode: fs.statSync(args.at(-1)).mode });
		const all = Object.values(input.says);
		if (asked < 3) all.unshift({ name: 's0', status: 'pending' });
		const response = request.subtype === 'mcp_status' ? { mcpServers: all } : {};
		console.log(
			JSON.stringify({
				type: 'control_response',
				response: { subtype: 'success', request_id, response }
			})
		);
	});
}
