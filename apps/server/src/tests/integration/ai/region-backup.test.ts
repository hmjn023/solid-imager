import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "@orpc/server";
import { mediaDumpItemSchema } from "@solid-imager/core/media";
import { importsRouter } from "~/infrastructure/api/routers/imports-router";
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
import { aiRouter } from "~/infrastructure/api/routers/ai-router";
import { db } from "~/infrastructure/db";
import { BackupService } from "~/infrastructure/services/backup-service";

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
		const item = mediaDumpItemSchema.parse(JSON.parse(dump));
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
