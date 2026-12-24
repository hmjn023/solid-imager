import "../../ark.config";
import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { type } from "arktype";
import {
	coercedBooleanSchema,
	coercedDateSchema,
	coercedIntSchema,
	coercedNonNegIntSchema,
	coercedNumberSchema,
	coercedPositiveIntSchema,
	fileSchema,
	hasNoOwnProto,
	httpUrlSchema,
	isSafeRecord,
	isoDateSchema,
	isoDatetimeOffsetSchema,
	isoDatetimeSchema,
	isoLocalDatetimeSchema,
	jsonValueSchema,
	nullableCoercedDateSchema,
	strictDateSchema,
	toDate,
	uuidSchema,
} from "./primitives";

describe("shared ArkType primitives", () => {
	it("rejects non-date values without throwing and never shares mutable invalid Dates", () => {
		for (const bad of [
			[],
			[2025],
			{ toString: 1 },
			new Date(Number.NaN),
			{},
			true,
			false,
			null,
			undefined,
			"",
			"   ",
			"not-a-date",
			Number.NaN,
			Number.POSITIVE_INFINITY,
			Symbol("date"),
		]) {
			const out = coercedDateSchema(bad);
			expect(out instanceof type.errors).toBe(true);
		}

		const firstInvalid = toDate([]);
		const secondInvalid = toDate({});
		expect(firstInvalid).not.toBe(secondInvalid);
		firstInvalid.setTime(0);
		expect(Number.isNaN(secondInvalid.getTime())).toBe(true);

		expect(nullableCoercedDateSchema(null)).toBeNull();
		const parsed = coercedDateSchema("2026-01-15T12:00:00.000Z");
		expect(parsed instanceof Date).toBe(true);
	});

	it("safely rejects adversarial values in numeric coercion without throwing", () => {
		const nullProto = Object.create(null);
		for (const bad of [
			{ toString: 1 },
			{ valueOf: () => ({}) },
			nullProto,
			Symbol("num"),
			"",
			"   ",
			[],
			{},
			Number.NaN,
			Number.POSITIVE_INFINITY,
		]) {
			expect(coercedNumberSchema(bad) instanceof type.errors).toBe(true);
			expect(coercedIntSchema(bad) instanceof type.errors).toBe(true);
			expect(coercedNonNegIntSchema(bad) instanceof type.errors).toBe(true);
			expect(coercedPositiveIntSchema(bad) instanceof type.errors).toBe(true);
		}
		expect(coercedPositiveIntSchema("42")).toBe(42);
		expect(coercedNonNegIntSchema("0")).toBe(0);
		expect(coercedPositiveIntSchema("0") instanceof type.errors).toBe(true);
		expect(coercedBooleanSchema("true")).toBe(true);
		expect(coercedBooleanSchema("false")).toBe(false);
		expect(coercedBooleanSchema("invalid") instanceof type.errors).toBe(true);
	});

	it("emits x-native-type and contentMediaType in both input and output Standard JSON Schema", () => {
		const dateContract = type({
			created: strictDateSchema,
			coerced: coercedDateSchema,
			nullable: nullableCoercedDateSchema,
			limit: coercedPositiveIntSchema,
			offset: coercedNonNegIntSchema,
			file: fileSchema,
		});
		const inputJson = dateContract["~standard"].jsonSchema.input({
			target: "draft-2020-12",
		});
		const outputJson = dateContract["~standard"].jsonSchema.output({
			target: "draft-2020-12",
		});
		for (const doc of [inputJson, outputJson]) {
			const props = doc.properties as Record<string, Record<string, unknown>>;
			expect(props.created).toEqual({
				type: "string",
				format: "date-time",
				"x-native-type": "date",
			});
			expect(props.coerced).toEqual({
				type: "string",
				format: "date-time",
				"x-native-type": "date",
			});
			expect(props.nullable).toEqual({
				anyOf: [
					{
						type: "string",
						format: "date-time",
						"x-native-type": "date",
					},
					{ type: "null" },
				],
			});
			expect(props.limit).toEqual({
				type: "integer",
				minimum: 1,
				maximum: Number.MAX_SAFE_INTEGER,
			});
			expect(props.offset).toEqual({
				type: "integer",
				minimum: 0,
				maximum: Number.MAX_SAFE_INTEGER,
			});
			expect(props.file).toEqual({
				type: "string",
				format: "binary",
				contentEncoding: "binary",
				contentMediaType: "*/*",
			});
		}
	});

	it("validates UUID, ISO date/datetime, HTTP URL, JSON, and safe records", () => {
		expect(uuidSchema.allows("00000000-0000-0000-0000-000000000000")).toBe(
			true,
		);
		expect(uuidSchema.allows("019b1c2d-3e4f-7000-8000-000000000001")).toBe(
			true,
		);
		expect(isoDateSchema.allows("2024-02-29")).toBe(true);
		expect(isoDateSchema.allows("2025-02-29")).toBe(false);
		expect(isoDatetimeSchema.allows("2026-01-15T12:00:00Z")).toBe(true);
		expect(isoDatetimeSchema.allows("2026-01-15T12:00:00+09:00")).toBe(false);
		expect(isoDatetimeOffsetSchema.allows("2026-01-15T12:00:00+09:00")).toBe(
			true,
		);
		expect(isoLocalDatetimeSchema.allows("2026-01-15T12:00:00")).toBe(true);
		expect(httpUrlSchema.allows("https://example.com")).toBe(true);
		expect(httpUrlSchema.allows("javascript:alert(1)")).toBe(false);
		expect(jsonValueSchema.allows({ ok: [1, "a", true, null] })).toBe(true);
		expect(jsonValueSchema.allows({ bad: Number.NaN })).toBe(false);
		expect(jsonValueSchema.allows({ bad: new Date() })).toBe(false);

		const protoPayload = JSON.parse('{"__proto__":{"polluted":true}}');
		const safeRec = type({ "+": "ignore", "[string]": "unknown" }).narrow(
			isSafeRecord,
		);
		const safeLoose = type({ "+": "ignore", a: "string" }).narrow(
			hasNoOwnProto,
		);
		expect(safeRec.allows([1, 2])).toBe(false);
		expect(safeRec.allows(protoPayload)).toBe(false);
		expect(safeRec.allows({ a: 1 })).toBe(true);
		expect(safeLoose.allows({ a: "ok", extra: 123 })).toBe(true);
		expect(
			safeLoose.allows(JSON.parse('{"a":"ok","__proto__":{"polluted":true}}')),
		).toBe(false);
	});

	it("never throws on arbitrary JSON and adversarial values (PBT)", async () => {
		const adversarial = fc.oneof(
			fc.jsonValue(),
			fc.constant(undefined),
			fc.constant(Number.NaN),
			fc.constant(Number.POSITIVE_INFINITY),
			fc.constant({ toString: 1 }),
			fc.constant(Object.create(null)),
			fc.constant(JSON.parse('{"__proto__":{"polluted":true}}')),
		);
		await fc.assert(
			fc.property(adversarial, (value) => {
				coercedDateSchema(value);
				nullableCoercedDateSchema(value);
				coercedNumberSchema(value);
				coercedPositiveIntSchema(value);
				coercedBooleanSchema(value);
				jsonValueSchema(value);
			}),
			{ numRuns: 150 },
		);
	});
});
