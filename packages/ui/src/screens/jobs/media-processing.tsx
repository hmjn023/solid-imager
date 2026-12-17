import type { AppContractClient } from "@solid-imager/core/contract";
import type {
	ProcessingList,
	ProcessingTarget,
} from "@solid-imager/core/processing";
import { t } from "@solid-imager/i18n";
import { useQuery } from "@tanstack/solid-query";
import { createSignal, For, Show, createUniqueId } from "solid-js";
import { Button } from "../../primitives/button";
import { readQueryData } from "../../shared/query-state";

const statusLabel = (status: NonNullable<ProcessingList["status"]>) =>
	status === "failed" ? t("status.failed") : t(`processing.${status}`);
const taskLabel = (kind: ProcessingTarget["kind"]) =>
	kind === "tagging"
		? t("jobTypes.auto_tagging")
		: kind === "thumbnail"
			? t("types.thumbnails")
			: t(`processing.${kind}`);
export type ProcessingClient = Pick<
	AppContractClient["jobs"],
	"processing" | "retryProcessing" | "processingSummary"
>;
export function MediaProcessingPanel(props: { client: ProcessingClient }) {
	const [open, setOpen] = createSignal(false);
	const id = createUniqueId();
	const [status, setStatus] = createSignal<ProcessingList["status"]>();
	const [regions, setRegions] = createSignal(false);
	const [offset, setOffset] = createSignal(0);
	const summary = useQuery(() => {
		const client = props.client;
		return {
			queryKey: ["jobs", "processingSummary"],
			queryFn: ({ signal }) => client.processingSummary({}, { signal }),
			refetchInterval: 30000,
			refetchIntervalInBackground: false,
		};
	});
	function filter(region: boolean, value: ProcessingList["status"]) {
		setRegions(region);
		setStatus(value);
		setOffset(0);
		setOpen(true);
	}

	return (
		<section class="mb-4 min-w-0 rounded-md border border-border bg-card p-3">
			<Button
				variant="outline"
				size="sm"
				aria-expanded={open()}
				aria-controls={id}
				onClick={() => setOpen(!open())}
			>
				{t("processing.title")}
			</Button>
			<Show when={readQueryData(summary)}>
				{(data) => (
					<For each={["media", "regions"] as const}>
						{(scope) => (
							<For each={["failed", "unverified"] as const}>
								{(state) => (
									<Show when={data()[scope][state] > 0}>
										<Button
											size="sm"
											variant="ghost"
											class={
												state === "failed"
													? "text-destructive hover:text-destructive tabular-nums"
													: "text-muted-foreground tabular-nums"
											}
											onClick={() => filter(scope === "regions", state)}
										>
											<span
												class={
													state === "failed"
														? "rounded-md bg-destructive/10 px-2 py-1"
														: "rounded-md bg-muted px-2 py-1"
												}
											>
												{t(
													scope === "media"
														? "processing.mediaCount"
														: "processing.regionCount",
													{
														status: statusLabel(state),
														count: data()[scope][state],
													},
												)}
											</span>
										</Button>
									</Show>
								)}
							</For>
						)}
					</For>
				)}
			</Show>
			<div id={id}>
				<Show when={open()}>
					<ProcessingRows
						client={props.client}
						status={status()}
						regions={regions()}
						offset={offset()}
						setOffset={setOffset}
						filter={filter}
						refreshSummary={() => void summary.refetch()}
					/>
				</Show>
			</div>
		</section>
	);
}

function ProcessingRows(props: {
	client: ProcessingClient;
	status: ProcessingList["status"];
	regions: boolean;
	offset: number;
	setOffset: (value: number) => void;
	filter: (regions: boolean, status: ProcessingList["status"]) => void;
	refreshSummary: () => void;
}) {
	const status = () => props.status,
		regions = () => props.regions,
		offset = () => props.offset;
	const [busy, setBusy] = createSignal(false);
	const [failed, setFailed] = createSignal(false);
	const query = useQuery(() => {
		const client = props.client;
		const input = { status: status(), offset: offset(), regions: regions() };
		return {
			queryKey: ["jobs", "processing", input],
			queryFn: ({ signal }) => client.processing(input, { signal }),
			refetchInterval: 5000,
			refetchIntervalInBackground: false,
		};
	});
	const page = () => readQueryData(query);
	async function retry(target: ProcessingTarget) {
		setBusy(true);
		setFailed(false);
		try {
			const { mediaId, kind, revision, regionId } = target;
			setFailed(
				!(await props.client.retryProcessing({
					mediaId,
					kind,
					revision,
					regionId,
				})),
			);
			props.refreshSummary();
			await query.refetch();
		} catch {
			setFailed(true);
		} finally {
			setBusy(false);
		}
	}
	const filters = [
		undefined,
		"pending",
		"in_progress",
		"failed",
		"unverified",
		"ready",
	] as const;
	return (
		<div class="mt-3 space-y-2 text-sm">
			<div class="flex flex-wrap gap-1">
				<Button
					size="sm"
					variant="outline"
					class={
						regions()
							? "border-primary bg-accent text-primary hover:bg-accent hover:text-primary"
							: ""
					}
					aria-pressed={regions()}
					onClick={() => {
						props.filter(!regions(), status());
					}}
				>
					{t("processing.regions")}
				</Button>
				<For each={filters}>
					{(filter) => (
						<Button
							size="sm"
							variant="outline"
							class={
								filter === status()
									? "border-primary bg-accent text-primary hover:bg-accent hover:text-primary"
									: ""
							}
							aria-pressed={filter === status()}
							onClick={() => {
								props.filter(regions(), filter);
							}}
						>
							{filter ? statusLabel(filter) : t("jobsScreen.all")}
						</Button>
					)}
				</For>
				<Button
					size="sm"
					variant="outline"
					onClick={() => {
						props.refreshSummary();
						void query.refetch().then((result) => {
							if (result.isSuccess) setFailed(false);
						});
					}}
				>
					{t("actions.refresh")}
				</Button>
			</div>
			<Show when={failed() || query.isError}>
				<p role="alert" class="text-destructive">
					{t("processing.error")}
				</p>
			</Show>
			<Show when={query.isPending}>{t("status.loading")}</Show>
			<Show when={page()}>
				{(data) => (
					<>
						<ul class="divide-y divide-border">
							<For
								each={data().items}
								fallback={<li>{t("processing.empty")}</li>}
							>
								{(item) => (
									<li class="flex min-w-0 flex-wrap items-center gap-2 py-2">
										<div class="min-w-0 flex-1 basis-48">
											<p class="truncate font-medium" title={item.fileName}>
												{item.fileName}
											</p>
											<p
												class="truncate text-xs text-muted-foreground"
												title={item.regionId ?? item.mediaId}
											>
												{item.regionId ?? item.mediaId}
											</p>
										</div>
										<div class="min-w-0 flex-1 basis-48">
											<p>
												{item.regionId && item.kind === "ccip"
													? t("processing.regionCcip")
													: taskLabel(item.kind)}{" "}
												<span
													class={
														item.status === "failed"
															? "rounded-md bg-destructive/10 px-2 text-xs text-destructive"
															: "rounded-md bg-muted px-2 text-xs"
													}
												>
													{statusLabel(item.status)}
												</span>
											</p>
											<p class="text-xs text-muted-foreground">
												{t("processing.attempts", { count: item.attemptCount })}
												<Show when={item.availableAt}>
													{(date) =>
														t("processing.due", {
															date: new Date(date()).toLocaleString(),
														})
													}
												</Show>
											</p>
											<Show when={item.failure}>
												{(reason) => (
													<p class="text-xs text-destructive">
														{t(`processing.reason.${reason()}`)}
													</p>
												)}
											</Show>
										</div>
										<Show
											when={
												!item.ticketId &&
												(item.status === "failed" ||
													item.status === "unverified")
											}
										>
											<Button
												size="sm"
												disabled={busy()}
												variant="outline"
												onClick={() => void retry(item)}
											>
												{item.status === "failed"
													? t("actions.retry")
													: t("processing.run")}
											</Button>
										</Show>
										<Show when={item.ticketId && item.status === "failed"}>
											<span class="text-xs">{t("processing.parent")}</span>
										</Show>
									</li>
								)}
							</For>
						</ul>
						<div class="flex items-center justify-end gap-2">
							<Button
								variant="outline"
								size="sm"
								disabled={!offset()}
								onClick={() => props.setOffset(Math.max(0, offset() - 25))}
							>
								{t("actions.previous")}
							</Button>
							<Button
								variant="outline"
								size="sm"
								disabled={!data().hasMore}
								onClick={() => props.setOffset(offset() + 25)}
							>
								{t("actions.next")}
							</Button>
						</div>
					</>
				)}
			</Show>
		</div>
	);
}
