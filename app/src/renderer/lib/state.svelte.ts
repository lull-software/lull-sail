import { UNDO_MS, type McpServer } from '../../../../src/core/servers/server.ts';
import type {
	ConfigInfo,
	Phone,
	PairingInvite,
	Speaker,
	Status,
	T3Thread
} from '../../../../src/core/protocol.ts';
import type { ProviderModel } from '../../../../src/core/provider-models.ts';
import type { ServerCheck } from '../../../../src/core/servers/check.ts';
import type { TimerSteering } from '../../../../src/core/timers/timers.ts';
import type { Steering } from '../../../../src/core/machine/state.ts';
import type { ProviderId, RouteId, TurnRecord } from '../../../../src/core/types.ts';
import type { Connection, LullApi } from '../../api.ts';

// The window's state: what the daemon last said, kept in sync through the main process.

const api = (window as unknown as { lull: LullApi }).lull;

export type Tab = 'home' | 'chat' | 'history';
export type View = Tab | 'settings';
export type SettingsPage =
	| 'answers'
	| 'welcome'
	| 'commands'
	| 'listening'
	| 'voice'
	| 'sound'
	| 'tools'
	| 'phone'
	| 'history'
	| 'status';

export const reason = (e: unknown) =>
	(e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

class Lull {
	connection = $state<Connection>({ state: 'connecting' });
	status = $state<Status | null>(null);
	history = $state<TurnRecord[]>([]);
	config = $state<ConfigInfo | null>(null);
	view = $state<View>('home');
	settingsPage = $state<SettingsPage>('answers');
	/** The last thing that went wrong in the window, shown until the next action. */
	error = $state<string | null>(null);
	/** The output devices, read again while Settings is open. */
	speakers = $state<Speaker[] | null>(null);
	speakersError = $state<string | null>(null);
	/** The models of the provider in use, read when a place to choose one opens. */
	models = $state<ProviderModel[] | null>(null);
	modelsError = $state<string | null>(null);
	/** The T3 Code threads of the last week, read again when Home shows. */
	threads = $state<T3Thread[] | null>(null);
	threadsError = $state<string | null>(null);
	/** The paired phones, read when Settings shows them. */
	phones = $state.raw<Phone[]>([]);
	/** What came of starting the user's own tools, by name, read when Settings shows them. */
	checks = $state<Record<string, ServerCheck>>({});
	/** The tools removed a moment ago, with their keys, for Undo. */
	removed = $state<Record<string, McpServer>>({});

	constructor() {
		api.onConnection((c) => this.#setConnection(c));
		api.onEvent((event) => {
			if (event.event === 'status') {
				this.status = event.data;
				return;
			}
			this.history = [...this.history.filter((t) => t.id !== event.data.id), event.data].slice(
				-200
			);
			// The turn may have changed the welcome, a command or the files Sail may read.
			void this.#readConfig();
		});
		void api.connection().then((c) => this.#setConnection(c));
	}

	#setConnection(c: Connection) {
		const was = this.connection.state;
		this.connection = c;
		if (c.state === 'connected' && was !== 'connected') void this.refresh();
		if (c.state !== 'connected') this.status = null;
	}

	async #readConfig() {
		this.config = await api.call('config').catch(() => this.config);
	}

	async refresh() {
		await this.#try(async () => {
			// The status event may have gone out before this window was listening.
			this.status = await api.call('status');
			this.history = await api.call('history', { limit: 100 });
			this.config = await api.call('config');
		});
	}

	async #try(fn: () => Promise<unknown>) {
		this.error = null;
		try {
			await fn();
		} catch (e) {
			this.error = reason(e);
		}
	}

	listSpeakers = async () => {
		try {
			this.speakers = await api.call('speakers');
			this.speakersError = null;
		} catch (e) {
			this.speakersError = reason(e);
		}
	};

	/** Towns by that name. Null when it could not look. */
	findTowns = async (name: string) => {
		let towns: string[] | null = null;
		await this.#try(async () => (towns = await api.call('towns', { name })));
		return towns as string[] | null;
	};

	listModels = async (provider: ProviderId) => {
		const current = () => this.config?.config.provider === provider;
		this.models = this.modelsError = null;
		try {
			const models = await api.call('models');
			if (current()) this.models = models;
		} catch (e) {
			if (current()) this.modelsError = reason(e);
		}
	};

	listThreads = async () => {
		try {
			this.threads = await api.call('threads');
			this.threadsError = null;
		} catch (e) {
			this.threadsError = reason(e);
		}
	};

	/** Without `servers`, checks the ones that are on. */
	checkServers = async (servers?: Record<string, McpServer>) => {
		const found = await api.call('checkServers', { servers: $state.snapshot(servers) });
		this.checks = { ...this.checks, ...found };
		return found;
	};
	removeServer = async (name: string, server: McpServer) => {
		await this.configure({ tools: { servers: { [name]: null } } });
		if (this.error) return;
		this.removed[name] = server;
		const kept = this.removed[name];
		setTimeout(() => {
			if (this.removed[name] === kept) delete this.removed[name];
		}, UNDO_MS);
	};
	undoRemove = async (name: string) => {
		await this.configure({ tools: { servers: { [name]: this.removed[name] } } });
		if (!this.error) delete this.removed[name];
	};
	signIn = (name: string, server: McpServer) =>
		api.call('signIn', { name, server: $state.snapshot(server) });
	signOut = (name: string) => api.call('signOut', { name }).catch(() => null);

	listPhones = async () => {
		this.phones = await api.call('phones').catch(() => this.phones);
	};
	pairPhone = async () => {
		let invite: PairingInvite | null = null;
		await this.#try(async () => (invite = await api.call('pairPhone')));
		return invite as PairingInvite | null;
	};
	removePhone = (id: string) =>
		this.#try(async () => {
			await api.call('removePhone', { id });
			await this.listPhones();
		});

	toggleMute = () => this.#try(() => api.call('toggle'));
	cancel = () => this.#try(() => api.call('cancel'));
	answer = (allow: boolean, choice?: number) =>
		this.#try(() => api.call('answer', { allow, choice, question: this.status?.question?.id }));
	runRoutine = (name: string) => this.#try(() => api.call('runRoutine', { name }));
	steerRoutine = (how: Steering) => this.#try(() => api.call('steerRoutine', { do: how }));
	setTimer = (seconds: number, name: string) =>
		this.#try(() => api.call('setTimer', { seconds, name }));
	steerTimer = (id: string, how: TimerSteering) =>
		this.#try(() => api.call('steerTimer', { id, do: how }));
	previewVoice = () => this.#try(() => api.call('previewVoice'));
	previewSound = () => this.#try(() => api.call('previewSound'));
	/** Asks for a Markdown or text file. Null when the user picks none. */
	chooseFile = async () => {
		let file: string | null = null;
		await this.#try(async () => (file = await api.chooseFile()));
		return file as string | null;
	};
	/** Asks for a folder. Null when the user picks none. */
	chooseFolder = async () => {
		let folder: string | null = null;
		await this.#try(async () => (folder = await api.chooseFolder()));
		return folder as string | null;
	};
	otherServers = () => api.otherServers();
	start = () => this.#try(() => api.startDaemon());
	open = (path: string) => this.#try(() => api.openPath(path));
	openLink = (url: string) => this.#try(() => api.openLink(url));
	say = (text: string, route: RouteId, aloud = false) =>
		this.#try(() => api.call('say', { text, route, aloud }));
	welcome = () => this.#try(() => api.call('welcome'));
	clearHistory = () =>
		this.#try(async () => {
			await api.call('clearHistory');
			this.history = [];
		});
	configure = (patch: Record<string, unknown>) =>
		this.#try(async () => {
			// Parts of the config in a patch are Svelte proxies, which IPC cannot clone.
			this.config = await api.call('configure', { patch: $state.snapshot(patch) });
		});
}

export const lull = new Lull();
