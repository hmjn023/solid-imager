import "../../ark.config";
import { type } from "arktype";
import {
	coercedDateSchema,
	nullableCoercedDateSchema,
	strictDateSchema,
	toDateOrNull,
	uuidSchema,
} from "../shared/primitives";

const projectNameSchema = type.string.atLeastLength(
	1,
	"Project name is required",
);

const optionalNullableCoercedDateSchema = type("unknown")
	.pipe((value) => (value === undefined ? undefined : toDateOrNull(value)))
	.to(strictDateSchema.or("null | undefined"))
	.configure({
		jsonSchema: {
			anyOf: [
				{
					type: "string",
					format: "date-time",
					"x-native-type": "date",
				},
				{ type: "null" },
			],
		},
	});

export const newProjectSchema = type({
	name: projectNameSchema,
	"description?": "string",
});

/** Partial project update; null archivedAt clears the archive timestamp. */
export const updateProjectSchema = type({
	"name?": projectNameSchema,
	"description?": "string",
	"archivedAt?": optionalNullableCoercedDateSchema,
});

export type NewProject = typeof newProjectSchema.infer;
export type UpdateProject = typeof updateProjectSchema.infer;

export const projectSchema = type({
	id: uuidSchema,
	name: "string",
	description: "string | null",
	createdAt: coercedDateSchema,
	updatedAt: coercedDateSchema,
	archivedAt: nullableCoercedDateSchema,
	"mediaCount?": "0 <= number.integer <= 9007199254740991",
});

export type Project = typeof projectSchema.infer;
