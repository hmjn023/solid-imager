import { EmbeddingSearchService } from "@solid-imager/application/embeddings";
import { PostgresEmbeddingStore } from "../ai/postgres-embedding-store";
import { db } from "../db";
import { tryCurrentRegionVectorProfile } from "../jobs/region-vectors";
import { services } from "../service-registry";
import { resolveVideoThumbnail } from "./video-thumbnail";

export function getEmbeddingSearchService(): EmbeddingSearchService {
	return new EmbeddingSearchService({
		mediaRepository: services.getMediaRepository(),
		sourceRepository: services.getSourceRepository(),
		resolveVideoThumbnail,
		store: new PostgresEmbeddingStore(db, () =>
			tryCurrentRegionVectorProfile("gemma2"),
		),
		encoder: {
			encodeImage: (filePath) =>
				services.getAiClient().extractImageEmbeddingByPath(filePath),
			encodeText: (text) => services.getAiClient().extractTextEmbedding(text),
		},
	});
}
