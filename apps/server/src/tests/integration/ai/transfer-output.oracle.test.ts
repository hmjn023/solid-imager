import { retireTestJobs } from "@solid-imager/db/testing";
import { readFile, rm } from "node:fs/promises";
import type { Job, JobOutput } from "@solid-imager/core/jobs";
import { createRepositories } from "@solid-imager/db";
import { activeRuns as jobs } from "@solid-imager/db";
import { mediaSources } from "@solid-imager/db/schema";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import { eq } from "drizzle-orm";
import * as fc from "fast-check";
import { beforeAll, it, expect, vi } from "vitest";
import { db } from "@solid-imager/backend/db";
import { getExecutor } from "@solid-imager/backend/db/executor";
import { withClaimWrite } from "@solid-imager/backend/jobs/claim-guard";
import { BackupService } from "@solid-imager/backend/services/backup-service";
import { getArtifactPath } from "@solid-imager/backend/services/job-transfer-storage";
import { processSourceExportJob } from "@solid-imager/backend/services/source-transfer-job-service";

const repo = createRepositories(getExecutor, console).job;
const mediaSourceId = crypto.randomUUID();
beforeAll(async () => {
	await retireTestJobs(db);
	await db.insert(mediaSources).values({
		id: mediaSourceId,
		type: "local",
		name: "transfer",
		connectionInfo: { path: "/unused" },
	});
});
async function attempts() {
	await db.delete(jobs);
	await repo.create({
		type: "source_export",
		mediaSourceId,
		payload: { mode: "ndjson", includeImages: false },
	});
	const [old] = await repo.claimPending(1);
	await db
		.update(jobs)
		.set({ leaseExpiresAt: new Date(0) })
		.where(eq(jobs.id, old.id));
	await repo.requeueStaleInProgress();
	const [current] = await repo.claimPending(1);
	return { old, current };
}
const law = "only-the-current-export-can-be-published";
oracleProperty({
	id: law,
	law: {
		statement:
			"The export that owns the lease wins regardless of publication order.",
		authority: "#619",
		limits: "Real files, PGlite, synthetic dump bytes.",
	},
	owns: [
		"packages/backend/src/services/source-transfer-job-service.ts#processSourceExportJob",
	],
	histories: {
		arbitrary: fc.tuple(
			fc.boolean(),
			fc.string({ minLength: 1, maxLength: 20 }),
		),
		fixedSeeds: [619],
		runs: 5,
		fixed: [{ name: "late old worker", history: [false, "abc"] }],
	},
	model: ([, value]) => ["completed", null, "new:" + value],
	driver: async ([oldFirst, value], observe) => {
		const { old, current } = await attempts();
		const dump = vi.spyOn(BackupService, "createDump");
		const finish = async (job: Job, bytes: string) => {
			dump.mockResolvedValueOnce(new Blob([bytes]).stream());
			const output: JobOutput = {};
			await processSourceExportJob(job, output);
			return repo.finishAttempt(
				job.id,
				job.attemptCount ?? 0,
				{ status: "completed", result: null },
				job.claimToken,
				output,
			);
		};
		try {
			const early = oldFirst ? await finish(old, "old") : null;
			const winner = await finish(current, "new:" + value);
			const stale = oldFirst ? early : await finish(old, "old");
			const row = await repo.findById(current.id);
			observe("publication", [
				winner,
				stale,
				row?.artifactPath ? await readFile(row.artifactPath, "utf8") : null,
			]);
		} finally {
			dump.mockRestore();
			for (const job of [old, current])
				await rm(getArtifactPath(job.id + "." + job.claimToken, "ndjson"), {
					force: true,
				});
		}
	},
	check: (_history, trace, expected) =>
		differs("publication", law, trace[0]?.value, expected) ?? pass,
	calibrations: [
		{
			name: "old overwrites successor",
			law,
			history: { fixed: "late old worker" },
			corrupt: (trace) =>
				trace.map((entry) => ({ ...entry, value: ["completed", null, "old"] })),
		},
	],
});
it("rejects late publications and rolls back nested repository writes on claim loss", async () => {
	const { old, current } = await attempts();
	const publish = vi.fn(async () => {
		await repo.create({ type: "downloadImage" });
	});
	await expect(withClaimWrite(old, publish)).rejects.toThrow("Job claim lost");
	expect(publish).not.toHaveBeenCalled();
	await expect(
		withClaimWrite(current, async () => {
			await publish();
			await getExecutor()
				.update(jobs)
				.set({ leaseExpiresAt: new Date(0) })
				.where(eq(jobs.id, current.id));
		}),
	).rejects.toThrow("Job claim lost");
	expect(await repo.findPending(10)).toHaveLength(0);
	expect(
		(await repo.findById(current.id))?.leaseExpiresAt?.getTime(),
	).toBeGreaterThan(0);
});
