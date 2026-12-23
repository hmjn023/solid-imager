import {
	StandardJsonSchemaConverter,
	type JsonSchemaConverter,
} from "@orpc/json-schema";
import { ZodToJsonSchemaConverter } from "@orpc/zod";
import { OutputSchema } from "@solid-imager/core/contract";

const zod = new ZodToJsonSchemaConverter({ cache: true });
const standard = new StandardJsonSchemaConverter();

// Use the same metadata for OpenAPI, request coercion, MCP and WebMCP.
// Zod's converter also preserves native types that plain JSON Schema loses.
export const schemaConverter: JsonSchemaConverter = {
	condition(schema, direction) {
		const source = schema instanceof OutputSchema ? schema.wireSchema : schema;
		return (
			zod.condition(source, direction) || standard.condition(source, direction)
		);
	},
	convert(schema, direction) {
		const source = schema instanceof OutputSchema ? schema.wireSchema : schema;
		const converter = zod.condition(source, direction) ? zod : standard;
		return converter.convert(source, direction);
	},
};
