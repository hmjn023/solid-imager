export type Document = Record<string, unknown>;
export interface Context {
	io: "input" | "output";
	definitions: Record<string, Document>;
	refs: Map<Node, string>;
}
export type Issue = { message: string; path: PropertyKey[] };
export const INVALID = Symbol("invalid");
export type Runner = (
	value: unknown,
	issues: Issue[],
	path: PropertyKey[],
) => unknown;

export interface Node {
	readonly runner: Runner;
	readonly inputOptional: boolean;
	readonly outputOptional: boolean;
	readonly fallback?: () => unknown;
	readonly literalValues?: readonly unknown[];
	readonly discriminator?: (key: string) => readonly unknown[] | undefined;
	readonly preservesArrayLength?: boolean;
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
	| (() => string)
	| { error?: string; message?: string; path?: PropertyKey[] };
export function messageOf(message?: Message) {
	if (typeof message === "string") return message;
	if (typeof message === "function") return message();
	return message?.error ?? message?.message;
}
export function resolveMessage(
	message: Message | undefined,
	fallback: () => string,
): () => string {
	if (typeof message === "string") return () => message;
	if (typeof message === "function") return message;
	const explicit = message?.error ?? message?.message;
	return explicit !== undefined ? () => explicit : fallback;
}
const issueOriginDepth = new WeakMap<Issue, number>();

function recordIssue(
	issues: Issue[],
	basePath: PropertyKey[],
	message: string,
	extraPath?: PropertyKey[],
): void {
	const entry: Issue = {
		message,
		path: extraPath?.length ? [...basePath, ...extraPath] : basePath.slice(),
	};
	if (extraPath?.length) {
		issueOriginDepth.set(entry, basePath.length);
	}
	issues.push(entry);
}

function hasIssueAtDepth(
	issues: Issue[],
	from: number,
	depth: number,
): boolean {
	for (let i = from; i < issues.length; i++) {
		const issue = issues[i];
		if ((issueOriginDepth.get(issue) ?? issue.path.length) === depth) {
			return true;
		}
	}
	return false;
}
export type Flags = {
	inputOptional?: boolean;
	outputOptional?: boolean;
	fallback?: () => unknown;
	literalValues?: readonly unknown[];
	discriminator?: (key: string) => readonly unknown[] | undefined;
	preservesArrayLength?: boolean;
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

export function pushIssue(
	issues: Issue[],
	path: PropertyKey[],
	message: string,
): typeof INVALID {
	issues.push({ message, path: path.slice() });
	return INVALID;
}

const sharedIssues: Issue[] = [];
const sharedPath: PropertyKey[] = [];
let sharedInUse = false;

function runValidation(
	runner: Runner,
	value: unknown,
): { ok: true; data: unknown } | { ok: false; issues: Issue[] } {
	if (!sharedInUse) {
		sharedInUse = true;
		sharedIssues.length = 0;
		sharedPath.length = 0;
		try {
			const result = runner(value, sharedIssues, sharedPath);
			if (result !== INVALID && sharedIssues.length === 0) {
				return { ok: true, data: result };
			}
			const issues = sharedIssues.slice();
			if (issues.length === 0) {
				issues.push({ message: validationMessage("invalidInput"), path: [] });
			}
			return { ok: false, issues };
		} finally {
			sharedIssues.length = 0;
			sharedPath.length = 0;
			sharedInUse = false;
		}
	}
	const issues: Issue[] = [];
	const path: PropertyKey[] = [];
	const result = runner(value, issues, path);
	if (result !== INVALID && issues.length === 0) {
		return { ok: true, data: result };
	}
	if (issues.length === 0) {
		issues.push({ message: validationMessage("invalidInput"), path: [] });
	}
	return { ok: false, issues };
}

function cloneDefault<T>(value: T): T {
	return value !== null && typeof value === "object"
		? structuredClone(value)
		: value;
}

// Materialize static AOT-friendly validators on first use so Bun AOT compiles
// them directly without runtime code generation. The JSON Schema projection is
// separate because input coercion, dates and binary bodies have wire metadata.
export class Schema<O, I = O> implements Node {
	private compiled?: Runner;
	readonly inputOptional: boolean;
	readonly outputOptional: boolean;
	readonly fallback?: () => unknown;
	readonly literalValues?: readonly unknown[];
	readonly discriminator?: (key: string) => readonly unknown[] | undefined;
	readonly preservesArrayLength: boolean;
	constructor(
		private readonly build: () => Runner,
		readonly render: (context: Context) => Document,
		flags: Flags = {},
	) {
		this.inputOptional = flags.inputOptional ?? false;
		this.outputOptional = flags.outputOptional ?? false;
		this.fallback = flags.fallback;
		this.literalValues = flags.literalValues;
		this.discriminator = flags.discriminator;
		this.preservesArrayLength = flags.preservesArrayLength ?? false;
	}
	get runner(): Runner {
		return (this.compiled ??= this.build());
	}
	readonly "~standard": import("@orpc/contract").Schema<I, O>["~standard"] & {
		jsonSchema: { input: () => Document; output: () => Document };
	} = {
		version: 1 as const,
		vendor: "arktype",

		validate: (value: unknown) => {
			const outcome = runValidation(this.runner, value);
			// The generic runner erases its output type at the validation boundary.
			return outcome.ok
				? { value: outcome.data as O }
				: { issues: outcome.issues };
		},
		jsonSchema: {
			input: () => jsonSchema(this, "input"),
			output: () => jsonSchema(this, "output"),
		},
	};
	safeParse(value: unknown): Parsing<O> {
		const outcome = runValidation(this.runner, value);
		if (!outcome.ok) {
			return {
				success: false,
				error: new ValidationError(outcome.issues),
			};
		}
		// The generic runner erases its output type at the validation boundary.
		return { success: true, data: outcome.data as O };
	}
	parse(value: unknown): O {
		const outcome = runValidation(this.runner, value);
		if (!outcome.ok) throw new ValidationError(outcome.issues);
		// The generic runner erases its output type at the validation boundary.
		return outcome.data as O;
	}
	optional() {
		return new Optional(this);
	}
	nullable(): Schema<O | null, I | null> {
		return new Schema(
			() => {
				const inner = this.runner;
				return (value, issues, path) =>
					value === null ? null : inner(value, issues, path);
			},
			(ctx) => unionDocument([this.render(ctx), { type: "null" }]),
			{
				inputOptional: this.inputOptional,
				outputOptional: this.outputOptional,
				fallback: this.fallback,
			},
		);
	}
	nullish() {
		return this.nullable().optional();
	}
	default(value: Exclude<O, undefined>) {
		const isObject = value !== null && typeof value === "object";
		const fallback = isObject ? () => structuredClone(value) : () => value;
		// Multipart booleans can arrive as text. Their union is documented without
		// a default because the transform has no single encoded representation.
		return Object.assign(
			new Schema<Exclude<O, undefined>, I | undefined>(
				() => {
					const inner = this.runner;
					return (data, issues, path) =>
						data === undefined ? fallback() : inner(data, issues, path);
				},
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
		const isObject = value !== null && typeof value === "object";
		const fallback = isObject ? () => structuredClone(value) : () => value;
		return Object.assign(
			new Schema<O, I | undefined>(
				() => {
					const inner = this.runner;
					return (data, issues, path) =>
						inner(data === undefined ? fallback() : data, issues, path);
				},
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
		const fallback = () => cloneDefault(value);
		return new Schema<O, I>(
			() => {
				const inner = this.runner;
				return (data, _issues, path) => {
					const scratch: Issue[] = [];
					const result = inner(data, scratch, path);
					return result === INVALID || scratch.length > 0 ? fallback() : result;
				};
			},
			(ctx) => ({ default: value, ...this.render(ctx) }),
			{
				inputOptional: this.inputOptional,
				outputOptional: this.outputOptional,
				fallback,
			},
		);
	}
	and<S extends Node>(other: S) {
		return new Schema<O & Output<S>, I & Input<S>>(
			() => {
				const leftRun = this.runner;
				const rightRun = other.runner;
				return (value, issues, path) => {
					const left = leftRun(value, issues, path);
					const right = rightRun(value, issues, path);
					if (left === INVALID || right === INVALID) {
						return INVALID;
					}
					return Object.assign({}, left, right);
				};
			},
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
			() => {
				const inner = this.runner;
				return (value, issues, path) => {
					const before = issues.length;
					const parsed = inner(value, issues, path);
					if (parsed === INVALID || issues.length !== before) return INVALID;
					return fn(parsed as O);
				};
			},
			(ctx) => (ctx.io === "input" ? this.render(ctx) : {}),
			{
				inputOptional: this.inputOptional,
				outputOptional: this.outputOptional,
				fallback: this.fallback,
				literalValues: this.literalValues,
				discriminator: this.discriminator,
			},
		);
	}
	pipe<T extends Node>(other: T) {
		return new Schema<Output<T>, I>(
			() => {
				const first = this.runner;
				const second = other.runner;
				return (value, issues, path) => {
					const before = issues.length;
					const parsed = first(value, issues, path);
					if (parsed === INVALID || issues.length !== before) return INVALID;
					return second(parsed, issues, path);
				};
			},
			(ctx) => (ctx.io === "input" ? this.render(ctx) : other.render(ctx)),
			{
				inputOptional: this.inputOptional,
				outputOptional: this.outputOptional,
				fallback: this.fallback,
				literalValues: this.literalValues,
				discriminator: this.discriminator,
			},
		);
	}
	superRefine(check: Refinement<O>): Schema<O, I> {
		return new Schema(
			() => {
				const inner = this.runner;
				return (value, issues, path) => {
					const before = issues.length;
					const parsed = inner(value, issues, path);
					if (parsed === INVALID) return INVALID;
					// Stop chaining refinements on the same node when its own constraint already failed,
					// while allowing object-level superRefine to run when only child fields had constraint issues.
					if (hasIssueAtDepth(issues, before, path.length)) return parsed;
					check(parsed as O, {
						addIssue: (issue) => {
							recordIssue(issues, path, issue.message, issue.path);
						},
					});
					return parsed;
				};
			},
			this.render,
			this,
		);
	}
	refine(check: (value: O) => unknown, message?: Message): Schema<O, I> {
		const getMsg = resolveMessage(message, () =>
			validationMessage("invalidInput"),
		);
		const extraPath =
			typeof message === "object" && message !== null
				? message.path
				: undefined;
		return new Schema(
			() => {
				const inner = this.runner;
				return (value, issues, path) => {
					const before = issues.length;
					const parsed = inner(value, issues, path);
					if (parsed === INVALID) return INVALID;
					if (hasIssueAtDepth(issues, before, path.length)) return parsed;
					if (!check(parsed as O)) {
						recordIssue(issues, path, getMsg(), extraPath);
					}
					return parsed;
				};
			},
			this.render,
			this,
		);
	}
	meta(info: Document) {
		return new Schema<O, I>(
			() => this.runner,
			(ctx) => ({ ...this.render(ctx), ...info }),
			this,
		);
	}
	describe(description: string) {
		return Object.assign(
			new Schema<O, I>(
				() => this.runner,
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
	private renderWithRuleInfo(ctx: Context, info: Document): Document {
		const doc = { ...this.render(ctx), ...info };
		const { minItems, maxItems, pattern, format, contentEncoding, ...rest } =
			doc;
		return {
			...(minItems === undefined ? {} : { minItems }),
			...(maxItems === undefined ? {} : { maxItems }),
			...rest,
			...(format === undefined ? {} : { format }),
			...(contentEncoding === undefined ? {} : { contentEncoding }),
			...(pattern === undefined ? {} : { pattern }),
		};
	}
	protected rule(
		test: (value: O) => boolean,
		info: Document,
		message?: Message,
	): Schema<O, I> {
		const getMsg = resolveMessage(message, () => constraintMessage(info));
		return new Schema(
			() => {
				const inner = this.runner;
				return (value, issues, path) => {
					const parsed = inner(value, issues, path);
					if (parsed === INVALID) return INVALID;
					if (!test(parsed as O)) {
						issues.push({ message: getMsg(), path: path.slice() });
					}
					return parsed;
				};
			},
			(ctx) => this.renderWithRuleInfo(ctx, info),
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
		if (this.preservesArrayLength && kind === "max") {
			const info: Document = { maxItems: n };
			const getMsg = resolveMessage(msg, () => constraintMessage(info));
			return new Schema(
				() => {
					const inner = this.runner;
					return (value, issues, path) => {
						// Only safe when the schema chain preserves input array length (no preprocess/transform/pipe).
						if (Array.isArray(value) && value.length > n) {
							return pushIssue(issues, path, getMsg());
						}
						return inner(value, issues, path);
					};
				},
				(ctx) => this.renderWithRuleInfo(ctx, info),
				this,
			);
		}
		return this.rule(
			(value) => {
				const size =
					typeof value === "string" || Array.isArray(value)
						? value.length
						: typeof value === "number"
							? value
							: Number.NaN;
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
			(value) => typeof value === "number" && value > 0,
			{ exclusiveMinimum: 0 },
			msg,
		);
		return new Schema<O, I>(
			() => schema.runner,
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
			() => {
				const inner = this.runner;
				return (value, issues, path) => {
					const parsed = inner(value, issues, path);
					if (parsed === INVALID) return INVALID;
					return (parsed as string).trim();
				};
			},
			this.render,
			this,
		);
	}
	regex(pattern: RegExp, msg?: Message) {
		return this.rule(
			(value) => typeof value === "string" && pattern.test(value),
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

const DEFAULT_MESSAGES = {
	string: ["文字列を入力してください", "must be a string"],
	number: ["数値を入力してください", "must be a number"],
	boolean: ["真偽値を指定してください", "must be a boolean"],
	never: ["入力できません", "must be never"],
	nan: ["NaN を指定してください", "must be NaN"],
	date: ["有効な日時を入力してください", "must be a valid Date"],
	file: ["ファイルを指定してください", "must be a File"],
	json: ["有効な JSON 値を入力してください", "must be a JSON value"],
	array: ["配列を指定してください", "must be an array"],
	object: ["オブジェクトを指定してください", "must be an object"],
	required: ["必須項目です", "must be present"],
	extraKey: ["余分な項目は指定できません", "must be removed"],
	invalidKey: ["無効なキーです", "Invalid key"],
	enum: ["有効な選択肢を選んでください", "Invalid enum value"],
	discriminator: [
		"有効な種別を指定してください",
		"Invalid discriminator value",
	],
	invalidInput: ["入力内容を確認してください", "Invalid input"],
	invalidFormat: ["入力形式を確認してください", "Invalid format"],
	uuid: ["有効な UUID を入力してください", "Invalid UUID"],
	email: ["有効なメールアドレスを入力してください", "Invalid email"],
	url: ["有効な URL を入力してください", "Invalid URL"],
	dateFormat: ["有効な日付を入力してください", "Invalid date"],
	datetimeFormat: ["有効な日時を入力してください", "Invalid date-time"],
} as const;

export type ValidationMessageKey = keyof typeof DEFAULT_MESSAGES;

export function validationMessage(key: ValidationMessageKey): string {
	return DEFAULT_MESSAGES[key][locale === "ja" ? 0 : 1];
}

export function literalMessage(value: unknown): string {
	const text = String(value);
	return locale === "ja" ? `${text} を指定してください` : `must be ${text}`;
}

export function instanceMessage(name: string): string {
	return locale === "ja"
		? `${name} のインスタンスを指定してください`
		: `must be an instance of ${name}`;
}

export function tupleLengthMessage(length: number): string {
	return locale === "ja"
		? `${length} 件の要素を指定してください`
		: `must have length ${length}`;
}

export function formatMessage(format: string): string {
	if (format === "email") return validationMessage("email");
	if (format === "uuid") return validationMessage("uuid");
	if (format === "date") return validationMessage("dateFormat");
	if (format === "date-time") return validationMessage("datetimeFormat");
	return locale === "ja" ? "入力形式を確認してください" : "Invalid " + format;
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

export class Optional<S extends Node> extends Schema<
	Output<S> | undefined,
	Input<S> | undefined
> {
	readonly optionalField = true;
	constructor(private readonly inner: S) {
		super(
			() => {
				const innerRun = inner.runner;
				if (inner.fallback) return innerRun;
				return (value, issues, path) =>
					value === undefined ? undefined : innerRun(value, issues, path);
			},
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
			() => {
				const elemRun = element.runner;
				return (value, issues, path) => {
					if (!Array.isArray(value)) {
						return pushIssue(issues, path, validationMessage("array"));
					}
					const len = value.length;
					const out: unknown[] = [];
					let failed = false;
					for (let i = 0; i < len; i++) {
						path.push(i);
						const item = elemRun(value[i], issues, path);
						path.pop();
						if (item === INVALID) failed = true;
						else out.push(item);
					}
					return failed ? INVALID : out;
				};
			},
			(ctx) => ({ type: "array", items: element.render(ctx) }),
			{ preservesArrayLength: true },
		);
	}
}
export function array<S extends Node>(element: S) {
	return new List(element);
}

function collectUnionLiterals(items: readonly Node[]): unknown[] | undefined {
	const values: unknown[] = [];
	for (const item of items) {
		if (!item.literalValues) return undefined;
		for (const v of item.literalValues) values.push(v);
	}
	return values;
}

function buildDiscriminatorMap(
	key: string,
	items: readonly Node[],
): Map<unknown, Node> | undefined {
	const map = new Map<unknown, Node>();
	for (const item of items) {
		const values = item.discriminator?.(key);
		if (!values || values.length === 0) return undefined;
		for (const val of values) {
			if (map.has(val)) return undefined;
			map.set(val, item);
		}
	}
	return map;
}

export function union<const S extends readonly Node[]>(
	items: S,
	discriminator?: string,
): Schema<Output<S[number]>, Input<S[number]>> {
	const literalValues = discriminator ? undefined : collectUnionLiterals(items);
	return new Schema(
		() => {
			if (discriminator) {
				const branchMap = buildDiscriminatorMap(discriminator, items);
				if (branchMap) {
					const runners = new Map<unknown, Runner>();
					return (value, issues, path) => {
						if (
							typeof value !== "object" ||
							value === null ||
							Array.isArray(value)
						) {
							return pushIssue(issues, path, validationMessage("object"));
						}
						const tag = (value as Record<string, unknown>)[discriminator];
						let run = runners.get(tag);
						if (!run) {
							const branch = branchMap.get(tag);
							if (!branch) {
								path.push(discriminator);
								pushIssue(issues, path, validationMessage("discriminator"));
								path.pop();
								return INVALID;
							}
							run = branch.runner;
							runners.set(tag, run);
						}
						return run(value, issues, path);
					};
				}
			}
			const branchRunners = items.map((item) => item.runner);
			return (value, issues, path) => {
				const failures: Issue[][] = [];
				for (const run of branchRunners) {
					const branchIssues: Issue[] = [];
					const result = run(value, branchIssues, path);
					if (result !== INVALID && branchIssues.length === 0) return result;
					failures.push(branchIssues);
					if (
						discriminator &&
						!branchIssues.some(
							(issue) => issue.path[path.length] === discriminator,
						)
					) {
						failures.splice(0, failures.length - 1);
						break;
					}
				}
				const reported = discriminator ? failures.slice(0, 1) : failures;
				for (const list of reported) {
					for (const issue of list) issues.push(issue);
				}
				return INVALID;
			};
		},
		(ctx) => {
			const variants = items.map((item) => item.render(ctx));
			return discriminator ? { oneOf: variants } : unionDocument(variants);
		},
		{ literalValues },
	);
}
export function discriminatedUnion<const S extends readonly Node[]>(
	key: string,
	items: S,
) {
	return union(items, key);
}
