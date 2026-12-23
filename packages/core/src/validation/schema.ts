import { type Traversal, ArkErrors, type as arkType } from "arktype";

export type Document = Record<string, unknown>;
export interface Context {
	io: "input" | "output";
	definitions: Record<string, Document>;
	refs: Map<Node, string>;
}
export type Runtime = ReturnType<typeof arkType.raw>;
export interface Node {
	readonly validator: Runtime;
	readonly inputOptional: boolean;
	readonly outputOptional: boolean;
	readonly fallback?: () => unknown;
	readonly render: (context: Context) => Document;
	readonly "~standard": {
		readonly types?: { input: unknown; output: unknown };
	};
}
export type Output<T extends Node> = NonNullable<
	T["~standard"]["types"]
>["output"];
export type Input<T extends Node> = NonNullable<
	T["~standard"]["types"]
>["input"];
export type Issue = { message: string; path: PropertyKey[] };
export class ValidationError extends Error {
	constructor(readonly issues: Issue[]) {
		super(
			issues
				.map((i) => [i.path.join("."), i.message].filter(Boolean).join(": "))
				.join("\n"),
		);
		this.name = "SchemaValidationError";
	}
}

export function jsonSchema(node: Node, io: Context["io"]) {
	const context: Context = { io, definitions: {}, refs: new Map() };
	const schema = node.render(context);
	return context.refs.size ? { ...schema, $defs: context.definitions } : schema;
}
export function toJSONSchema(node: Node, { io }: { io: Context["io"] }) {
	return {
		$schema: "https://json-schema.org/draft/2020-12/schema",
		...jsonSchema(node, io),
	};
}

export type Message =
	| string
	| { error?: string; message?: string; path?: PropertyKey[] };
export function messageOf(message?: Message) {
	return typeof message === "string"
		? message
		: (message?.error ?? message?.message);
}
type Flags = {
	inputOptional?: boolean;
	outputOptional?: boolean;
	fallback?: () => unknown;
};
type Parsing<T> =
	| { success: true; data: T; error?: never }
	| { success: false; error: ValidationError; data?: never };
export type Refinement<T> = (
	value: T,
	context: {
		addIssue: (issue: {
			code: string;
			message: string;
			path?: PropertyKey[];
		}) => void;
	},
) => void;
export function unionDocument(options: Document[]): Document {
	if (
		options.every(
			(item) => Object.keys(item).length === 1 && typeof item.type === "string",
		)
	)
		return { type: options.map((item) => item.type) };
	return { anyOf: options };
}

// Materialize each ArkType graph on first use. The JSON Schema projection is
// separate because input coercion, dates and binary bodies have wire metadata.
export class Schema<O, I = O> implements Node {
	private compiled?: Runtime;
	readonly inputOptional: boolean;
	readonly outputOptional: boolean;
	readonly fallback?: () => unknown;
	constructor(
		private readonly build: () => Runtime,
		readonly render: (context: Context) => Document,
		flags: Flags = {},
	) {
		this.inputOptional = flags.inputOptional ?? false;
		this.outputOptional = flags.outputOptional ?? false;
		this.fallback = flags.fallback;
	}
	get validator(): Runtime {
		return (this.compiled ??= this.build());
	}
	readonly "~standard": import("@orpc/contract").Schema<I, O>["~standard"] & {
		jsonSchema: { input: () => Document; output: () => Document };
	} = {
		version: 1 as const,
		vendor: "arktype",

		validate: (value: unknown) => {
			const parsed = this.safeParse(value);
			return parsed.success
				? { value: parsed.data }
				: { issues: parsed.error.issues };
		},
		jsonSchema: {
			input: () => jsonSchema(this, "input"),
			output: () => jsonSchema(this, "output"),
		},
	};
	safeParse(value: unknown): Parsing<O> {
		const result: unknown = this.validator(value);
		if (result instanceof ArkErrors) {
			return {
				success: false,
				error: new ValidationError(
					result.issues.map((issue) => ({
						message: issue.message,
						path: [...issue.path],
					})),
				),
			};
		}
		// The dynamic ArkType parser erases its output type at the library boundary.
		return { success: true, data: result as O };
	}
	parse(value: unknown): O {
		const parsed = this.safeParse(value);
		if (!parsed.success) throw parsed.error;
		return parsed.data;
	}
	optional() {
		return new Optional(this);
	}
	nullable(): Schema<O | null, I | null> {
		return new Schema(
			() => branch(this, null),
			(ctx) => unionDocument([this.render(ctx), { type: "null" }]),
			this,
		);
	}
	nullish() {
		return this.nullable().optional();
	}
	default(value: Exclude<O, undefined>) {
		const fallback = () =>
			value !== null && typeof value === "object"
				? structuredClone(value)
				: value;
		// Multipart booleans can arrive as text. Their union is documented without
		// a default because the transform has no single encoded representation.
		return Object.assign(
			new Schema<Exclude<O, undefined>, I | undefined>(
				() =>
					arkType.unknown.pipe((data, ctx) =>
						data === undefined ? fallback() : apply(this, data, ctx),
					),
				(ctx) => {
					const doc = this.render(ctx);
					return "anyOf" in doc && typeof value === "boolean"
						? doc
						: { default: value, ...doc };
				},
				{ inputOptional: true, fallback },
			),
			{ unwrap: () => this, hasDefault: true as const },
		);
	}
	prefault(value: I) {
		const fallback = () =>
			value !== null && typeof value === "object"
				? structuredClone(value)
				: value;
		return Object.assign(
			new Schema<O, I | undefined>(
				() =>
					arkType.unknown.pipe((data, ctx) =>
						apply(this, data === undefined ? fallback() : data, ctx),
					),
				(ctx) => ({
					...(ctx.io === "input" ? { default: value } : {}),
					...this.render(ctx),
				}),
				{ inputOptional: true, fallback },
			),
			{ hasDefault: true as const },
		);
	}
	catch(value: O) {
		return new Schema<O, I>(
			() =>
				arkType.unknown.pipe((data) => {
					const result: unknown = this.validator(data);
					return result instanceof ArkErrors ? structuredClone(value) : result;
				}),
			(ctx) => ({ default: value, ...this.render(ctx) }),
			{
				inputOptional: this.inputOptional,
				outputOptional: this.outputOptional,
				fallback: () => structuredClone(value),
			},
		);
	}
	and<S extends Node>(other: S) {
		return new Schema<O & Output<S>, I & Input<S>>(
			() =>
				arkType.unknown.pipe((value, ctx) =>
					Object.assign({}, apply(this, value, ctx), apply(other, value, ctx)),
				),
			(ctx) => ({ allOf: [this.render(ctx), other.render(ctx)] }),
		);
	}
	array() {
		return new List(this);
	}
	or<T extends Node>(other: T): Schema<O | Output<T>, I | Input<T>> {
		return union([this, other]);
	}
	transform<T>(fn: (value: O) => T) {
		return new Schema<T, I>(
			() => this.validator.pipe(fn),
			(ctx) => (ctx.io === "input" ? this.render(ctx) : {}),
			this,
		);
	}
	pipe<T extends Node>(other: T) {
		return new Schema<Output<T>, I>(
			() => this.validator.to(other.validator),
			(ctx) => (ctx.io === "input" ? this.render(ctx) : other.render(ctx)),
			this,
		);
	}
	superRefine(check: Refinement<O>): Schema<O, I> {
		return new Schema(
			() =>
				this.validator.pipe((data: O, ctx) => {
					check(data, {
						addIssue: (issue) => {
							ctx.error({
								message: issue.message,
								relativePath: issue.path ?? [],
							});
						},
					});
					return data;
				}),
			this.render,
			this,
		);
	}
	refine(check: (value: O) => unknown, message?: Message): Schema<O, I> {
		return this.superRefine((value, ctx) => {
			if (!check(value))
				ctx.addIssue({
					code: "custom",
					message: messageOf(message) ?? "Invalid input",
					path: typeof message === "object" ? message.path : [],
				});
		});
	}
	meta(info: Document) {
		return new Schema<O, I>(
			() => this.validator,
			(ctx) => ({ ...this.render(ctx), ...info }),
			this,
		);
	}
	describe(description: string) {
		return Object.assign(
			new Schema<O, I>(
				() => this.validator,
				(ctx) => ({ description, ...this.render(ctx) }),
				this,
			),
			{
				optionalField: this.outputOptional as this extends {
					optionalField: true;
				}
					? true
					: false,
			},
		);
	}
	protected rule(
		test: (value: O) => boolean,
		info: Document,
		message?: Message,
	): Schema<O, I> {
		return new Schema(
			() =>
				this.validator.narrow(
					(value: O, ctx) =>
						test(value) ||
						ctx.reject({
							message: messageOf(message) ?? constraintMessage(info),
						}),
				),
			(ctx) => {
				const doc = { ...this.render(ctx), ...info };
				const {
					minItems,
					maxItems,
					pattern,
					format,
					contentEncoding,
					...rest
				} = doc;
				return {
					...(minItems === undefined ? {} : { minItems }),
					...(maxItems === undefined ? {} : { maxItems }),
					...rest,
					...(format === undefined ? {} : { format }),
					...(contentEncoding === undefined ? {} : { contentEncoding }),
					...(pattern === undefined ? {} : { pattern }),
				};
			},
			this,
		);
	}
	min(n: number, msg?: Message) {
		return this.bound(n, "min", msg);
	}
	max(n: number, msg?: Message) {
		return this.bound(n, "max", msg);
	}
	length(n: number, msg?: Message): Schema<O, I> {
		return this.min(n, msg).max(n, msg);
	}
	private bound(n: number, kind: "min" | "max", msg?: Message): Schema<O, I> {
		const doc = this.render({ io: "input", definitions: {}, refs: new Map() });
		const suffix =
			doc.type === "array"
				? "Items"
				: doc.type === "string"
					? "Length"
					: "imum";
		return this.rule(
			(value) => {
				const size =
					typeof value === "string" || Array.isArray(value)
						? value.length
						: Number(value);
				return kind === "min" ? size >= n : size <= n;
			},
			{ [kind + suffix]: n },
			msg,
		);
	}
	int(msg?: Message) {
		return this.rule(
			Number.isSafeInteger,
			{
				type: "integer",
				minimum: Number.MIN_SAFE_INTEGER,
				maximum: Number.MAX_SAFE_INTEGER,
			},
			msg,
		);
	}
	positive(msg?: Message) {
		const schema = this.rule(
			(value) => Number(value) > 0,
			{ exclusiveMinimum: 0 },
			msg,
		);
		return new Schema<O, I>(
			() => schema.validator,
			(ctx) => {
				const { minimum: _, maximum, ...rest } = schema.render(ctx);
				return maximum === undefined ? rest : { ...rest, maximum };
			},
			schema,
		);
	}
	nonnegative(msg?: Message) {
		return this.min(0, msg);
	}
	trim() {
		return new Schema<string, I>(
			() => this.validator.pipe((value: string) => value.trim()),
			this.render,
			this,
		);
	}
	regex(pattern: RegExp, msg?: Message) {
		return this.rule(
			(value) => pattern.test(String(value)),
			{ pattern: pattern.source },
			msg,
		);
	}
}

let locale: "en" | "ja" = "en";
export function setLocale(value: "en" | "ja") {
	locale = value;
}
export function getLocale() {
	return locale;
}
function constraintMessage(info: Document) {
	const [key, value] = Object.entries(info)[0];
	const bound = String(value);
	const labels: Record<string, [string, string]> = {
		minimum: [
			bound + "以上の数値を入力してください",
			"Enter a number of at least " + bound,
		],
		maximum: [
			bound + "以下の数値を入力してください",
			"Enter a number no greater than " + bound,
		],
		exclusiveMinimum: [
			bound + "より大きい数値を入力してください",
			"Enter a number greater than " + bound,
		],
		minLength: [
			bound + "文字以上で入力してください",
			"Enter at least " + bound + " characters",
		],
		maxLength: [
			bound + "文字以内で入力してください",
			"Enter at most " + bound + " characters",
		],
		minItems: [
			bound + "件以上を選択してください",
			"Select at least " + bound + " items",
		],
		maxItems: [
			bound + "件以内で選択してください",
			"Select at most " + bound + " items",
		],
		type: ["整数を入力してください", "Enter an integer"],
	};
	return (
		labels[key]?.[locale === "ja" ? 0 : 1] ??
		(locale === "ja" ? "入力形式を確認してください" : "Invalid format")
	);
}

type ErrorContext = Traversal;
export function apply(node: Node, value: unknown, ctx: ErrorContext) {
	const parsed: unknown = node.validator(value);
	if (!(parsed instanceof ArkErrors)) return parsed;
	for (const issue of parsed.issues)
		ctx.error({ message: issue.message, relativePath: issue.path });
	return ctx.errors;
}
function branch(node: Node, empty: null | undefined): Runtime {
	return arkType.unknown.pipe((value, ctx) =>
		value === empty ? value : apply(node, value, ctx),
	);
}
export class Optional<S extends Node> extends Schema<
	Output<S> | undefined,
	Input<S> | undefined
> {
	readonly optionalField = true;
	constructor(private readonly inner: S) {
		super(
			() => (inner.fallback ? inner.validator : branch(inner, undefined)),
			inner.render,
			{ inputOptional: true, outputOptional: true, fallback: inner.fallback },
		);
	}
	unwrap() {
		return this.inner;
	}
}
export class List<S extends Node> extends Schema<Output<S>[], Input<S>[]> {
	constructor(readonly element: S) {
		super(
			() => element.validator.array(),
			(ctx) => ({ type: "array", items: element.render(ctx) }),
		);
	}
}
export function array<S extends Node>(element: S) {
	return new List(element);
}
export function union<const S extends readonly Node[]>(
	items: S,
	discriminator?: string,
): Schema<Output<S[number]>, Input<S[number]>> {
	return new Schema(
		() =>
			arkType.unknown.pipe((value, ctx) => {
				const failures: ArkErrors[] = [];
				for (const item of items) {
					const result: unknown = item.validator(value);
					if (!(result instanceof ArkErrors)) return result;
					failures.push(result);
					if (
						discriminator &&
						!result.issues.some((issue) => issue.path[0] === discriminator)
					) {
						failures.splice(0, failures.length - 1);
						break;
					}
				}
				for (const failure of discriminator ? failures.slice(0, 1) : failures)
					for (const issue of failure.issues)
						ctx.error({ message: issue.message, relativePath: issue.path });
				return ctx.errors;
			}),
		(ctx) => {
			const variants = items.map((item) => item.render(ctx));
			return discriminator ? { oneOf: variants } : unionDocument(variants);
		},
	);
}
export function discriminatedUnion<const S extends readonly Node[]>(
	key: string,
	items: S,
) {
	return union(items, key);
}
