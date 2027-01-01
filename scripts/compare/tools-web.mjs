// Loaded before the TypeScript of tools.ts: open-meteo.com is a list of rules here, as in tools.fret.
import { appendFileSync, readFileSync } from 'node:fs';
const world = process.env.SAIL_WORLD;
const rules = JSON.parse(readFileSync(`${world}/web.json`, 'utf8'));
globalThis.fetch = async (url) => {
	appendFileSync(`${world}/log`, `web ${url}\n`);
	const rule = rules.find(({ has }) => String(url).toLowerCase().includes(has));
	if (rule?.fails) throw new Error(rule.fails);
	return Response.json(rule?.answer ?? {});
};
