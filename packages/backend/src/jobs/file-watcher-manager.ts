import { stat, lstat } from "node:fs/promises";
import path from "node:path";
import chokidar, { type FSWatcher } from "chokidar";
import { RealtimeEventBus } from "../events/realtime-event-bus";
import { logger } from "../logger";

const IGNORE_DOTFILES_REGEX = /(^|[/\\])\../;

type FileWatcher = {
	watcher: FSWatcher;
	path: string;
	settleReady: (ready: boolean) => void;
	online: () => boolean;
};

const globalWatchers = globalThis as typeof globalThis & {
	__FILE_WATCHERS_MAP__?: Map<string, FileWatcher>;
	__FILE_WATCHERS_GENERATIONS__?: Map<string, number>;
	__FILE_WATCHERS_OPERATIONS__?: Map<string, Promise<void>>;
	__FILE_WATCHER_STARTS__?: Set<Promise<unknown>>;
	__FILE_WATCHER_CALLBACKS__?: Set<Promise<void>>;
};

globalWatchers.__FILE_WATCHERS_MAP__ ??= new Map<string, FileWatcher>();
const watchers = globalWatchers.__FILE_WATCHERS_MAP__;
const generations = (globalWatchers.__FILE_WATCHERS_GENERATIONS__ ??= new Map<
	string,
	number
>());
const operations = (globalWatchers.__FILE_WATCHERS_OPERATIONS__ ??= new Map<
	string,
	Promise<void>
>());

function nextGeneration(mediaSourceId: string): number {
	const generation = (generations.get(mediaSourceId) ?? 0) + 1;
	generations.set(mediaSourceId, generation);
	return generation;
}

function serialize(
	mediaSourceId: string,
	operation: () => Promise<void>,
): Promise<void> {
	const previous = operations.get(mediaSourceId) ?? Promise.resolve();
	const pending = previous.catch(() => {}).then(operation);
	operations.set(mediaSourceId, pending);
	void pending
		.finally(() => {
			if (operations.get(mediaSourceId) === pending)
				operations.delete(mediaSourceId);
		})
		.catch(() => {});
	return pending;
}

async function closeWatcher(mediaSourceId: string): Promise<void> {
	const entry = watchers.get(mediaSourceId);
	if (!entry) return;
	entry.settleReady(false);
	// A failed close stays registered so a later stop can retry it. Never orphan a handle.
	await entry.watcher.close();
	watchers.delete(mediaSourceId);
}

const callbacksInFlight = (globalWatchers.__FILE_WATCHER_CALLBACKS__ ??=
	new Set<Promise<void>>());

const starts = (globalWatchers.__FILE_WATCHER_STARTS__ ??= new Set<
	Promise<unknown>
>());
export const FileWatcherManager = {
	isWatching(id: string) {
		return watchers.get(id)?.online() ?? false;
	},
	trackStart<T>(task: Promise<T>) {
		starts.add(task);
		const done = () => starts.delete(task);
		void task.then(done, done);
		return task;
	},
	async stopAll() {
		const ids = new Set([...generations.keys(), ...watchers.keys()]);
		const results = await Promise.allSettled(
			Array.from(ids, (id) => this.stop(id)),
		);
		// Closing unready handles must precede waiting for their initial scans.
		await Promise.allSettled(starts);
		await Promise.allSettled(callbacksInFlight);
		const failures = results.filter((result) => result.status === "rejected");
		if (failures.length)
			throw new AggregateError(
				failures.map((result): unknown => result.reason),
				"Failed to stop file watchers",
			);
	},

	/** Reserve before asynchronous preparation; stop invalidates this request immediately. */
	beginStart(mediaSourceId: string): number {
		return nextGeneration(mediaSourceId);
	},

	isCurrentStart(mediaSourceId: string, generation: number): boolean {
		return generations.get(mediaSourceId) === generation;
	},

	async prepareStart(mediaSourceId: string, generation: number): Promise<void> {
		await serialize(mediaSourceId, async () => {
			if (this.isCurrentStart(mediaSourceId, generation))
				await closeWatcher(mediaSourceId);
		});
	},

	async start(
		mediaSourceId: string,
		watchPath: string,
		callbacks: {
			onAdd: (filePath: string) => Promise<void>;
			onDelete: (filePath: string) => Promise<void>;
			onChange: (filePath: string) => Promise<void>;
		},
		generation = nextGeneration(mediaSourceId),
	): Promise<boolean> {
		let readiness: Promise<boolean> = Promise.resolve(false);
		await serialize(mediaSourceId, async () => {
			if (!this.isCurrentStart(mediaSourceId, generation)) return;
			await closeWatcher(mediaSourceId);
			if (!this.isCurrentStart(mediaSourceId, generation)) return;

			const watcher = chokidar.watch(watchPath, {
				// Only ignore hidden entries inside the chosen root. Its ancestors may be hidden.
				ignored: (candidate) =>
					IGNORE_DOTFILES_REGEX.test(path.relative(watchPath, candidate)),
				persistent: true,
				ignoreInitial: true,
				awaitWriteFinish: {
					stabilityThreshold: 2000,
					pollInterval: 100,
				},
			});
			const ready = Promise.withResolvers<boolean>();
			readiness = ready.promise;
			watcher.once("ready", () => ready.resolve(true));

			const run = (
				callback: (filePath: string) => Promise<void>,
				filePath: string,
			) => {
				if (!this.isCurrentStart(mediaSourceId, generation)) return;
				const pending = Promise.try(
					callback,
					path.relative(watchPath, filePath),
				);
				callbacksInFlight.add(pending);
				// Callback owns contextual error logging.
				const done = () => callbacksInFlight.delete(pending);
				void pending.then(done, done);
			};

			let offline = false;
			const reportUnavailable = () => {
				if (offline || !this.isCurrentStart(mediaSourceId, generation)) return;
				offline = true;
				RealtimeEventBus.publishSource(mediaSourceId, "watcher-error", {
					mediaSourceId,
					error: "Source path is not accessible",
					timestamp: new Date().toISOString(),
				});
			};
			watcher.on("addDir", (directory) => {
				if (path.relative(watchPath, directory) === "") offline = false;
			});
			watcher.on("unlinkDir", (directory) => {
				if (path.relative(watchPath, directory) === "") reportUnavailable();
			});
			watcher.on("add", (filePath) => {
				offline = false;
				run(callbacks.onAdd, filePath);
			});
			watcher.on("unlink", (filePath) => {
				// Removing the root also emits an unlink for each child. Preserve the
				// catalog while offline, and ignore stale events for recreated files.
				run(async (relativePath) => {
					const missing = await lstat(filePath).then(
						() => false,
						(error: NodeJS.ErrnoException) => error.code === "ENOENT",
					);
					if (!missing) return;
					const directory = await stat(watchPath).catch(() => undefined);
					if (!directory?.isDirectory()) {
						reportUnavailable();
						return;
					}
					if (this.isCurrentStart(mediaSourceId, generation))
						await callbacks.onDelete(relativePath);
				}, filePath);
			});
			watcher.on("change", (filePath) => {
				run(callbacks.onChange, filePath);
			});
			watcher.on("error", (error) => {
				offline = true;
				ready.resolve(false);
				if (!this.isCurrentStart(mediaSourceId, generation)) return;
				const isUuid =
					/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(
						mediaSourceId,
					);
				try {
					RealtimeEventBus.publishSource(mediaSourceId, "watcher-error", {
						mediaSourceId: isUuid ? mediaSourceId : undefined,
						error: String(error),
						timestamp: new Date().toISOString(),
					});
				} catch (publishError) {
					logger.error(
						{ err: publishError, mediaSourceId, originalError: error },
						"Failed to publish watcher error event",
					);
				}
			});

			watchers.set(mediaSourceId, {
				watcher,
				path: watchPath,
				settleReady: ready.resolve,
				online: () =>
					!offline && this.isCurrentStart(mediaSourceId, generation),
			});
		});
		// Do not hold the operation queue while waiting for IO. Stop/replacement
		// must be able to close an unready handle and settle this wait.
		return (await readiness) && this.isCurrentStart(mediaSourceId, generation);
	},

	async stop(mediaSourceId: string): Promise<void> {
		nextGeneration(mediaSourceId);
		await serialize(mediaSourceId, () => closeWatcher(mediaSourceId));
	},
};
