import { type } from "arktype";
import { EMBEDDING_GEMMA_DIMENSIONS } from "../search/embedding";
import { count, date, toDate } from "../shared/output-values";

const embedding = type("number[]").narrow(
	(vector) =>
		vector.length === EMBEDDING_GEMMA_DIMENSIONS &&
		vector.some((value) => value !== 0),
);
export const embeddingOutput = type({ "+": "delete", feature: embedding });
export const distancesOutput = type({ "+": "delete", distances: "number[]" });
export const vectorStatusOutput = type({
	"+": "delete",
	status: "'missing' | 'processing' | 'ready' | 'stale' | 'failed'",
	"jobId?": "string.uuid | undefined",
	"model?": "string | undefined",
	"extractedAt?": type("unknown")
		.pipe((value) => (value === undefined ? undefined : toDate(value)))
		.to("Date | undefined"),
	"error?": "string | undefined",
});
export const healthOutput = type({
	"+": "delete",
	status: "'available' | 'unavailable'",
	mode: "'local' | 'remote'",
	latencyMs: count.or("null"),
	message: "string | null",
	checkedAt: date,
});
export const targetCountOutput = type({ "+": "delete", count });
export const startJobOutput = type({
	"+": "delete",
	success: "boolean",
	message: "string",
	jobId: "string.uuid",
});
export const mediaCcipOutput = type({
	"+": "delete",
	success: "boolean",
	message: "string",
	"jobId?": "string.uuid | undefined",
});
