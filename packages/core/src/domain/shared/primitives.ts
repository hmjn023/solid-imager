import "../../ark.config";
import { type } from "arktype";

const datePattern =
	/^(?:(?:\d\d[2468][048]|\d\d[13579][26]|\d\d0[48]|[02468][048]00|[13579][26]00)-02-29|\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\d|30)|(?:02)-(?:0[1-9]|1\d|2[0-8])))$/;

const datetimePattern =
	/^(?:(?:\d\d[2468][048]|\d\d[13579][26]|\d\d0[48]|[02468][048]00|[13579][26]00)-02-29|\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\d|30)|(?:02)-(?:0[1-9]|1\d|2[0-8])))T(?:(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z))$/;

const offsetDatetimePattern =
	/^(?:(?:\d\d[2468][048]|\d\d[13579][26]|\d\d0[48]|[02468][048]00|[13579][26]00)-02-29|\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\d|30)|(?:02)-(?:0[1-9]|1\d|2[0-8])))T(?:(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|([+-](?:[01]\d|2[0-3]):[0-5]\d)))$/;

const localDatetimePattern =
	/^(?:(?:\d\d[2468][048]|\d\d[13579][26]|\d\d0[48]|[02468][048]00|[13579][26]00)-02-29|\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\d|30)|(?:02)-(?:0[1-9]|1\d|2[0-8])))T(?:(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z)|(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?)$/;

/**
 * Coerce a Date, non-empty date string, or finite epoch-ms timestamp to a Date.
 * Rejects booleans, null, undefined, arrays, and objects without throwing.
 * Always returns a fresh invalid Date on rejection so callers cannot mutate shared state.
 */
export function toDate(value: unknown): Date {
	if (value instanceof Date) return value;
	if (typeof value === "string") {
		return value.trim() === "" ? new Date(Number.NaN) : new Date(value);
	}
	if (typeof value === "number") {
		return Number.isFinite(value) ? new Date(value) : new Date(Number.NaN);
	}
	return new Date(Number.NaN);
}

export function toDateOrNull(value: unknown): Date | null {
	return value === null ? null : toDate(value);
}

/**
 * Coerce a primitive to a finite number without throwing on adversarial objects
 * such as `{ toString: 1 }`, `Object.create(null)`, or symbols.
 */
export function safeToNumber(value: unknown): number | undefined {
	if (typeof value === "number") {
		return Number.isFinite(value) ? value : undefined;
	}
	if (typeof value === "string") {
		const trimmed = value.trim();
		if (trimmed === "") return undefined;
		const parsed = Number(trimmed);
		return Number.isFinite(parsed) ? parsed : undefined;
	}
	if (typeof value === "boolean") {
		return value ? 1 : 0;
	}
	return undefined;
}

export function safeToBoolean(value: unknown): boolean | undefined {
	if (typeof value === "boolean") return value;
	if (value === "true" || value === "1" || value === 1) return true;
	if (value === "false" || value === "0" || value === 0) return false;
	return undefined;
}

export function toFormDataBoolean(value: unknown): boolean {
	if (typeof value === "boolean") return value;
	if (typeof value === "string") return value.toLowerCase() === "true";
	return false;
}

export function isPlainObject(value: object): boolean {
	return !Array.isArray(value);
}

export function hasNoOwnProto(value: object): boolean {
	return !Object.hasOwn(value, "__proto__");
}

export function isSafeRecord(value: object): boolean {
	return !Array.isArray(value) && !Object.hasOwn(value, "__proto__");
}

const dateJsonMeta = {
	jsonSchema: {
		type: "string",
		format: "date-time",
		"x-native-type": "date",
	},
} as const;

const nullableDateJsonMeta = {
	jsonSchema: {
		anyOf: [
			{
				type: "string",
				format: "date-time",
				"x-native-type": "date",
			},
			{ type: "null" },
		],
	},
} as const;

export const uuidSchema = type("string.uuid");

export const strictDateSchema = type("Date").configure(dateJsonMeta);

export const nullableStrictDateSchema =
	type("Date | null").configure(nullableDateJsonMeta);

const parsedDateSchema = type("string | number")
	.pipe(toDate)
	.to(strictDateSchema);

export const coercedDateSchema = strictDateSchema
	.or(parsedDateSchema)
	.configure(dateJsonMeta);

export const nullableCoercedDateSchema = coercedDateSchema
	.or("null")
	.configure(nullableDateJsonMeta);

export const coercedNumberSchema = type("unknown")
	.pipe(safeToNumber)
	.to("number")
	.configure({ jsonSchema: { type: "number" } });

export const coercedIntSchema = type("unknown")
	.pipe(safeToNumber)
	.to("number.integer & number.safe")
	.configure({ jsonSchema: { type: "integer" } });

const nonNegIntSchema = type("0 <= number.integer <= 9007199254740991");

export const coercedNonNegIntSchema = nonNegIntSchema
	.or(type("string | boolean").pipe(safeToNumber).to(nonNegIntSchema))
	.configure({
		jsonSchema: {
			type: "integer",
			minimum: 0,
			maximum: Number.MAX_SAFE_INTEGER,
		},
	});

const positiveIntSchema = type("1 <= number.integer <= 9007199254740991");

export const coercedPositiveIntSchema = positiveIntSchema
	.or(type("string | boolean").pipe(safeToNumber).to(positiveIntSchema))
	.configure({
		jsonSchema: {
			type: "integer",
			minimum: 1,
			maximum: Number.MAX_SAFE_INTEGER,
		},
	});

export const coercedBooleanSchema = type("unknown")
	.pipe(safeToBoolean)
	.to("boolean")
	.configure({ jsonSchema: { type: "boolean" } });

export const formDataBooleanSchema = type("unknown")
	.pipe(toFormDataBoolean)
	.to("boolean")
	.configure({ jsonSchema: { type: "boolean" } });

export const fileSchema = type.instanceOf(File).configure({
	jsonSchema: {
		type: "string",
		format: "binary",
		contentEncoding: "binary",
		contentMediaType: "*/*",
	},
});

export const isoDateSchema = type(datePattern).configure({
	jsonSchema: { type: "string", format: "date" },
});

export const isoDatetimeSchema = type(datetimePattern).configure({
	jsonSchema: { type: "string", format: "date-time" },
});

export const isoDatetimeOffsetSchema = type(offsetDatetimePattern).configure({
	jsonSchema: { type: "string", format: "date-time" },
});

export const isoLocalDatetimeSchema = type(localDatetimePattern).configure({
	jsonSchema: { type: "string", format: "date-time" },
});

export const urlSchema = type("string.url");

export const httpUrlSchema = type("string.url.http");

export type JsonValue =
	| string
	| number
	| boolean
	| null
	| JsonValue[]
	| { [key: string]: JsonValue };

export function isJsonValue(value: unknown): value is JsonValue {
	if (value === null) return true;
	const kind = typeof value;
	if (kind === "string" || kind === "boolean") return true;
	if (kind === "number") return Number.isFinite(value);
	if (kind !== "object") return false;
	if (Array.isArray(value)) {
		for (let i = 0; i < value.length; i++) {
			if (!isJsonValue(value[i])) return false;
		}
		return true;
	}
	const proto: unknown = Object.getPrototypeOf(value);
	if (proto !== Object.prototype && proto !== null) return false;
	for (const entry of Object.values(value as Record<string, unknown>)) {
		if (!isJsonValue(entry)) return false;
	}
	return true;
}

export const jsonValueSchema = type("unknown")
	.narrow(isJsonValue)
	.configure({ jsonSchema: {} });
