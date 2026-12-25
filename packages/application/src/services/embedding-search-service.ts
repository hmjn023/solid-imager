import type { VectorJobAttempt } from "@solid-imager/core/jobs";
import path from "node:path";
import type {
	SimilarMediaSearchResponse,
	MediaReader,
} from "@solid-imager/core/media";
import {
	type SourceRepository,
	localConnectionSchema,
} from "@solid-imager/core/sources";
import {
	EMBEDDING_GEMMA_MODEL,
	EMBEDDING_GEMMA_VERSION,
	embeddingVectorSchema,
	semanticSearchRequestSchema,
	type SemanticSearchRequest,
	type SimilarityScope,
} from "@solid-imager/core/search";
import type {
	IEmbeddingEncoder,
	IEmbeddingStore,
	ImageEmbedding,
} from "../ports/embedding-store";
import type { ResolveVideoThumbnail } from "../ports/video-thumbnail";

/** Embeds local images or video thumbnails and searches by media or text. */
export class EmbeddingSearchService {
	constructor(
		private readonly deps: {
			mediaRepository: Pick<MediaReader, "findById" | "findByIds">;
			sourceRepository: SourceRepository;
			encoder: IEmbeddingEncoder;
			store: IEmbeddingStore;
			resolveVideoThumbnail: ResolveVideoThumbnail;
		},
	) {}

	async extract(
		mediaSourceId: string,
		mediaId: string,
		force = false,
		owner?: VectorJobAttempt,
	): Promise<ImageEmbedding> {
		return this.extractMedia(mediaSourceId, mediaId, force, owner);
	}

	private async extractMedia(
		mediaSourceId: string,
		mediaId: string,
		force = false,
		owner?: VectorJobAttempt,
	): Promise<ImageEmbedding> {
		const media = await this.deps.mediaRepository.findById(mediaId);
		if (!media || media.mediaSourceId !== mediaSourceId)
			throw new Error("Media not found in source");
		if (media.mediaType !== "image" && media.mediaType !== "video")
			throw new Error(
				"EmbeddingGemma 2 supports images and video thumbnails only",
			);
		const source = await this.deps.sourceRepository.findById(mediaSourceId);
		if (!source || source.type !== "local")
			throw new Error("EmbeddingGemma 2 extraction requires a local source");
		const connection = localConnectionSchema.assert(source.connectionInfo);
		const existing = force ? null : await this.deps.store.get(mediaId);
		if (
			existing &&
			existing.mediaModifiedAt.getTime() === media.modifiedAt.getTime()
		)
			return existing;
		const imagePath =
			media.mediaType === "video"
				? await this.deps.resolveVideoThumbnail(media)
				: path.join(connection.path, media.filePath);
		const vector = embeddingVectorSchema.assert(
			await this.deps.encoder.encodeImage(imagePath),
		);
		const record: ImageEmbedding = {
			mediaId,
			vector,
			model: EMBEDDING_GEMMA_MODEL,
			version: EMBEDDING_GEMMA_VERSION,
			mediaModifiedAt: media.modifiedAt,
		};
		if (owner) await this.deps.store.upsert(record, owner);
		else await this.deps.store.upsert(record);
		return record;
	}

	async searchSimilar(
		anchorMediaId: string,
		topK: number,
		mediaSourceId?: string,
		limit = 20,
		offset = 0,
		scope?: SimilarityScope,
	): Promise<SimilarMediaSearchResponse> {
		const media = await this.deps.mediaRepository.findById(anchorMediaId);
		if (!media) throw new Error("Anchor media not found");
		const record = await this.extractMedia(media.mediaSourceId, anchorMediaId);
		return this.searchSimilarByVector(
			record.vector,
			anchorMediaId,
			topK,
			mediaSourceId,
			limit,
			offset,
			scope,
		);
	}

	async searchSimilarByVector(
		vector: number[],
		anchorMediaId: string,
		topK: number,
		mediaSourceId?: string,
		limit = 20,
		offset = 0,
		scope?: SimilarityScope,
	): Promise<SimilarMediaSearchResponse> {
		return this.search(
			vector,
			{ topK, mediaSourceId, limit, offset },
			anchorMediaId,
			scope ?? "all",
		);
	}

	async searchText(
		input: SemanticSearchRequest,
	): Promise<SimilarMediaSearchResponse> {
		const parsed = semanticSearchRequestSchema.assert(input);
		const vector = embeddingVectorSchema.assert(
			await this.deps.encoder.encodeText(parsed.text),
		);
		return this.search(vector, parsed);
	}

	private async search(
		vector: number[],
		input: Pick<
			SemanticSearchRequest,
			"topK" | "mediaSourceId" | "limit" | "offset"
		>,
		excludeMediaId?: string,
		scope?: SimilarityScope,
	): Promise<SimilarMediaSearchResponse> {
		if (input.offset >= input.topK) return { media: [], scores: [], total: 0 };
		const result = await this.deps.store.search(vector, {
			mediaSourceId: input.mediaSourceId,
			excludeMediaId,
			...(scope ? { scope, topK: input.topK } : {}),
			limit: Math.min(input.limit, input.topK - input.offset),
			offset: input.offset,
		});
		const media = await this.deps.mediaRepository.findByIds(
			result.candidates.map((item) => item.mediaId),
		);
		const byId = new Map(media.map((item) => [item.id, item]));
		return {
			media: result.candidates.flatMap((item) => {
				const value = byId.get(item.mediaId);
				return value ? [value] : [];
			}),
			scores: result.candidates.filter((item) => byId.has(item.mediaId)),
			total: Math.min(result.total, input.topK),
		};
	}
}
