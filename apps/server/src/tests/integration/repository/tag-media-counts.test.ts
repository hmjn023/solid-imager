import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import { createPglite } from "@solid-imager/backend/db/pglite";

it("backfills and maintains distinct media per tag across bulk writes and cascades", async () => {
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
			INSERT INTO media VALUES (1), (2), (3);
			INSERT INTO tags VALUES (md5('a')::uuid), (md5('b')::uuid);
			INSERT INTO media_tags VALUES
				(1, md5('a')::uuid, 'positive'), (1, md5('a')::uuid, 'negative'),
				(2, md5('a')::uuid, 'negative');
		`);
		const migration = await readFile(
			new URL(
				"../../../../drizzle/20261220135853_tag_media_counts/migration.sql",
				import.meta.url,
			),
			"utf8",
		);
		await client.exec(`BEGIN; ${migration} COMMIT;`);
		for (const change of [
			"SELECT 1",
			"DELETE FROM media_tags WHERE tag_type = 'positive'",
			"INSERT INTO media_tags SELECT id, md5('a')::uuid, 'positive' FROM media",
			"UPDATE media_tags SET tag_id = md5('b')::uuid WHERE tag_type = 'negative'",
			"UPDATE media_tags SET media_id = 3 WHERE media_id = 2 AND tag_type = 'negative'",
			"BEGIN; DELETE FROM media_tags; ROLLBACK",
			"DELETE FROM media WHERE id = 1",
			"DELETE FROM tags WHERE id = md5('b')::uuid",
			"DELETE FROM media_tags",
			"INSERT INTO media_tags VALUES (2, md5('a')::uuid, 'positive'), (2, md5('a')::uuid, 'negative')",
			"TRUNCATE media_tags",
		]) {
			await client.exec(change);
			const expected = await client.query(`
				SELECT tag_id, count(DISTINCT media_id) AS media_count
				FROM media_tags GROUP BY tag_id ORDER BY tag_id
			`);
			const actual = await client.query(
				"SELECT * FROM tag_media_counts WHERE media_count <> 0 ORDER BY tag_id",
			);
			expect(actual.rows, change).toEqual(expected.rows);
		}
	} finally {
		await client.close();
	}
});
