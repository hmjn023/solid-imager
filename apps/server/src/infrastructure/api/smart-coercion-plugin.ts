import { ValidationError, type AnySchema } from "@orpc/contract";
import {
	DelegatingJsonSchemaConverter,
	JsonSchemaCoercer,
	StandardJsonSchemaConverter,
	type JsonSchemaConverter,
} from "@orpc/json-schema";
import { ORPCError, type Context } from "@orpc/server";
import type {
	StandardHandlerOptions,
	StandardHandlerPlugin,
} from "@orpc/server/standard";

type ConvertedSchema = ReturnType<DelegatingJsonSchemaConverter["convert"]>;

interface CachedSchemaList {
	readonly converted: readonly ConvertedSchema[];
	readonly hasNativeType: boolean;
}

function containsNativeType(value: unknown, seen = new Set<object>()): boolean {
	if (typeof value !== "object" || value === null) return false;
	if (seen.has(value)) return false;
	seen.add(value);
	if (Array.isArray(value)) {
		for (const item of value) {
			if (containsNativeType(item, seen)) return true;
		}
		return false;
	}
	if ("x-native-type" in value) return true;
	for (const entry of Object.values(value)) {
		if (containsNativeType(entry, seen)) return true;
	}
	return false;
}

/**
 * Runs SmartCoercion lazily when a procedure has no native-type coercions and no
 * pre-validation middleware: valid JSON bodies pass straight through validation
 * without traversing the JSON Schema on every request, while stringified inputs
 * (query params, numeric/boolean strings) still coerce on the fallback path.
 */
export class LazySmartCoercionHandlerPlugin<
	T extends Context,
> implements StandardHandlerPlugin<T> {
	readonly name = "~smart-coercion";
	private readonly converter: DelegatingJsonSchemaConverter;
	private readonly coercer: JsonSchemaCoercer;
	private readonly cache = new WeakMap<
		readonly AnySchema[],
		CachedSchemaList
	>();

	constructor(options?: { converters?: JsonSchemaConverter[] }) {
		this.converter = new DelegatingJsonSchemaConverter([
			...(options?.converters ?? []),
			new StandardJsonSchemaConverter(),
		]);
		this.coercer = new JsonSchemaCoercer();
	}

	init(options: StandardHandlerOptions<T>): StandardHandlerOptions<T> {
		const existing = options.clientInterceptors ?? [];
		return {
			...options,
			clientInterceptors: [
				async (interceptorOptions) => {
					const { input } = interceptorOptions;
					const procedure = interceptorOptions.procedure["~orpc"];
					const inputSchemas = procedure.inputSchemas;
					if (!inputSchemas || inputSchemas.length === 0) {
						return interceptorOptions.next();
					}
					const cached = this.getCached(inputSchemas);
					const canTryDirect =
						existing.length === 0 &&
						!procedure.disableInputValidation &&
						procedure.orderedMiddlewares.length === 0 &&
						!cached.hasNativeType;
					if (!canTryDirect) {
						return interceptorOptions.next({
							...interceptorOptions,
							input: this.coerceCached(cached.converted, input),
						});
					}
					try {
						return await interceptorOptions.next();
					} catch (error) {
						if (
							error instanceof ORPCError &&
							error.code === "BAD_REQUEST" &&
							error.message === "Input validation failed" &&
							error.cause instanceof ValidationError
						) {
							const coercedInput = this.coerceCached(cached.converted, input);
							if (coercedInput !== input) {
								return interceptorOptions.next({
									...interceptorOptions,
									input: coercedInput,
								});
							}
						}
						throw error;
					}
				},
				...existing,
			],
		};
	}

	private getCached(schemas: readonly AnySchema[]): CachedSchemaList {
		const existing = this.cache.get(schemas);
		if (existing) return existing;
		const converted = schemas.map((schema) =>
			this.converter.convert(schema, "input"),
		);
		let hasNativeType = false;
		for (const [jsonSchema] of converted) {
			if (containsNativeType(jsonSchema)) {
				hasNativeType = true;
				break;
			}
		}
		const entry: CachedSchemaList = { converted, hasNativeType };
		this.cache.set(schemas, entry);
		return entry;
	}

	private coerceCached(
		converted: readonly ConvertedSchema[],
		value: unknown,
	): unknown {
		let current = value;
		for (const entry of converted) {
			current = this.coercer.coerce(entry, current);
		}
		return current;
	}
}
