import { OpenAPIGenerator } from "@orpc/openapi";
import {
	aiContract,
	importsContract,
	mediaContract,
} from "@solid-imager/core/contract";
import { mediaSearchResponseSchema } from "@solid-imager/core/media";
import { StandardJsonSchemaConverter } from "@orpc/json-schema";
import { expect, it } from "vitest";
import { schemaConverter } from "@solid-imager/backend/api/schema-converter";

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

it("describes binary uploads and refined response fields in generated OpenAPI", async () => {
	const generator = new OpenAPIGenerator({ converters: [schemaConverter] });
	const doc = await generator.generate(
		{
			image: aiContract.embeddingImage,
			text: aiContract.embeddingText,
			pending: importsContract.listPending,
		},
		{ version: "3.1.1", base: { info: { title: "test", version: "1" } } },
	);
	for (const path of ["/ai/embeddings/image", "/ai/embeddings/text"] as const) {
		expect(doc.paths?.[path]?.post?.responses?.[200]).toMatchObject({
			content: {
				"application/json": {
					schema: {
						properties: {
							feature: {
								type: "array",
								minItems: 768,
								maxItems: 768,
								items: { type: "number" },
							},
						},
					},
				},
			},
		});
	}
	expect(doc.paths?.["/ai/embeddings/image"]?.post?.requestBody).toMatchObject({
		content: {
			"multipart/form-data": {
				schema: {
					properties: {
						file: {
							type: "string",
							format: "binary",
							contentEncoding: "binary",
						},
					},
				},
			},
		},
	});
	const pending = doc.paths?.["/imports/pending"]?.get?.responses?.[200];
	const itemPath = [
		"content",
		"application/json",
		"schema",
		"items",
		"properties",
		"item",
		"properties",
	];
	expect(pending).toHaveProperty(
		[...itemPath, "authors", "items"],
		expect.objectContaining({
			type: "object",
			required: ["name"],
			properties: expect.objectContaining({
				accounts: expect.objectContaining({
					items: expect.objectContaining({ type: "object" }),
				}),
			}),
		}),
	);
	expect(pending).toHaveProperty(
		[...itemPath, "ugoira", "properties", "frames"],
		expect.objectContaining({
			type: "array",
			minItems: 1,
			maxItems: 10000,
			items: expect.objectContaining({
				required: expect.arrayContaining(["file", "delay"]),
			}),
		}),
	);
});

it("preserves file inputs and rejects incomplete media references", async () => {
	const file = new File(["a"], "a.png");
	const ids = { mediaSourceId: "source", mediaId: "media" };
	for (const proc of [
		aiContract.tag,
		aiContract.tagOppaiOracle,
		aiContract.ccipFeature,
	]) {
		const schema = proc["~orpc"].inputSchemas?.[0]?.["~standard"];
		if (!schema) throw new Error("Missing AI input schema");
		expect(await schema.validate({ file })).toEqual({ value: { file } });
		expect(await schema.validate(ids)).toEqual({ value: ids });
		for (const data of [
			{},
			{ mediaId: "media" },
			{ mediaSourceId: "source" },
			{ ...ids, mediaId: "" },
		]) {
			expect((await schema.validate(data)).issues).toBeDefined();
		}
	}
});
