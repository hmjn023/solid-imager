import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ServerMediaStorage } from "@solid-imager/backend/storage/server-media-storage";

let directory: string;
let source: string;
let target: string;
beforeEach(async () => {
	directory = await fs.mkdtemp(
		path.join(os.tmpdir(), "si-storage-copy-recovery-"),
	);
	source = path.join(directory, "image.png");
	target = path.join(directory, "target");
	await fs.mkdir(target);
	await fs.writeFile(source, "fixture bytes");
});
afterEach(async () => {
	vi.restoreAllMocks();
	await fs.rm(directory, { recursive: true, force: true });
});

describe("storage copy metadata failure", () => {
	it("preserves the previous file when replacement metadata is invalid", async () => {
		const original = path.join(target, "image.png");
		await fs.writeFile(original, "previous bytes");
		const metadataError = new Error("metadata failed");
		vi.spyOn(ServerMediaStorage, "getFileMetadata").mockRejectedValueOnce(
			metadataError,
		);
		await expect(
			ServerMediaStorage.copyFile(source, target, { overwrite: true }),
		).rejects.toBe(metadataError);
		expect(await fs.readFile(original, "utf8")).toBe("previous bytes");
		expect(await fs.readdir(target)).toEqual(["image.png"]);
	});
	it("retains the metadata error after successful cleanup removes the copied file", async () => {
		const metadataError = new Error("metadata failed");
		vi.spyOn(ServerMediaStorage, "getFileMetadata").mockRejectedValueOnce(
			metadataError,
		);
		await expect(ServerMediaStorage.copyFile(source, target, {})).rejects.toBe(
			metadataError,
		);
		await expect(fs.readFile(path.join(target, "image.png"))).rejects.toThrow();
	});
});
