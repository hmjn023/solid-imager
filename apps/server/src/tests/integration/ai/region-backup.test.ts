import { mkdtemp, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "@orpc/server";
import { mediaDumpItemSchema } from "@solid-imager/core/media";
import { importsRouter } from "@solid-imager/backend/api/routers/imports-router";
import {
	authorAccounts,
	authors,
	collections,
	mediaAuthors,
	mediaRegions,
	mediaSources,
	medias,
	regionLinks,
	users,
} from "@solid-imager/db/schema";
import { eq, inArray } from "drizzle-orm";
import sharp from "sharp";
import { it, expect } from "vitest";
import { initServices } from "~/infrastructure/bootstrap";
import { aiRouter } from "@solid-imager/backend/api/routers/ai-router";
import { db } from "@solid-imager/backend/db";
import {
	approveRegions,
	listRegionReviews,
	recordDetections,
} from "@solid-imager/db";
import { regionSource } from "@solid-imager/backend/services/region-source";
import { BackupService } from "@solid-imager/backend/services/backup-service";

it("replays region collections only for the original owner and remaps account-backed legacy authors", async () => {
	initServices();
	const root = await mkdtemp(join(tmpdir(), "region-backup-"));
	try {
		const fileName = "original.png";
		await sharp({
			create: { width: 60, height: 40, channels: 3, background: "white" },
		})
			.png()
			.toFile(join(root, fileName));
		const [source] = await db
			.insert(mediaSources)
			.values({ name: "test", type: "local", connectionInfo: { path: root } })
			.returning();
		const [media] = await db
			.insert(medias)
			.values({
				mediaSourceId: source.id,
				filePath: fileName,
				fileName,
				mediaType: "image",
				width: 60,
				height: 40,
			})
			.returning();
		const [region] = await call(aiRouter.changeRegion, {
			action: "add",
			mediaId: media.id,
			reason: "test",
			box: { x: 0, y: 0, width: 0.5, height: 1 },
		});
		const [owner] = await db
			.insert(users)
			.values({
				name: "owner",
				email: "owner@example.invalid",
				password: "never-archive",
			})
			.returning();
		const [collection] = await db
			.insert(collections)
			.values({ name: "private", description: "description", userId: owner.id })
			.returning();
		const [linked, plain, shared] = await db
			.insert(authors)
			.values([{ name: "artist" }, { name: "artist" }, { name: "artist" }])
			.returning();
		const account = {
			platform: "pixiv" as const,
			accountId: "10001",
			remoteId: "10001",
		};
		await db.insert(authorAccounts).values({ ...account, authorId: linked.id });
		await db
			.insert(mediaAuthors)
			.values({ mediaId: media.id, authorId: shared.id });
		await db.insert(regionLinks).values([
			{ regionId: region.id, collectionId: collection.id },
			{ regionId: region.id, authorId: linked.id },
			{ regionId: region.id, authorId: plain.id },
			{ regionId: region.id, authorId: shared.id },
		]);
		const dump = await new Response(
			await BackupService.createDump(source.id),
		).text();
		expect(dump).not.toContain(owner.password);
		expect(dump).not.toContain(owner.email);
		await db.delete(mediaRegions).where(eq(mediaRegions.id, region.id));
		await db.delete(users).where(eq(users.id, owner.id));
		await db
			.delete(authors)
			.where(inArray(authors.id, [plain.id, linked.id, shared.id]));
		const [replacement] = await db
			.insert(authors)
			.values({ name: "artist" })
			.returning();
		await db
			.insert(authorAccounts)
			.values({ ...account, authorId: replacement.id });
		const restore = () =>
			BackupService.restoreSource(source.id, [JSON.parse(dump)]);
		const item = mediaDumpItemSchema.assert(JSON.parse(dump));
		expect(await call(importsRouter.bulkAdd, { items: [item] })).toMatchObject({
			restoredCount: 1,
			skippedCount: 0,
			warnings: [expect.stringContaining(collection.id)],
		});
		expect(
			await db.select().from(users).where(eq(users.id, owner.id)),
		).toHaveLength(0);
		const [other] = await db
			.insert(users)
			.values({
				...owner,
				id: crypto.randomUUID(),
				email: "other@example.invalid",
			})
			.returning();
		await db.insert(collections).values({ ...collection, userId: other.id });
		expect(await restore()).toMatchObject({
			warnings: [expect.stringContaining(collection.id)],
		});
		expect(
			await db
				.select()
				.from(regionLinks)
				.where(eq(regionLinks.collectionId, collection.id)),
		).toHaveLength(0);
		await db.delete(users).where(eq(users.id, other.id));
		await db.insert(users).values(owner);
		for (let i = 0; i < 2; i++) {
			expect(await restore()).toEqual({ processed: 1, skipped: 0, errors: [] });
			const [saved] = await db
				.select()
				.from(mediaRegions)
				.where(eq(mediaRegions.archiveId, region.id));
			const links = await db
				.select()
				.from(regionLinks)
				.where(eq(regionLinks.regionId, saved.id));
			const [restoredMediaAuthor] = await db
				.select()
				.from(mediaAuthors)
				.where(eq(mediaAuthors.mediaId, media.id));
			expect(restoredMediaAuthor.authorId).not.toBe(plain.id);
			expect(links).toHaveLength(4);
			expect(links).toEqual(
				expect.arrayContaining([
					expect.objectContaining({ collectionId: collection.id }),
					expect.objectContaining({ authorId: replacement.id }),
					expect.objectContaining({ authorId: plain.id }),
					expect.objectContaining({ authorId: restoredMediaAuthor.authorId }),
				]),
			);
			expect(
				await db
					.select()
					.from(collections)
					.where(eq(collections.id, collection.id)),
			).toMatchObject([
				{ userId: owner.id, description: collection.description },
			]);
		}
		const legacy = { ...item, authors: [{ name: "artist" }] };
		expect(
			(await call(importsRouter.bulkAdd, { items: [legacy] })).warnings,
		).toEqual(expect.arrayContaining([expect.stringContaining(plain.id)]));
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

it("skips backup items with malformed array dates without overwriting existing timestamps and restores subsequent valid items", async () => {
	initServices();
	const root = await mkdtemp(join(tmpdir(), "backup-date-validation-"));
	try {
		for (const name of ["existing.png", "next.png"]) {
			await sharp({
				create: { width: 32, height: 32, channels: 3, background: "white" },
			})
				.png()
				.toFile(join(root, name));
		}
		const [source] = await db
			.insert(mediaSources)
			.values({
				name: "date-check",
				type: "local",
				connectionInfo: { path: root },
			})
			.returning();
		const originalCreatedAt = new Date("2024-06-01T12:00:00.000Z");
		const [existing] = await db
			.insert(medias)
			.values({
				mediaSourceId: source.id,
				filePath: "existing.png",
				fileName: "existing.png",
				mediaType: "image",
				width: 32,
				height: 32,
				createdAt: originalCreatedAt,
				modifiedAt: originalCreatedAt,
			})
			.returning();
		const nextCreatedAt = new Date("2025-02-03T04:05:06.000Z");
		const [nextMedia] = await db
			.insert(medias)
			.values({
				mediaSourceId: source.id,
				filePath: "next.png",
				fileName: "next.png",
				mediaType: "image",
				width: 32,
				height: 32,
				createdAt: originalCreatedAt,
				modifiedAt: originalCreatedAt,
			})
			.returning();

		const summary = await BackupService.restoreSource(source.id, [
			{
				filePath: "existing.png",
				fileName: "existing.png",
				createdAt: [],
				description: "should-not-apply",
			},
			{
				filePath: "existing.png",
				fileName: "existing.png",
				createdAt: [2025],
				description: "should-not-apply-2",
			},
			{
				filePath: "next.png",
				fileName: "next.png",
				createdAt: nextCreatedAt.toISOString(),
				description: "restored-ok",
			},
		]);

		expect(summary.skipped).toBe(2);
		expect(summary.processed).toBe(1);
		expect(summary.errors).toHaveLength(2);

		const [unchanged] = await db
			.select()
			.from(medias)
			.where(eq(medias.id, existing.id));
		expect(unchanged.createdAt.toISOString()).toBe(
			originalCreatedAt.toISOString(),
		);
		expect(unchanged.description).toBeNull();

		const [updated] = await db
			.select()
			.from(medias)
			.where(eq(medias.id, nextMedia.id));
		expect(updated.createdAt.toISOString()).toBe(nextCreatedAt.toISOString());
		expect(updated.description).toBe("restored-ok");
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

it.each(["ready", "reviewed"] as const)(
	"restores %s checkpoints only for identical originals",
	async (status) => {
		initServices();
		const root = await mkdtemp(join(tmpdir(), "review-roundtrip-"));
		const fileName = "checkpoint.png";
		const path = join(root, fileName);
		const write = async (background: string) =>
			sharp({ create: { width: 8, height: 8, channels: 3, background } })
				.png()
				.toFile(path);
		try {
			await write("white");
			const [source] = await db
				.insert(mediaSources)
				.values({
					name: "checkpoint",
					type: "local",
					connectionInfo: { path: root },
				})
				.returning();
			const [media] = await db
				.insert(medias)
				.values({
					mediaSourceId: source.id,
					fileName,
					filePath: fileName,
					mediaType: "image",
					width: 8,
					height: 8,
				})
				.returning();
			const original = await regionSource(media.id);
			const reviewed = status === "reviewed";
			await recordDetections(
				db,
				original,
				reviewed
					? []
					: [
							{
								label: "person",
								score: 0.9,
								bbox: { x1: 1, y1: 1, x2: 7, y2: 7 },
							},
						],
				"test",
				"1",
			);
			if (reviewed)
				await approveRegions(db, original, {
					mediaId: media.id,
					sourceRevision: original.revision,
					candidates: [],
				});
			const read = async () =>
				mediaDumpItemSchema.assert(
					JSON.parse(
						await new Response(
							await BackupService.createDump(source.id),
						).text(),
					),
				);
			const archive = await read();
			expect(archive.regionReview).toEqual({
				originalDigest: original.digest,
				reviewed,
			});
			if (reviewed) expect(archive.regions).toBeUndefined();
			const clear = () =>
				db.delete(medias).where(eq(medias.mediaSourceId, source.id));
			await clear();
			await utimes(path, 100, 100);
			const restore = async () => {
				expect(
					await BackupService.restoreSource(source.id, [archive]),
				).toMatchObject({ processed: 1, skipped: 0 });
				const [row] = await db
					.select({ id: medias.id })
					.from(medias)
					.where(eq(medias.mediaSourceId, source.id));
				return row.id;
			};
			expect(
				await call(importsRouter.bulkAdd, { items: [archive] }),
			).toMatchObject({ restoredCount: 1, skippedCount: 0 });
			const [imported] = await db
				.select({ id: medias.id })
				.from(medias)
				.where(eq(medias.mediaSourceId, source.id));
			const restoredId = imported.id;
			expect(
				(await listRegionReviews(db, { status })).items.some(
					(row) => row.mediaId === restoredId,
				),
			).toBe(true);
			expect(restoredId).not.toBe(media.id);
			expect(await restore()).toBe(restoredId);
			const restored = await regionSource(restoredId);
			expect(restored.revision).not.toBe(original.revision);
			const item = (await listRegionReviews(db, { status })).items.find(
				(row) => row.mediaId === restoredId,
			);
			expect(item?.sourceRevision).toBe(restored.revision);
			expect(item?.boxes).toHaveLength(reviewed ? 0 : 1);
			await write("black");
			expect((await read()).regionReview).toBeUndefined();
			await clear();
			const changedId = await restore();
			expect(
				(await listRegionReviews(db, { status: "pending" })).items.some(
					(row) => row.mediaId === changedId,
				),
			).toBe(true);
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	},
);
