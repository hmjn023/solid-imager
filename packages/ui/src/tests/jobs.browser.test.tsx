import type { JobEvent } from "@solid-imager/core/events";
import type { JobDto } from "@solid-imager/core/jobs";
import { t } from "@solid-imager/i18n";
import {
	QueryClient,
	QueryClientProvider,
	useQuery,
} from "@tanstack/solid-query";
import { createSignal, flush } from "solid-js";
import { assert, expect, test, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { useBatchJobEvents } from "../hooks/use-batch-job-events";
import { useJobsQueryEvents } from "../hooks/use-jobs-query-events";
import { jobsQueryKeys } from "../query-options/jobs-query";
import { readQueryData } from "../shared/query-state";
import { JobsInspector } from "../screens/jobs/jobs-inspector";
import { JobsScreen } from "../screens/jobs-screen";
import { JobsTable } from "../screens/jobs/jobs-table";
import { renderComponent } from "./render-component";

test.for(["error", "close"])(
	"refreshes job status, targets and badge after reconnect without replay (%s)",
	async (reason, { onTestFinished }) => {
		const client = new QueryClient();
		const disconnect = Promise.withResolvers<JobEvent[]>();
		const stop = Promise.withResolvers<void>();
		let connections = 0;
		async function* stream(): AsyncIterable<JobEvent> {
			if (connections === 1) yield* await disconnect.promise;
			else await stop.promise;
		}
		const keys = [
			jobsQueryKeys.infinite({}),
			jobsQueryKeys.detail("batch"),
			[...jobsQueryKeys.targets("batch"), 1],
			[...jobsQueryKeys.all(), "badge"],
		];
		const load = vi.fn(async () => (connections < 2 ? "running" : "done"));
		function Status() {
			useJobsQueryEvents(async (signal) => {
				connections++;
				signal.addEventListener("abort", () => stop.resolve());
				return stream();
			});
			const queries = keys.map((queryKey) =>
				useQuery(() => ({ queryKey, queryFn: load })),
			);
			return <output>{queries.map((q) => readQueryData(q)).join(" ")}</output>;
		}
		onTestFinished(() => client.clear());
		onTestFinished(
			renderComponent(() => (
				<QueryClientProvider client={client}>
					<Status />
				</QueryClientProvider>
			)),
		);
		await expect
			.element(page.getByText("running running running running"))
			.toBeVisible();
		expect(load).toHaveBeenCalledTimes(4);
		if (reason === "error") disconnect.reject(new Error("Stream interrupted"));
		else disconnect.resolve([]);
		await expect.element(page.getByText("done done done done")).toBeVisible();
		expect(connections).toBe(2);
		expect(load).toHaveBeenCalledTimes(8);
	},
);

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
	const job = makeJob();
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

function makeJob(): JobDto {
	return {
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
}

function renderJobs(jobs: JobDto[], pending = () => false) {
	const job = jobs[0];
	const [selected, setSelected] = createSignal<string>();
	const onBulkAction = vi.fn();
	const onOpenMedia = vi.fn();
	const ready = {
		phase: "data",
		fetchState: "idle",
		error: undefined,
	} as const;
	const dispose = renderComponent(() => (
		<JobsScreen
			onOpenMedia={onOpenMedia}
			inspection={{
				id: selected,
				select: setSelected,
				clear: () => setSelected(undefined),
				job: () => jobs.find((row) => row.id === selected()),
				failed: () => false,
				retry: vi.fn(),
			}}
			jobs={() => (pending() ? [] : jobs)}
			state={() =>
				pending()
					? { ...ready, phase: "pending", data: undefined }
					: { ...ready, data: { items: jobs, total: jobs.length } }
			}
			jobTypes={() => ({ ...ready, data: [job.type] })}
			buildThumbnailUrl={() => ""}
			isRefreshing={() => false}
			onRefresh={vi.fn()}
			onRetry={vi.fn()}
			onBulkAction={onBulkAction}
			onCancel={vi.fn()}
			onDownload={vi.fn()}
			status={() => undefined}
			onStatusChange={vi.fn()}
			type={() => undefined}
			onTypeChange={vi.fn()}
			onRetryTypes={vi.fn()}
			hasMore={() => false}
			isLoadingMore={() => false}
			loadMoreError={() => false}
			onLoadMore={vi.fn()}
		/>
	));
	return { dispose, setSelected, onBulkAction, onOpenMedia };
}

test("keeps the jobs list beside the inspector and restores focus on close", async ({
	onTestFinished,
}) => {
	await page.viewport(1440, 900);
	const job = makeJob();
	const [pending, setPending] = createSignal(true);
	const { dispose, setSelected } = renderJobs([job], pending);
	onTestFinished(dispose);
	const filters = page.getByRole("tablist");
	const row = page.getByRole("button", { name: new RegExp(job.id) });
	await expect.element(filters).toBeVisible();
	const filterLeft = filters.element().getBoundingClientRect().left;
	const skeleton = page.getByRole("heading", {
		name: t("jobsScreen.jobDetails"),
	});
	await expect.element(skeleton).toBeVisible();
	const panelLeft = skeleton
		.element()
		.parentElement?.getBoundingClientRect().left;
	setPending(false);
	await expect.element(row).toHaveAttribute("aria-pressed", "true");
	const detail = page.getByRole("complementary");
	await expect.element(detail).toBeVisible();
	await expect.element(filters).toBeVisible();
	await expect
		.element(
			page.getByRole("combobox", { name: t("jobsScreen.bulkJobAction") }),
		)
		.toBeVisible();
	const bounds = detail.element().getBoundingClientRect();
	expect(bounds.left).toBeGreaterThan(
		row.element().getBoundingClientRect().right,
	);
	expect(bounds.width).toBeLessThan(500);
	expect(bounds.left).toBe(panelLeft);
	setSelected(job.id);
	flush();
	setSelected(undefined);
	await expect.element(detail).toBeVisible();
	await expect.element(filters).toBeVisible();
	setSelected(job.id);
	await detail
		.getByRole("button", { name: t("jobsScreen.closeDetails") })
		.click();
	await expect.element(filters).toBeVisible();
	await expect.element(row).toHaveFocus();
	await expect.element(detail).not.toBeInTheDocument();
	expect(filters.element().getBoundingClientRect().left).toBe(filterLeft);
	expect(skeleton.element().parentElement?.getBoundingClientRect().left).toBe(
		panelLeft,
	);
});

test("limits each bulk operation to eligible jobs and confirms deletion", async ({
	onTestFinished,
}) => {
	await page.viewport(1440, 900);
	const running = { ...makeJob(), type: "auto_tagging" };
	const failed: JobDto = {
		...makeJob(),
		type: "auto_tagging",
		status: "failed",
	};
	const completed: JobDto = { ...makeJob(), status: "completed" };
	const { dispose, onBulkAction } = renderJobs([
		running,
		failed,
		completed,
		{ ...running, id: crypto.randomUUID(), cancelRequestedAt: new Date() },
	]);
	onTestFinished(dispose);
	const menu = page.getByRole("combobox", {
		name: t("jobsScreen.bulkJobAction"),
	});
	const apply = page.getByRole("button", {
		name: t("actions.apply"),
		exact: true,
	});
	const all = page.getByText(t("jobsScreen.selectAllJobs"), { exact: true });
	await all.click();
	await menu.click();
	await page
		.getByRole("option", { name: t("jobsScreen.retryFailedJobs") })
		.click();
	await apply.click();
	expect(onBulkAction).toHaveBeenCalledWith("retry", [failed.id]);
	await menu.click();
	await page.getByRole("option", { name: t("jobsScreen.cancelJob") }).click();
	await all.click();
	await apply.click();
	expect(onBulkAction).toHaveBeenCalledWith("cancel", [running.id]);
	await menu.click();
	await page.getByRole("option", { name: t("jobsScreen.deleteJob") }).click();
	await all.click();
	await apply.click();
	const dialog = page.getByRole("alertdialog");
	const keep = dialog.getByRole("button", { name: t("actions.cancel") });
	await expect.element(keep).toHaveFocus();
	await keep.click();
	expect(onBulkAction).toHaveBeenCalledTimes(2);
	await apply.click();
	await dialog.getByRole("button", { name: t("actions.delete") }).click();
	expect(onBulkAction).toHaveBeenCalledWith("delete", [
		failed.id,
		completed.id,
	]);
});

test.for([390, 1440])(
	"opens the selected job's media at %ipx",
	async (width, { onTestFinished }) => {
		await page.viewport(width, 844);
		const job = {
			...makeJob(),
			type: "auto_tagging",
			mediaSourceId: crypto.randomUUID(),
			targetMediaId: crypto.randomUUID(),
		};
		const other = makeJob();
		const { dispose, onOpenMedia } = renderJobs([other, job]);
		onTestFinished(dispose);
		const row = page.getByRole("button", { name: new RegExp(job.id) });
		if (width > 1024) {
			await page.getByRole("button", { name: new RegExp(other.id) }).click();
			await expect.element(page.getByRole("complementary")).toBeVisible();
			await expect
				.element(page.getByRole("button", { name: t("jobsScreen.openMedia") }))
				.not.toBeInTheDocument();
		}
		await row.click();
		const detail = page.getByRole("complementary");
		if (width < 1024)
			await expect.element(page.getByRole("dialog")).toBeVisible();
		await detail
			.getByRole("button", { name: t("jobsScreen.openMedia") })
			.click();
		expect(onOpenMedia).toHaveBeenCalledWith(
			job.mediaSourceId,
			job.targetMediaId,
			job.id,
			0,
		);
		if (width < 1024) {
			await userEvent.keyboard("{Escape}");
			await expect.element(detail).not.toBeInTheDocument();
			await expect.element(row).toHaveFocus();
		}
	},
);

test("inspects legacy cancelled CCIP targets and opens only existing media", async ({
	onTestFinished,
}) => {
	const client = new QueryClient();
	const open = vi.fn();
	const target = {
		mediaId: crypto.randomUUID(),
		mediaSourceId: crypto.randomUUID(),
		mediaModifiedAt: null,
		status: null,
		skipped: false,
		stage: null,
		label: "image.png",
	};
	onTestFinished(() => client.clear());
	onTestFinished(
		renderComponent(() => (
			<QueryClientProvider client={client}>
				<JobsInspector
					job={{ ...makeJob(), status: "cancelled" }}
					onClose={vi.fn()}
					onDownload={vi.fn()}
					onCancel={vi.fn()}
					onRetry={vi.fn()}
					buildThumbnailUrl={() => ""}
					onOpenMedia={open}
					loadTargets={async () => ({
						total: 2,
						items: [target, { ...target, label: "missing.png", mediaId: null }],
					})}
				/>
			</QueryClientProvider>
		)),
	);
	await page.getByRole("button", { name: /image.png/ }).click();
	expect(document.querySelector('[data-job-action="retry"]')).toBeNull();
	expect(open).toHaveBeenCalledWith(target.mediaSourceId, target.mediaId);
	await expect.element(page.getByText("missing.png")).toBeVisible();
	await expect
		.element(page.getByRole("button", { name: /missing.png/ }))
		.not.toBeInTheDocument();
});
