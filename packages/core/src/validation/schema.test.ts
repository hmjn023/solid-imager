import { expect, it } from "vitest";
import * as ark from "./index";

it("projects input defaults, native dates and strict outputs without materializing separate domain types", () => {
	const schema = ark.object({
		time: ark.coerce.date(),
		limit: ark.coerce.number().int().positive().default(10),
		note: ark.string().optional(),
	});
	const wire = ark.jsonSchema(schema, "input");
	expect(wire.required).toEqual(["time"]);
	expect(ark.jsonSchema(schema, "output")).toMatchObject({
		properties: {
			time: { type: "string", format: "date-time", "x-native-type": "date" },
		},
		required: ["time", "limit"],
		additionalProperties: false,
	});
	const value = { time: "2026-01-01T00:00:00Z", extra: "private" };
	expect(schema.parse(value)).toStrictEqual({
		time: new Date(value.time),
		limit: 10,
	});
	expect(value.extra).toBe("private");
	expect(schema.parse({ ...value, limit: "4" }).limit).toBe(4);
	expect(schema.safeParse({ ...value, limit: 0 }).success).toBe(false);
	expect(schema.safeParse({ ...value, time: "invalid" }).success).toBe(false);
});

it("checks unknown keys at every level and preserves strict serialization order", () => {
	const strict = ark.strictObject({ id: ark.string(), value: ark.number() });
	const item = { value: 1, id: "abc" };
	expect(JSON.stringify(strict.parse(item))).toBe('{"id":"abc","value":1}');
	expect(strict.safeParse({ ...item, extra: true }).success).toBe(false);
	const loose = ark.looseObject({ item: strict });
	expect(loose.parse({ item, extra: true })).toEqual({ item, extra: true });
	expect(ark.object({}).safeParse([]).success).toBe(false);
	const record = ark.record(ark.string(), ark.number());
	expect(record.safeParse(new Date()).success).toBe(false);
	expect(record.safeParse(JSON.parse('{"__proto__":1}')).success).toBe(false);
});

it("does not share defaults and reports nested failures without including the raw input", async () => {
	const input = ark.object({
		values: ark.array(ark.string().min(2)).default([]),
	});
	const first = input.parse({});
	first.values.push("item");
	expect(input.parse({ values: undefined })).toEqual({ values: [] });
	const parsed = await input["~standard"].validate({ values: ["x"] });
	expect(parsed.issues?.[0].path).toEqual(["values", 0]);
	expect(parsed.issues?.[0]).not.toHaveProperty("data");
});

it("reports the fields of each failed union alternative and selects tagged branches", () => {
	const single = ark.object({ mediaId: ark.uuid() });
	const batch = ark.object({ mediaIds: ark.array(ark.uuid()).min(1) });
	const result = ark.union([single, batch]).safeParse({ mediaIds: [] });
	expect(result.error?.issues.map((issue) => issue.path)).toContainEqual([
		"mediaIds",
	]);
	const tagged = ark.discriminatedUnion("kind", [
		single.extend({ kind: ark.literal("single") }),
		batch.extend({ kind: ark.literal("batch") }),
	]);
	expect(
		tagged
			.safeParse({ kind: "batch", mediaIds: [] })
			.error?.issues.map((issue) => issue.path),
	).toEqual([["mediaIds"]]);
});

it("handles discriminated unions with transforms, finite numbers, json values, and optional keys", () => {
	const tagged = ark.discriminatedUnion("type", [
		ark
			.object({ type: ark.literal("a"), value: ark.number() })
			.transform((v) => ({ ...v, scaled: v.value * 2 })),
		ark.object({ type: ark.enum(["b", "c"]), label: ark.string() }),
	]);
	expect(tagged.parse({ type: "a", value: 3 })).toEqual({
		type: "a",
		value: 3,
		scaled: 6,
	});
	expect(tagged.parse({ type: "c", label: "ok" })).toEqual({
		type: "c",
		label: "ok",
	});
	expect(tagged.safeParse({ type: "unknown" }).error?.issues[0]?.path).toEqual([
		"type",
	]);
	expect(tagged.safeParse(null).success).toBe(false);

	expect(ark.number().safeParse(Number.NaN).success).toBe(false);
	expect(ark.number().safeParse(Number.POSITIVE_INFINITY).success).toBe(false);
	expect(ark.nan().safeParse(Number.NaN).success).toBe(true);
	expect(ark.nan().safeParse(1).success).toBe(false);

	const optionalObj = ark.object({
		a: ark.string(),
		b: ark.string().optional(),
	});
	const absent = optionalObj.parse({ a: "x" });
	expect(Object.hasOwn(absent, "b")).toBe(false);
	const explicit = optionalObj.parse({ a: "x", b: undefined });
	expect(Object.hasOwn(explicit, "b")).toBe(true);
	expect(explicit.b).toBeUndefined();

	const jsonSchema = ark.json();
	expect(
		jsonSchema.safeParse({ ok: [1, "a", true, null, { nested: 2 }] }).success,
	).toBe(true);
	expect(jsonSchema.safeParse({ bad: Number.NaN }).success).toBe(false);
	expect(jsonSchema.safeParse({ bad: new Date() }).success).toBe(false);

	const date = new Date("2026-01-01T00:00:00.000Z");
	expect(ark.coerce.date().parse(date)).toBe(date);
	expect(ark.coerce.date().safeParse(new Date("invalid")).success).toBe(false);
});
