import {
	StandardJsonSchemaConverter,
	type JsonSchemaConverter,
} from "@orpc/json-schema";

const standard = new StandardJsonSchemaConverter();

// Use the same metadata for OpenAPI, request coercion, MCP and WebMCP.
export const schemaConverter: JsonSchemaConverter = {
	condition(schema, direction) {
		return standard.condition(schema, direction);
	},
	convert(schema, direction) {
		return standard.convert(schema, direction);
	},
};
