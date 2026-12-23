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
