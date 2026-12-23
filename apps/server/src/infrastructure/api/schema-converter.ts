import {
	StandardJsonSchemaConverter,
	type JsonSchemaConverter,
} from "@orpc/json-schema";
import type { AnySchema } from "@orpc/contract";
import { OutputSchema } from "@solid-imager/core/contract";

function isOutputSchema(
	schema: AnySchema | undefined,
): schema is OutputSchema<AnySchema> {
	return schema instanceof OutputSchema;
}

function publishedSchema(schema: AnySchema | undefined) {
	return isOutputSchema(schema) ? schema.wireSchema : schema;
}

const standard = new StandardJsonSchemaConverter();

// Use the same metadata for OpenAPI, request coercion, MCP and WebMCP.
export const schemaConverter: JsonSchemaConverter = {
	condition(schema, direction) {
		return standard.condition(publishedSchema(schema), direction);
	},
	convert(schema, direction) {
		return standard.convert(publishedSchema(schema), direction);
	},
};
