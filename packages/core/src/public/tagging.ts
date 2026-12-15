export { DEFAULT_MANUAL_CONFIDENCE } from "../domain/tagging/constants";
export type {
	AiHealthResponse,
	CcipDifferenceResponse,
	CcipFeatureResponse,
	CcipVectorStatus,
	DetectAndCropResponse,
	NapiBBox,
	OppaiOracleResponse,
	SimilarMediaScore,
	MediaCcipResponse,
	StartCcipExtractionResponse,
	TaggingResponse,
} from "../domain/tagging/schemas";
export {
	batchCcipExtractionRequestSchema,
	batchParentPayloadSchema,
	ccipDifferenceResponseSchema,
	ccipExtractionRequestSchema,
	ccipVectorStatusSchema,
	ccipFeatureResponseSchema,
	detectAndCropResponseSchema,
	oppaiOracleResponseSchema,
	mediaCcipResponseSchema,
	startCcipExtractionResponseSchema,
	tagImageRequestSchema,
	taggingResponseSchema,
} from "../domain/tagging/schemas";
export * from "../domain/tagging/regions";
export { bestParents, compareCrops } from "../domain/tagging/crop-ranking";
