import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { vector } from "@electric-sql/pglite-pgvector";
import sharp from "sharp";
import { strict as assert } from "node:assert";
import { join } from "node:path";
import { mkdir } from "node:fs/promises";

export async function probe(directory: string) {
	await mkdir(directory, { recursive: true });
	const db = new PGlite(join(directory, "postgres"), {
		extensions: { vector, pg_trgm },
	});
	try {
		await db.exec(`
			CREATE EXTENSION IF NOT EXISTS vector;
			CREATE EXTENSION IF NOT EXISTS pg_trgm;
			CREATE TABLE IF NOT EXISTS images (
				id integer PRIMARY KEY,
				label text NOT NULL,
				embedding vector(3) NOT NULL
			);
		`);
		const { rows } = await db.query(`
			SELECT label, embedding <-> '[1,2,4]'::vector AS distance,
				similarity(label, 'solid') AS score
			FROM images WHERE id = 1
		`);
		const file = join(directory, "thumbnail.webp");
		if (rows.length === 0) {
			const png = await sharp({
				create: { width: 128, height: 96, channels: 3, background: "#08766a" },
			})
				.png()
				.toBuffer();
			await sharp(png).resize(32).webp({ lossless: true }).toFile(file);
			await db.query("INSERT INTO images VALUES (1, $1, '[1,2,3]')", ["solid"]);
		} else {
			assert.deepEqual(rows, [{ label: "solid", distance: 1, score: 1 }]);
		}
		const { data, info } = await sharp(file)
			.raw()
			.toBuffer({ resolveWithObject: true });
		assert.equal(info.width, 32);
		assert.equal(info.height, 24);
		assert.deepEqual([...data.subarray(0, 3)], [8, 118, 106]);
		return {
			phase: rows.length === 0 ? "write" : "read",
			bun: Bun.version,
			sharp: sharp.versions.sharp,
			vips: sharp.versions.vips,
			postgres: (await db.query("SHOW server_version")).rows[0],
			rows,
		};
	} finally {
		await db.close();
	}
}
