import "../ark.config";
import { type, type ArkErrors } from "arktype";

/** Minimal validation interface accepted by the event payload parsers. */
export type SafeParseSchema<T> = (input: unknown) => T | ArkErrors;

/**
 * Parses a JSON event payload and validates it, returning errors as strings.
 * @param raw - Value converted to a string before JSON parsing.
 * @param schema - Validator for the parsed value.
 * @returns Validated data, or a parsing or validation error message.
 */
export function parseJsonEventPayload<T>(
	raw: unknown,
	schema: SafeParseSchema<T>,
): { ok: true; data: T } | { ok: false; error: string } {
	try {
		const parsed: unknown = JSON.parse(String(raw));
		return parseEventPayload(parsed, schema);
	} catch (e) {
		const message = e instanceof Error ? e.message : String(e);
		return { ok: false, error: message };
	}
}

/**
 * Validates an already decoded event payload without throwing validation errors.
 * @param raw - Decoded value to validate.
 * @param schema - Validator for the payload.
 * @returns Validated data, or a validation error message.
 */
export function parseEventPayload<T>(
	raw: unknown,
	schema: SafeParseSchema<T>,
): { ok: true; data: T } | { ok: false; error: string } {
	const result = schema(raw);
	if (result instanceof type.errors) {
		return { ok: false, error: result.summary };
	}
	return { ok: true, data: result };
}
