import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fail, out } from './shell.ts';

// Sail as a systemd user service, so it starts with the session.

/** systemd reads % as a specifier and splits on spaces unless quoted. */
function unitWord(value: string): string {
	const v = value.replace(/%/g, '%%');
	return /[\s"\\]/.test(v) ? `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"` : v;
}

function serviceUnit(node: string, script: string, pathEnv: string): string {
	return [
		'[Unit]',
		'Description=Lull Sail, a local voice assistant',
		'After=pipewire.service pipewire-pulse.service',
		'Wants=pipewire.service',
		'',
		'[Service]',
		`ExecStart=${unitWord(node)} ${unitWord(script)} daemon`,
		// The PATH of the shell that installed it, so the provider CLIs are found as they are there.
		`Environment=${unitWord(`PATH=${pathEnv}`)}`,
		'Restart=on-failure',
		'RestartSec=5',
		'',
		'[Install]',
		'WantedBy=default.target',
		''
	].join('\n');
}

export function serviceCommand(args: string[]) {
	const action = args[0];
	const dir = path.join(
		process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'),
		'systemd/user'
	);
	const unit = path.join(dir, 'lull-sail.service');
	const script = fileURLToPath(new URL('../cli.ts', import.meta.url));
	const text = serviceUnit(process.execPath, script, process.env.PATH ?? '/usr/bin:/bin');
	const systemctl = (...words: string[]) =>
		spawnSync('systemctl', ['--user', ...words], { stdio: 'inherit' }).status === 0;
	if (action === 'print') return out(text);
	if (action === 'install') {
		fs.mkdirSync(dir, { recursive: true });
		fs.writeFileSync(unit, text);
		if (!systemctl('daemon-reload') || !systemctl('enable', '--now', 'lull-sail.service')) {
			fail(`Wrote ${unit}, but systemctl failed.`);
		}
		out(`Lull Sail now starts with your session (${unit}).`);
		out('Run this again after you move the repository or upgrade Node.');
		return;
	}
	if (action === 'uninstall') {
		systemctl('disable', '--now', 'lull-sail.service');
		fs.rmSync(unit, { force: true });
		systemctl('daemon-reload');
		return out('Removed the service.');
	}
	fail('Usage: lull-sail service install | uninstall | print');
}
