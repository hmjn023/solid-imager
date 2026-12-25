import ArrowLeft from "@lucide/solid/icons/arrow-left";
import { t } from "@solid-imager/i18n";
import { mediaThumbnailPath } from "@solid-imager/core/http";
import {
	STATISTICS_PAGE_SIZE,
	type LibraryStatistics,
	type StatisticsRequest,
	type StatisticsSelection,
} from "@solid-imager/core/statistics";
import { useQuery } from "@tanstack/solid-query";
import { Link, useLocation } from "@tanstack/solid-router";
import {
	createEffect,
	createSignal,
	For,
	Match,
	onSettled,
	Show,
	Switch,
	untrack,
} from "solid-js";
import {
	EmptyState,
	ErrorState,
	OfflineState,
} from "../primitives/async-state";
import { Button } from "../primitives/button";
import { Card } from "../primitives/card";
import { saveMediaContext } from "../media/media-context";
import {
	statisticsPeriod,
	statisticsQueryOptions,
} from "../query-options/statistics-query";
import {
	CardGridSkeleton,
	LoadingRegion,
	MediaGridSkeleton,
	Skeleton,
} from "../primitives/skeleton";
import { ThumbnailImage } from "../media/thumbnail-image";
import { ToggleGroup, ToggleGroupItem } from "../primitives/toggle-group";
import {
	ManagementHeader,
	ManagementScreen,
	ManagementScrollArea,
} from "../workspace/management-layout";
import { SearchTokenChip } from "../workspace/search-token-chip";
import {
	ImportTrend,
	MediaComposition,
	ModelFavorites,
	Ranking,
} from "./statistics/charts";

export {
	STATISTICS_TIME_ZONE_COOKIE,
	statisticsQueryOptions,
} from "../query-options/statistics-query";

const RESULTS_GRID =
	"grid grid-cols-2 gap-3 text-sm @md:grid-cols-3 @2xl:grid-cols-4 @4xl:grid-cols-5 @6xl:grid-cols-6";

export function StatisticsScreen(props: {
	selection: StatisticsSelection;
	initialTimeZone?: string;
	onTimeZoneResolved?: (timeZone: string) => void;
	change: (selection: StatisticsSelection) => void;
	load: (
		request: StatisticsRequest,
		signal: AbortSignal,
	) => Promise<LibraryStatistics>;
}) {
	const location = useLocation();
	const [cumulative, setCumulative] = createSignal(false);
	// The server value only seeds the query until the browser resolves its time zone.
	const initialTimeZone = untrack(() => props.initialTimeZone);
	const [timeZone, setTimeZone] = createSignal(initialTimeZone);
	onSettled(() => {
		const browserTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
		if (browserTimeZone !== initialTimeZone)
			props.onTimeZoneResolved?.(browserTimeZone);
		setTimeZone(browserTimeZone);
	});
	const isFiltered = () =>
		Boolean(
			props.selection.bucket ||
			props.selection.ipId ||
			props.selection.characterId,
		);
	const period = () => statisticsPeriod(props.selection);
	const query = useQuery(() => ({
		...statisticsQueryOptions(props.selection, timeZone() ?? "UTC", props.load),
		enabled: timeZone() !== undefined,
	}));
	const recent = () => period() === "recent";
	const periodLabel = () => {
		const bucket = props.selection.bucket;
		if (bucket) return recent() ? bucket : bucket.slice(0, 7);
		return recent()
			? t("statisticsScreen.last30Days")
			: t("statisticsScreen.allTime");
	};
	const setBucket = (bucket: string) =>
		props.change({
			period: period(),
			bucket: bucket === props.selection.bucket ? undefined : bucket,
		});
	const setIp = (ipId: string) =>
		props.change({
			period: period(),
			bucket: props.selection.bucket,
			ipId: ipId === props.selection.ipId ? undefined : ipId,
		});
	const setCharacter = (id: string) =>
		props.change({
			...props.selection,
			period: period(),
			page: undefined,
			characterId: props.selection.characterId === id ? undefined : id,
		});
	const total = () =>
		readQueryData(query)?.mediaTypes.reduce(
			(sum, item) => sum + item.count,
			0,
		) ?? 0;
	const page = () => props.selection.page ?? 0;
	let scrollArea: HTMLDivElement | undefined;
	// Wait for the new query before moving focus, including on history navigation.
	let previous: StatisticsSelection | undefined;
	createEffect(
		() => readQueryData(query) && props.selection,
		(selection) => {
			if (!selection) return;
			const from = previous;
			previous = selection;
			if (!from || !scrollArea) return;
			const returning =
				statisticsPeriod(from) === statisticsPeriod(selection) &&
				from.bucket === selection.bucket;
			const rank =
				returning &&
				(from.ipId && !selection.ipId && !selection.characterId
					? `ip-${from.ipId}`
					: from.characterId &&
						  !selection.characterId &&
						  from.ipId === selection.ipId
						? `character-${from.characterId}`
						: undefined);
			const row =
				rank &&
				scrollArea.querySelector<HTMLElement>(`[data-ranking="${rank}"]`);
			if (row) {
				row.focus({ preventScroll: true });
				row.scrollIntoView({ block: "center" });
				return;
			}
			scrollArea.scrollTop = 0;
			scrollArea
				.querySelector<HTMLElement>("[data-statistics-results]")
				?.focus({ preventScroll: true });
		},
	);
	const retry = () => {
		void query.refetch();
	};
	return (
		<ManagementScreen
			header={
				<ManagementHeader
					title={t("statisticsScreen.libraryStatistics")}
					description={t(
						"statisticsScreen.reviewImportTrendsAndBreakdownsSelectADateOr",
					)}
					actions={
						<ToggleGroup
							aria-label={t("statisticsScreen.reportingPeriod")}
							class="inline-flex shrink-0 gap-0.5 rounded-lg border border-border bg-muted p-0.5"
							onChange={(next) => {
								if (next === "recent" || next === "all") {
									props.change({ period: next });
								}
							}}
							value={period()}
						>
							<ToggleGroupItem
								class="h-11 whitespace-nowrap px-2.5 text-xs data-[pressed]:bg-accent data-[pressed]:text-primary data-[pressed]:ring-1 data-[pressed]:ring-inset data-[pressed]:ring-primary data-[pressed]:hover:bg-accent data-[pressed]:hover:text-primary sm:h-8 sm:px-3"
								value="recent"
							>
								{t("statisticsScreen.last30Days")}
							</ToggleGroupItem>
							<ToggleGroupItem
								class="h-11 whitespace-nowrap px-2.5 text-xs data-[pressed]:bg-accent data-[pressed]:text-primary data-[pressed]:ring-1 data-[pressed]:ring-inset data-[pressed]:ring-primary data-[pressed]:hover:bg-accent data-[pressed]:hover:text-primary sm:h-8 sm:px-3"
								value="all"
							>
								{t("statisticsScreen.allTime")}
							</ToggleGroupItem>
						</ToggleGroup>
					}
				/>
			}
		>
			<ManagementScrollArea
				ref={(element) => {
					scrollArea = element;
				}}
				class="@container space-y-4 px-3 py-4 sm:px-4 lg:px-6 lg:py-5 xl:px-8"
			>
				<Switch>
					<Match when={readQueryData(query)}>
						{(data) => (
							<>
								<Show when={isFiltered()}>
									<Card class="min-w-0 p-4 shadow-none motion-safe:starting:opacity-75 motion-safe:transition-opacity sm:p-5">
										<div class="mb-3 flex flex-wrap items-center justify-between gap-2">
											<div class="flex flex-wrap items-center gap-2">
												<h2
													data-statistics-results
													tabindex={-1}
													class="scroll-mt-4 text-base font-semibold tracking-tight focus-visible:outline-ring"
												>
													{t("statisticsScreen.matchingMedia")}
												</h2>
												<span class="rounded-md bg-accent px-2 py-1 text-sm font-semibold tabular-nums text-primary">
													{t("charts.valueItems", {
														value0: total().toLocaleString(),
													})}
												</span>
											</div>
											<Show
												when={
													props.selection.characterId || props.selection.ipId
												}
											>
												<Button
													variant="ghost"
													size="sm"
													onClick={() => {
														if (props.selection.characterId)
															setCharacter(props.selection.characterId);
														else if (props.selection.ipId)
															setIp(props.selection.ipId);
													}}
												>
													<ArrowLeft aria-hidden="true" />
													{props.selection.characterId
														? t("statisticsScreen.backToCharacters")
														: t("statisticsScreen.backToIPs")}
												</Button>
											</Show>
										</div>
										<div
											class="mb-4 flex flex-wrap items-center gap-2 text-sm"
											aria-live="polite"
										>
											<strong class="font-medium text-muted-foreground text-xs">
												{t("statisticsScreen.filtered")}
											</strong>
											<Show when={props.selection.bucket}>
												{(value) => (
													<SearchTokenChip
														label={recent() ? value() : value().slice(0, 7)}
														onRemove={() =>
															props.change({
																...props.selection,
																period: period(),
																bucket: undefined,
																page: undefined,
															})
														}
														removeLabel={t("statisticsScreen.clearFilter")}
													/>
												)}
											</Show>
											<Show when={props.selection.ipId}>
												<SearchTokenChip
													label={
														data().ips.find(
															(ip) => ip.id === props.selection.ipId,
														)?.name ?? t("statisticsScreen.selectedIP")
													}
													onRemove={() =>
														props.change({
															...props.selection,
															period: period(),
															ipId: undefined,
															page: undefined,
														})
													}
													removeLabel={t("statisticsScreen.clearFilter")}
												/>
											</Show>
											<Show when={props.selection.characterId}>
												<SearchTokenChip
													label={
														data().characters.find(
															(c) => c.id === props.selection.characterId,
														)?.name ?? t("statisticsScreen.selectedCharacter")
													}
													onRemove={() =>
														props.change({
															...props.selection,
															period: period(),
															characterId: undefined,
															page: undefined,
														})
													}
													removeLabel={t("statisticsScreen.clearFilter")}
												/>
											</Show>
											<Button
												class="min-h-11 sm:min-h-8"
												size="sm"
												variant="outline"
												onClick={() => props.change({ period: period() })}
											>
												{t("statisticsScreen.clearFilter")}
											</Button>
										</div>
										<ul class={RESULTS_GRID}>
											<For
												each={data().media}
												fallback={
													<li class="col-span-full py-6 text-center text-muted-foreground">
														{t("statisticsScreen.noMatchingMedia")}
													</li>
												}
											>
												{(item) => (
													<li class="min-w-0">
														<Link
															title={item.fileName}
															class="group block rounded-md text-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
															to="/sources/$mediaSourceId/$mediaId"
															params={{
																mediaSourceId: item.mediaSourceId,
																mediaId: item.id,
															}}
															onClick={() =>
																saveMediaContext(location().href, data().media)
															}
														>
															<div class="aspect-landscape w-full overflow-hidden rounded-md bg-muted">
																<ThumbnailImage
																	alt=""
																	class="size-full object-cover motion-safe:transition-transform motion-safe:group-hover:scale-105"
																	showErrorIcon
																	loading="lazy"
																	source={{
																		url: mediaThumbnailPath(
																			item.mediaSourceId,
																			item.id,
																			{ size: 256 },
																		),
																	}}
																/>
															</div>
															<span class="mt-1.5 block truncate text-xs group-hover:underline">
																{item.fileName}
															</span>
														</Link>
													</li>
												)}
											</For>
										</ul>
										<Show when={page() > 0 || data().hasMore}>
											<div class="mt-4 flex items-center justify-center gap-3">
												<Button
													class="min-h-11 sm:min-h-9"
													variant="outline"
													disabled={!page()}
													onClick={() =>
														props.change({
															...props.selection,
															page: page() - 1,
														})
													}
												>
													{t("actions.previous")}
												</Button>
												<span class="text-sm tabular-nums">
													{t("paginationControls.pageValueOfValue", {
														value0: String(page() + 1),
														value1: String(
															Math.ceil(total() / STATISTICS_PAGE_SIZE),
														),
													})}
												</span>
												<Button
													class="min-h-11 sm:min-h-9"
													variant="outline"
													disabled={!data().hasMore}
													onClick={() =>
														props.change({
															...props.selection,
															page: page() + 1,
														})
													}
												>
													{t("actions.next")}
												</Button>
											</div>
										</Show>
									</Card>
								</Show>
								<div class="grid items-stretch gap-4 @3xl:grid-cols-3">
									<div class="grid min-w-0 @3xl:col-span-2">
										<Show
											when={data().trend.some((item) => item.cumulative > 0)}
											fallback={
												<EmptyState
													title={t("statisticsScreen.noImportsInThisPeriod")}
												/>
											}
										>
											<ImportTrend
												trend={data().trend}
												monthly={!recent()}
												cumulative={cumulative()}
												onCumulative={setCumulative}
												selected={props.selection.bucket}
												select={setBucket}
											/>
										</Show>
									</div>
									<MediaComposition
										items={data().mediaTypes}
										filtered={isFiltered()}
									/>
								</div>
								<div class="grid gap-4 @3xl:grid-cols-2">
									<Ranking
										kind="ip"
										periodLabel={periodLabel()}
										items={data().ips}
										selected={props.selection.ipId}
										select={setIp}
									/>
									<Ranking
										kind="character"
										ipName={
											data().ips.find((ip) => ip.id === props.selection.ipId)
												?.name
										}
										periodLabel={periodLabel()}
										items={data().characters}
										selected={props.selection.characterId}
										select={setCharacter}
									/>
								</div>
								<ModelFavorites models={data().models} />
							</>
						)}
					</Match>
					<Match when={query.fetchStatus === "paused"}>
						<OfflineState onRetry={retry} />
					</Match>
					<Match when={query.isError}>
						<ErrorState
							title={t("statisticsScreen.couldNotLoadStatistics")}
							onRetry={retry}
						/>
					</Match>
					<Match when={query.isPending}>
						<LoadingRegion
							class="space-y-4"
							label={t("statisticsScreen.loadingStatistics")}
						>
							<Show when={isFiltered()}>
								<div class="space-y-4 p-4 sm:p-5">
									<Skeleton class="h-8 w-48" />
									<Skeleton class="h-6 w-32" />
									<MediaGridSkeleton
										class={RESULTS_GRID}
										count={STATISTICS_PAGE_SIZE}
									/>
								</div>
							</Show>
							<div class="grid items-stretch gap-4 @3xl:grid-cols-3">
								<Skeleton class="h-72 w-full @3xl:col-span-2" />
								<Skeleton class="h-72 w-full" />
							</div>
							<CardGridSkeleton
								class="md:grid-cols-2 lg:grid-cols-2"
								count={2}
							/>
						</LoadingRegion>
					</Match>
				</Switch>
			</ManagementScrollArea>
		</ManagementScreen>
	);
}

import { readQueryData } from "../shared/query-state";
