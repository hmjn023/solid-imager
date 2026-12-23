import { type as arkType } from "arktype";
import {
	Schema,
	messageOf,
	type Output,
	type Node,
	type Message,
} from "./schema";
import * as formats from "./formats";
export * from "./schema";
export * from "./objects";

export const string = () =>
	new Schema<string>(
		() => arkType.string,
		() => ({ type: "string" }),
	);
export const number = () =>
	new Schema<number>(
		() => arkType.number,
		() => ({ type: "number" }),
	);
export const int = () => number().int();
export const boolean = () =>
	new Schema<boolean>(
		() => arkType.boolean,
		() => ({ type: "boolean" }),
	);
export const unknown = () =>
	new Schema<unknown>(
		() => arkType.unknown,
		() => ({}),
	);
export const never = () =>
	new Schema<never>(
		() => arkType.never,
		() => ({ not: {} }),
	);
export const nan = () =>
	new Schema<number>(
		() => arkType.unit(NaN),
		() => ({}),
	);
export const date = () =>
	new Schema<Date>(
		() => arkType.raw("Date"),
		() => ({ type: "string", format: "date-time", "x-native-type": "date" }),
	);
export const file = () =>
	new Schema<File>(
		() => arkType.raw(["instanceof", File]),
		() => ({ type: "string", format: "binary", contentEncoding: "binary" }),
	);
export function literal<const T extends string | number | boolean | null>(
	value: T,
) {
	return new Schema<T>(
		() => arkType.unit(value),
		() =>
			value === null ? { type: "null" } : { type: typeof value, const: value },
	);
}
const nullType = () => literal(null);
function instance<T>(ctor: abstract new (...args: never[]) => T) {
	return new Schema<T>(
		() => arkType.raw(["instanceof", ctor]),
		() => ({}),
	);
}
function enumeration<const T extends readonly string[]>(values: T) {
	return Object.assign(
		new Schema<T[number]>(
			() => arkType.raw(["===", ...values]),
			() => ({ type: "string", enum: values }),
		),
		{ options: [...values] },
	);
}
export { nullType as null, instance as instanceof, enumeration as enum };
function formatted(format: string, pattern: RegExp, msg?: Message) {
	return string()
		.meta({ format })
		.regex(pattern, msg ?? "Invalid " + format);
}
export const email = (msg?: Message) =>
	formatted("email", formats.emailPattern, msg);
export const uuid = (msg?: Message) =>
	formatted("uuid", formats.uuidPattern, msg ?? "Invalid UUID");
export const base64 = () =>
	string()
		.meta({ format: "base64", contentEncoding: "base64" })
		.regex(formats.base64Pattern);
export function url(msg?: Message | { protocol: RegExp }) {
	const protocol =
		typeof msg === "object" && "protocol" in msg ? msg.protocol : undefined;
	const error =
		messageOf(typeof msg === "object" && "protocol" in msg ? undefined : msg) ??
		"Invalid URL";
	return string()
		.trim()
		.refine((value) => {
			const parsed = URL.parse(value);
			return (
				parsed !== null &&
				(!protocol || protocol.test(parsed.protocol.slice(0, -1)))
			);
		}, error)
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
		() => arkType.unknown.pipe(fn).to(next.validator),
		next.render,
		next,
	);
}
export const coerce = {
	number: () => preprocess(Number, number()),
	date: () =>
		preprocess(
			(value) =>
				new Date(
					value instanceof Date || typeof value === "string"
						? value
						: Number(value),
				),
			date(),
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
		() => arkType.raw("object.json | string | number | boolean | null"),
		() => ({}),
	);
}
