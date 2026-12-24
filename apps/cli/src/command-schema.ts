import type { Type } from "arktype";
import { z as parser } from "incur";

function extractDescription(schema: unknown): string | undefined {
	if (typeof schema !== "object" || schema === null) return undefined;
	if ("description" in schema && typeof schema.description === "string") {
		return schema.description;
	}
	if ("anyOf" in schema && Array.isArray(schema.anyOf)) {
		const branches: unknown[] = schema.anyOf;
		for (const branch of branches) {
			if (
				typeof branch === "object" &&
				branch !== null &&
				"description" in branch &&
				typeof branch.description === "string"
			) {
				return branch.description;
			}
		}
	}
	return undefined;
}

type CommandShape<T> = {
	[K in keyof T]-?: Record<never, never> extends Pick<T, K>
		? parser.ZodOptional<parser.ZodType<Exclude<T[K], undefined>>>
		: parser.ZodType<T[K]>;
};

// Incur inspects concrete field types to tokenize argv and generate --help.
// Generate that metadata from the contract and run ArkType on the parsed argv.
export function commandSchema<S extends Type>(
	contract: S,
	descriptions?: Partial<Record<keyof S["infer"] & string, string>>,
) {
	const json = contract["~standard"].jsonSchema.input({
		target: "draft-2020-12",
	});
	const options = parser.fromJSONSchema(json);
	if (!(options instanceof parser.ZodObject))
		throw new Error("Expected a CLI object contract");
	const properties =
		"properties" in json &&
		typeof json.properties === "object" &&
		json.properties !== null
			? json.properties
			: {};
	for (const [name, flag] of Object.entries(options.shape)) {
		const fieldSchema: unknown =
			name in properties ? Reflect.get(properties, name) : undefined;
		const explicitDescription: unknown = descriptions
			? Reflect.get(descriptions, name)
			: undefined;
		const description =
			typeof explicitDescription === "string"
				? explicitDescription
				: extractDescription(fieldSchema);
		if (typeof description === "string" && flag instanceof parser.ZodType)
			flag.register(parser.globalRegistry, { description });
	}
	// fromJSONSchema erases the shape. The overwrite restores the typed result
	// from the same contract without changing the object inspected by Incur.
	return options.overwrite((value) => {
		const parsed: unknown = contract.assert(value);
		if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
			throw new Error("Expected a CLI object contract");
		return parsed as Record<string, unknown>;
	}) as parser.ZodObject<CommandShape<S["infer"]>>;
}
