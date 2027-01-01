// Plays every other program for scripts/compare/daemon.ts: the recorder, the player, PipeWire's list, the notifications and the CLIs of the
// providers. It is started as `<node> daemon-stand-in.cjs <name> <argument>...`, and writes down how in $WORLD/calls.
const fs = require('node:fs');
const path = require('node:path');
const [name, ...args] = process.argv.slice(2);
const world = process.env.WORLD;
const note = (...what) =>
	fs.appendFileSync(path.join(world, 'calls'), JSON.stringify([name, ...what]) + '\n');
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const line = (said) => process.stdout.write(JSON.stringify(said) + '\n');

/** What the user asks says how it goes: "slow", "slow, slow", "fail" and "limit" do what they say. */
const plan = (asked) => ({
	pause: /slow, slow/.test(asked) ? 6000 : /slow/.test(asked) ? 1500 : 120,
	error: /limit/.test(asked)
		? 'You reached your usage limit.'
		: /fail/.test(asked)
			? 'It broke.'
			: null,
	parts: ['The answer is here. ', 'It is short.']
});

const PROGRAMS = {
	/** Quiet, until a file with samples is put next to it. */
	async 'pw-record'() {
		note(args.filter((a) => !a.startsWith('{')));
		const quiet = Buffer.alloc(1024);
		for (let i = 0; i < 512; i++) quiet.writeInt16LE((i % 7) - 3, 2 * i);
		let speech = Buffer.alloc(0);
		const from = performance.now();
		for (let n = 1; ; n++) {
			if (fs.existsSync(path.join(world, 'speech'))) {
				speech = fs.readFileSync(path.join(world, 'speech'));
				fs.rmSync(path.join(world, 'speech'));
			}
			process.stdout.write(speech.length >= 1024 ? speech.subarray(0, 1024) : quiet);
			speech = speech.subarray(1024);
			await wait(Math.max(0, from + n * 32 - performance.now()));
		}
	},
	/** Takes as long as the sound, of which each daemon has its own kind of samples. */
	async 'pw-play'() {
		const from = performance.now();
		const raw = args.includes('--raw');
		const format = args[args.indexOf('--format') + 1];
		note(args.filter((a) => !a.startsWith('{') && !(raw && a === format)));
		let size = 0;
		for await (const more of process.stdin) size += more.length;
		const second = Number(args[args.indexOf('--rate') + 1]) * (format === 'f32' ? 4 : 2);
		if (raw) await wait(from + (size / second) * 1000 - performance.now());
	},
	async 'pw-dump'() {
		const sink = (id, name, form) => ({
			id,
			type: 'PipeWire:Interface:Node',
			info: {
				props: {
					'node.name': name,
					'node.description': `The ${name}`,
					'media.class': 'Audio/Sink',
					'device.form-factor': form
				}
			}
		});
		const first = {
			type: 'PipeWire:Interface:Metadata',
			props: { 'metadata.name': 'default' },
			metadata: [{ key: 'default.audio.sink', value: { name: 'phones' } }]
		};
		console.log(JSON.stringify([sink(1, 'phones', 'headphone'), sink(2, 'box', 'speaker'), first]));
	},
	async 'notify-send'() {
		note(args);
	},
	async claude() {
		if (args[0] === 'mcp') return note(args);
		const resumed = args.includes('--resume') ? args[args.indexOf('--resume') + 1] : null;
		let asked = 0;
		let turn = 0;
		const session = resumed ?? `session-${fs.readdirSync(world).length}`;
		note(args);
		const answer = async (prompt) => {
			const mine = ++turn;
			const { pause, error, parts } = plan(prompt);
			line({ type: 'system', session_id: session });
			for (const text of parts) {
				await wait(pause);
				if (mine !== turn) return;
				const delta = { type: 'text_delta', text };
				line({
					type: 'stream_event',
					session_id: session,
					event: { type: 'content_block_delta', delta }
				});
			}
			await wait(pause);
			if (mine !== turn) return;
			line({
				type: 'result',
				session_id: session,
				is_error: !!error,
				result: error ?? parts.join('')
			});
		};
		for await (const said of require('node:readline').createInterface({ input: process.stdin })) {
			const message = JSON.parse(said);
			if (message.type === 'user') {
				note('asked', ++asked, message.message.content);
				void answer(message.message.content);
			} else if (message.request?.subtype === 'interrupt') {
				turn++;
				note('interrupted');
				line({ type: 'result', session_id: session, is_error: true, result: 'Interrupted.' });
			}
		}
	},
	async codex() {
		if (args[0] === 'debug') return console.log(JSON.stringify({ models: [] }));
		const prompt = fs.readFileSync(0, 'utf8');
		note(args, prompt);
		const { pause, error, parts } = plan(prompt);
		line({ type: 'thread.started', thread_id: 'thread-1' });
		await wait(pause);
		if (error) return line({ type: 'turn.failed', error: { message: error } });
		line({
			type: 'item.completed',
			item: { id: 'i1', type: 'agent_message', text: parts.join('') }
		});
		await wait(pause);
		line({ type: 'turn.completed' });
	},
	async agy() {
		if (args[0] === 'models') return console.log('');
		note(args);
		await wait(120);
		line({
			event: 'result',
			result: { conversation_id: 'agy-1', status: 'OK', response: 'From agy.' }
		});
	}
};
PROGRAMS[name]().then(() => process.exit(0));
