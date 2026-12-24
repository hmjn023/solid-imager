/**
 * Coerce a Date, date string, or finite epoch-ms timestamp to a Date.
 * Explicitly rejects booleans, null, undefined, arrays, and plain objects
 * without throwing so malformed JSON inputs cannot turn into Unix epoch or 500s.
 * Always returns a fresh invalid Date on rejection so callers cannot mutate shared state.
 */
export function toDate(value: unknown): Date {
	if (value instanceof Date) return value;
	if (typeof value === "string") return new Date(value);
	if (typeof value === "number") {
		return Number.isFinite(value) ? new Date(value) : new Date(Number.NaN);
	}
	return new Date(Number.NaN);
}
