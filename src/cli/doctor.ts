import { spawnSync } from 'node:child_process';
import { connect } from '../client.ts';
import type { Config } from '../core/config.ts';
import { MUSIC_SERVER } from '../core/servers/server.ts';
import { enabledServers } from '../core/tools.ts';
import { PROVIDERS, type ProviderId } from '../core/types.ts';
import { readConfig } from '../engine/config-file.ts';
import { listApps } from '../engine/desktop.ts';
import { isInstalled, MODELS } from '../engine/models.ts';
import { onPath } from '../engine/proc.ts';
import { listSpeakers } from '../engine/speakers.ts';
import { readProjects } from '../engine/t3.ts';
import { findPlayer } from '../engine/voice.ts';
import { ollamaHas, wantedModels } from './needs.ts';
import { out } from './shell.ts';
import { describe } from './show.ts';

// Checks that everything the config needs is in place, and says how to fix what is not.

let toFix = 0;
const ok = (line: string) => out(`ok    ${line}`);
const note = (line: string) => out(`      ${line}`);
const fix = (line: string) => {
	toFix++;
	out(`fix   ${line}`);
};

export async function doctorCommand() {
	const { config, problems } = readConfig();
	for (const p of problems) fix(`Config: ${p}`);
	checkModels(config);
	checkRecorder();
	checkWhisper(config);
	await checkLocalModel(config);
	checkProvider(config);
	checkServers(config);
	if (config.tools.t3) await checkT3();
	if (config.tools.desktop) checkDesktop();
	if (config.speak.enabled) checkPlayer();
	if (config.speakers.length) await checkSpeakers(config);
	if (onPath('notify-send')) ok('Notifications (notify-send)');
	else note('notify-send missing: answers only show in the app and the bar');
	await checkDaemon();
	out(toFix ? `\n${toFix} thing${toFix === 1 ? '' : 's'} to fix.` : '\nAll good.');
	process.exitCode = toFix ? 1 : 0;
}

function checkModels(config: Config) {
	for (const id of wantedModels(config)) {
		if (isInstalled(id)) ok(MODELS[id].label);
		else fix(`${MODELS[id].label} is not installed. Run: lull-sail setup`);
	}
}

function checkRecorder() {
	const recorder = ['pw-record', 'parec', 'arecord'].find((c) => onPath(c));
	if (recorder) ok(`Microphone recorder: ${recorder}`);
	else fix('No recorder found. Install pipewire (pw-record).');
}

function checkWhisper({ request }: Config) {
	if (request?.engine !== 'whisper.cpp') return;
	const server = onPath(request.server);
	if (server) ok(`whisper.cpp server: ${server}`);
	else
		fix(`whisper-server not found (${request.server}). Install whisper.cpp or set request.server.`);
}

async function checkLocalModel(config: Config) {
	const { model, api, url } = config.gate;
	if (!model) return note('No second local model (gate.model)');
	if (api !== 'ollama') return ok(`Local model ${model} at ${url} (not checked)`);
	const has = await ollamaHas(config);
	if (has) ok(`Local model ${model} in Ollama`);
	else if (has === false) fix(`Ollama does not have ${model}. Run: ollama pull ${model}`);
	else fix(`Ollama is not answering at ${url}. Without it fewer requests are recognised.`);
}

function checkProvider({ provider, providers }: Config) {
	const { command } = providers[provider];
	const where = onPath(command);
	if (where) checkSignIn(provider, where);
	else
		fix(
			`${provider}: "${command}" is not on PATH. Install it or set providers.${provider}.command.`
		);
	for (const other of PROVIDERS) {
		if (other === provider) continue;
		note(`${other}: ${onPath(providers[other].command) ? 'installed' : 'not installed'}`);
	}
}

function checkSignIn(provider: ProviderId, where: string) {
	switch (provider) {
		case 'claude': {
			const said = run(where, ['auth', 'status', '--json']);
			if (said !== null && /"loggedIn"\s*:\s*true/.test(said)) ok(`Claude is signed in (${where})`);
			else fix('Claude is not signed in. Run: claude, then /login');
			return;
		}
		case 'codex':
			if (run(where, ['login', 'status']) !== null) ok(`Codex is signed in (${where})`);
			else fix('Codex is not signed in. Run: codex login');
			return;
		case 'antigravity':
			ok(`Antigravity found (${where}); sign-in is checked on the first request`);
	}
}

/** What the command printed, or null when it failed. */
function run(command: string, args: string[]): string | null {
	const r = spawnSync(command, args, { encoding: 'utf8', timeout: 15_000 });
	return r.status === 0 ? r.stdout + r.stderr : null;
}

function checkServers({ tools }: Config) {
	for (const [name, server] of enabledServers(tools)) {
		if ('url' in server) {
			ok(`MCP server ${name} (${server.url})`);
			continue;
		}
		const found = onPath(server.command);
		if (found) ok(`MCP server ${name} (${found})`);
		else if (name === MUSIC_SERVER)
			fix(`tools.music is on, but ${server.command} is not on PATH. Install Lull Music.`);
		else fix(`MCP server ${name}: "${server.command}" is not on PATH. Fix tools.servers.${name}.`);
	}
}

async function checkT3() {
	const t3 = onPath('t3');
	if (!t3) return fix('tools.t3 is on, but t3 is not on PATH. Install T3 Code or turn it off.');
	try {
		ok(`T3 Code (${t3}), ${(await readProjects()).length} projects`);
	} catch (e) {
		fix(`Could not read the T3 Code projects: ${(e as Error).message}`);
	}
}

function checkDesktop() {
	if (!onPath('wpctl'))
		return fix('tools.desktop is on, but wpctl is not on PATH. Install wireplumber.');
	const starter = onPath('uwsm') ? 'uwsm' : 'systemd-run and gio';
	ok(`Apps and sound: ${listApps().length} apps, started with ${starter}`);
}

function checkPlayer() {
	const player = findPlayer()?.(44_100, null)[0];
	if (player) ok(`Answers are read aloud (${player})`);
	else fix('No audio player found, so answers are not read aloud. Install pipewire (pw-play).');
}

async function checkSpeakers({ speakers }: Config) {
	const connected = await listSpeakers().catch(() => null);
	if (!connected)
		return fix('Sail cannot list the speakers (pw-dump), so it plays on the default output.');
	for (const name of speakers) {
		const found = connected.find((s) => s.name === name);
		if (found) ok(`Speaker: ${found.description}`);
		else note(`Not connected, skipped until it is: ${name}`);
	}
}

async function checkDaemon() {
	try {
		const c = await connect();
		const s = await c.call('status');
		c.close();
		ok(`Daemon running, ${describe(s).toLowerCase()}`);
		for (const p of s.problems) fix(p.message);
	} catch {
		note('Daemon not running. Start it with: lull-sail daemon');
	}
}
