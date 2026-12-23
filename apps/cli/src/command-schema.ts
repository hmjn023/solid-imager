import { z as parser } from "incur";
import {
	jsonSchema,
	type ObjectSchema,
	type Node,
	type Output,
} from "@solid-imager/core/validation";

// Incur inspects concrete field types to tokenize argv and generate --help.
// Generate that metadata from the contract and run ArkType on the parsed argv.
export function commandSchema<S extends Record<string, Node>>(
	contract: ObjectSchema<S>,
) {
	const options = parser.fromJSONSchema(jsonSchema(contract, "input"));
	if (!(options instanceof parser.ZodObject))
		throw new Error("Expected a CLI object contract");
	for (const [name, field] of Object.entries(contract.shape)) {
		const { description } = jsonSchema(field, "input");
		const flag: unknown = options.shape[name];
		if (typeof description === "string" && flag instanceof parser.ZodType)
			flag.register(parser.globalRegistry, { description });
	}
	// fromJSONSchema erases the shape. The overwrite restores the typed result
	// from the same contract without changing the object inspected by Incur.
	return options.overwrite((value) =>
		contract.parse(value),
	) as parser.ZodObject<{ [K in keyof S]: parser.ZodType<Output<S[K]>> }>;
}
