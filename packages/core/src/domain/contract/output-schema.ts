import type {
	AnySchema,
	InferSchemaInput,
	InferSchemaOutput,
	Schema,
} from "@orpc/contract";

// A standalone validator need not retain introspection methods. Keep the
// published shape (including native date metadata) separate from validation.
export class OutputSchema<T extends AnySchema> {
	readonly "~standard": Schema<
		InferSchemaInput<T>,
		InferSchemaOutput<T>
	>["~standard"];

	constructor(
		readonly wireSchema: T,
		validator: Schema<InferSchemaInput<T>, InferSchemaOutput<T>>,
	) {
		this["~standard"] = validator["~standard"];
	}
}
