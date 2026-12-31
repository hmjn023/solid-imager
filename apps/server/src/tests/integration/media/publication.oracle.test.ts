import * as claimGuard from "@solid-imager/backend/jobs/claim-guard";
import {
	processDownloadJob,
	queueDownloadJobs,
} from "@solid-imager/backend/jobs/download-jobs";
import {
	AuthorRepository,
	JobRepository,
} from "@solid-imager/backend/db/repositories";
import fs from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import { eq, sql } from "drizzle-orm";
import * as fc from "fast-check";
import { beforeAll, expect, vi } from "vitest";
import { activeRuns } from "@solid-imager/db";
import {
	medias,
	mediaSources,
	mediaUrls,
	mediaPublications,
	mediaProcessingStates,
} from "@solid-imager/db/schema";
import { initServices } from "~/infrastructure/bootstrap";
import { db } from "@solid-imager/backend/db";
import { withJobExecutor } from "@solid-imager/backend/db/executor";
import { MediaProcessingService } from "@solid-imager/backend/services/media-processing-service";
import { MediaService } from "@solid-imager/backend/services/media-service";
import { recoverMediaPublications } from "@solid-imager/backend/services/recover-media-publications";
import { reserveStage } from "@solid-imager/backend/storage/media-stage";
import { ServerMediaStorage } from "@solid-imager/backend/storage/server-media-storage";
import {
	reserveImportFiles,
	runImportSubmission,
} from "@solid-imager/backend/services/import-submission";

beforeAll(initServices);
const png = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
	"base64",
);
const url = "https://example.org/published.png";
const name = "published.png";
const law = "interrupted-file-publication";

// Leave the real link/rename in place while forcing the surrounding transaction to roll back.
async function interrupt(work: () => Promise<unknown>) {
	const save = ServerMediaStorage.saveFile;
	const spy = vi
		.spyOn(ServerMediaStorage, "saveFile")
		.mockImplementationOnce((base, file, options) => {
			const publish = options.publish;
			if (!publish) throw new Error("Missing publish callback");
			return save(base, file, {
				...options,
				publish: (info, commit) =>
					publish(info, async (tx) => {
						await commit(tx);
						throw new Error("interrupted after publication");
					}),
			});
		});
	try {
		await expect(work()).rejects.toThrow("interrupted after publication");
	} finally {
		spy.mockRestore();
	}
}

const scenarios = [
	"download",
	"watcher",
	"stage",
	"replaced-stage",
	"link",
	"overwrite",
	"retry",
	"replace",
	"delete",
	"batch",
	"cancel",
	"supersede",
] as const;
oracleProperty({
	id: law,
	law: {
		statement:
			"Recover a published file once, without adopting replacements or overriding another attempt.",
		authority: "#771",
		limits:
			"Real temporary filesystem and PGlite rollback. The PostgreSQL rehearsal additionally kills the process.",
	},
	owns: [
		"packages/backend/src/services/recover-media-publications.ts#recoverMediaPublications",
	],
	histories: {
		arbitrary: fc.constantFrom(...scenarios),
		runs: 6,
		fixedSeeds: [771],
		fixed: scenarios.map((history) => ({ name: history, history })),
	},
	model: (action) =>
		["link", "overwrite", "retry", "download", "watcher"].includes(action)
			? [1, 1, 2, false]
			: [0, 0, 0, action === "batch"],
	driver: async (action, observe) => {
		const dir = await fs.mkdtemp(path.join(tmpdir(), "si-publication-"));
		const [source] = await db
			.insert(mediaSources)
			.values({
				name: crypto.randomUUID(),
				type: "local",
				connectionInfo: { path: dir },
			})
			.returning();
		const target = path.join(dir, name);
		const file = new File([png], name, { type: "image/png" });
		const pending = () =>
			db
				.select()
				.from(mediaPublications)
				.where(eq(mediaPublications.sourceId, source.id));
		const registered = () =>
			db.select().from(medias).where(eq(medias.mediaSourceId, source.id));
		try {
			let checkpoint = false;
			if (action === "stage" || action === "replaced-stage") {
				const dirPath = await fs.mkdtemp(path.join(dir, ".solid-imager-"));
				const id = await reserveStage(source.id, dir, dirPath);
				const staged = path.join(dirPath, name);
				await fs.writeFile(staged, "partial");
				await recoverMediaPublications();
				expect(await fs.readFile(staged, "utf8")).toBe("partial");
				if (action === "replaced-stage") {
					await fs.rename(dirPath, dirPath + "-old");
					await fs.mkdir(dirPath);
					await fs.writeFile(staged, "replacement");
				}
				await db
					.update(mediaPublications)
					.set({ intent: sql`jsonb_set(intent,'{expires}','0')` })
					.where(eq(mediaPublications.id, id));
				await recoverMediaPublications();
				await recoverMediaPublications();
				if (action === "stage") expect(await fs.readdir(dir)).toEqual([]);
				else expect(await fs.readFile(staged, "utf8")).toBe("replacement");
			} else if (action === "download" || action === "watcher") {
				await queueDownloadJobs(source.id, [
					{
						targetUrl: url,
						fileName: name,
						description: "downloaded",
						authors: [{ name: "Artist", accountId: "artist" }],
					},
				]);
				const [job] = await JobRepository.claimPending(1, {
					includeTypes: ["downloadImage"],
				});
				const fetch = vi
					.spyOn(globalThis, "fetch")
					.mockImplementation(
						async () =>
							new Response(png, { headers: { "content-type": "image/png" } }),
					);
				// A killed process cannot run the guard's ordinary error compensation.
				const guard = vi
					.spyOn(claimGuard, "withClaimWrite")
					.mockImplementation((_job, work) =>
						db.transaction((tx) => withJobExecutor(tx, work)),
					);
				try {
					await interrupt(() => processDownloadJob(job, {}));
					guard.mockRestore();
					expect(
						await JobRepository.finishAttempt(
							job.id,
							job.attemptCount ?? 0,
							{ status: "failed", error: "uncertain", retryable: true },
							job.claimToken,
						),
					).toBeNull();
					await db
						.update(activeRuns)
						.set({ leaseExpiresAt: new Date(0) })
						.where(eq(activeRuns.id, job.id));
					const fault = vi
						.spyOn(fs, "realpath")
						.mockRejectedValueOnce(new Error("temporarily offline"));
					try {
						await recoverMediaPublications();
					} finally {
						fault.mockRestore();
					}
					await JobRepository.requeueStaleInProgress();
					expect(await JobRepository.findById(job.id)).toMatchObject({
						status: "in_progress",
						claimToken: job.claimToken,
					});
					expect(await pending()).toHaveLength(1);
					await recoverMediaPublications();
					await recoverMediaPublications();
					await JobRepository.requeueStaleInProgress();
					const [next] = await JobRepository.claimPending(1, {
						includeTypes: ["downloadImage"],
					});
					expect(next.id).toBe(job.id);
					if (action === "watcher") {
						const [filePath] = await fs.readdir(dir);
						await MediaProcessingService.registerAndProcess(
							source.id,
							filePath,
							{ description: "original" },
						);
						const fault = vi
							.spyOn(AuthorRepository, "findOrCreateBulk")
							.mockRejectedValueOnce(new Error("author unavailable"));
						try {
							await expect(processDownloadJob(next, {})).rejects.toThrow(
								"author unavailable",
							);
						} finally {
							fault.mockRestore();
						}
						const [media] = await registered();
						expect(media.description).toBe("original");
						expect(
							await db
								.select()
								.from(mediaUrls)
								.where(eq(mediaUrls.mediaId, media.id)),
						).toEqual([]);
						expect(
							(await JobRepository.findById(job.id))?.payload,
						).not.toHaveProperty("downloadRegistered");
					}
					await processDownloadJob(next, {});
					expect(
						(await JobRepository.findById(job.id))?.payload,
					).toHaveProperty("downloadRegistered", true);
					expect(fetch).toHaveBeenCalledTimes(1);
					expect(await fs.readdir(dir)).toHaveLength(1);
				} finally {
					guard.mockRestore();
					fetch.mockRestore();
				}
			} else if (["batch", "cancel", "supersede"].includes(action)) {
				await fs.writeFile(target, "existing");
				const {
					reservations: [id],
				} = await reserveImportFiles(source.id, [name], "import_upload");
				await runImportSubmission(
					source.id,
					id,
					"import_upload",
					async (owner) => {
						await interrupt(() =>
							MediaService.uploadMedia(
								source.id,
								file,
								{ autoIncrement: true },
								owner,
								(work) => db.transaction((tx) => withJobExecutor(tx, work)),
							),
						);
						expect(await fs.readFile(target, "utf8")).toBe("existing");
						expect(
							await fs.readFile(path.join(dir, "published_1.png")),
						).toEqual(png);
						if (action === "cancel")
							await db
								.update(activeRuns)
								.set({ cancelRequestedAt: new Date() })
								.where(eq(activeRuns.id, id));
						if (action === "supersede")
							await db
								.update(activeRuns)
								.set({ claimToken: crypto.randomUUID() })
								.where(eq(activeRuns.id, id));
						await recoverMediaPublications();
						await recoverMediaPublications();
						const [result] = await db
							.select({ path: sql<string>`payload->>'savedUploadPath'` })
							.from(activeRuns)
							.where(eq(activeRuns.id, id));
						checkpoint = result.path === "published_1.png";
						// Restore the simulated lease so the test fixture can settle normally.
						await db
							.update(activeRuns)
							.set({ cancelRequestedAt: null, claimToken: owner.claimToken })
							.where(eq(activeRuns.id, id));
					},
				);
			} else {
				if (action === "overwrite") await fs.writeFile(target, "old");
				await interrupt(() =>
					MediaService.uploadMedia(source.id, file, {
						overwrite: action === "overwrite",
						description: "uploaded",
						sourceUrl: url,
					}),
				);
				expect(await fs.readFile(target)).toEqual(png);
				expect(await registered()).toHaveLength(0);
				expect(await pending()).toMatchObject([{ committed: false }]);
				if (action === "replace" || action === "delete")
					await fs.unlink(target);
				if (action === "replace") await fs.writeFile(target, "replacement");
				if (action === "retry") {
					await db.execute(
						sql`alter table media_processing_states add constraint interrupt_recovery check(task_kind <> 'thumbnail') not valid`,
					);
					try {
						await recoverMediaPublications();
						expect(await registered()).toHaveLength(0);
						expect(await pending()).toMatchObject([{ committed: false }]);
					} finally {
						await db.execute(
							sql`alter table media_processing_states drop constraint interrupt_recovery`,
						);
					}
				}
				await recoverMediaPublications();
				await recoverMediaPublications();
				if (action === "replace")
					expect(await fs.readFile(target, "utf8")).toBe("replacement");
				else
					expect(await fs.readdir(dir)).toEqual(
						action === "delete" ? [] : [name],
					);
			}
			expect(await pending()).toHaveLength(0);
			const rows = await registered();
			const links = await db
				.select()
				.from(mediaUrls)
				.innerJoin(medias, eq(mediaUrls.mediaId, medias.id))
				.where(eq(medias.mediaSourceId, source.id));
			const tasks = await db
				.select({ kind: mediaProcessingStates.taskKind })
				.from(mediaProcessingStates)
				.innerJoin(medias, eq(mediaProcessingStates.mediaId, medias.id))
				.where(eq(medias.mediaSourceId, source.id));
			if (rows.length && action !== "download" && action !== "watcher")
				expect(rows[0].description).toBe("uploaded");
			observe(action, [
				rows.length,
				links.filter((link) => link.media_urls.url === url).length,
				new Set(
					tasks
						.map((t) => t.kind)
						.filter((k) => k === "thumbnail" || k === "metadata"),
				).size,
				checkpoint,
			]);
		} finally {
			await db.delete(mediaSources).where(eq(mediaSources.id, source.id));
			await fs.rm(dir, { recursive: true, force: true });
		}
	},
	check: (action, trace, expected) =>
		differs(action, law, trace[0]?.value, expected) ?? pass,
	calibrations: [
		{
			name: "duplicate registration",
			law,
			history: { fixed: "link" },
			corrupt: (trace) =>
				trace.map((step) => ({ ...step, value: [2, 1, 2, false] })),
		},
	],
});
