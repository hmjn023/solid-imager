import { type } from "arktype";
import type { MediaSearchResponse } from "./schemas";

import { count, date, nullableDate } from "../shared/output-values";

// Related media is a public projection. Only full records include filePath.
const safeMediaOutput = type({
	"+": "delete",
	id: "string.uuid",
	mediaSourceId: "string.uuid",

	fileName: "string",
	mediaType: "'image' | 'video' | 'audio'",
	width: "number",
	height: "number",
	fileSize: "number | null",
	description: "string | null",
	createdAt: date,
	modifiedAt: date,
	indexedAt: date,
	status: "'active' | 'archived' | 'deleted'",
});

export const mediaOutput = type({
	"...": safeMediaOutput,
	"+": "delete",
	filePath: "string",
});

const cursor = type({
	"+": "delete",
	id: "string.uuid",
	value: "string | null",
	total: count,
});

export const mediaSearchOutput = type({
	"+": "delete",
	media: mediaOutput.array(),
	total: "number",
	"nextCursor?": cursor.or("null").or("undefined"),
});

export function parseMediaSearchResponse(
	value: MediaSearchResponse,
): MediaSearchResponse {
	return mediaSearchOutput.assert(value);
}

const relatedItem = type({
	"+": "delete",
	media: safeMediaOutput,
	reasons: "('similar' | 'character' | 'ip' | 'tag')[] >= 1",
});

export const relatedMediaOutput = type({
	"+": "delete",
	items: relatedItem.array(),
	recommendations: relatedItem.array(),
	similarityStatus: "'available' | 'not_indexed' | 'unavailable'",
});

const score = type({
	"+": "delete",
	mediaId: "string.uuid",
	cosineDistance: "number",
	"matchedRegionId?": "string.uuid | null | undefined",
	"matchedKind?": "'full' | 'manual' | 'person' | undefined",
});

export const similarMediaOutput = type({
	"+": "delete",
	media: mediaOutput.array(),
	total: "number",
	scores: score.array(),
});

export const mediaActivityOutput = type({
	"+": "delete",
	rating: "0 <= number.integer <= 5",
	favorite: "boolean",
	viewCount: count,
	lastViewedAt: nullableDate,
});

const bulkItem = type({
	"+": "delete",
	mediaId: "string.uuid",
	status: "'succeeded'",
})
	.or({
		"+": "delete",
		mediaId: "string.uuid",
		status: "'failed'",
		error: "string",
		"retryable?": "boolean | undefined",
	})
	.or({
		"+": "delete",
		mediaId: "string.uuid",
		status: "'not_processed'",
		error: "string",
	});

export const bulkMediaOutput = type({
	"+": "delete",
	success: "boolean",
	items: bulkItem.array(),
});
