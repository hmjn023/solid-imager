import {
	DictionarySnapshotChangedError,
	MediaConfigurationChangedError,
} from "@solid-imager/backend/jobs/job-retry";
import { it, expect } from "vitest";
import { shouldRetryJob } from "@solid-imager/backend/jobs/job-retry";

const JOB = { type: "extract_embedding_vector" };
const BUSY = { status: 429 };
it("requires a classified temporary cause for every failure", () => {
	for (const error of [
		new Error("fetch failed", { cause: { code: "ECONNRESET" } }),
		{ errno: "40P01" },
		{ name: "TimeoutError" },
		{ code: "TIMEOUT" },
		new AggregateError([new DictionarySnapshotChangedError()]),
		new AggregateError([BUSY, { statusCode: 502 }]),
	]) {
		expect(shouldRetryJob(JOB, error)).toBe(true);
	}
	for (const error of [
		new AggregateError([BUSY, { code: "ENOENT" }]),
		new AggregateError([]),
		{ status: 403, cause: BUSY },
		{ name: "AbortError", cause: BUSY },
		{ name: "SchemaValidationError", cause: BUSY },
		new Error("503 ETIMEDOUT"),
		{ code: "23505" },
	]) {
		expect(shouldRetryJob(JOB, error)).toBe(false);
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
		expect(shouldRetryJob({ type }, BUSY)).toBe(false);
	}
	expect(shouldRetryJob({ ...JOB, retryCount: 3 }, BUSY)).toBe(false);
});

it("retries only classified configuration changes for additional media tickets", () => {
	const changed = new MediaConfigurationChangedError(
		"Processing configuration changed",
	);
	for (const type of ["processMedia", "generate_thumbnail", "auto_tagging"]) {
		expect(shouldRetryJob({ type }, changed)).toBe(true);
		expect(shouldRetryJob({ type }, new Error(changed.message))).toBe(false);
		expect(shouldRetryJob({ type }, BUSY)).toBe(false);
		expect(shouldRetryJob({ type, retryCount: 3 }, changed)).toBe(false);
	}
	expect(shouldRetryJob({ type: "import_upload" }, changed)).toBe(false);
});
