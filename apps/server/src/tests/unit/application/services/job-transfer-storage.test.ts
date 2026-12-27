import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Job } from "@solid-imager/core/jobs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type JobTransferStorage =
	typeof import("@solid-imager/backend/services/job-transfer-storage");

let runtimeDirectory: string;
let storage: JobTransferStorage;

function createJob(overrides: Partial<Job>): Job {
	const now = new Date();
	return {
		id: randomUUID(),
		type: "source_export",
		mediaSourceId: randomUUID(),
		status: "in_progress",
		payload: { mode: "tar", includeImages: false },
		result: null,
		error: null,
		createdAt: now,
		updatedAt: now,
		parentId: null,
		attemptCount: 1,
		startedAt: now,
		finishedAt: null,
		...overrides,
	};
}

async function writeOldFile(targetPath: string): Promise<void> {
	await fs.mkdir(path.dirname(targetPath), { recursive: true });
	await fs.writeFile(targetPath, "stale transfer");
	const oldTime = (Date.now() - 2 * 60 * 60 * 1000) / 1000;
	await fs.utimes(targetPath, oldTime, oldTime);
}

async function writeOldDirectory(targetPath: string): Promise<void> {
	await writeOldFile(path.join(targetPath, "dump.ndjson"));
	const oldTime = (Date.now() - 2 * 60 * 60 * 1000) / 1000;
	await fs.utimes(targetPath, oldTime, oldTime);
}

describe("job transfer storage cleanup", () => {
	beforeEach(async () => {
		runtimeDirectory = await fs.mkdtemp(
			path.join(os.tmpdir(), "solid-imager-transfer-test-"),
		);
		vi.stubEnv(
			"SOLID_IMAGER_JOB_TRANSFER_DIR",
			path.join(runtimeDirectory, "job-transfers"),
		);
		vi.resetModules();
		storage =
			await import("@solid-imager/backend/services/job-transfer-storage");
	});

	afterEach(async () => {
		vi.unstubAllEnvs();
		await fs.rm(runtimeDirectory, { recursive: true, force: true });
	});

	it("removes stale files for a known non-completed job", async () => {
		const jobId = randomUUID();
		const targetPath = storage.getArtifactPath(jobId, "tar");
		await writeOldFile(targetPath);

		const result = await storage.cleanupOrphanedJobTransferFiles(async (id) =>
			id === jobId ? createJob({ id, status: "in_progress" }) : null,
		);

		expect(result.removedFiles).toBe(1);
		expect(await fs.stat(targetPath).catch(() => null)).toBeNull();
	});

	it("keeps a valid completed artifact", async () => {
		const jobId = randomUUID();
		const targetPath = storage.getArtifactPath(jobId, "tar");
		await writeOldFile(targetPath);
		const job = createJob({
			id: jobId,
			status: "completed",
			artifactPath: targetPath,
			finishedAt: new Date(),
		});

		const result = await storage.cleanupOrphanedJobTransferFiles(
			async () => job,
		);

		expect(result.removedFiles).toBe(0);
		expect((await fs.stat(targetPath)).isFile()).toBe(true);
	});

	it("keeps a file whose job is unknown until TTL expiry", async () => {
		const jobId = randomUUID();
		const targetPath = storage.getArtifactPath(jobId, "tar");
		await writeOldFile(targetPath);

		const result = await storage.cleanupOrphanedJobTransferFiles(
			async () => null,
		);

		expect(result.removedFiles).toBe(0);
		expect((await fs.stat(targetPath)).isFile()).toBe(true);
	});

	it("removes stale partial output without a database lookup", async () => {
		const jobId = randomUUID();
		const targetPath = storage.getArtifactPartialPath(jobId, "tar");
		await writeOldFile(targetPath);
		const findJob = vi.fn(async () => null);

		const result = await storage.cleanupOrphanedJobTransferFiles(findJob);

		expect(result.removedFiles).toBe(1);
		expect(findJob).not.toHaveBeenCalled();
		expect(await fs.stat(targetPath).catch(() => null)).toBeNull();
	});

	it("keeps retry inputs and only the live attempt's partial file across both cleanup passes", async () => {
		const claimToken = randomUUID(),
			id = randomUUID(),
			restoreId = randomUUID();
		const input = storage.getInputPath(restoreId, "ndjson");
		const active = storage.getArtifactPartialPath(id + "." + claimToken, "tar");
		const obsolete = storage.getArtifactPartialPath(
			id + "." + randomUUID(),
			"tar",
		);
		for (const file of [input, active, obsolete]) await writeOldFile(file);
		const findJob = async (key: string) =>
			key === id
				? createJob({ id, claimToken })
				: createJob({
						id: restoreId,
						type: "source_restore",
						status: "pending",
						payload: { inputPath: input },
					});
		const now = Date.now() + storage.JobArtifactTtlMs;
		expect(
			(await storage.cleanupOrphanedJobTransferFiles(findJob, now))
				.removedFiles,
		).toBe(1);
		await storage.cleanupExpiredJobTransferFiles(now, findJob);
		for (const file of [input, active])
			expect(await fs.readFile(file, "utf8")).toBe("stale transfer");
		await expect(fs.stat(obsolete)).rejects.toMatchObject({ code: "ENOENT" });
	});
	it("keeps staging for an active export job", async () => {
		const jobId = randomUUID();
		const stagingDirectory = path.join(
			storage.getJobTransferRoot(),
			"..",
			"tar-staging",
			`${jobId}-export-stale`,
		);
		await writeOldDirectory(stagingDirectory);

		const result = await storage.cleanupOrphanedJobTransferFiles(async (id) =>
			id === jobId ? createJob({ id, status: "in_progress" }) : null,
		);

		expect(result.removedFiles).toBe(0);
		expect(
			(await fs.stat(path.join(stagingDirectory, "dump.ndjson"))).isFile(),
		).toBe(true);
	});

	it("retains failed restore input until its retry window expires", async () => {
		const id = randomUUID();
		const input = storage.getInputPath(id, "ndjson");
		const job = createJob({
			id,
			type: "source_restore",
			status: "failed",
			payload: { mode: "ndjson", inputPath: input },
		});
		await writeOldFile(input);
		const findJob = async () => job;
		await storage.cleanupOrphanedJobTransferFiles(findJob);
		await expect(fs.readFile(input, "utf8")).resolves.toBe("stale transfer");
		await storage.cleanupExpiredJobTransferFiles(
			Date.now() + storage.JobArtifactTtlMs,
			findJob,
		);
		await expect(fs.stat(input)).rejects.toMatchObject({ code: "ENOENT" });
	});
});
