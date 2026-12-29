import type { Forecast } from '../core/lookup/weather.ts';

// The weather and the clock of a town, from open-meteo.com. It gets the name of the town and
// nothing else. Free for personal use, no account, CC BY 4.0.

export interface Town {
	name: string;
	/** "Antwerp, Flanders, Belgium", to tell towns with one name apart. */
	label: string;
	latitude: number;
	longitude: number;
	timeZone: string;
}

type Get = (url: string) => Promise<unknown>;

const TIMEOUT_MS = 4000;
const FRESH_MS = 10 * 60_000;

const getJson: Get = async (url) => {
	const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
	if (!res.ok) throw new Error(`open-meteo.com answered ${res.status}`);
	return res.json();
};

interface Found {
	name: string;
	latitude: number;
	longitude: number;
	timezone?: string;
	feature_code?: string;
	country?: string;
	admin1?: string;
}
interface Answer {
	current: Record<string, number> & { time: string };
	hourly: Record<string, number[]> & { time: string[] };
}

export interface WeatherService {
	/** Towns by that name, the best known first. "Antwerp, Ohio" finds the one in Ohio. */
	towns(name: string): Promise<Town[]>;
	forecast(town: Town): Promise<Forecast>;
}

export function weatherService(get: Get = getJson, now: () => number = Date.now): WeatherService {
	const known = new Map<string, Town[]>();
	const forecasts = new Map<string, { at: number; forecast: Forecast }>();

	return {
		async towns(wanted) {
			const [name = '', ...where] = wanted.split(',').map((part) => part.trim());
			const key = wanted.toLowerCase();
			const before = known.get(key);
			if (before) return before;
			const query = new URLSearchParams({ name, count: '10', language: 'en', format: 'json' });
			const { results = [] } = (await get(
				`https://geocoding-api.open-meteo.com/v1/search?${query}`
			)) as { results?: Found[] };
			const towns = results
				// A country or a region has no weather of its own.
				.filter((r) => /^PPL/.test(r.feature_code ?? '') && r.timezone)
				.filter((r) => {
					const around = [r.admin1, r.country].map((a) => a?.toLowerCase());
					return where.every((w) => around.includes(w.toLowerCase()));
				})
				.map((r) => ({
					name: r.name,
					label: [r.name, r.admin1, r.country].filter(Boolean).join(', '),
					latitude: r.latitude,
					longitude: r.longitude,
					timeZone: r.timezone!
				}));
			if (known.size > 100) known.clear();
			known.set(key, towns);
			return towns;
		},
		async forecast(town) {
			const key = `${town.latitude},${town.longitude}`;
			const last = forecasts.get(key);
			if (last && now() - last.at < FRESH_MS) return last.forecast;
			const query = new URLSearchParams({
				latitude: String(town.latitude),
				longitude: String(town.longitude),
				current: 'temperature_2m,apparent_temperature,weather_code,wind_speed_10m',
				hourly:
					'temperature_2m,precipitation_probability,precipitation,weather_code,wind_speed_10m',
				timezone: 'auto',
				forecast_days: '8'
			});
			const { current: c, hourly: h } = (await get(
				`https://api.open-meteo.com/v1/forecast?${query}`
			)) as Answer;
			const forecast: Forecast = {
				now: {
					time: c.time,
					temperature: c.temperature_2m!,
					feels: c.apparent_temperature!,
					code: c.weather_code!,
					wind: c.wind_speed_10m!
				},
				hours: h.time.map((time, i) => ({
					time,
					temperature: h.temperature_2m![i]!,
					chance: h.precipitation_probability![i]!,
					rain: h.precipitation![i]!,
					code: h.weather_code![i]!,
					wind: h.wind_speed_10m![i]!
				}))
			};
			if (forecasts.size > 20) forecasts.clear();
			forecasts.set(key, { at: now(), forecast });
			return forecast;
		}
	};
}
