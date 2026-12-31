import * as guard from "@solid-imager/backend/jobs/claim-guard";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import * as fc from "fast-check";
import { beforeAll, expect, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { isRecord } from "@solid-imager/core/utils";
import { activeRuns, createImportBatch } from "@solid-imager/db";
import {
	medias,
	mediaSources,
	mediaUrls,
	mediaPublications,
} from "@solid-imager/db/schema";
import { db } from "@solid-imager/backend/db";
import { recoverMediaPublications } from "@solid-imager/backend/services/recover-media-publications";
import { initServices } from "~/infrastructure/bootstrap";
import { JobRepository } from "@solid-imager/backend/db/repositories";
import {
	processDownloadJob,
	queueDownloadJobs,
} from "@solid-imager/backend/jobs/download-jobs";
import { ServerMediaStorage } from "@solid-imager/backend/storage/server-media-storage";
import { convertUgoiraToMp4 } from "@solid-imager/backend/services/ugoira-converter";

vi.mock(
	"@solid-imager/backend/jobs/download-rate-limiter",
	async (importOriginal) => ({
		...(await importOriginal<
			typeof import("@solid-imager/backend/jobs/download-rate-limiter")
		>()),
		waitForDownloadRateLimit: async () => {},
	}),
);
vi.mock("@solid-imager/backend/services/ugoira-download", () => ({
	downloadUgoiraArchive: async (_item: object, file: string) =>
		fs.writeFile(file, "zip"),
}));
vi.mock("@solid-imager/backend/services/ugoira-converter", () => ({
	convertUgoiraToMp4: vi.fn(async (_archive: string, file: string) => {
		await fs.writeFile(file, "animation");
		return { width: 10, height: 10 };
	}),
}));
beforeAll(initServices);

const law = "video-download-recovery";
const actions = [
	"unsupported",
	"link",
	"unlink",
	"cursor",
	"replace",
	"finished",
] as const;
oracleProperty({
	id: law,
	law: {
		statement:
			"A reclaimed X or ugoira download registers each owned output once and cannot adopt a replacement.",
		authority: "#771",
		limits:
			"Real PGlite transactions and local files with simulated network, encoder and metadata reader.",
	},
	owns: ["packages/backend/src/jobs/download-jobs.ts#handleVideoDownload"],
	histories: {
		arbitrary: fc
			.record({
				ugoira: fc.boolean(),
				batch: fc.boolean(),
				action: fc.constantFrom(...actions, "fetch", "terminal", "convert"),
			})
			.filter((x) =>
				x.ugoira
					? x.action !== "fetch" && x.action !== "terminal"
					: x.action !== "convert",
			),
		runs: 5,
		fixedSeeds: [771],
		fixed: [
			...([...actions, "convert"] as const).map((action) => ({
				name: "ugoira " + action,
				history: { action, ugoira: true, batch: false },
			})),
			...([...actions, "fetch", "terminal"] as const).map((action) => ({
				name: "post " + action,
				history: { action, ugoira: false, batch: true },
			})),
			{
				name: "standalone X",
				history: { action: "unlink", ugoira: false, batch: false },
			},
			{
				name: "batch ugoira",
				history: { action: "cursor", ugoira: true, batch: true },
			},
		],
	},
	model: ({ ugoira, batch, action }) => {
		const count =
			action === "replace" || action === "terminal" ? 0 : ugoira ? 1 : 2;
		return [
			count,
			count,
			batch ? count : 0,
			action === "convert" ? 2 : ugoira ? 1 : 0,
			ugoira ? 0 : 1,
		];
	},
	driver: async ({ action, batch, ugoira }, observe) => {
		const dir = await fs.mkdtemp(path.join(tmpdir(), "si-video-"));
		const [source] = await db
			.insert(mediaSources)
			.values({
				name: crypto.randomUUID(),
				type: "local",
				connectionInfo: { path: dir },
			})
			.returning();
		const targetUrl = ugoira
			? "https://i.pximg.net/img-zip-ugoira/101003492_ugoira1920x1080.zip"
			: "https://x.com/user/status/123";
		const payload = {
			targetUrl,
			description: "original",
			...(ugoira ? { ugoira: { frames: [{ file: "0.jpg", delay: 50 }] } } : {}),
		};
		vi.mocked(convertUgoiraToMp4).mockClear();
		let firstTransfers = 0;
		let stopped = false;
		const interrupt = (): never => {
			stopped = true;
			throw new Error("interrupted");
		};
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
			const url =
				typeof input === "string"
					? input
					: input instanceof URL
						? input.href
						: input.url;
			if (url.includes("api.vxtwitter.com"))
				return Response.json({
					tweetID: "123",
					text: "clip",
					date_epoch: 1234567890,
					media_extended: ["one", "two"].map((name) => ({
						type: "video",
						url: "https://video.twimg.com/" + name + ".mp4",
					})),
				});
			if (url.endsWith("/one.mp4")) firstTransfers++;
			if (
				(action === "fetch" || action === "terminal") &&
				!stopped &&
				url.endsWith("/two.mp4")
			)
				interrupt();
			return new Response(url, { headers: { "content-type": "video/mp4" } });
		});
		vi.spyOn(ServerMediaStorage, "getFileMetadata").mockResolvedValue({
			width: 10,
			height: 10,
			createdAt: new Date(0),
			modifiedAt: new Date(0),
			size: 10,
		});
		const rows = () =>
			db.select().from(medias).where(eq(medias.mediaSourceId, source.id));
		const claim = async () =>
			(
				await JobRepository.claimPending(1, { includeTypes: ["downloadImage"] })
			)[0];
		try {
			if (batch)
				await db.transaction((tx) =>
					createImportBatch(tx, source.id, [
						{ label: "video", work: { type: "downloadImage", payload } },
					]),
				);
			else await queueDownloadJobs(source.id, [payload]);
			const job = await claim();
			const link = fs.link.bind(fs),
				unlink = fs.unlink.bind(fs),
				update = guard.checkpointJob;
			let published = "";
			vi.spyOn(fs, "link").mockImplementation(async (from, to) => {
				if (action === "unsupported" && !stopped) {
					stopped = true;
					throw Object.assign(new Error("no links"), { code: "EOPNOTSUPP" });
				}
				await link(from, to);
				published = String(to);
				if (action === "link" && !stopped) interrupt();
			});
			vi.spyOn(fs, "unlink").mockImplementation(async (file) => {
				await unlink(file);
				if (["unlink", "replace"].includes(action) && !stopped) interrupt();
			});
			vi.spyOn(guard, "checkpointJob").mockImplementation(async (...args) => {
				await update(...args);
				const next = args[1];
				if (
					action === "cursor" &&
					!stopped &&
					isRecord(next) &&
					next.nextOutput === (ugoira ? 1 : 2)
				)
					interrupt();
			});
			if (action === "convert")
				vi.mocked(convertUgoiraToMp4).mockImplementationOnce(
					async (_archive, video) => {
						await fs.writeFile(video, "partial");
						expect(await ServerMediaStorage.scanDirectory(dir)).toEqual([]);
						return interrupt();
					},
				);
			if (action === "finished") await processDownloadJob(job, {});
			else if (action === "unsupported") {
				await expect(processDownloadJob(job, {})).rejects.toThrow(
					"allows hard links",
				);
				expect(await ServerMediaStorage.scanDirectory(dir)).toEqual([]);
			} else
				await expect(processDownloadJob(job, {})).rejects.toThrow(
					"interrupted",
				);
			if (action === "terminal" || action === "fetch") {
				await recoverMediaPublications();
				expect(await fs.readdir(dir)).toHaveLength(1);
				if (action === "terminal") {
					await JobRepository.finishAttempt(
						job.id,
						job.attemptCount ?? 0,
						{ status: "failed", error: "unavailable", retryable: false },
						job.claimToken,
					);
					await recoverMediaPublications();
					await recoverMediaPublications();
					expect(await fs.readdir(dir)).toEqual([]);
					expect(
						await db
							.select()
							.from(mediaPublications)
							.where(eq(mediaPublications.sourceId, source.id)),
					).toEqual([]);
					expect(
						(await JobRepository.findById(job.id))?.payload,
					).not.toHaveProperty("downloadOutputs");
					observe(action, [
						(await rows()).length,
						0,
						0,
						vi.mocked(convertUgoiraToMp4).mock.calls.length,
						firstTransfers,
					]);
					return;
				}
			}
			if (action === "fetch" || action === "convert")
				expect(await ServerMediaStorage.scanDirectory(dir)).toEqual([]);
			if (action === "cursor")
				expect(await rows()).toHaveLength(ugoira ? 0 : 1);
			if (action === "replace") {
				await unlink(published);
				await fs.writeFile(published, "replacement");
			}
			await db
				.update(medias)
				.set({ description: "edited" })
				.where(eq(medias.mediaSourceId, source.id));
			await db
				.update(activeRuns)
				.set({ leaseExpiresAt: new Date(0) })
				.where(eq(activeRuns.id, job.id));
			await JobRepository.requeueStaleInProgress();
			await recoverMediaPublications();
			const next = await claim();
			expect(next.id).toBe(job.id);
			expect(next.attemptCount).toBe(2);
			if (action === "replace") {
				await expect(processDownloadJob(next, {})).rejects.toThrow(
					"missing or replaced",
				);
				expect(await fs.readFile(published, "utf8")).toBe("replacement");
			} else {
				await processDownloadJob(next, {});
				expect(await fs.readdir(dir)).toHaveLength(ugoira ? 1 : 2);
			}
			const saved = await rows();
			if (action === "finished" || (action === "cursor" && !ugoira))
				expect(saved.some((row) => row.description === "edited")).toBe(true);
			const urls = await db
				.select()
				.from(mediaUrls)
				.innerJoin(medias, eq(medias.id, mediaUrls.mediaId))
				.where(
					and(
						eq(medias.mediaSourceId, source.id),
						eq(mediaUrls.url, targetUrl),
					),
				);
			const children = await db
				.select()
				.from(activeRuns)
				.where(
					and(
						eq(activeRuns.mediaSourceId, source.id),
						eq(activeRuns.type, "processMedia"),
					),
				);
			observe(action, [
				saved.length,
				urls.length,
				children.length,
				vi.mocked(convertUgoiraToMp4).mock.calls.length,
				firstTransfers,
			]);
		} finally {
			vi.restoreAllMocks();
			await db.delete(mediaSources).where(eq(mediaSources.id, source.id));
			await fs.rm(dir, { recursive: true, force: true });
		}
	},
	check: ({ action }, trace, expected) =>
		differs(action, law, trace[0]?.value, expected) ?? pass,
	calibrations: [
		{
			name: "duplicate conversion",
			law,
			history: { fixed: "ugoira link" },
			corrupt: (trace) =>
				trace.map((entry) => ({ ...entry, value: [1, 1, 0, 2, 0] })),
		},
	],
});
