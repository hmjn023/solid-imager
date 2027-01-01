import { type } from "arktype";
import {
	BATCH_MEDIA_DETAILS_MAX_ITEMS,
	MEDIA_AGGREGATE_DEFAULT_LIMIT,
	MEDIA_AGGREGATE_MAX_LIMIT,
	batchMediaDetailsRequestSchema,
	mediaAggregateRequestSchema,
	mediaGenerationSummarySchema,
} from "@solid-imager/core/media";
import { searchGroupSchema } from "@solid-imager/core/search";
import { mediaRouter } from "@solid-imager/backend/api/routers/media-router";
import { describe, expect, it } from "vitest";

const SOURCE_ID = "11111111-1111-4111-8111-000000000001";
const MEDIA_ID = "22222222-2222-4222-8222-000000000001";

describe("media query API contracts & MCP catalog", () => {
	it("registers media_aggregate and media_batchGetDetails as read-only MCP tools with valid JSON schemas", async () => {
		const { toolCatalog } = await import("@solid-imager/backend/mcp/catalog");

		const aggregate = toolCatalog.get("media_aggregate");
		expect(aggregate?.procedure).toBe(mediaRouter.aggregate);
		expect(aggregate?.info.readOnly).toBe(true);
		expect(aggregate?.info.inputSchema.type).toBe("object");

		const batchDetails = toolCatalog.get("media_batchGetDetails");
		expect(batchDetails?.procedure).toBe(mediaRouter.batchGetDetails);
		expect(batchDetails?.info.readOnly).toBe(true);
		expect(batchDetails?.info.inputSchema.type).toBe("object");
	});

	it("validates SearchCriterion.sources, aggregate limits, batch limits, and generationSummary shape", () => {
		expect(
			searchGroupSchema.assert({
				type: "group",
				operator: "and",
				children: [{ type: "criterion", target: "tag", value: "sky" }],
			}).children[0],
		).toMatchObject({ type: "criterion", target: "tag", value: "sky" });
		expect(
			searchGroupSchema.assert({
				type: "group",
				operator: "and",
				children: [
					{
						type: "criterion",
						target: "tag",
						value: "sky",
						sources: ["danbooru"],
					},
				],
			}).children[0],
		).toMatchObject({ sources: ["danbooru"] });

		expect(mediaAggregateRequestSchema.assert({}).limit).toBe(
			MEDIA_AGGREGATE_DEFAULT_LIMIT,
		);
		expect(
			mediaAggregateRequestSchema({ limit: MEDIA_AGGREGATE_MAX_LIMIT + 1 }),
		).toBeInstanceOf(type.errors);
		expect(mediaAggregateRequestSchema({ limit: 0 })).toBeInstanceOf(
			type.errors,
		);

		const tooMany = Array.from(
			{ length: BATCH_MEDIA_DETAILS_MAX_ITEMS + 1 },
			() => ({ sourceId: SOURCE_ID, mediaId: MEDIA_ID }),
		);
		expect(batchMediaDetailsRequestSchema({ items: tooMany })).toBeInstanceOf(
			type.errors,
		);
		expect(batchMediaDetailsRequestSchema.assert({ items: [] })).toEqual({
			items: [],
		});

		const summaryJson = mediaGenerationSummarySchema.toJsonSchema();
		const summaryKeys = Object.keys(
			summaryJson.type === "object" ? (summaryJson.properties ?? {}) : {},
		);
		expect(summaryKeys).not.toContain("workflow");
		expect(summaryKeys).not.toContain("metadata");
		expect(summaryKeys).toContain("modelName");
	});
});
