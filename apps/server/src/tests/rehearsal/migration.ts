import assert from "node:assert/strict";
import { copyFile, mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import type { DrizzleExecutor } from "@solid-imager/db";
import {
	authors,
	characters,
	mediaAuthors,
	mediaCharacters,
	mediaRegions,
	medias,
	mediaSources,
	mediaTags,
	tags,
	jobs,
	ccipEmbeddings,
} from "@solid-imager/db/schema";
import { inArray, sql } from "drizzle-orm";
import { MIGRATIONS_DIR } from "../paths";

export async function oldSchema(root: string) {
	const folder = join(root, "before");
	for (const entry of await readdir(MIGRATIONS_DIR, { withFileTypes: true })) {
		if (
			!entry.isDirectory() ||
			entry.name > "20261122085957_tag_dictionary_match_indexes"
		)
			continue;
		await mkdir(join(folder, entry.name), { recursive: true });
		await copyFile(
			join(MIGRATIONS_DIR, entry.name, "migration.sql"),
			join(folder, entry.name, "migration.sql"),
		);
	}
	return folder;
}

export async function seed(db: DrizzleExecutor, root: string) {
	const [source] = await db
		.insert(mediaSources)
		.values({
			name: "rehearsal",
			type: "local",
			connectionInfo: { path: root },
		})
		.returning();
	const [media] = await db
		.insert(medias)
		.values({
			fileName: "test.png",
			filePath: "test.png",
			mediaSourceId: source.id,
			mediaType: "image",
			width: 1,
			height: 1,
		})
		.returning();
	const mediaId = media.id;
	const [author] = await db
		.insert(authors)
		.values({ name: "author" })
		.returning();
	const [character] = await db
		.insert(characters)
		.values({ name: "character" })
		.returning();
	const [tag] = await db.insert(tags).values({ name: "tag" }).returning();
	await db.insert(mediaAuthors).values({ mediaId, authorId: author.id });
	await db
		.insert(mediaCharacters)
		.values({ mediaId, characterId: character.id });
	const [link] = await db
		.insert(mediaTags)
		.values({ mediaId, tagId: tag.id, source: 'foo,"bar"', confidence: 0.5 })
		.returning();
	const [region] = await db
		.insert(mediaRegions)
		.values({ mediaId, kind: "full", sourceModifiedAt: media.modifiedAt })
		.returning();
	await db.insert(ccipEmbeddings).values({
		regionId: region.id,
		embedding: Array.from({ length: 768 }, (value, index) =>
			index === 0 ? 1 : 0,
		),
		model: "test",
		embeddingVersion: 1,
		mediaModifiedAt: media.modifiedAt,
		extractedAt: media.modifiedAt,
	});
	const [parent] = await db
		.insert(jobs)
		.values({
			type: "bulk_tagging_parent",
			status: "in_progress",
			payload: { processed: 1, total: 2, failed: 0 },
		})
		.returning();
	await db.insert(jobs).values([
		{
			parentId: parent.id,
			type: "auto_tagging",
			status: "completed",
			attemptCount: 1,
			result: { mediaId },
		},
		{ parentId: parent.id, type: "auto_tagging", payload: { mediaId } },
	]);
	return link;
}

// Preserve duplicates and every persisted field, independent of scan order.
export async function snapshot(db: DrizzleExecutor) {
	const tables = {
		mediaSources,
		medias,
		tags,
		mediaTags,
		authors,
		mediaAuthors,
		characters,
		mediaCharacters,
		mediaRegions,
		ccipEmbeddings,
		jobs,
	};
	const result: Record<string, string[]> = {};
	for (const [name, table] of Object.entries(tables)) {
		const rows = await db
			.select({ row: sql<string>`to_jsonb(t)::text` })
			.from(sql`${table} as t`);
		result[name] = rows.map(({ row }) => row).sort();
	}
	return result;
}

export async function rehearse(
	db: DrizzleExecutor,
	migrate: () => Promise<unknown>,
	before: Awaited<ReturnType<typeof snapshot>>,
) {
	// Fail after the old index is dropped, then check DDL and migration journal rollback.
	await db.execute(sql`create index idx_media_created_at_id on media(id)`);
	await assert.rejects(migrate, /idx_media_created_at_id/);
	await db.execute(sql`drop index idx_media_created_at_id`);
	assert.deepEqual(await snapshot(db), before);
	// Existing duplicate work must stop the migration, without silently dropping either request.
	const [media] = await db
		.select({ mediaId: medias.id, mediaSourceId: medias.mediaSourceId })
		.from(medias)
		.limit(1);
	const request = {
		type: "extract_ccip_vector",
		mediaSourceId: media.mediaSourceId,
		payload: { mediaId: media.mediaId },
	};
	const duplicates = await db
		.insert(jobs)
		.values([
			request,
			{
				...request,
				status: "in_progress",
				payload: { ...request.payload, force: false },
			},
		])
		.returning({ id: jobs.id });
	const withDuplicates = await snapshot(db);
	await assert.rejects(migrate, /uq_jobs_active_vector/);
	assert.deepEqual(await snapshot(db), withDuplicates);
	await db.delete(jobs).where(
		inArray(
			jobs.id,
			duplicates.map((row) => row.id),
		),
	);
	await migrate();
	await migrate();
	const [index] = await db
		.select({
			exists: sql<boolean>`to_regclass('idx_media_created_at_id') is not null`,
		})
		.from(medias);
	assert.equal(index.exists, true);
	assert.deepEqual(await snapshot(db), before);
	const removed = await db.delete(mediaAuthors).returning();
	assert.notDeepEqual((await snapshot(db)).mediaAuthors, before.mediaAuthors);
	await db.insert(mediaAuthors).values(removed);
}
