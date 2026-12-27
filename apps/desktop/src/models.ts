import type { DesktopBridge } from "@solid-imager/core/contract";
import { createHash } from "node:crypto";
import { createWriteStream, readFileSync, statSync } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { catalog } from "./catalog";

type Model = (typeof catalog)[number];
type Entry = Awaited<ReturnType<DesktopBridge["models"]>>[number];

export async function downloadFile(
	url: string,
	path: string,
	expected: { bytes: number; sha256: string },
	signal: AbortSignal,
	progress: (bytes: number) => void,
) {
	const response = await fetch(url, { signal });
	if (!response.ok || !response.body)
		throw new Error("Model download HTTP " + response.status);
	const hash = createHash("sha256");
	let bytes = 0;
	await mkdir(dirname(path), { recursive: true });
	const stream = response.body.pipeThrough(
		new TransformStream<Uint8Array, Uint8Array>({
			transform(chunk, controller) {
				bytes += chunk.length;
				if (bytes > expected.bytes) throw new Error("Oversized model");
				hash.update(chunk);
				progress(chunk.length);
				controller.enqueue(chunk);
			},
		}),
	);
	await pipeline(stream, createWriteStream(path, { flags: "wx" }), { signal });
	if (bytes !== expected.bytes || hash.digest("hex") !== expected.sha256)
		throw new Error("Model checksum mismatch");
}

export function createModels(
	home: string,
	busy: () => Promise<boolean>,
	download = downloadFile,
) {
	const repository = (model: Model) =>
		join(home, "hub", "models--" + model.repo.replace("/", "--"));
	const removing = new Set<string>();
	let submitting = 0;
	const states = new Map<string, Entry>();
	const active = new Map<
		string,
		{ abort: AbortController; done: Promise<void> }
	>();
	for (const model of catalog) {
		const { id, name, files, revision } = model;
		const root = repository(model);
		const bytes = files.reduce((sum, file) => sum + file.bytes, 0);
		let ready = false;
		try {
			ready =
				readFileSync(join(root, "refs/main"), "utf8") === revision &&
				files.every(
					(file) =>
						statSync(join(root, "snapshots", revision, file.path)).size ===
						file.bytes,
				);
		} catch {
			/* No published snapshot on first launch. */
		}
		states.set(id, {
			id,
			name,
			bytes,
			received: ready ? bytes : 0,
			status: ready ? "ready" : "missing",
		});
	}
	async function install(model: Model, state: Entry, signal: AbortSignal) {
		const root = repository(model);
		const temp = root + ".partial";
		state.status = "downloading";
		state.received = 0;
		try {
			await rm(temp, { recursive: true, force: true });
			for (const file of model.files) {
				signal.throwIfAborted();
				await download(
					"https://huggingface.co/" +
						model.repo +
						"/resolve/" +
						model.revision +
						"/" +
						file.path,
					join(temp, "snapshots", model.revision, file.path),
					file,
					signal,
					(n) => {
						state.received += n;
					},
				);
			}
			await mkdir(join(temp, "refs"), { recursive: true });
			await writeFile(join(temp, "refs/main"), model.revision);
			signal.throwIfAborted();
			await rm(root, { recursive: true, force: true });
			await rename(temp, root);
			state.status = "ready";
		} catch (error) {
			state.status = signal.aborted ? "missing" : "failed";
			state.received = 0;
			if (!signal.aborted)
				console.error("Model download failed", model.id, error);
			await rm(temp, { recursive: true, force: true });
		}
	}
	function start(model: Model, state: Entry) {
		if (removing.has(model.id)) throw new Error("Removal in progress");
		const current = active.get(model.id);
		if (current) return current.done;
		if (state.status === "ready") return Promise.resolve();
		const abort = new AbortController();
		const done = install(model, state, abort.signal).finally(() =>
			active.delete(model.id),
		);
		active.set(model.id, { abort, done });
		return done;
	}
	const models: DesktopBridge["models"] = async (command) => {
		if (command.action !== "list") {
			const model = catalog.find((item) => item.id === command.id);
			const state = states.get(command.id);
			if (!model || !state) throw new Error("Unknown model");
			switch (command.action) {
				case "download":
					void start(model, state).catch(console.error);
					break;
				case "cancel":
					active.get(model.id)?.abort.abort();
					break;
				case "remove":
					if (removing.has(model.id) || active.has(model.id) || submitting)
						throw new Error("Model in use");
					removing.add(model.id);
					try {
						if (await busy()) throw new Error("Model in use");
						await rm(repository(model), { recursive: true, force: true });
						state.status = "missing";
						state.received = 0;
					} finally {
						removing.delete(model.id);
					}
					break;
				default:
					throw new Error("Unknown model operation");
			}
		}
		return Array.from(states.values(), (entry) => ({ ...entry }));
	};
	async function ensure(id: Entry["id"]) {
		const state = states.get(id);
		const model = catalog.find((item) => item.id === id);
		if (!model || !state) throw new Error("Unknown model");
		await start(model, state);
		if (state.status !== "ready") throw new Error("Model unavailable");
	}
	return {
		models,
		ensure,
		withModel: async <T>(id: Entry["id"], submit: () => Promise<T>) => {
			submitting++;
			try {
				await ensure(id);
				return await submit();
			} finally {
				submitting--;
			}
		},
		async close() {
			for (const task of active.values()) task.abort.abort();
			await Promise.allSettled(
				Array.from(active.values(), (task) => task.done),
			);
		},
	};
}
