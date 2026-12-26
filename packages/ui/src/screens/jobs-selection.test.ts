import type { JobDto } from "@solid-imager/core/jobs";
import { describe, expect, it } from "vitest";
import {
	getRetryableJobIds,
	toggleAllJobSelection,
	toggleJobSelection,
} from "./jobs-selection";

const jobs: Pick<JobDto, "id" | "status">[] = [
	{
		id: "00000000-0000-4000-8000-000000000001",
		status: "failed",
	},
	{
		id: "00000000-0000-4000-8000-000000000002",
		status: "completed",
	},
	{
		id: "00000000-0000-4000-8000-000000000003",
		status: "failed",
	},
];

describe("job selection helpers", () => {
	it("returns only failed job ids", () => {
		expect(getRetryableJobIds(jobs)).toEqual([
			"00000000-0000-4000-8000-000000000001",
			"00000000-0000-4000-8000-000000000003",
		]);
	});

	it("excludes batch history, batch items and import requests from standalone Retry", () => {
		expect(
			getRetryableJobIds([
				{
					id: "parent",
					status: "failed",
					type: "bulk_tagging_parent",
					parentId: null,
				},
				{
					id: "embedding",
					status: "failed",
					type: "extract_embedding_batch",
					parentId: null,
				},
				{
					id: "child",
					status: "failed",
					type: "auto_tagging",
					parentId: "parent",
				},
				{
					id: "approval",
					status: "failed",
					type: "import_request",
					parentId: null,
				},
				{
					id: "standalone",
					status: "failed",
					type: "auto_tagging",
					parentId: null,
				},
			]),
		).toEqual(["standalone"]);
	});

	it("toggles an individual job", () => {
		const selected = new Set(["first"]);
		toggleJobSelection(selected, "second");
		expect(selected).toEqual(new Set(["first", "second"]));
		toggleJobSelection(selected, "first");
		expect(selected).toEqual(new Set(["second"]));
	});
	it("toggles retryable jobs while retaining selections on other pages", () => {
		const ids = getRetryableJobIds(jobs);
		const selected = new Set(["other"]);
		toggleAllJobSelection(selected, ids);
		expect(selected).toEqual(new Set(["other", ...ids]));
		toggleAllJobSelection(selected, ids);
		expect(selected).toEqual(new Set(["other"]));
	});
});
