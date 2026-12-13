import { it, expect } from "vitest";
import { shouldRetryJob } from "~/infrastructure/jobs/job-retry";

const job = { type: "extract_embedding_vector" };
const busy = { status: 429 };
it("requires a classified temporary cause for every failure", () => {
	for (const error of [
		new Error("fetch failed", { cause: { code: "ECONNRESET" } }),
		{ errno: "40P01" },
		{ name: "TimeoutError" },
		new AggregateError([busy, { statusCode: 502 }]),
	]) {
		expect(shouldRetryJob(job, error)).toBe(true);
	}
	for (const error of [
		new AggregateError([busy, { code: "ENOENT" }]),
		new AggregateError([]),
		{ status: 403, cause: busy },
		{ name: "AbortError", cause: busy },
		{ name: "ZodError", cause: busy },
		new Error("503 ETIMEDOUT"),
		{ code: "23505" },
	]) {
		expect(shouldRetryJob(job, error)).toBe(false);
	}
});
it("excludes unsafe jobs and exhausted budgets", () => {
	for (const type of [
		"source_restore",
		"downloadImage",
		"auto_tagging",
		"import_upload",
		"unknown",
	]) {
		expect(shouldRetryJob({ type }, busy)).toBe(false);
	}
	expect(shouldRetryJob({ ...job, retryCount: 3 }, busy)).toBe(false);
});
