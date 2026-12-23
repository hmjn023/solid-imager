import { expect, it } from "vitest";
import {
	embeddingResponseSchema,
	EMBEDDING_GEMMA_DIMENSIONS,
} from "../search/embedding";
import {
	embeddingOutput,
	distancesOutput,
	healthOutput,
	vectorStatusOutput,
	targetCountOutput,
	mediaCcipOutput,
	startJobOutput,
} from "./ai-output";
import {
	regionsOutput,
	regionSearchOutput,
	regionTargetsOutput,
} from "./region-output";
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
	expect(embeddingOutput.assert({ feature, extra: true })).toStrictEqual(
		embeddingResponseSchema.parse({ feature }),
	);
	for (const invalid of [
		zeros,
		feature.slice(1),
		[...feature, 0],
		feature.with(1, Infinity),
		feature.with(1, NaN),
	]) {
		expect(
			embeddingResponseSchema.safeParse({ feature: invalid }).success,
		).toBe(false);
		expect(() => embeddingOutput.assert({ feature: invalid })).toThrow();
	}
	const result = { distances: [0, 0.5], extra: true };
	expect(distancesOutput.assert(result)).toStrictEqual(
		ccipDistancesResponseSchema.parse(result),
	);
});

it("preserves job IDs, optional CCIP timestamps and AI health", () => {
	const start = { success: true, message: "ok" };
	expect(mediaCcipOutput.assert(start)).toStrictEqual(
		mediaCcipResponseSchema.parse(start),
	);
	expect(() => startJobOutput.assert(start)).toThrow();
	const job = { ...start, jobId: id };
	expect(startJobOutput.assert(job)).toStrictEqual(
		startCcipExtractionResponseSchema.parse(job),
	);
	const count = { count: 0, extra: true };
	expect(targetCountOutput.assert(count)).toStrictEqual(
		batchTargetCountResponseSchema.parse(count),
	);
	const health = {
		mode: "local",
		status: "available",
		checkedAt: 1,
		message: null,
		latencyMs: null,
	};
	expect(healthOutput.assert(health)).toStrictEqual(
		aiHealthResponseSchema.parse(health),
	);
	for (const fields of [
		{},
		{ extractedAt: undefined },
		{ extractedAt: 1 },
		{ extractedAt: "2026-01-02T00:00:00Z" },
	]) {
		const status = { status: "ready", ...fields };
		expect(vectorStatusOutput.assert(status)).toStrictEqual(
			ccipVectorStatusSchema.parse(status),
		);
	}
	expect(() =>
		vectorStatusOutput.assert({ status: "ready", extractedAt: "bad" }),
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
	expect(regionTargetsOutput.assert([link])).toStrictEqual([
		regionTargetSchema.parse(link),
	]);
	const expected = regionSchema.parse(row);
	expect(regionsOutput.assert([row])).toStrictEqual([expected]);
	expect(regionSearchOutput.assert([row])).toStrictEqual([
		{ ...expected, mediaSourceId: id },
	]);
	for (const change of [{ x: 0.21 }, { height: 0 }, { y: -1 }]) {
		const invalid = { ...row, box: { ...box, ...change } };
		expect(regionSchema.safeParse(invalid).success).toBe(false);
		expect(() => regionsOutput.assert([invalid])).toThrow();
	}
});
