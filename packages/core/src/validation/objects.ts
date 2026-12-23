import { type as arkType } from "arktype";
import {
	Schema,
	Optional,
	apply,
	type Input,
	type Output,
	type Node,
	type Document,
	type Context,
	type Runtime,
} from "./schema";

type Shape = Record<string, Node>;
type Expand<T> = { [K in keyof T]: T[K] };
type Fields<S extends Shape, D extends "input" | "output"> = {
	[K in keyof S]: D extends "input" ? Input<S[K]> : Output<S[K]>;
};
type OptionalKeys<S extends Shape, D extends "input" | "output"> = {
	[K in keyof S]: S[K] extends { optionalField: true }
		? K
		: D extends "input"
			? S[K] extends { hasDefault: true }
				? K
				: never
			: never;
}[keyof S];
type Struct<
	S extends Shape,
	D extends "input" | "output",
	T = Fields<S, D>,
> = Expand<
	Omit<T, OptionalKeys<S, D>> & Partial<Pick<T, OptionalKeys<S, D> & keyof T>>
>;
type Mode = "delete" | "reject" | "ignore";

function objectDoc(shape: Shape, mode: Mode, ctx: Context): Document {
	const properties: Document = {};
	const required: string[] = [];
	for (const [key, node] of Object.entries(shape)) {
		properties[key] = node.render(ctx);
		if (!(ctx.io === "input" ? node.inputOptional : node.outputOptional))
			required.push(key);
	}
	const doc: Document = { type: "object", properties };
	if (required.length) doc.required = required;
	if (mode === "ignore") doc.additionalProperties = {};
	else if (mode === "reject" || ctx.io === "output")
		doc.additionalProperties = false;
	return doc;
}
function isRecord(value: object) {
	const prototype: unknown = Object.getPrototypeOf(value);
	return prototype === null || prototype === Object.prototype;
}
function objectValidator(shape: Shape, mode: Mode): Runtime {
	const definition: Document = { "+": mode };
	const defaults: string[] = [];
	for (const [key, node] of Object.entries(shape)) {
		if (node.fallback) defaults.push(key);
		definition[key + (node.inputOptional ? "?" : "")] = node.validator;
	}
	const validator = arkType.raw(definition);
	// Query objects from oRPC can have a custom prototype. Accept them while
	// keeping arrays out of object schemas, including shapes with no required keys.
	const record = arkType.object.narrow((value) => !Array.isArray(value));
	const result = defaults.length
		? record
				.pipe((value) => {
					const copy: Document = { ...value };
					for (const key of defaults)
						if (!Object.hasOwn(copy, key)) copy[key] = undefined;
					return copy;
				})
				.to(validator)
		: record.pipe(validator);
	if (mode !== "reject") return result;
	// Strict processing tickets are serialized in declaration order for revisions.
	const keys = Object.keys(shape);
	return result.pipe((value: Document) =>
		Object.fromEntries(
			keys
				.filter((key) => Object.hasOwn(value, key))
				.map((key) => [key, value[key]]),
		),
	);
}
export class ObjectSchema<S extends Shape> extends Schema<
	Struct<S, "output">,
	Struct<S, "input">
> {
	constructor(
		readonly shape: S,
		private readonly mode: Mode = "delete",
	) {
		super(
			() => objectValidator(shape, mode),
			(ctx) => objectDoc(shape, mode, ctx),
		);
	}
	extend<U extends Shape>(more: U) {
		return new ObjectSchema(
			{ ...this.shape, ...more } as Omit<S, keyof U> & U,
			this.mode,
		);
	}
	pick<K extends keyof S>(keys: Record<K, true>) {
		const shape = Object.fromEntries(
			Object.keys(keys).map((key) => [key, this.shape[key]]),
		) as Pick<S, K>;
		return new ObjectSchema(shape, this.mode);
	}
	omit<K extends keyof S>(keys: Record<K, true>) {
		const shape = { ...this.shape };
		for (const key of Object.keys(keys)) delete shape[key];
		return new ObjectSchema<Omit<S, K>>(shape, this.mode);
	}
	partial<K extends keyof S = keyof S>(keys?: Record<K, true>) {
		const shape = Object.fromEntries(
			Object.entries(this.shape).map(([key, value]) => [
				key,
				!keys || Object.hasOwn(keys, key) ? new Optional(value) : value,
			]),
		);
		return new ObjectSchema(
			shape as { [P in keyof S]: P extends K ? Optional<S[P]> : S[P] },
			this.mode,
		);
	}
	strict() {
		return new ObjectSchema(this.shape, "reject");
	}
	loose() {
		return new ObjectSchema(this.shape, "ignore");
	}
	required<K extends keyof S>(keys: Record<K, true>) {
		const shape = Object.fromEntries(
			Object.entries(this.shape).map(([key, value]) => [
				key,
				Object.hasOwn(keys, key) && value instanceof Optional
					? value.unwrap()
					: value,
			]),
		);
		return new ObjectSchema(
			shape as {
				[P in keyof S]: P extends K
					? S[P] extends Optional<infer U>
						? U
						: S[P]
					: S[P];
			},
			this.mode,
		);
	}
}
export function object<S extends Shape>(shape: S) {
	return new ObjectSchema(shape);
}
export function strictObject<S extends Shape>(shape: S) {
	return new ObjectSchema(shape, "reject");
}
export function looseObject<S extends Shape>(shape: S) {
	return new ObjectSchema(shape, "ignore");
}
export function record<V extends Node>(key: Node, value: V) {
	return new Schema<Record<string, Output<V>>, Record<string, Input<V>>>(
		() =>
			arkType.object
				.narrow(
					(obj) =>
						isRecord(obj) &&
						Object.keys(obj).every(
							(k) => k !== "__proto__" && key.validator.allows(k),
						),
				)
				.pipe(arkType.raw({ "[string]": value.validator })),
		(ctx) => ({
			type: "object",
			propertyNames: key.render(ctx),
			additionalProperties: value.render(ctx),
		}),
	);
}
export function tuple<const S extends readonly Node[]>(items: S) {
	return new Schema<
		{ -readonly [K in keyof S]: Output<S[K]> },
		{ -readonly [K in keyof S]: Input<S[K]> }
	>(
		() => arkType.raw(items.map((item) => item.validator)),
		(ctx) => ({
			type: "array",
			prefixItems: items.map((item) => item.render(ctx)),
			minItems: items.length,
			maxItems: items.length,
		}),
	);
}
export function lazy<O>(
	fn: () => Schema<O, unknown>,
	isNormalized?: (value: unknown) => value is O,
): Schema<O, unknown> {
	let cached: Schema<O, unknown> | undefined;
	const resolve = () => (cached ??= fn());
	const node: Schema<O, unknown> = new Schema(
		() =>
			arkType.unknown.pipe((value, ctx) =>
				isNormalized?.(value) ? value : apply(resolve(), value, ctx),
			),
		(ctx) => {
			let name = ctx.refs.get(node);
			if (!name) {
				name = "__schema" + ctx.refs.size;
				ctx.refs.set(node, name);
				ctx.definitions[name] = resolve().render(ctx);
			}
			return { $ref: "#/$defs/" + name };
		},
	);
	return node;
}
