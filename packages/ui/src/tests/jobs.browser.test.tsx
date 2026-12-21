import type { JobEvent } from "@solid-imager/core/events";
import type { JobDto } from "@solid-imager/core/jobs";
import { QueryClient } from "@tanstack/solid-query";
import { createSignal, flush } from "solid-js";
import { assert, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { useBatchJobEvents } from "../hooks/use-batch-job-events";
import { JobsTable } from "../screens/jobs/jobs-table";
import { renderComponent } from "./render-component";

test("switches active jobs without reopening the event stream", async ({
	onTestFinished,
}) => {
	const [active, setActive] = createSignal<string | null>("A");
	const gate = Promise.withResolvers<void>();
	async function* events(): AsyncIterable<JobEvent> {
		await gate.promise;
		yield { event: "job-completed", data: { jobId: "A" } };
		yield { event: "job-completed", data: { jobId: "B" } };
	}
	const open = vi.fn(async (signal: AbortSignal) => {
		signal.addEventListener("abort", () => gate.resolve());
		return events();
	});
	const completed = vi.fn();
	onTestFinished(
		renderComponent(() => {
			useBatchJobEvents(
				active,
				{
					handleJobCompleted: completed,
					handleJobProgress: vi.fn(),
					handleJobFailed: vi.fn(),
				},
				open,
			);
			return null;
		}),
	);
	flush();
	expect(open).toHaveBeenCalledOnce();
	const signal = open.mock.calls[0][0];
	setActive("B");
	flush();
	expect(open).toHaveBeenCalledOnce();
	expect(signal.aborted).toBe(false);
	gate.resolve();
	await expect.poll(() => completed.mock.calls).toEqual([[{ jobId: "B" }]]);
	setActive(null);
	flush();
	expect(signal.aborted).toBe(true);
});

test("buffers immediate events until the job is known and reports stream lifecycle", async ({
	onTestFinished,
}) => {
	const [active, setActive] = createSignal<string | null>(null);
	const completed = vi.fn();
	const onConnected = vi.fn();
	const onDisconnected = vi.fn();
	async function* events(): AsyncIterable<JobEvent> {
		yield { event: "job-completed", data: { jobId: "early" } };
	}
	onTestFinished(
		renderComponent(() => {
			useBatchJobEvents(
				active,
				{
					handleJobCompleted: completed,
					handleJobProgress: vi.fn(),
					handleJobFailed: vi.fn(),
				},
				async () => events(),
				{ subscribeImmediately: true, onConnected, onDisconnected },
			);
			return null;
		}),
	);
	await expect.poll(() => onDisconnected.mock.calls.length).toBe(1);
	expect(onConnected).toHaveBeenCalledOnce();
	expect(completed).not.toHaveBeenCalled();
	setActive("early");
	flush();
	expect(completed).toHaveBeenCalledWith({ jobId: "early" });
});

function deepFreeze(value: object) {
	for (const child of Object.values(value)) {
		if (child && typeof child === "object") deepFreeze(child);
	}
	Object.freeze(value);
}

test("updates projected progress without mutating frozen query cache rows", async ({
	onTestFinished,
}) => {
	await page.viewport(1024, 768);
	const client = new QueryClient();
	onTestFinished(() => client.clear());
	const job: JobDto = {
		id: crypto.randomUUID(),
		type: "batch_ccip_parent",
		status: "in_progress",
		createdAt: new Date(),
		updatedAt: new Date(),
		mediaSourceId: null,
		parentId: null,
		error: null,
		cancelRequestedAt: null,
		cancelledAt: null,
		attemptCount: 1,
		startedAt: null,
		finishedAt: null,
		targetMediaId: null,
		targetMediaModifiedAt: null,
		progress: { processed: 1, failed: 0, total: 10 },
		artifact: null,
	};
	const key = ["jobs"];
	const initial = [job, { ...job, id: crypto.randomUUID(), progress: null }];
	client.setQueryData(key, initial);
	const cached = client.getQueryData<JobDto[]>(key);
	assert.isDefined(cached);
	deepFreeze(cached);
	const before = structuredClone(cached);
	const [jobs, setJobs] = createSignal(cached);
	onTestFinished(
		renderComponent(() => (
			<div class="@container/jobs-list">
				<JobsTable
					compact={false}
					jobs={jobs()}
					onSelect={vi.fn()}
					onToggleSelect={vi.fn()}
					buildThumbnailUrl={() => ""}
					selectedJobId={null}
					selectedJobIds={new Set<string>()}
				/>
			</div>
		)),
	);
	await expect.element(page.getByText("1/10")).toBeVisible();
	client.setQueryData(key, [
		{ ...job, progress: { processed: 7, failed: 0, total: 10 } },
		cached[1],
	]);
	const updated = client.getQueryData<JobDto[]>(key);
	assert.isDefined(updated);
	deepFreeze(updated);
	setJobs(updated);
	await expect.element(page.getByText("7/10")).toBeVisible();
	expect(cached).toEqual(before);
	expect(updated[1]).toBe(cached[1]);
	expect(updated[0].progress?.processed).toBe(7);
});
