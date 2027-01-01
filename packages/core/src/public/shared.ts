export type { UUID } from "../domain/shared/schemas";
export {
	DEFAULT_PROVENANCE,
	EXTERNAL_PROVENANCE_RANK,
	PROVENANCE,
	PROVENANCE_RANK,
	dedupeByProvenance,
	getProvenanceRank,
	isManualProvenance,
	normalizeProvenance,
	shouldOverwriteProvenance,
} from "../domain/shared/provenance";
export type { ProvenanceSource } from "../domain/shared/provenance";
