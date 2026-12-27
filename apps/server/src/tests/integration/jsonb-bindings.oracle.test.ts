import { bindJsonb } from "@solid-imager/db";
import { differs, oracleProperty, pass } from "@tanstack/oracles";
import { type } from "arktype";
import { sql } from "drizzle-orm";
import * as fc from "fast-check";
import { expect, it } from "vitest";
import { db } from "@solid-imager/backend/db";
import { retryPayload } from "@solid-imager/backend/jobs/job-payloads";

const law = "jsonb-binding";
const text = fc
	.string({ unit: "binary", maxLength: 40 })
	.filter((value) => !value.includes("\u0000"));
const input = fc.record({
	name: text,
	revision: fc.nat(),
	transparent: fc.boolean(),
	device: fc.constant(null),
});
oracleProperty({
	id: law,
	law: {
		statement:
			"A JSON value crosses a text parameter exactly once. The stored JSON type and value match the original, including JSON-looking strings.",
		authority: "Bun.SQL PostgreSQL jsonb parameters",
		limits:
			"PGlite checks the generated bind and JSON semantics. The PostgreSQL rehearsal exercises the Bun.SQL driver.",
	},
	owns: [
		"packages/backend/src/services/similar-regions.ts",
		"packages/backend/src/jobs/region-tagging.ts",
		"packages/backend/src/services/import-submission-retry.ts",
	],
	histories: {
		arbitrary: fc.oneof(
			input,
			fc.array(text, { maxLength: 6 }),
			text,
			fc.integer(),
			fc.boolean(),
			fc.constant(null),
		),
		fixedSeeds: [618],
		runs: 18,
		fixed: [
			{
				name: "profile",
				history: {
					name: '髪 "wave"',
					revision: 1,
					transparent: false,
					device: null,
				},
			},
			{ name: "names", history: ["A", "B's"] },
			{ name: "literal", history: '{"x":1}' },
		],
	},
	model: (value) => value,
	driver: async (value, observe) => {
		const query = db
			.select({ encoded: sql<string>`${bindJsonb(value)}::text` })
			.from(sql`(values(1)) as source`);
		// PGlite alone also accepts a direct jsonb parameter, so check its wire type.
		const compiled = query.toSQL();
		expect(compiled.sql).toContain("$1::text::jsonb");
		expect(compiled.params).toEqual([JSON.stringify(value)]);
		const [row] = await query;
		observe("round-trip", JSON.parse(row.encoded));
	},
	check: (_history, trace, expected) =>
		differs("value", law, trace[0]?.value, expected) ?? pass,
	calibrations: [
		{
			name: "double encoding",
			law,
			history: { fixed: "profile" },
			corrupt: (trace) =>
				trace.map((entry) => ({
					...entry,
					value: JSON.stringify(entry.value),
				})),
		},
	],
});

it("validates legacy upload checkpoints after decoding only one layer", () => {
	const input = {
		attempt: 1,
		expiresAt: 123,
		name: "画像.png",
		mime: "image/png",
		options: { overwrite: false },
	};
	const encoded = JSON.stringify(input);
	expect(retryPayload.assert({ uploadInput: encoded }).uploadInput).toEqual(
		input,
	);
	for (const uploadInput of ["bad", JSON.stringify(encoded), '{"attempt":0}']) {
		expect(retryPayload({ uploadInput }) instanceof type.errors).toBe(true);
	}
});
