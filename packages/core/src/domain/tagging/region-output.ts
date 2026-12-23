import { type } from "arktype";
import { regionKinds } from "./regions";

const target = type({
	"+": "delete",
	kind: type.enumerated(...regionKinds),
	id: "string.uuid",
	name: "string",
});
export const regionTargetsOutput = type([target, "[]"]);
const link = type({
	"...": target,
	"+": "delete",
	origin: "'ai' | 'manual'",
	confidence: "number | null",
});
const box = type({
	"+": "delete",
	x: "number >= 0",
	y: "number >= 0",
	width: "number > 0",
	height: "number > 0",
}).narrow((b) => b.x + b.width <= 1.0000001 && b.y + b.height <= 1.0000001);
const integer = type("-9007199254740991 <= number.integer <= 9007199254740991");
const region = type({
	"+": "delete",
	label: "string <= 256",
	description: "string <= 10000",
	favorite: "boolean",
	rating: "0 <= number.integer <= 5",
	id: "string.uuid",
	mediaId: "string.uuid",
	revision: "1 <= number.integer <= 9007199254740991",
	state: "'candidate' | 'registered' | 'excluded'",
	kind: "'person' | 'manual'",
	box,
	stale: "boolean",
	sourceWidth: integer,
	sourceHeight: integer,
	score: "number | null",
	detector: "string | null",
	detectorVersion: "string | null",
	manualReason: "string | null",
	viewedAt: "string | null",
	links: link.array(),
});
export const regionsOutput = type([region, "[]"]);
const sourcedRegion = type({
	"...": region,
	"+": "delete",
	mediaSourceId: "string.uuid",
});
export const regionSearchOutput = type([sourcedRegion, "[]"]);
