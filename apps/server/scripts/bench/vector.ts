import {
	EMBEDDING_GEMMA_MODEL,
	EMBEDDING_GEMMA_VERSION,
	EMBEDDING_GEMMA_DIMENSIONS,
} from "@solid-imager/core/search";
import { imageEmbeddings } from "@solid-imager/db/schema";
import type { DrizzleExecutor } from "@solid-imager/db";
import { PostgresEmbeddingStore } from "../../src/infrastructure/ai/postgres-embedding-store";
import type { Dataset } from "./data";
import type { Report } from "./report";

export async function measureVector(
	report: Report,
	db: DrizzleExecutor,
	data: Dataset,
) {
	const store = new PostgresEmbeddingStore(db, () => ({}));
	const vector = (i: number) => {
		const values = Array<number>(EMBEDDING_GEMMA_DIMENSIONS).fill(0);
		values[0] = 1;
		values[1 + (i % (values.length - 1))] = i / 10;
		return values;
	};
	for (let i = 0; i < data.rows.length; i += 100) {
		await db.insert(imageEmbeddings).values(
			data.rows.slice(i, i + 100).map((row, j) => ({
				mediaId: row.id,
				embedding: vector(i + j),
				model: EMBEDDING_GEMMA_MODEL,
				version: EMBEDDING_GEMMA_VERSION,
				mediaModifiedAt: row.modifiedAt,
			})),
		);
	}
	const query = vector(0);
	for (let set = 1; set <= (report.smoke ? 1 : 3); set++) {
		const samples = [];
		for (let i = -(report.smoke ? 1 : 10); i < (report.smoke ? 1 : 100); i++) {
			const start = performance.now();
			const result = await store.search(query, { limit: 10, offset: 0 });
			if (i >= 0) samples.push(performance.now() - start);
			if (
				result.total !== data.rows.length ||
				result.candidates.length !== 10 ||
				result.candidates.some((row, j) => row.mediaId !== data.rows[j].id)
			)
				throw Error("Unexpected vector neighbors");
		}
		report.add("db.vector", "ms", samples, set);
	}
}
