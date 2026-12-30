import type { PhoneCommands } from '../../../src/core/protocol.ts';
import { intentModel, type IntentModel } from '../../../src/engine/intent.ts';
import wasmUrl from '../../../src/engine/intent.wasm?url';
import { call } from './pc.ts';

// The PC's own small model, run in this web view. The phone gets it from the PC once, 23 MB, and
// keeps it, so a command said in other words also starts while the PC is away.

/** Leaves room for the rest of the connection, and stays under the PC's limit on requests. */
const PAUSE_MS = 120;

interface Saved {
	id: string;
	weights: Uint8Array;
	vocab: string;
}

/** The model the PC uses, from this phone or else from the PC. Null when there is none to have. */
export async function loadModel(
	id: PhoneCommands['model'],
	from: { pc: boolean }
): Promise<IntentModel | null> {
	let saved = (await read()) ?? null;
	if (from.pc && id !== saved?.id) {
		await forgetModel();
		saved = id === null ? null : await fetchModel(id);
		if (saved) await write(saved);
	}
	if (!saved) return null;
	const wasm = new Uint8Array(await (await fetch(wasmUrl)).arrayBuffer());
	return intentModel(wasm, saved.weights, saved.vocab);
}

async function fetchModel(model: string): Promise<Saved> {
	const whole = async (file: 'weights.bin' | 'vocab.txt') => {
		let all = new Uint8Array(0);
		for (let from = 0; ;) {
			const { size, data } = await call('modelFile', { model, file, from }, 30_000);
			if (all.length !== size) all = new Uint8Array(size);
			const part = atob(data);
			for (let i = 0; i < part.length; i++) all[from + i] = part.charCodeAt(i);
			from += part.length;
			if (from >= size) return all;
			if (!part.length) throw new Error('The PC stopped halfway the model.');
			await new Promise((r) => setTimeout(r, PAUSE_MS));
		}
	};
	const vocab = new TextDecoder().decode(await whole('vocab.txt'));
	return { id: model, vocab, weights: await whole('weights.bin') };
}

// ---- kept in the web view's own database ----

const STORE = 'files';

async function inStore<T>(
	mode: IDBTransactionMode,
	use: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
	const db = await new Promise<IDBDatabase>((resolve, reject) => {
		const open = indexedDB.open('model', 1);
		open.onupgradeneeded = () => open.result.createObjectStore(STORE);
		open.onsuccess = () => resolve(open.result);
		open.onerror = () => reject(open.error!);
	});
	try {
		return await new Promise<T>((resolve, reject) => {
			const transaction = db.transaction(STORE, mode);
			const request = use(transaction.objectStore(STORE));
			transaction.oncomplete = () => resolve(request.result);
			transaction.onabort = transaction.onerror = () => reject(transaction.error!);
		});
	} finally {
		db.close();
	}
}

const read = () => inStore<Saved | undefined>('readonly', (s) => s.get('model'));
const write = (model: Saved) => inStore('readwrite', (s) => s.put(model, 'model'));
export const forgetModel = () => inStore('readwrite', (s) => s.delete('model'));
