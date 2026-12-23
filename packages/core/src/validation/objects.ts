import {
	INVALID,
	Schema,
	Optional,
	pushIssue,
	tupleLengthMessage,
	validationMessage,
	type Input,
	type Output,
	type Node,
	type Document,
	type Context,
	type Runner,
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

interface FieldEntry {
	readonly key: string;
	readonly run: Runner;
	readonly inputOptional: boolean;
	readonly hasFallback: boolean;
}

function objectRunner(shape: Shape, mode: Mode): Runner {
	const entries: FieldEntry[] = Object.entries(shape).map(([key, node]) => ({
		key,
		run: node.runner,
		inputOptional: node.inputOptional,
		hasFallback: node.fallback !== undefined,
	}));
	const knownKeys =
		mode === "delete" ? undefined : new Set(entries.map((e) => e.key));
	return (value, issues, path) => {
		if (typeof value !== "object" || value === null || Array.isArray(value)) {
			return pushIssue(issues, path, validationMessage("object"));
		}
		const record = value as Record<string, unknown>;
		const out: Document = {};
		let failed = false;
		let matched = 0;

		for (let i = 0; i < entries.length; i++) {
			const entry = entries[i];
			const key = entry.key;
			if (Object.hasOwn(record, key)) {
				matched++;
				const propVal = record[key];
				if (
					propVal === undefined &&
					entry.inputOptional &&
					!entry.hasFallback
				) {
					out[key] = undefined;
					continue;
				}
				path.push(key);
				const parsed = entry.run(propVal, issues, path);
				path.pop();
				if (parsed === INVALID) failed = true;
				else out[key] = parsed;
			} else if (entry.hasFallback) {
				path.push(key);
				const parsed = entry.run(undefined, issues, path);
				path.pop();
				if (parsed === INVALID) failed = true;
				else out[key] = parsed;
			} else if (!entry.inputOptional) {
				path.push(key);
				pushIssue(issues, path, validationMessage("required"));
				path.pop();
				failed = true;
			}
		}

		if (mode === "reject" && knownKeys) {
			const ownKeys = Object.keys(record);
			if (ownKeys.length > matched) {
				for (let i = 0; i < ownKeys.length; i++) {
					const k = ownKeys[i];
					if (!knownKeys.has(k)) {
						path.push(k);
						pushIssue(issues, path, validationMessage("extraKey"));
						path.pop();
					}
				}
			}
		} else if (mode === "ignore" && knownKeys) {
			const ownKeys = Object.keys(record);
			if (ownKeys.length > matched) {
				for (let i = 0; i < ownKeys.length; i++) {
					const k = ownKeys[i];
					if (!knownKeys.has(k)) {
						if (k === "__proto__") {
							path.push(k);
							pushIssue(issues, path, validationMessage("invalidKey"));
							path.pop();
							failed = true;
							continue;
						}
						out[k] = record[k];
					}
				}
			}
		}

		return failed ? INVALID : out;
	};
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
			() => objectRunner(shape, mode),
			(ctx) => objectDoc(shape, mode, ctx),
			{
				discriminator: (key) =>
					Object.hasOwn(shape, key) ? shape[key].literalValues : undefined,
			},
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
		() => {
			const keyRun = key.runner;
			const valRun = value.runner;
			return (input, issues, path) => {
				if (typeof input !== "object" || input === null || !isRecord(input)) {
					return pushIssue(issues, path, validationMessage("object"));
				}
				const obj = input as Record<string, unknown>;
				const keys = Object.keys(obj);
				const out: Record<string, unknown> = {};
				let failed = false;
				for (let i = 0; i < keys.length; i++) {
					const k = keys[i];
					if (k === "__proto__") {
						return pushIssue(issues, path, validationMessage("invalidKey"));
					}
					const keyIssues: typeof issues = [];
					const parsedKey = keyRun(k, keyIssues, path);
					if (parsedKey === INVALID || keyIssues.length > 0) {
						for (const issue of keyIssues) issues.push(issue);
						failed = true;
						continue;
					}
					path.push(k);
					const parsedVal = valRun(obj[k], issues, path);
					path.pop();
					if (parsedVal === INVALID) failed = true;
					else out[k] = parsedVal;
				}
				return failed ? INVALID : out;
			};
		},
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
		() => {
			const runners = items.map((item) => item.runner);
			const len = runners.length;
			return (value, issues, path) => {
				if (!Array.isArray(value)) {
					return pushIssue(issues, path, validationMessage("array"));
				}
				if (value.length !== len) {
					return pushIssue(issues, path, tupleLengthMessage(len));
				}
				const out: unknown[] = [];
				let failed = false;
				for (let i = 0; i < len; i++) {
					path.push(i);
					const item = runners[i](value[i], issues, path);
					path.pop();
					if (item === INVALID) failed = true;
					else out.push(item);
				}
				return failed ? INVALID : out;
			};
		},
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
		() => (value, issues, path) =>
			isNormalized?.(value) ? value : resolve().runner(value, issues, path),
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
