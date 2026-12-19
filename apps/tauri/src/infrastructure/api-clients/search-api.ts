import type { MediaSearchRequest } from "@solid-imager/core/media";
import type {
	SemanticSearchRequest,
	SimilarityModel,
	SimilarityScope,
} from "@solid-imager/core/search";
import { client } from "~/orpc-client";

export function searchMedia(
	sourceId: string | null | undefined,
	params: MediaSearchRequest,
	signal?: AbortSignal,
) {
	return client.media.search({ sourceId, params }, { signal });
}

export function searchSimilar(
	input: {
		model?: SimilarityModel;
		scope?: SimilarityScope;
		anchorMediaId?: string;
		anchorRegionId?: string;
		mediaSourceId?: string;
		topK: number;
		limit: number;
		offset: number;
	},
	signal?: AbortSignal,
) {
	return client.media.searchSimilar(input, { signal });
}

export function searchSemantic(
	input: SemanticSearchRequest,
	signal?: AbortSignal,
) {
	return client.media.searchSemantic(input, { signal });
}
