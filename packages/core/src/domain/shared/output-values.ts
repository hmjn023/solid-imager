import { type } from "arktype";

// Match z.coerce.date() for Date objects, timestamps and JSON strings.
export function toDate(value: unknown) {
	if (value instanceof Date) return value;
	return new Date(typeof value === "string" ? value : Number(value));
}

export const date = type("unknown").pipe(toDate).to("Date");
export const nullableDate = type("unknown")
	.pipe((value) => (value === null ? null : toDate(value)))
	.to("Date | null");
export const count = type("0 <= number.integer <= 9007199254740991");
