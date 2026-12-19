/**
 * Search API Client
 * Handles media search functionality
 *
 * NOTE: Migrated to use oRPC ✅
 */

import type { MediaSearchRequest } from "@solid-imager/core/media";
import type {
	SemanticSearchRequest,
	SimilarityModel,
	SimilarityScope,
} from "@solid-imager/core/search";
import { orpc } from "~/infrastructure/api-clients/orpc-client";

/**
 * Searches media in a specific source
 * @param sourceId - Media source ID
 * @param params - Search parameters
 * @returns Search results with media array and total count
 */
export function searchMedia(
	sourceId: string | undefined | null,
	params: MediaSearchRequest,
	signal?: AbortSignal,
) {
	return orpc.media.search(
		{
			sourceId,
			params,
		},
		{ signal },
	);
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
	return orpc.media.searchSimilar(input, { signal });
}

export function searchSemantic(
	input: SemanticSearchRequest,
	signal?: AbortSignal,
) {
	return orpc.media.searchSemantic(input, { signal });
}
