import { fail, out } from './cli/shell.ts';
import { paths } from './engine/paths.ts';

const HELP = `lull-sail: a voice assistant that listens locally and asks Claude, Codex or Gemini only when you mean it.

Usage:
  lull-sail daemon            Start listening (keeps running)
  lull-sail status [--json]   What it is doing now
  lull-sail watch             Follow what it does, live
  lull-sail mute | unmute | toggle | cancel
  lull-sail allow | deny      Answer the question Sail asks before a tool changes something.
                              "allow 2" picks the second of the files it lists
  lull-sail say [--idea] <text>
                              Ask something by typing; --idea saves it as a note
  lull-sail welcome           Say now what Sail says when the computer starts
  lull-sail history [-n 20] [--json]
  lull-sail speakers [<number>... | default]
                              The output devices; pick the ones Sail talks on, all at once
  lull-sail my-voice [teach | on | off | forget]
                              Answer only your voice. "teach" learns it from eight sentences,
                              "teach --other" one that sounds like yours, "test" shows how well
                              what it hears matches
  lull-sail phone             Pair a phone with the Lull Sail app, by QR code
  lull-sail phone list | remove <number> | on | off
  lull-sail setup             Download the speech models and the local model
  lull-sail doctor            Check that everything it needs is in place
  lull-sail service install   Start it with your session (systemd user service)
  lull-sail service uninstall
  lull-sail mcp               Sail's own MCP server, which Claude starts (not for you)

daemon options:
  --audio-file <f.wav>  Listen to a 16 kHz mono WAV file instead of the microphone
  --realtime            Play the file at real speed (default: as fast as possible)
  --fake-provider       Answer without calling any provider
  --speak-to <f.wav>    Write what Sail says to a WAV file instead of the speakers
  --exit-when-done      Exit once the file is done and every request settled
  --no-socket           Do not open the control socket

Config: ${paths.config}
`;

const [command = 'help', ...args] = process.argv.slice(2);

// Each command loads only its own module: Claude waits for `lull-sail mcp` to start.
switch (command) {
	case 'daemon':
		await (await import('./cli/daemon.ts')).daemonCommand(args);
		break;
	case 'status':
		await (await import('./cli/status.ts')).statusCommand(args);
		break;
	case 'watch':
		await (await import('./cli/status.ts')).watchCommand(args);
		break;
	case 'history':
		await (await import('./cli/status.ts')).historyCommand(args);
		break;
	case 'mute':
	case 'unmute':
	case 'toggle':
	case 'cancel':
		await (await import('./cli/ask.ts')).switchCommand(command);
		break;
	case 'say':
		await (await import('./cli/ask.ts')).sayCommand(args);
		break;
	case 'welcome':
		await (await import('./cli/ask.ts')).welcomeCommand();
		break;
	case 'allow':
	case 'deny':
		await (await import('./cli/ask.ts')).answerCommand(command === 'allow', args);
		break;
	case 'speakers':
		await (await import('./cli/speakers.ts')).speakersCommand(args);
		break;
	case 'my-voice':
		await (await import('./cli/my-voice.ts')).myVoiceCommand(args);
		break;
	case 'phone':
		await (await import('./cli/phone.ts')).phoneCommand(args);
		break;
	case 'setup':
		await (await import('./cli/setup.ts')).setupCommand();
		break;
	case 'doctor':
		await (await import('./cli/doctor.ts')).doctorCommand();
		break;
	case 'service':
		(await import('./cli/service.ts')).serviceCommand(args);
		break;
	case 'mcp':
		await (await import('./cli/mcp.ts')).mcpCommand();
		break;
	case 'help':
	case '--help':
	case '-h':
		out(HELP);
		break;
	case 'version':
	case '--version':
		out((await import('./engine/version.ts')).VERSION);
		break;
	default:
		fail(`Unknown command "${command}".\n\n${HELP}`);
}
