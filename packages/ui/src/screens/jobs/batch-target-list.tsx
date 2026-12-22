import CircleAlert from "@lucide/solid/icons/triangle-exclamation-point";
import type { BatchTargets } from "@solid-imager/core/jobs";
import { t } from "@solid-imager/i18n";
import { useQuery } from "@tanstack/solid-query";
import {
	createMemo,
	createSignal,
	createUniqueId,
	For,
	Repeat,
	Show,
} from "solid-js";
import { Alert, AlertDescription } from "../../primitives/alert";
import { ErrorState } from "../../primitives/async-state";
import { jobTypeLabel } from "../../shared/display-labels";
import { Input } from "../../primitives/input";
import { Label } from "../../primitives/label";
import { PaginationControls } from "../../primitives/pagination-controls";
import { jobsQueryKeys } from "../../query-options/jobs-query";
import { readQueryData } from "../../shared/query-state";
import { LoadingRegion, Skeleton } from "../../primitives/skeleton";
import {
	Table,
	TableBody,
	TableCaption,
	TableCell,
	TableHead,
	TableHeader,
	TableRow,
} from "../../primitives/table";
import { ThumbnailImage } from "../../media/thumbnail-image";
import {
	type BuildThumbnailUrlArgs,
	createHttpThumbnailSource,
} from "../../media/thumbnail-source";
import { ImportStageProgress, JobStatusBadge } from "./job-progress";
import type { LoadTargets } from "./jobs-filters";

function BatchTargetsSkeleton() {
	return (
		<LoadingRegion label={t("status.loading")}>
			<div class="overflow-hidden rounded-md border border-border bg-card">
				<div class="h-9 border-border border-b bg-muted" />
				<div class="divide-y divide-border">
					<Repeat count={5}>
						{() => (
							<div class="flex items-center gap-3 px-3 py-2.5">
								<Skeleton class="size-12 shrink-0 rounded-md" />
								<div class="min-w-0 flex-1 space-y-1.5">
									<Skeleton class="h-4 w-3/4" />
									<Skeleton class="h-3 w-1/3" />
								</div>
								<Skeleton class="h-6 w-20 shrink-0 rounded-full" />
							</div>
						)}
					</Repeat>
				</div>
			</div>
		</LoadingRegion>
	);
}

function BatchTargetThumbnail(props: {
	target: BatchTargets["items"][number];
	buildUrl: (args: BuildThumbnailUrlArgs) => string;
}) {
	const source = createMemo(() => {
		const { mediaId, mediaSourceId, mediaModifiedAt } = props.target;
		if (!mediaId || !mediaSourceId || !mediaModifiedAt) return undefined;
		return createHttpThumbnailSource({
			buildUrl: props.buildUrl,
			mediaId,
			mediaSourceId,
			modifiedAt: mediaModifiedAt,
			defaultSize: 256,
		});
	});
	return (
		<div
			class="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted"
			aria-hidden="true"
		>
			<Show
				when={source()}
				fallback={<span class="text-xs text-muted-foreground">—</span>}
			>
				{(thumbnail) => (
					<ThumbnailImage
						alt=""
						fallback=""
						source={thumbnail()}
						class="size-12 object-cover"
						width={48}
						height={48}
						loading="lazy"
					/>
				)}
			</Show>
		</div>
	);
}

export function BatchTargetList(props: {
	active: boolean;
	onOpenMedia: (mediaSourceId: string, mediaId: string) => void;
	buildThumbnailUrl: (args: BuildThumbnailUrlArgs) => string;
	id: string;
	load: LoadTargets;
	upload?: (
		reservationId: string,
		filename: string,
		file: File,
	) => Promise<void>;
}) {
	const inputId = createUniqueId();
	const [page, setPage] = createSignal(1);
	const size = 25;
	const [submitting, setSubmitting] = createSignal<string>();
	const [inputError, setInputError] = createSignal<string>();
	const sendFile = async (
		reservation: string,
		filename: string,
		file: File,
	) => {
		if (!props.upload || submitting()) return;
		setSubmitting(reservation);
		setInputError(undefined);
		try {
			await props.upload(reservation, filename, file);
			await query.refetch();
		} catch {
			setInputError(t("index.uploadFailed"));
		} finally {
			setSubmitting(undefined);
		}
	};
	const query = useQuery(() => {
		const { id, load } = props;
		const currentPage = page();
		return {
			queryKey: [...jobsQueryKeys.targets(id), currentPage],
			queryFn: ({ signal }) => load(id, (currentPage - 1) * size, size, signal),
		};
	});
	return (
		<section
			class="@container min-w-0 [&>div:has(table)]:overflow-visible"
			aria-label={t("jobsScreen.batchTargets")}
		>
			<Show when={inputError()}>
				{(error) => (
					<Alert class="mb-3" variant="destructive">
						<CircleAlert aria-hidden="true" size={16} />
						<AlertDescription class="break-words">{error()}</AlertDescription>
					</Alert>
				)}
			</Show>
			<Show when={query.isPending}>
				<BatchTargetsSkeleton />
			</Show>
			<Show when={query.isError}>
				<ErrorState
					description={t("jobsScreen.checkYourConnectionAndTryAgain")}
					onRetry={() => void query.refetch()}
					title={t("jobsScreen.couldNotLoadBatchTargets")}
				/>
			</Show>
			<Show when={readQueryData(query)}>
				{(data) => (
					<>
						<Show when={data().stages}>
							{(stages) => (
								<ImportStageProgress stages={stages()} active={props.active} />
							)}
						</Show>
						<h3 class="mb-3 font-semibold text-base">
							{t("jobsScreen.batchTargets")}
						</h3>
						<div class="overflow-clip rounded-md border border-border bg-card">
							<Table class="table-fixed">
								<TableCaption class="sr-only">
									{t("jobsScreen.batchTargets")}
								</TableCaption>

								<TableHeader class="sticky top-0 z-10 border-border border-b bg-muted text-xs text-muted-foreground">
									<TableRow class="hover:bg-transparent">
										<TableHead class="h-auto py-2.5 font-medium" scope="col">
											{t("jobsScreen.target")}
										</TableHead>
										<TableHead
											class="hidden h-auto w-40 py-2.5 font-medium @xl:table-cell"
											scope="col"
										>
											{t("jobsScreen.currentStage")}
										</TableHead>
										<TableHead
											class="h-auto w-28 py-2.5 font-medium"
											scope="col"
										>
											{t("jobsScreen.status")}
										</TableHead>
									</TableRow>
								</TableHeader>
								<TableBody>
									<For
										each={data().items}
										fallback={
											<TableRow>
												<TableCell colspan={3}>
													{t("jobsScreen.noRecordedTargets")}
												</TableCell>
											</TableRow>
										}
									>
										{(item) => (
											<TableRow>
												<TableCell class="wrap-anywhere px-2">
													<Show
														when={item.mediaSourceId && item.mediaId}
														fallback={<span>{item.label}</span>}
													>
														<button
															type="button"
															class="flex w-full min-w-0 cursor-pointer items-center gap-2 rounded text-left text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring"
															aria-label={t("jobsScreen.openTargetMedia", {
																name: item.label,
															})}
															onClick={() => {
																if (item.mediaSourceId && item.mediaId)
																	props.onOpenMedia(
																		item.mediaSourceId,
																		item.mediaId,
																	);
															}}
														>
															<BatchTargetThumbnail
																target={item}
																buildUrl={props.buildThumbnailUrl}
															/>
															<span class="min-w-0 wrap-anywhere">
																{item.label}
															</span>
														</button>
													</Show>
													<Show when={item.stage}>
														{(stage) => (
															<div class="mt-1 text-xs text-muted-foreground @xl:hidden">
																{jobTypeLabel(stage())}
															</div>
														)}
													</Show>
													<Show when={props.upload && item.uploadReservationId}>
														{(reservation) => (
															<Label for={`${inputId}-${reservation()}`}>
																{t("jobsScreen.chooseRetryFile", {
																	filename: item.label,
																})}
																<Input
																	type="file"
																	id={`${inputId}-${reservation()}`}
																	disabled={!!submitting()}
																	onChange={(event) => {
																		const file = event.currentTarget.files?.[0];
																		event.currentTarget.value = "";
																		if (file)
																			void sendFile(
																				reservation(),
																				item.label,
																				file,
																			);
																	}}
																/>
															</Label>
														)}
													</Show>
												</TableCell>
												<TableCell class="hidden text-xs text-muted-foreground @xl:table-cell">
													{item.stage ? jobTypeLabel(item.stage) : "—"}
												</TableCell>
												<TableCell>
													{item.skipped ? (
														t("jobsScreen.skipped")
													) : (
														<Show
															when={item.status}
															fallback={t("jobsScreen.itemOutcomeUnavailable")}
														>
															{(status) => <JobStatusBadge status={status()} />}
														</Show>
													)}
												</TableCell>
											</TableRow>
										)}
									</For>
								</TableBody>
							</Table>
						</div>
						<Show when={data().total > size}>
							<PaginationControls
								currentPage={page()}
								totalPages={Math.ceil(data().total / size)}
								onPageChange={setPage}
							/>
						</Show>
					</>
				)}
			</Show>
		</section>
	);
}
