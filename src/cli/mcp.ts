import { describeTool } from '../core/tools.ts';
import { commandTools, describeCommand } from '../engine/commands.ts';
import { fileTools } from '../engine/files.ts';
import { approveTool, askDaemon, serveMcp, type Described, type Tool } from '../engine/mcp.ts';
import { describeSource, sourceTool } from '../engine/source-tool.ts';
import { timerTools } from '../engine/timer-tools.ts';
import { VERSION } from '../engine/version.ts';
import { describeWelcome, welcomeTool } from '../engine/welcome.ts';

/** Null for a tool of someone else. */
type Describe = (
	name: string,
	input: Record<string, unknown>
) => Promise<Described | null> | Described | null;

/** Sail's own MCP server. The daemon sets a variable for each group of tools that is on. */
export async function mcpCommand() {
	const files = fileTools();
	const tools: Tool[] = [
		welcomeTool(),
		...commandTools(),
		...timerTools(),
		sourceTool(),
		...files.tools
	];
	const describers: Describe[] = [
		describeWelcome,
		describeCommand(),
		describeSource,
		files.describe
	];
	if (process.env.LULL_T3 === '1') {
		const { describeT3, t3Tools } = await import('../engine/t3.ts');
		tools.push(...t3Tools());
		describers.push(describeT3);
	}
	if (process.env.LULL_DESKTOP === '1') {
		const { describeDesktop, desktopTools } = await import('../engine/desktop.ts');
		tools.push(...desktopTools());
		describers.push(describeDesktop);
	}
	if (process.env.LULL_RECALL === '1') {
		const { recallTool } = await import('../engine/recall.ts');
		tools.push(recallTool());
	}
	const describe = async (name: string, input: Record<string, unknown>) => {
		for (const d of describers) {
			const question = await d(name, input);
			if (question) return question;
		}
		return describeTool(name, input);
	};
	await serveMcp([approveTool(askDaemon, describe), ...tools], VERSION);
}
