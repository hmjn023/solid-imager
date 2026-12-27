import { mkdtemp, mkdir, open, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { it, expect, vi, beforeEach, afterEach } from "vitest";
import { createModels, downloadFile } from "./models";

let home: string;
beforeEach(async () => {
	home = await mkdtemp(join(tmpdir(), "models-"));
	await mkdir(join(home, "hub"));
});
afterEach(async () => {
	await rm(home, { recursive: true, force: true });
	vi.restoreAllMocks();
});
const idle = async () => false;
const list = { action: "list" } as const;
const sparse: typeof downloadFile = async (
	_url,
	path,
	file,
	_signal,
	onProgress,
) => {
	await mkdir(dirname(path), { recursive: true });
	const out = await open(path, "w");
	try {
		await out.truncate(file.bytes);
	} finally {
		await out.close();
	}
	onProgress(file.bytes);
};
it("shares an install, reloads the snapshot and protects running jobs", async () => {
	const fetchFile = vi.fn(sparse);
	const first = createModels(home, idle, fetchFile);
	await Promise.all([first.ensure("ccip"), first.ensure("ccip")]);
	expect(fetchFile).toHaveBeenCalledTimes(2);
	const second = createModels(home, async () => true, fetchFile);
	await second.ensure("ccip");
	expect(fetchFile).toHaveBeenCalledTimes(2);
	const remove = { action: "remove", id: "ccip" } as const;
	await expect(second.models(remove)).rejects.toThrow("in use");
	expect((await first.models(remove))[0].status).toBe("missing");
	expect((await createModels(home, idle).models(list))[0].status).toBe(
		"missing",
	);
});
it("cancels an unpublished snapshot and rejects unlisted ids", async () => {
	const entered = Promise.withResolvers<void>();
	const manager = createModels(
		home,
		idle,
		async (_url, _path, _file, signal) => {
			entered.resolve();
			await new Promise((_, reject) =>
				signal.addEventListener("abort", () => reject(signal.reason)),
			);
		},
	);
	await manager.models({ action: "download", id: "ccip" });
	await entered.promise;
	await manager.models({ action: "cancel", id: "ccip" });
	await manager.close();
	expect((await manager.models(list))[0].status).toBe("missing");
	expect(await readdir(join(home, "hub"))).toEqual([]);
	await expect(
		manager.models({ action: "remove", id: "../" as "ccip" }),
	).rejects.toThrow("Unknown model");
});
it("discards corrupt responses and allows a clean retry", async () => {
	vi.spyOn(console, "error").mockImplementation(() => {});
	let failed = false;
	const manager = createModels(home, idle, async (...args) => {
		if (failed) return sparse(...args);
		failed = true;
		throw new Error("interrupted");
	});
	await expect(manager.ensure("ccip")).rejects.toThrow("unavailable");
	expect((await manager.models(list))[0].status).toBe("failed");
	expect(await readdir(join(home, "hub"))).toEqual([]);
	await manager.ensure("ccip");
	expect((await manager.models(list))[0].status).toBe("ready");
});
it("rejects a same-size payload with the wrong checksum", async () => {
	await expect(
		downloadFile(
			"data:text/plain,abc",
			join(home, "file"),
			{ bytes: 3, sha256: "0".repeat(64) },
			new AbortController().signal,
			() => {},
		),
	).rejects.toThrow("checksum mismatch");
});
