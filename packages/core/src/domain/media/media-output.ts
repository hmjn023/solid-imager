import { type } from "arktype";
import type { MediaSearchResponse } from "./schemas";

// Keep z.coerce.date() semantics for Date objects, timestamps and JSON strings.
const date = type("unknown")
	.pipe(
		(value) =>
			new Date(
				value instanceof Date || typeof value === "string"
					? value
					: Number(value),
			),
	)
	.to("Date");

export const mediaOutput = type({
	"+": "delete",
	id: "string.uuid",
	mediaSourceId: "string.uuid",
	filePath: "string",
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

const cursor = type({
	"+": "delete",
	id: "string.uuid",
	value: "string | null",
	total: "0 <= number.integer <= 9007199254740991",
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
