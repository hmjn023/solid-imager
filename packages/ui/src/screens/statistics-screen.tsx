import { t } from "@solid-imager/i18n";
import { mediaThumbnailPath } from "@solid-imager/core/http";
import type {
	LibraryStatistics,
	StatisticsRequest,
	StatisticsSelection,
} from "@solid-imager/core/statistics";
import { useQuery } from "@tanstack/solid-query";
import { Link, useLocation } from "@tanstack/solid-router";
import {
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
	const page = () => props.selection.page ?? 0;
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
			<ManagementScrollArea class="@container space-y-4 px-3 py-4 sm:px-4 lg:px-6 lg:py-5 xl:px-8">
				<Switch>
					<Match when={readQueryData(query)}>
						{(data) => (
							<>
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
								<Show when={isFiltered()}>
									<div
										class="flex flex-wrap items-center gap-2 text-sm"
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
								</Show>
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
										periodLabel={periodLabel()}
										items={data().characters}
										selected={props.selection.characterId}
										select={setCharacter}
									/>
								</div>
								<ModelFavorites models={data().models} />
								<Show when={isFiltered()}>
									<Card class="p-4">
										<h2 class="mb-3 font-semibold text-base text-foreground">
											{t("statisticsScreen.matchingMedia")}
										</h2>
										<ul class="divide-y divide-border text-sm">
											<For
												each={data().media}
												fallback={
													<li class="py-2 text-muted-foreground">
														{t("statisticsScreen.noMatchingMedia")}
													</li>
												}
											>
												{(item) => (
													<li>
														<Link
															class="flex items-center gap-3 rounded-md py-2 text-foreground transition-colors hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
															to="/sources/$mediaSourceId/$mediaId"
															params={{
																mediaSourceId: item.mediaSourceId,
																mediaId: item.id,
															}}
															onClick={() =>
																saveMediaContext(location().href, data().media)
															}
														>
															<div class="size-10 shrink-0 overflow-hidden rounded-md bg-muted">
																<ThumbnailImage
																	alt=""
																	class="size-full object-cover"
																	fallback={item.fileName}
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
															<span class="min-w-0 flex-1 break-all font-medium text-primary hover:underline">
																{item.fileName}
															</span>
														</Link>
													</li>
												)}
											</For>
										</ul>
										<Show when={page() > 0 || data().hasMore}>
											<div class="mt-3 flex gap-2">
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
