export type Json = Record<string, unknown>;
export const isObject = (v: unknown): v is Json =>
	!!v && typeof v === 'object' && !Array.isArray(v);
