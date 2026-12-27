import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import { createPglite } from "@solid-imager/backend/db/pglite";

it("backfills tag bitmaps and maintains membership across thresholds and cascades", async () => {
	const client = createPglite();
	try {
		await client.exec(`
			CREATE TABLE media (id integer PRIMARY KEY);
			CREATE TABLE tags (id uuid PRIMARY KEY);
			CREATE TABLE media_tags (
				media_id integer REFERENCES media ON DELETE CASCADE,
				tag_id uuid REFERENCES tags ON DELETE CASCADE,
				tag_type text, PRIMARY KEY (media_id, tag_id, tag_type)
			);
			INSERT INTO media SELECT generate_series(1, 8500);
			INSERT INTO tags VALUES (md5('a')::uuid), (md5('b')::uuid);
			INSERT INTO media_tags SELECT id, md5('a')::uuid, 'positive' FROM media WHERE id <= 512;
			INSERT INTO media_tags SELECT id, md5('b')::uuid, 'positive' FROM media WHERE id <= 511;
		`);
		for (const name of [
			"20261220135853_tag_media_counts",
			"20261220143925_frequent_tag_bitmaps",
		]) {
			const migration = await readFile(
				new URL(`../../../../drizzle/${name}/migration.sql`, import.meta.url),
				"utf8",
			);
			await client.exec(`BEGIN; ${migration} COMMIT;`);
		}
		const check = async (expected: number) => {
			const result = await client.query(`
				SELECT count(DISTINCT tag_id)::int AS tags,
				       coalesce(sum(bit_count(bits)),0)::int AS members
				FROM tag_bitmaps
			`);
			const live = await client.query<{ members: number; missing: number }>(`
				SELECT count(DISTINCT (t.media_id,t.tag_id))::int AS members,
				       count(*) FILTER (WHERE get_bit(b.bits,(m.bitmap_slot % 4096)::int) IS DISTINCT FROM 1)::int AS missing
				FROM media_tags t JOIN media m ON t.media_id=m.id
				LEFT JOIN tag_bitmaps b ON t.tag_id=b.tag_id AND b.block_no=m.bitmap_slot / 4096
				WHERE t.tag_id IN (SELECT tag_id FROM tag_bitmaps)
			`);
			expect(result.rows).toEqual([
				{ tags: expected, members: live.rows[0].members },
			]);
			expect(live.rows[0].missing).toBe(0);
		};
		await check(1);
		await client.exec(
			"INSERT INTO media_tags VALUES (512,md5('b')::uuid,'positive')",
		);
		await check(2);
		for (const change of [
			"INSERT INTO media_tags SELECT id, md5('a')::uuid, 'negative' FROM media WHERE id IN (1,4095,4096,8192)",
			"DELETE FROM media_tags WHERE media_id = 1 AND tag_type = 'positive'",
			"UPDATE media_tags SET tag_id = md5('b')::uuid WHERE media_id = 4096",
			"UPDATE media_tags SET media_id = 8193 WHERE media_id = 4095",
			"BEGIN; DELETE FROM media_tags; ROLLBACK",
			"DELETE FROM media WHERE id IN (2,4096,8192)",
			"DELETE FROM media_tags WHERE media_id BETWEEN 3 AND 100",
		]) {
			await client.exec(change);
			await check(2);
		}
		await client.exec("DELETE FROM media_tags WHERE media_id <= 180");
		await check(0);
		await client.exec(
			"INSERT INTO media_tags SELECT id, md5('a')::uuid, 'positive' FROM media WHERE id BETWEEN 600 AND 1200",
		);
		await check(1);
		await client.exec("DELETE FROM tags WHERE id = md5('a')::uuid");
		await check(0);
		await client.exec(
			"INSERT INTO media_tags SELECT id, md5('b')::uuid, 'negative' FROM media WHERE id BETWEEN 600 AND 1200",
		);
		await check(1);
		await client.exec("TRUNCATE media_tags");
		await check(0);
	} finally {
		await client.close();
	}
});
