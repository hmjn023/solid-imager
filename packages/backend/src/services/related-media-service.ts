import { RelatedMediaService } from "@solid-imager/application/media";
import { PostgresEmbeddingStore } from "../ai/postgres-embedding-store";
import { db } from "../db";
import { logger } from "../logger";
import { services } from "../service-registry";

export function getRelatedMediaService(): RelatedMediaService {
	return new RelatedMediaService({
		mediaRepository: services.getMediaRepository(),
		embeddingStore: new PostgresEmbeddingStore(db),
		logger,
	});
}
