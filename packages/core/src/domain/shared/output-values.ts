import { type } from "arktype";
import { toDate } from "../../validation/date";

export { toDate };

export const date = type("unknown").pipe(toDate).to("Date");
export const nullableDate = type("unknown")
	.pipe((value) => (value === null ? null : toDate(value)))
	.to("Date | null");
export const count = type("0 <= number.integer <= 9007199254740991");
