import { type } from "arktype";
import { expect, it } from "vitest";
import {
	embeddingResponseSchema,
	EMBEDDING_GEMMA_DIMENSIONS,
} from "../search/embedding";
import { regionSchema, regionTargetSchema } from "./regions";
import {
	aiHealthResponseSchema,
	ccipDistancesResponseSchema,
	ccipVectorStatusSchema,
	mediaCcipResponseSchema,
	startCcipExtractionResponseSchema,
	batchTargetCountResponseSchema,
} from "./schemas";

const id = "0192d9ad-90b7-7bf3-b101-e923456789ab";

it("requires a finite nonzero embedding with the model's dimensions", () => {
	const zeros = Array.from({ length: EMBEDDING_GEMMA_DIMENSIONS }, () => 0);
	const feature = zeros.with(0, 1);
	expect(
		embeddingResponseSchema.assert({ feature, extra: true }),
	).toStrictEqual({ feature });
	for (const invalid of [
		zeros,
		feature.slice(1),
		[...feature, 0],
		feature.with(1, Infinity),
		feature.with(1, NaN),
	]) {
		expect(
			embeddingResponseSchema({ feature: invalid }) instanceof type.errors,
		).toBe(true);
	}
	const result = { distances: [0, 0.5], extra: true };
	expect(ccipDistancesResponseSchema.assert(result)).toStrictEqual({
		distances: [0, 0.5],
	});
});

it("preserves job IDs, optional CCIP timestamps and AI health", () => {
	const start = { success: true, message: "ok" };
	expect(mediaCcipResponseSchema.assert(start)).toStrictEqual(start);
	expect(() => startCcipExtractionResponseSchema.assert(start)).toThrow();
	const job = { ...start, jobId: id };
	expect(startCcipExtractionResponseSchema.assert(job)).toStrictEqual(job);
	const count = { count: 0, extra: true };
	expect(batchTargetCountResponseSchema.assert(count)).toStrictEqual({
		count: 0,
	});
	const health = {
		mode: "local",
		status: "available",
		checkedAt: 1,
		message: null,
		latencyMs: null,
	};
	expect(aiHealthResponseSchema.assert(health)).toStrictEqual({
		...health,
		checkedAt: new Date(1),
	});
	for (const fields of [
		{},
		{ extractedAt: undefined },
		{ extractedAt: 1 },
		{ extractedAt: "2026-01-02T00:00:00Z" },
	]) {
		const status = { status: "ready", ...fields };
		const parsed = ccipVectorStatusSchema.assert(status);
		if (fields.extractedAt !== undefined) {
			expect(parsed.extractedAt).toStrictEqual(new Date(fields.extractedAt));
		}
	}
	expect(() =>
		ccipVectorStatusSchema.assert({ status: "ready", extractedAt: "bad" }),
	).toThrow();
});

it("validates region bounds and strips private fields on nested links", () => {
	const link = {
		kind: "tag",
		id,
		name: "tag",
		origin: "manual",
		confidence: null,
		extra: true,
	};
	const box = { x: 0.2, y: 0, width: 0.8, height: 1, extra: true };
	const row = {
		id,
		mediaId: id,
		mediaSourceId: id,
		revision: 1,
		label: "",
		description: "",
		favorite: false,
		rating: 0,
		state: "candidate",
		kind: "manual",
		box,
		stale: false,
		sourceWidth: 100,
		sourceHeight: 100,
		score: null,
		detector: null,
		detectorVersion: null,
		manualReason: null,
		viewedAt: null,
		links: [link],
	};
	expect(regionTargetSchema.array().assert([link])).toStrictEqual([
		{ kind: "tag", id, name: "tag" },
	]);
	const expected = regionSchema.assert(row);
	expect(expected).not.toHaveProperty("mediaSourceId");
	expect(expected.box).not.toHaveProperty("extra");
	expect(expected.links[0]).not.toHaveProperty("extra");
	const sourcedRegionSchema = regionSchema.merge({
		mediaSourceId: "string.uuid",
	});
	expect(sourcedRegionSchema.array().assert([row])).toStrictEqual([
		{ ...expected, mediaSourceId: id },
	]);
	for (const change of [{ x: 0.21 }, { height: 0 }, { y: -1 }]) {
		const invalid = { ...row, box: { ...box, ...change } };
		expect(regionSchema(invalid) instanceof type.errors).toBe(true);
	}
});
