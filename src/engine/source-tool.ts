import { callDaemon } from '../client.ts';
import type { Config } from '../core/config.ts';
import { sourcesNote } from '../core/prompts.ts';
import { isFile, isPage, sourceProblem, withSource, type Source } from '../core/lookup/sources.ts';
import { forecastLines } from '../core/lookup/weather.ts';
import { LULL_SERVER } from '../core/servers/server.ts';
import type { Described, Tool } from './mcp.ts';
import { weatherService, type WeatherService } from './weather.ts';

// "My school tasks are in school.md": Claude saves where to look, after the user's yes.

interface Daemon {
	tools(): Promise<Config['tools']>;
	save(sources: Source[]): Promise<unknown>;
}

const socket: Daemon = {
	tools: async () => (await callDaemon('config')).config.tools,
	save: (sources) => callDaemon('configure', { patch: { tools: { sources } } })
};

function sourceFrom(args: Record<string, unknown>): Source {
	const problem = sourceProblem(args);
	if (problem) throw new Error(`This cannot be saved: ${problem}.`);
	const { for: kind, about = '', in: where } = args as unknown as Source;
	return { for: kind, about: about.trim(), in: where.trim() };
}

const WHAT = { weather: 'the weather', tasks: 'tasks', email: 'email', calendar: 'the calendar' };

export function describeSource(name: string, input: Record<string, unknown>): Described | null {
	if (name !== `mcp__${LULL_SERVER}__set_source`) return null;
	const s = sourceFrom(input);
	const what = s.for === 'other' ? s.about : `${WHAT[s.for]}${s.about ? ` about ${s.about}` : ''}`;
	const title = s.for === 'weather' ? `Use ${s.in} for the weather` : `Look in ${s.in} for ${what}`;
	return { title, detail: 'From now on. You can change it in Settings.' };
}

export function sourceTool(
	daemon: Daemon = socket,
	weather: WeatherService = weatherService()
): Tool {
	return {
		name: 'set_source',
		description:
			'Saves where Sail looks something up from now on: the town for the weather, the file or ' +
			'server with tasks, the server with email or a calendar, or a page for anything else. The ' +
			'user approves it first.',
		inputSchema: {
			type: 'object',
			properties: {
				for: { type: 'string', enum: ['weather', 'tasks', 'email', 'calendar', 'other'] },
				about: {
					type: 'string',
					description:
						'Which of them, in the words of the user, such as "school" or "opening hours of the gym". ' +
						'Leave it out when it is for all of them. Always give it for "other".'
				},
				in: {
					type: 'string',
					description:
						'A town for the weather. Else the path of a file from allow_file, the name of an MCP ' +
						'server you have, or for "other" also the address of a web page.'
				}
			},
			required: ['for', 'in']
		},
		async call(args) {
			const source = sourceFrom(args);
			const { sources, files, servers } = await daemon.tools();
			if (isFile(source.in) && !files.includes(source.in))
				throw new Error('Sail may not read that file yet. Call allow_file first.');
			if (source.for === 'weather') {
				const [town] = await weather.towns(source.in);
				if (!town) throw new Error(`No town is called "${source.in}". Ask how it is spelled.`);
				await daemon.save(withSource(sources, { ...source, in: town.label }));
				return `Saved. The forecast for ${town.label}:\n${forecastLines(await weather.forecast(town))}`;
			}
			if (!isFile(source.in) && !isPage(source.in) && !servers[source.in]?.enabled)
				throw new Error(`There is no server "${source.in}".`);
			await daemon.save(withSource(sources, source));
			return `Saved.${sourcesNote([source])}`;
		}
	};
}
