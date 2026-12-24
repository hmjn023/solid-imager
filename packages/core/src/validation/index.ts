import {
	Schema,
	formatMessage,
	instanceMessage,
	literalMessage,
	pushIssue,
	resolveMessage,
	validationMessage,
	type Output,
	type Node,
	type Message,
	type Runner,
} from "./schema";
import { toDate } from "./date";
import * as formats from "./formats";
export * from "./schema";
export * from "./objects";

const runString: Runner = (value, issues, path) =>
	typeof value === "string"
		? value
		: pushIssue(issues, path, validationMessage("string"));

const runNumber: Runner = (value, issues, path) =>
	typeof value === "number" && Number.isFinite(value)
		? value
		: pushIssue(issues, path, validationMessage("number"));

const runBoolean: Runner = (value, issues, path) =>
	typeof value === "boolean"
		? value
		: pushIssue(issues, path, validationMessage("boolean"));

const runUnknown: Runner = (value) => value;

const runNever: Runner = (_value, issues, path) =>
	pushIssue(issues, path, validationMessage("never"));

const runNan: Runner = (value, issues, path) =>
	typeof value === "number" && Number.isNaN(value)
		? value
		: pushIssue(issues, path, validationMessage("nan"));

const runDate: Runner = (value, issues, path) =>
	value instanceof Date && !Number.isNaN(value.getTime())
		? value
		: pushIssue(issues, path, validationMessage("date"));

const runFile: Runner = (value, issues, path) =>
	value instanceof File
		? value
		: pushIssue(issues, path, validationMessage("file"));

function isPlainObject(value: object): boolean {
	const proto: unknown = Object.getPrototypeOf(value);
	return proto === null || proto === Object.prototype;
}

function isJsonValue(value: unknown): boolean {
	if (value === null) return true;
	const t = typeof value;
	if (t === "string" || t === "boolean") return true;
	if (t === "number") return Number.isFinite(value);
	if (t !== "object") return false;
	if (Array.isArray(value)) {
		for (let i = 0; i < value.length; i++) {
			if (!isJsonValue(value[i])) return false;
		}
		return true;
	}
	if (!isPlainObject(value as object)) return false;
	const obj = value as Record<string, unknown>;
	const keys = Object.keys(obj);
	for (let i = 0; i < keys.length; i++) {
		if (!isJsonValue(obj[keys[i]])) return false;
	}
	return true;
}

const runJson: Runner = (value, issues, path) =>
	isJsonValue(value)
		? value
		: pushIssue(issues, path, validationMessage("json"));

function coerceNumber(value: unknown): number {
	if (typeof value === "number") return value;
	if (
		typeof value === "string" ||
		typeof value === "boolean" ||
		value === null ||
		typeof value === "bigint"
	) {
		return Number(value);
	}
	try {
		return Number(value);
	} catch {
		return Number.NaN;
	}
}

export const string = () =>
	new Schema<string>(
		() => runString,
		() => ({ type: "string" }),
	);
export const number = () =>
	new Schema<number>(
		() => runNumber,
		() => ({ type: "number" }),
	);
export const int = () => number().int();
export const boolean = () =>
	new Schema<boolean>(
		() => runBoolean,
		() => ({ type: "boolean" }),
	);
export const unknown = () =>
	new Schema<unknown>(
		() => runUnknown,
		() => ({}),
	);
export const never = () =>
	new Schema<never>(
		() => runNever,
		() => ({ not: {} }),
	);
export const nan = () =>
	new Schema<number>(
		() => runNan,
		() => ({}),
	);
export const date = () =>
	new Schema<Date>(
		() => runDate,
		() => ({ type: "string", format: "date-time", "x-native-type": "date" }),
	);
export const file = () =>
	new Schema<File>(
		() => runFile,
		() => ({ type: "string", format: "binary", contentEncoding: "binary" }),
	);
export function literal<const T extends string | number | boolean | null>(
	value: T,
) {
	return new Schema<T>(
		() => (input, issues, path) =>
			input === value ? input : pushIssue(issues, path, literalMessage(value)),
		() =>
			value === null ? { type: "null" } : { type: typeof value, const: value },
		{ literalValues: [value] },
	);
}
const nullType = () => literal(null);
function instance<T>(ctor: abstract new (...args: never[]) => T) {
	return new Schema<T>(
		() => (input, issues, path) =>
			input instanceof ctor
				? input
				: pushIssue(issues, path, instanceMessage(ctor.name)),
		() => ({}),
	);
}
function enumeration<const T extends readonly string[]>(values: T) {
	return Object.assign(
		new Schema<T[number]>(
			() => {
				if (values.length <= 4) {
					const a = values[0];
					const b = values[1];
					const c = values[2];
					const d = values[3];
					const len = values.length;
					return (input, issues, path) => {
						if (
							typeof input === "string" &&
							(input === a ||
								(len > 1 && input === b) ||
								(len > 2 && input === c) ||
								(len > 3 && input === d))
						) {
							return input;
						}
						return pushIssue(issues, path, validationMessage("enum"));
					};
				}
				const set = new Set<string>(values);
				return (input, issues, path) =>
					typeof input === "string" && set.has(input)
						? input
						: pushIssue(issues, path, validationMessage("enum"));
			},
			() => ({ type: "string", enum: values }),
			{ literalValues: values },
		),
		{ options: [...values] },
	);
}
export { nullType as null, instance as instanceof, enumeration as enum };

function formatted(format: string, pattern: RegExp, msg?: Message) {
	const getMsg = resolveMessage(msg, () => formatMessage(format));
	return new Schema<string>(
		() => (input, issues, path) => {
			if (typeof input !== "string") {
				return pushIssue(issues, path, validationMessage("string"));
			}
			if (!pattern.test(input)) {
				issues.push({
					message: getMsg(),
					path: path.slice(),
				});
			}
			return input;
		},
		() => ({ type: "string", format, pattern: pattern.source }),
	);
}
export const email = (msg?: Message) =>
	formatted("email", formats.emailPattern, msg);
export const uuid = (msg?: Message) =>
	formatted("uuid", formats.uuidPattern, msg);
export const base64 = () =>
	new Schema<string>(
		() => (input, issues, path) => {
			if (typeof input !== "string") {
				return pushIssue(issues, path, validationMessage("string"));
			}
			if (!formats.base64Pattern.test(input)) {
				issues.push({
					message: validationMessage("invalidFormat"),
					path: path.slice(),
				});
			}
			return input;
		},
		() => ({
			type: "string",
			format: "base64",
			contentEncoding: "base64",
			pattern: formats.base64Pattern.source,
		}),
	);
export function url(msg?: Message | { protocol: RegExp }) {
	const protocol =
		typeof msg === "object" && msg !== null && "protocol" in msg
			? msg.protocol
			: undefined;
	const message =
		typeof msg === "object" && msg !== null && "protocol" in msg
			? undefined
			: msg;
	return string()
		.trim()
		.refine(
			(value) => {
				const parsed = URL.parse(value);
				return (
					parsed !== null &&
					(!protocol || protocol.test(parsed.protocol.slice(0, -1)))
				);
			},
			message ?? (() => validationMessage("url")),
		)
		.meta({ format: "uri" });
}
export const iso = {
	date: () => formatted("date", formats.datePattern),
	datetime: (options?: { local?: boolean; offset?: boolean }) =>
		formatted(
			"date-time",
			options?.offset
				? formats.offsetPattern
				: options?.local
					? formats.localPattern
					: formats.datetimePattern,
		),
};
export function preprocess<S extends Node>(
	fn: (value: unknown) => unknown,
	next: S,
) {
	return new Schema<Output<S>, unknown>(
		() => {
			const nextRun = next.runner;
			return (value, issues, path) => {
				let processed: unknown;
				try {
					processed = fn(value);
				} catch {
					return pushIssue(issues, path, validationMessage("invalidInput"));
				}
				return nextRun(processed, issues, path);
			};
		},
		next.render,
		{
			inputOptional: next.inputOptional,
			outputOptional: next.outputOptional,
			fallback: next.fallback,
			literalValues: next.literalValues,
			discriminator: next.discriminator,
		},
	);
}
export const coerce = {
	number: () =>
		new Schema<number, unknown>(
			() => (value, issues, path) => {
				const num = coerceNumber(value);
				return Number.isFinite(num)
					? num
					: pushIssue(issues, path, validationMessage("number"));
			},
			() => ({ type: "number" }),
		),
	date: () =>
		new Schema<Date, unknown>(
			() => (value, issues, path) => {
				const d = toDate(value);
				return !Number.isNaN(d.getTime())
					? d
					: pushIssue(issues, path, validationMessage("date"));
			},
			() => ({
				type: "string",
				format: "date-time",
				"x-native-type": "date",
			}),
		),
};
export type JsonValue =
	| string
	| number
	| boolean
	| null
	| JsonValue[]
	| { [key: string]: JsonValue };
export function json() {
	return new Schema<JsonValue>(
		() => runJson,
		() => ({}),
	);
}
