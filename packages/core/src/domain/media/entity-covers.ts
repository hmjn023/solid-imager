import "../../ark.config";
import { type } from "arktype";
import { coercedDateSchema, uuidSchema } from "../shared/primitives";
export const coverRequestFields = {
	targets: type({ id: uuidSchema, "preferredMediaId?": uuidSchema })
		.array()
		.atLeastLength(1)
		.atMostLength(60),
	"offset?": "0 <= number.integer <= 10000000",
} as const;
export const validateCoverPage = (input: {
	offset?: number;
	targets: readonly object[];
}) => input.offset === undefined || input.targets.length === 1;
export const entityCoverRequestSchema = type({
	...coverRequestFields,
	kind: "'characters' | 'ips' | 'projects' | 'tags'",
}).narrow(validateCoverPage);
export const coverFields = {
	mediaId: uuidSchema,
	sourceId: uuidSchema,
	fileName: "string",
	modifiedAt: coercedDateSchema,
	crop: type({
		x: "number",
		y: "number",
		width: "number",
		height: "number",
		sourceWidth: "number",
		sourceHeight: "number",
	}).or("null"),
} as const;

export const entityCoverSchema = type({ entityId: uuidSchema, ...coverFields });
export type EntityCoverRequest = typeof entityCoverRequestSchema.infer;
export type EntityCover = typeof entityCoverSchema.infer;
