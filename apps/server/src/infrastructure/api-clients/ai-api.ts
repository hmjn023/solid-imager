/**
 * AI API Client
 *
 * NOTE: Migrated to use oRPC ✅
 */

import type { tagImageRequestSchema } from "@solid-imager/core/tagging";
import type * as ark from "@solid-imager/core/validation";
import { orpc } from "~/infrastructure/api-clients/orpc-client";

/**
 * Fetches AI tags for a media item
 * @param params - The parameters for the AI tagging request
 * @returns The tagging response containing general tags, characters, and IPs
 */
export function fetchAiTags(params: ark.Output<typeof tagImageRequestSchema>) {
	return orpc.ai.tag(params);
}

/**
 * Fetches AI tags for a file upload
 * @param file - The file to tag
 */
export function fetchAiTagsForFile(file: File) {
	return orpc.ai.tag({ file });
}

export function fetchOppaiOracleTags(
	params: ark.Output<typeof tagImageRequestSchema>,
) {
	return orpc.ai.tagOppaiOracle(params);
}

export function fetchCharacterCrops(mediaId: string, transparent: boolean) {
	return orpc.ai.detectAndCropCharacters({ mediaId, transparent });
}

export function scanBatchTaggingTargets(params: {
	force?: boolean;
	mediaSourceId?: string;
}) {
	return orpc.ai.scanBatchTaggingTargets(params);
}

export function startBatchTagging(params: {
	force?: boolean;
	mediaSourceId?: string;
}) {
	return orpc.ai.startBatchTagging(params);
}

export function getCcipVectorStatus(mediaSourceId: string, mediaId: string) {
	return orpc.ai.ccipVectorStatus({ mediaSourceId, mediaId });
}

export function startCcipExtraction(
	mediaSourceId: string,
	mediaId: string,
	force = false,
) {
	return orpc.ai.startCcipExtraction({ mediaSourceId, mediaId, force });
}

export function startEmbeddingExtraction(
	mediaSourceId: string,
	mediaId: string,
) {
	return orpc.ai.startEmbeddingExtraction({
		mediaSourceId,
		mediaId,
		force: true,
	});
}

export function scanBatchCcipTargets(params: {
	force?: boolean;
	mediaSourceId?: string;
}) {
	return orpc.ai.scanBatchCcipTargets(params);
}

export function startBatchCcipExtraction(params: {
	force?: boolean;
	mediaSourceId?: string;
}) {
	return orpc.ai.startBatchCcipExtraction(params);
}

export function scanBatchEmbeddingTargets(params: {
	force: boolean;
	mediaSourceId?: string;
}) {
	return orpc.ai.scanBatchEmbeddingTargets(params);
}
export function startBatchEmbeddingExtraction(params: {
	force: boolean;
	mediaSourceId?: string;
}) {
	return orpc.ai.startBatchEmbeddingExtraction(params);
}
