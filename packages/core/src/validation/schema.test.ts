import * as fc from "fast-check";
import { expect, it } from "vitest";
import {
	mediaDumpItemSchema,
	mediaSearchRequestSchema,
} from "../domain/media/schemas";
import { ugoiraMetadataSchema } from "../domain/media/ugoira-schemas";
import { extractDataFromComments } from "../domain/media/utils/metadata-utils";
import { toDate } from "../domain/shared/output-values";
import { workflowSchema } from "../domain/tags/schemas";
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
	expect(
		loose.safeParse(JSON.parse('{"item":{"id":"abc","value":1},"__proto__":1}'))
			.success,
	).toBe(false);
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

it("returns validation errors instead of throwing on non-convertible coercion inputs and rejects malformed dates", () => {
	const uncoercible: unknown[] = [
		{ toString: 1 },
		{ valueOf: null, toString: null },
		Object.create(null),
		Symbol("bad"),
	];
	for (const bad of uncoercible) {
		expect(ark.coerce.number().safeParse(bad).success).toBe(false);
		expect(ark.coerce.date().safeParse(bad).success).toBe(false);
		expect(mediaSearchRequestSchema.safeParse({ limit: bad }).success).toBe(
			false,
		);
	}

	// Arrays, objects, booleans, and null must never coerce to Unix epoch dates.
	for (const badDate of [[], [2025], {}, true, false, null, undefined, ""]) {
		expect(ark.coerce.date().safeParse(badDate).success).toBe(false);
	}
	for (const badDate of [[], [2025], {}, true, false, null, ""]) {
		expect(
			mediaDumpItemSchema.safeParse({
				fileName: "a.png",
				filePath: "a.png",
				createdAt: badDate,
			}).success,
		).toBe(false);
	}
	expect(
		mediaDumpItemSchema.parse({
			fileName: "a.png",
			filePath: "a.png",
			createdAt: undefined,
		}).createdAt,
	).toBeUndefined();
	expect(ark.coerce.date().parse(0).toISOString()).toBe(
		"1970-01-01T00:00:00.000Z",
	);
	expect(
		ark.coerce.date().parse("2025-01-01T00:00:00.000Z").toISOString(),
	).toBe("2025-01-01T00:00:00.000Z");

	// Invalid dates returned by toDate() must not be shared across calls.
	const mutated = toDate({});
	mutated.setTime(0);
	expect(ark.coerce.date().safeParse([]).success).toBe(false);
	expect(Number.isNaN(toDate([]).getTime())).toBe(true);
});

it("stops chained refinements on the same node after a prerequisite failure and fails fast on oversized arrays", () => {
	const urlWithNewUrl = ark
		.url()
		.refine((value) => ["http:", "https:"].includes(new URL(value).protocol));
	expect(urlWithNewUrl.safeParse("bad").success).toBe(false);
	expect(urlWithNewUrl.safeParse("ftp://example.com").success).toBe(false);
	expect(urlWithNewUrl.safeParse("https://example.com").success).toBe(true);

	const pipedUrl = ark
		.string()
		.trim()
		.pipe(ark.url())
		.refine((value) => new URL(value).protocol === "https:");
	expect(pipedUrl.safeParse("bad").success).toBe(false);
	expect(pipedUrl.safeParse("http://example.com").success).toBe(false);
	expect(pipedUrl.safeParse(" https://example.com ").success).toBe(true);

	// Oversized arrays must trip maxItems without running expensive duplicate-frame superRefine.
	const oversized = ugoiraMetadataSchema.safeParse({
		frames: Array.from({ length: 10_001 }, () => ({
			file: "000000.jpg",
			delay: 60_000,
		})),
	});
	expect(oversized.success).toBe(false);
	expect(oversized.error?.issues).toHaveLength(1);
	expect(oversized.error?.issues[0]?.path).toEqual(["frames"]);

	// Array max() must validate post-transform values when preprocess/transform changes length or type.
	const preprocessedArray = ark
		.preprocess(
			(value) => (Array.isArray(value) ? value.filter(Boolean) : value),
			ark.array(ark.string()),
		)
		.max(1);
	expect(preprocessedArray.parse(["a", ""])).toEqual(["a"]);
	expect(preprocessedArray.safeParse(["a", "b"]).success).toBe(false);

	const transformedToString = ark
		.array(ark.string())
		.transform((values) => values.join(""))
		.max(2);
	expect(transformedToString.safeParse(["abc"]).success).toBe(false);
	expect(transformedToString.parse(["a", "b"])).toBe("ab");

	// Custom issue paths on refine/superRefine must still stop chained refinements on the same node.
	const customPathRefine = ark
		.string()
		.refine((value) => URL.canParse(value), {
			path: ["url"],
			message: "Invalid URL",
		})
		.refine((value) => new URL(value).protocol === "https:");
	const customPathResult = customPathRefine.safeParse("bad");
	expect(customPathResult.success).toBe(false);
	expect(customPathResult.error?.issues).toEqual([
		{ path: ["url"], message: "Invalid URL" },
	]);

	const customPathSuperRefine = ark
		.string()
		.superRefine((value, ctx) => {
			if (!URL.canParse(value)) {
				ctx.addIssue({
					code: "custom",
					path: ["nested", "url"],
					message: "Invalid URL",
				});
			}
		})
		.refine((value) => new URL(value).protocol === "https:");
	expect(customPathSuperRefine.safeParse("bad").success).toBe(false);
	expect(customPathSuperRefine.safeParse("https://example.com").success).toBe(
		true,
	);
});

it("keeps superRefine running on constraint failures while skipping it on structural type failures", () => {
	let calls = 0;
	const schema = ark
		.object({
			name: ark.string().trim().min(1, "name required"),
			host: ark.string(),
		})
		.superRefine((value, ctx) => {
			calls++;
			if (!value.host.trim()) {
				ctx.addIssue({
					code: "custom",
					path: ["host"],
					message: "host required",
				});
			}
		});

	const constraintFailure = schema.safeParse({ name: "", host: "" });
	expect(constraintFailure.success).toBe(false);
	expect(calls).toBe(1);
	expect(constraintFailure.error?.issues.map((i) => i.path)).toEqual([
		["name"],
		["host"],
	]);

	const typeFailure = schema.safeParse({ name: 123, host: "" });
	expect(typeFailure.success).toBe(false);
	expect(calls).toBe(1);
});

it("blocks prototype pollution through looseObject workflows while keeping normal extra keys", () => {
	const pollutedJson =
		'{"nodes":[{"type":"CLIPTextEncode","widgets_values":["sky"],"__proto__":{"title":42}}]}';
	const polluted = JSON.parse(pollutedJson);
	expect(workflowSchema.safeParse(polluted).success).toBe(false);
	expect(() =>
		extractDataFromComments([{ keyword: "workflow", text: pollutedJson }]),
	).not.toThrow();

	const withExtra = {
		nodes: [
			{
				type: "CLIPTextEncode",
				widgets_values: ["sky"],
				customExtension: { enabled: true },
			},
		],
		extraRootFlag: "preserved",
	};
	const parsed = workflowSchema.parse(withExtra);
	expect(parsed).toMatchObject({ extraRootFlag: "preserved" });
	expect(
		(parsed as { nodes: Record<string, unknown>[] }).nodes[0]?.customExtension,
	).toEqual({ enabled: true });
});

it("never throws from safeParse for arbitrary JSON values across schema combinators", async () => {
	const schemas: ark.Schema<unknown, unknown>[] = [
		ark.coerce.number().int().positive(),
		ark.coerce.date(),
		ark.string().trim().min(1).max(10),
		ark.number().min(0).max(100),
		ark.boolean(),
		ark.uuid(),
		ark.email(),
		ark.url(),
		ark.iso.datetime(),
		ark.json(),
		ark.enum(["a", "b", "c"]),
		ark.strictObject({ id: ark.uuid(), count: ark.coerce.number().default(1) }),
		ark.looseObject({ name: ark.string().min(1) }),
		ark.record(ark.string(), ark.coerce.number()),
		ark.tuple([ark.string(), ark.number()]),
		ark.array(ark.string().min(1)).min(1),
		ark.discriminatedUnion("kind", [
			ark.object({ kind: ark.literal("x"), value: ark.coerce.number() }),
			ark.object({ kind: ark.literal("y"), when: ark.coerce.date() }),
		]),
		mediaSearchRequestSchema,
		mediaDumpItemSchema,
		workflowSchema,
	];

	const adversarial = fc.oneof(
		fc.jsonValue(),
		fc.constant({ toString: 1 }),
		fc.constant({ valueOf: null, toString: null }),
		fc.constant(JSON.parse('{"__proto__":{"title":42}}')),
		fc.constant(Object.create(null)),
	);

	await fc.assert(
		fc.property(adversarial, (input) => {
			for (const schema of schemas) {
				const result = schema.safeParse(input);
				expect(typeof result.success).toBe("boolean");
				if (!result.success) {
					expect(result.error.issues.length).toBeGreaterThan(0);
				}
			}
		}),
		{ numRuns: 100 },
	);
});

it("preserves composition invariants across structured property-based inputs", async () => {
	const setUrlSchema = ark.object({
		type: ark.literal("SET_API_URL"),
		apiUrl: ark
			.url()
			.refine((value) => ["http:", "https:"].includes(new URL(value).protocol)),
	});
	const pipedSchema = ark.object({
		url: ark
			.string()
			.trim()
			.pipe(ark.url())
			.refine((value) => new URL(value).protocol === "https:"),
	});

	let transformInvocations = 0;
	const superRefineWithTransform = ark
		.object({
			name: ark.string().trim().min(1),
			count: ark.number().int().positive(),
		})
		.superRefine((value, ctx) => {
			// Must only run when structural types are guaranteed.
			expect(typeof value.name).toBe("string");
			expect(typeof value.count).toBe("number");
			if (value.name === "forbidden") {
				ctx.addIssue({ code: "custom", path: ["name"], message: "forbidden" });
			}
		})
		.transform((value) => {
			transformInvocations++;
			return `${value.name}:${value.count}`;
		});

	const structured = fc.record({
		type: fc.constant("SET_API_URL"),
		apiUrl: fc.oneof(
			fc.string(),
			fc.constant("bad"),
			fc.constant("ftp://example.com"),
			fc.constant("https://example.com"),
			fc.jsonValue(),
		),
	});

	const customPathChain = ark.object({
		apiUrl: ark
			.string()
			.refine((value) => URL.canParse(value), {
				path: ["nested"],
				message: "Invalid URL",
			})
			.refine((value) => ["http:", "https:"].includes(new URL(value).protocol)),
	});

	await fc.assert(
		fc.property(structured, (input) => {
			const res = setUrlSchema.safeParse(input);
			expect(typeof res.success).toBe("boolean");
			if (res.success) {
				const parsed = URL.parse(res.data.apiUrl);
				expect(parsed).not.toBeNull();
				expect(["http:", "https:"]).toContain(parsed?.protocol);
			}
			const pipedRes = pipedSchema.safeParse({ url: input.apiUrl });
			expect(typeof pipedRes.success).toBe("boolean");
			if (pipedRes.success) {
				expect(URL.parse(pipedRes.data.url)?.protocol).toBe("https:");
			}
			const customRes = customPathChain.safeParse({ apiUrl: input.apiUrl });
			expect(typeof customRes.success).toBe("boolean");
			if (customRes.success) {
				const parsed = URL.parse(customRes.data.apiUrl);
				expect(parsed).not.toBeNull();
				expect(["http:", "https:"]).toContain(parsed?.protocol);
			}
		}),
		{ numRuns: 150 },
	);

	const mixedObject = fc.record({
		name: fc.oneof(
			fc.constant(""),
			fc.constant("forbidden"),
			fc.string(),
			fc.integer(),
			fc.constant(null),
		),
		count: fc.oneof(
			fc.integer({ min: -5, max: 10 }),
			fc.double(),
			fc.string(),
			fc.constant(null),
		),
	});

	await fc.assert(
		fc.property(mixedObject, (input) => {
			const beforeTransforms = transformInvocations;
			const res = superRefineWithTransform.safeParse(input);
			const shouldPass =
				typeof input.name === "string" &&
				input.name.trim().length >= 1 &&
				input.name.trim() !== "forbidden" &&
				typeof input.count === "number" &&
				Number.isSafeInteger(input.count) &&
				input.count > 0;
			expect(res.success).toBe(shouldPass);
			// Transform must run if and only if validation succeeded.
			expect(transformInvocations).toBe(
				beforeTransforms + (shouldPass ? 1 : 0),
			);
		}),
		{ numRuns: 150 },
	);
});
