import assert from "node:assert/strict";
import { copyFile, mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";
import type { DrizzleExecutor } from "@solid-imager/db";
import { legacyJobs as jobs } from "@solid-imager/db/migrations";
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
		.returning({ id: medias.id, modifiedAt: medias.modifiedAt });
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
	// This fixture also runs against the pre-region-metadata schema.
	const region = { id: crypto.randomUUID() };
	await db.execute(sql`INSERT INTO media_regions (id,media_id,kind,source_modified_at)
 SELECT ${region.id},id,'full',modified_at FROM media WHERE id=${mediaId}`);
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
	// Seed by explicit legacy columns so a new job field cannot leak into the old schema.
	const parentId = crypto.randomUUID();
	await db.execute(sql`INSERT INTO jobs(id,type,status,payload) VALUES
 (${parentId},'bulk_tagging_parent','in_progress','{"processed":1,"total":2,"failed":0}')`);
	await db.execute(sql`INSERT INTO jobs(parent_id,type,status,attempt_count,result,payload) VALUES
 (${parentId},'auto_tagging','completed',1,jsonb_build_object('mediaId',gen_random_uuid()::text),null),
 (${parentId},'auto_tagging','pending',0,null,jsonb_build_object('mediaId',${mediaId}::text))`);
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
			.select({
				row:
					// The identity column is generated at upgrade, outside the legacy row.
					table === medias
						? sql<string>`(to_jsonb(t) - 'bitmap_slot')::text`
						: table === ccipEmbeddings
							? // Derive the legacy expectation, keeping the actual generated value after upgrade.
								sql<string>`(jsonb_build_object('searchable',(t.embedding <#> t.embedding) < 0) || to_jsonb(t))::text`
							: table === mediaRegions
								? sql<string>`(jsonb_build_object('state','candidate','revision',1,'detection_key',null,'archive_id',null,'source_revision',null,'source_width',null,'source_height',null,'label',null,'manual_reason',null,'description','','favorite',false,'rating',0,'viewed_at',null) || to_jsonb(t))::text`
								: table === jobs
									? sql<string>`CASE WHEN to_jsonb(t)->>'claim_token' IS NULL AND to_jsonb(t)->>'lease_expires_at' IS NULL AND to_jsonb(t)->>'available_at' IS NULL AND coalesce(to_jsonb(t)->>'retry_count','0')='0' THEN (to_jsonb(t) - 'claim_token' - 'lease_expires_at' - 'available_at' - 'retry_count')::text ELSE to_jsonb(t)::text END`
									: sql<string>`to_jsonb(t)::text`,
			})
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
	const duplicates = [crypto.randomUUID(), crypto.randomUUID()];
	await db.execute(sql`INSERT INTO jobs(id,type,source_id,status,payload) VALUES
 (${duplicates[0]},'extract_ccip_vector',${media.mediaSourceId},'pending',jsonb_build_object('mediaId',${media.mediaId}::text)),
 (${duplicates[1]},'extract_ccip_vector',${media.mediaSourceId},'in_progress',jsonb_build_object('mediaId',${media.mediaId}::text,'force',false))`);
	const withDuplicates = await snapshot(db);
	await assert.rejects(migrate, /uq_jobs_active_vector/);
	assert.deepEqual(await snapshot(db), withDuplicates);
	await db.execute(
		sql`UPDATE jobs SET type='processMedia' WHERE id IN (${duplicates[0]},${duplicates[1]})`,
	);
	const duplicateMedia = await snapshot(db);
	await assert.rejects(migrate, /uq_jobs_active_media_work/);
	assert.deepEqual(await snapshot(db), duplicateMedia);
	await db.delete(jobs).where(inArray(jobs.id, duplicates));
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
