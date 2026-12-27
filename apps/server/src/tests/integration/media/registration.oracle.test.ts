import { activeRuns } from "@solid-imager/db";
import {
	claimDirectoryRegistrations,
	reserveImportFiles,
	runImportSubmission,
} from "@solid-imager/backend/services/import-submission";
import { withClaimWrite } from "@solid-imager/backend/jobs/claim-guard";
import fs from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import { eq, sql } from "drizzle-orm";
import * as fc from "fast-check";
import { beforeAll, expect, it } from "vitest";
import { initServices } from "~/infrastructure/bootstrap";
import { db } from "@solid-imager/backend/db";
import {
	medias,
	mediaSources,
	mediaUrls,
	mediaProcessingStates,
} from "@solid-imager/db/schema";
import { MediaService } from "@solid-imager/backend/services/media-service";
import { MediaProcessingService } from "@solid-imager/backend/services/media-processing-service";

beforeAll(initServices);
const png = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
	"base64",
);
const law = "registration-and-processing";
oracleProperty({
	id: law,
	law: {
		statement:
			"Registration, links and processing requests commit together. A failed admission can be retried.",
		authority: "#771",
		limits:
			"One local PNG per attempt, isolated PGlite. Simulate a rejected thumbnail write after metadata admission.",
	},
	owns: ["packages/backend/src/jobs/media-tasks.ts#requestMediaProcessing"],
	histories: {
		arbitrary: fc.shuffledSubarray(["register", "upload", "scan"], {
			minLength: 1,
		}),
		fixedSeeds: [771],
		runs: 3,
		fixed: [
			{ name: "all entry points", history: ["register", "upload", "scan"] },
		],
	},
	model: (actions) =>
		actions.map((route) => ({
			partial: [0, 0, 0],
			committed: [1, route === "scan" ? 0 : 1, 2],
		})),
	driver: async (actions, observe) => {
		for (const route of actions) {
			const dir = await fs.mkdtemp(path.join(tmpdir(), "si-registration-"));
			const [source] = await db
				.insert(mediaSources)
				.values({
					name: crypto.randomUUID(),
					type: "local",
					connectionInfo: { path: dir },
				})
				.returning();
			try {
				const name = "image.png",
					url = "https://example.org/image.png";
				const target = path.join(dir, name);
				await fs.writeFile(target, route === "upload" ? "original" : png);
				const register = async () => {
					if (route === "scan")
						return MediaService.registerExistingMedia(source.id, dir);
					if (route === "register")
						return MediaProcessingService.registerAndProcess(source.id, name, {
							sourceUrls: [url],
						});
					const response = await MediaService.uploadMedia(
						source.id,
						new File([png], name, { type: "image/png" }),
						{
							filename: name,
							overwrite: true,
							autoIncrement: false,
							sourceUrl: url,
						},
					);
					expect(response.success).toBe(true);
				};
				const counts = async () => {
					const rows = await db
						.select()
						.from(medias)
						.where(eq(medias.mediaSourceId, source.id));
					const urls = await db
						.select()
						.from(mediaUrls)
						.innerJoin(medias, eq(mediaUrls.mediaId, medias.id))
						.where(eq(medias.mediaSourceId, source.id));
					const tasks = await db
						.select()
						.from(mediaProcessingStates)
						.innerJoin(medias, eq(mediaProcessingStates.mediaId, medias.id))
						.where(eq(medias.mediaSourceId, source.id));
					return [
						rows.length,
						urls.length,
						tasks.filter((t) =>
							["metadata", "thumbnail"].includes(
								t.media_processing_states.taskKind,
							),
						).length,
					];
				};
				await db.execute(
					sql`alter table media_processing_states add constraint reject_thumbnail check(task_kind <> 'thumbnail') not valid`,
				);
				try {
					await expect(register()).rejects.toThrow();
				} finally {
					await db.execute(
						sql`alter table media_processing_states drop constraint reject_thumbnail`,
					);
				}
				if (route === "upload")
					expect(await fs.readFile(target, "utf8")).toBe("original");
				const partial = await counts();
				expect(partial).toEqual([0, 0, 0]);
				await register();
				expect(await fs.readFile(target)).toEqual(png);
				observe(route, { partial, committed: await counts() });
			} finally {
				await db.delete(mediaSources).where(eq(mediaSources.id, source.id));
				await fs.rm(dir, { recursive: true, force: true });
			}
		}
	},
	check: (actions, trace, expected) =>
		differs(
			actions.join(","),
			law,
			trace.map((step) => step.value),
			expected,
		) ?? pass,
	calibrations: [
		{
			name: "missing retry",
			law,
			history: { fixed: "all entry points" },
			corrupt: (trace) => trace.slice(1),
		},
	],
});

it("rolls back a stale parent registration and only links work from the live owner", async () => {
	const dir = await fs.mkdtemp(path.join(tmpdir(), "si-owner-"));
	const [source] = await db
		.insert(mediaSources)
		.values({
			name: crypto.randomUUID(),
			type: "local",
			connectionInfo: { path: dir },
		})
		.returning();
	try {
		const name = "batch.png";
		await fs.writeFile(path.join(dir, name), png);
		const {
			reservations: [id],
		} = await reserveImportFiles(source.id, [name], "import_register");
		await runImportSubmission(
			source.id,
			id,
			"import_register",
			async (owner, job) => {
				await expect(
					MediaProcessingService.registerAndProcess(
						source.id,
						name,
						undefined,
						{ ...owner, claimToken: crypto.randomUUID() },
					),
				).rejects.toThrow("Import work no longer active");
				expect(
					await db
						.select()
						.from(medias)
						.where(eq(medias.mediaSourceId, source.id)),
				).toHaveLength(0);
				const register = () =>
					MediaProcessingService.registerAndProcess(
						source.id,
						name,
						undefined,
						owner,
					);
				await expect(
					withClaimWrite(job, async () => {
						await register();
						throw new Error("abort outer transaction");
					}),
				).rejects.toThrow("abort outer transaction");
				expect(
					await db
						.select()
						.from(medias)
						.where(eq(medias.mediaSourceId, source.id)),
				).toHaveLength(0);
				const media = await withClaimWrite(job, register);
				const children = await db
					.select()
					.from(activeRuns)
					.where(eq(activeRuns.parentId, owner.importTargetId));
				expect(
					children.filter((child) => child.type === "processMedia"),
				).toMatchObject([{ payload: { mediaId: media.id } }]);
			},
		);
	} finally {
		await db.delete(mediaSources).where(eq(mediaSources.id, source.id));
		await fs.rm(dir, { recursive: true, force: true });
	}
});

it("matches claimed files by reservation ID and isolates a failed registration", async () => {
	const [source] = await db
		.insert(mediaSources)
		.values({
			name: crypto.randomUUID(),
			type: "local",
			connectionInfo: { path: tmpdir() },
		})
		.returning();
	try {
		const {
			reservations: [first, second, unavailable],
		} = await reserveImportFiles(
			source.id,
			["one.png", "two.png", "three.png"],
			"import_register",
		);
		await db
			.update(activeRuns)
			.set({ status: "cancelled" })
			.where(eq(activeRuns.id, unavailable));
		const run = await claimDirectoryRegistrations(source.id, [
			second,
			unavailable,
			first,
		]);
		await expect(run(unavailable, async () => true)).rejects.toThrow(
			"Import reservation unavailable",
		);
		let firstToken: string | null | undefined;
		await expect(
			run(first, async (owner) => {
				firstToken = owner.claimToken;
				throw new Error("failed registration");
			}),
		).rejects.toThrow("failed registration");
		expect(firstToken).toBeTruthy();
		await run(second, async (owner) => {
			expect(owner.workId).toBe(second);
			expect(owner.claimToken).toBeTruthy();
			expect(owner.claimToken).not.toBe(firstToken);
		});
		const rows = await db
			.select()
			.from(activeRuns)
			.where(eq(activeRuns.mediaSourceId, source.id));
		expect(rows.find((row) => row.id === first)?.status).toBe("failed");
		expect(rows.find((row) => row.id === second)?.status).toBe("completed");
		expect(rows.find((row) => row.id === unavailable)?.status).toBe(
			"cancelled",
		);
	} finally {
		await db.delete(mediaSources).where(eq(mediaSources.id, source.id));
	}
});
