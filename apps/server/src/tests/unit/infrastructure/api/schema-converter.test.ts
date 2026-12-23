import { mediaContract } from "@solid-imager/core/contract";
import { mediaSearchResponseSchema } from "@solid-imager/core/media";
import { StandardJsonSchemaConverter } from "@orpc/json-schema";
import { expect, it } from "vitest";
import { schemaConverter } from "~/infrastructure/api/schema-converter";

it("keeps the search contract's native date metadata while validating through ArkType", () => {
	const output = mediaContract.search["~orpc"].outputSchemas?.[0];
	expect(output?.["~standard"].vendor).toBe("arktype");
	const standard = new StandardJsonSchemaConverter();
	for (const direction of ["input", "output"] as const) {
		expect(schemaConverter.condition(output, direction)).toBe(true);
		expect(schemaConverter.convert(output, direction)).toStrictEqual(
			standard.convert(mediaSearchResponseSchema, direction),
		);
	}
});

it("accepts a Standard JSON Schema without a vendor-specific converter", () => {
	const shape = { type: "string" };
	const schema = {
		"~standard": {
			vendor: "test",
			version: 1 as const,
			validate: () => ({ issues: [{ message: "required" }] }),
			jsonSchema: { input: () => shape, output: () => shape },
		},
	};
	expect(schemaConverter.condition(schema, "input")).toBe(true);
	expect(schemaConverter.convert(schema, "input")).toEqual([shape, false]);
});
