import {
	OpenAPISerializer,
	type OpenAPISerializerSerializeOptions,
} from "@orpc/openapi";

const FALLBACK = Symbol("use oRPC serializer");

// Accessors must be evaluated only by oRPC, never by both the probe and JSON.stringify.
function hasGetter(value: object, key: PropertyKey) {
	return Object.getOwnPropertyDescriptor(value, key)?.get !== undefined;
}

// Keep only ancestors so repeated references in separate branches remain valid.
function serializeTree(
	value: unknown,
	standalone: boolean,
	parents: object[],
): unknown {
	if (value === null || typeof value === "string" || typeof value === "boolean")
		return value;
	if (typeof value === "number")
		return Number.isFinite(value) ? value : FALLBACK;
	if (value === undefined) return null;
	if (typeof value !== "object") return FALLBACK;

	if ("toJSON" in value && hasGetter(value, "toJSON")) return FALLBACK;
	const proto: unknown = Object.getPrototypeOf(value);
	if (proto === Date.prototype && value instanceof Date) {
		if (
			!Number.isFinite(value.getTime()) ||
			value.toJSON !== Date.prototype.toJSON
		)
			return FALLBACK;
		return standalone ? value : value.toISOString();
	}
	if (
		parents.includes(value) ||
		Symbol.asyncIterator in value ||
		("toJSON" in value && typeof value.toJSON === "function")
	)
		return FALLBACK;
	parents.push(value);
	if (Array.isArray(value)) {
		if (proto !== Array.prototype) return FALLBACK;
		const items: unknown[] | undefined = standalone ? undefined : [];
		for (let i = 0; i < value.length; i++) {
			if (hasGetter(value, i)) return FALLBACK;
			const item = serializeTree(value[i], standalone, parents);
			if (item === FALLBACK) return FALLBACK;
			items?.push(item);
		}
		parents.pop();
		return items ?? value;
	}
	if (proto !== Object.prototype && proto !== null) return FALLBACK;
	const record = value as Record<string, unknown>;
	const result: Record<string, unknown> | undefined = standalone
		? undefined
		: {};
	for (const key of Object.keys(record)) {
		if (key === "__proto__" || hasGetter(record, key)) return FALLBACK;
		const child = record[key];
		if (child === undefined) continue;
		const item = serializeTree(child, standalone, parents);
		if (item === FALLBACK) return FALLBACK;
		if (result) result[key] = item;
	}
	parents.pop();
	return result ?? value;
}

export class FastOpenAPISerializer extends OpenAPISerializer {
	// Compiled Bun can stringify Dates directly. Under JIT, build plain JSON instead.
	constructor(
		private readonly standalone = typeof Bun !== "undefined" &&
			Bun.isStandaloneExecutable,
	) {
		super();
	}

	override serialize(
		data: unknown,
		options?: OpenAPISerializerSerializeOptions,
	) {
		if (data === undefined || options?.asFormData)
			return super.serialize(data, options);
		const result = serializeTree(data, this.standalone, []);
		return result === FALLBACK ? super.serialize(data, options) : result;
	}
}
