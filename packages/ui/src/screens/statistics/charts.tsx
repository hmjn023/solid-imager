import ChevronRight from "@lucide/solid/icons/chevron-right";
import Check from "@lucide/solid/icons/check";
import { getLocale, t } from "@solid-imager/i18n";
import type { MediaType } from "@solid-imager/core/media";
import type { LibraryStatistics } from "@solid-imager/core/statistics";
import { ClientOnly } from "@tanstack/solid-router";
import { createMemo, For, lazy, Show, Loading } from "solid-js";
import { Card } from "../../primitives/card";
import {
	Collapsible,
	CollapsibleContent,
	CollapsibleTrigger,
} from "../../primitives/collapsible";
import { Toggle } from "../../primitives/toggle";
import { ToggleGroup, ToggleGroupItem } from "../../primitives/toggle-group";

const TrendGraph = lazy(async () => ({
	default: (await import("./chart-graphics")).TrendGraph,
}));
const CompositionGraph = lazy(async () => ({
	default: (await import("./chart-graphics")).CompositionGraph,
}));
const chartPrimary = "hsl(var(--primary))";
const typeStyle = () =>
	({
		image: { label: t("charts.images"), fill: chartPrimary },
		video: {
			label: t("labels.media.video"),
			fill: "hsl(var(--muted-foreground))",
		},
		audio: {
			label: t("labels.media.audio"),
			fill: "color-mix(in srgb, hsl(var(--muted-foreground)) 75%, hsl(var(--card)))",
		},
	}) satisfies Record<MediaType, { label: string; fill: string }>;
const mediaTypes: readonly MediaType[] = ["image", "video", "audio"];

function PanelTitle(props: { index: string; title: string }) {
	return (
		<div class="flex items-center gap-2.5">
			<span
				aria-hidden="true"
				class="font-mono text-xs tabular-nums text-muted-foreground"
			>
				{props.index}
			</span>
			<h2 class="text-base font-semibold tracking-tight">{props.title}</h2>
		</div>
	);
}

export function ImportTrend(props: {
	trend: LibraryStatistics["trend"];
	monthly: boolean;
	cumulative: boolean;
	onCumulative: (enabled: boolean) => void;
	selected?: string;
	select: (bucket: string) => void;
}) {
	const imports = createMemo(() =>
		props.trend.reduce((sum, item) => sum + item.count, 0),
	);
	const total = () =>
		props.cumulative ? (props.trend.at(-1)?.cumulative ?? 0) : imports();
	const average = () =>
		props.trend.length ? imports() / props.trend.length : 0;
	const peak = createMemo(() =>
		props.trend.reduce<LibraryStatistics["trend"][number] | undefined>(
			(largest, item) => (item.count > (largest?.count ?? 0) ? item : largest),
			undefined,
		),
	);
	const label = (bucket: string) =>
		props.monthly ? bucket.slice(0, 7) : bucket;
	return (
		<Card class="flex min-w-0 flex-col gap-4 p-4 shadow-none sm:p-5">
			<div class="flex flex-wrap items-center justify-between gap-2">
				<PanelTitle index="01" title={t("charts.importTrends")} />
				<ToggleGroup
					aria-label={t("charts.trendDisplay")}
					class="gap-0 rounded-md bg-muted p-1"
					onChange={(next) => {
						if (next === "count" || next === "cumulative") {
							props.onCumulative(next === "cumulative");
						}
					}}
					value={props.cumulative ? "cumulative" : "count"}
				>
					<ToggleGroupItem
						class="h-11 px-3 text-xs data-[pressed]:border data-[pressed]:border-primary data-[pressed]:bg-accent data-[pressed]:text-primary data-[pressed]:hover:bg-accent data-[pressed]:hover:text-primary sm:h-8"
						value="count"
					>
						{t("charts.count")}
					</ToggleGroupItem>
					<ToggleGroupItem
						class="h-11 px-3 text-xs data-[pressed]:border data-[pressed]:border-primary data-[pressed]:bg-accent data-[pressed]:text-primary data-[pressed]:hover:bg-accent data-[pressed]:hover:text-primary sm:h-8"
						value="cumulative"
					>
						{t("charts.cumulative")}
					</ToggleGroupItem>
				</ToggleGroup>
			</div>
			<div class="flex flex-wrap items-center gap-x-6 gap-y-3">
				<div>
					<p class="text-xs text-muted-foreground">
						{props.monthly ? t("charts.monthly") : t("charts.daily")} ·{" "}
						{props.cumulative
							? t("charts.libraryTotal")
							: t("charts.periodTotal")}
					</p>
					<p class="mt-1 flex items-baseline gap-1.5">
						<strong class="text-4xl font-semibold tracking-tight tabular-nums">
							{total().toLocaleString()}
						</strong>
						<span class="text-xs text-muted-foreground">
							{t("charts.items")}
						</span>
					</p>
				</div>
				<div class="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs sm:ml-auto">
					<Show when={!props.cumulative}>
						<div>
							<p class="flex items-center gap-1.5 text-muted-foreground">
								<span
									aria-hidden="true"
									class="w-4 border-t-2 border-dashed border-muted-foreground"
								/>
								{props.monthly
									? t("charts.monthlyAverage")
									: t("charts.dailyAverage")}
							</p>
							<p class="mt-1 font-semibold tabular-nums">
								{t("charts.valueItems", {
									value0: average().toLocaleString(getLocale(), {
										maximumFractionDigits: 1,
									}),
								})}
							</p>
						</div>
					</Show>
					<div>
						<p class="flex items-center gap-1.5 text-muted-foreground">
							<Show when={!props.cumulative && !props.selected}>
								<span aria-hidden="true" class="size-2 rounded-sm bg-primary" />
							</Show>
							{props.monthly
								? t("charts.busiestMonth")
								: t("charts.busiestDay")}
						</p>
						<Show when={peak()} fallback={<span>{t("charts.noImports")}</span>}>
							{(item) => (
								<p class="mt-1 font-semibold tabular-nums">
									{t("charts.valueValueItems", {
										value0: label(item().bucket),
										value1: item().count.toLocaleString(),
									})}
								</p>
							)}
						</Show>
					</div>
				</div>
			</div>
			<div class="min-h-56">
				<ClientOnly>
					<Loading>
						<TrendGraph
							{...props}
							average={average()}
							peakBucket={peak()?.bucket}
						/>
					</Loading>
				</ClientOnly>
			</div>
			<Collapsible class="mt-auto border-t border-border pt-3 text-xs">
				<CollapsibleTrigger
					as="button"
					class="min-h-11 w-fit cursor-pointer rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8"
					type="button"
				>
					{t("charts.viewCountsAsAList")}
				</CollapsibleTrigger>
				<CollapsibleContent>
					<p class="mt-2 text-muted-foreground">
						{t("charts.countsMediaCurrentlyInTheLibraryByDatabaseRegistration")}
					</p>
					<ul class="mt-2 grid gap-1 sm:grid-cols-2 xl:grid-cols-3">
						<For each={props.trend}>
							{(item) => (
								<li>
									<Toggle
										class="min-h-11 w-full justify-between gap-1 px-2 text-xs tabular-nums hover:bg-muted hover:text-foreground data-[pressed]:bg-accent data-[pressed]:text-primary data-[pressed]:ring-1 data-[pressed]:ring-inset data-[pressed]:ring-primary data-[pressed]:hover:bg-accent sm:min-h-9"
										onChange={() => props.select(item.bucket)}
										pressed={props.selected === item.bucket}
									>
										{label(item.bucket)}{" "}
										<span>
											{t("charts.valueValueItems2", {
												value0: String(
													(props.cumulative
														? item.cumulative
														: item.count
													).toLocaleString(),
												),
											})}
										</span>
									</Toggle>
								</li>
							)}
						</For>
					</ul>
				</CollapsibleContent>
			</Collapsible>
		</Card>
	);
}

export function MediaComposition(props: {
	items: LibraryStatistics["mediaTypes"];
	filtered: boolean;
}) {
	const counts = createMemo(() =>
		mediaTypes.map((type) => ({
			type,
			...typeStyle()[type],
			count: props.items.find((item) => item.type === type)?.count ?? 0,
		})),
	);
	const total = () => counts().reduce((sum, item) => sum + item.count, 0);

	return (
		<Card class="flex min-w-0 flex-col gap-3 p-4 shadow-none sm:p-5">
			<PanelTitle index="02" title={t("charts.mediaBreakdown")} />
			<p class="text-xs text-muted-foreground">
				{t("charts.valueDistribution", {
					value0: String(
						props.filtered
							? t("charts.mediaMatchingTheFilter")
							: t("charts.mediaInTheReportingPeriod"),
					),
				})}
			</p>
			<div class="relative mx-auto my-auto w-full max-w-48">
				<Show
					when={total()}
					fallback={
						<div
							aria-hidden="true"
							class="mx-auto size-44 rounded-full border-24 border-muted"
						/>
					}
				>
					<div class="min-h-44">
						<ClientOnly>
							<Loading>
								<CompositionGraph counts={counts()} />
							</Loading>
						</ClientOnly>
					</div>
				</Show>
				<div class="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
					<span class="text-xs text-muted-foreground">{t("charts.total")}</span>
					<strong
						class={
							total() >= 1000000
								? "text-lg font-semibold tracking-tight tabular-nums"
								: "text-2xl font-semibold tracking-tight tabular-nums"
						}
					>
						{total().toLocaleString()}
					</strong>
				</div>
			</div>
			<ul class="divide-y divide-border border-t border-border">
				<For each={counts()}>
					{(item) => (
						<li class="flex items-center gap-2 py-2 text-xs">
							<svg aria-hidden="true" class="size-2 shrink-0" viewBox="0 0 8 8">
								<rect width="8" height="8" rx="2" fill={item.fill} />
							</svg>
							<span class="flex-1 font-medium">{item.label}</span>
							<span class="tabular-nums">
								{t("charts.valueItems", {
									value0: String(item.count.toLocaleString()),
								})}
							</span>
							<span class="w-14 rounded-md bg-muted px-1.5 py-1 text-right font-medium tabular-nums">
								{total()
									? ((100 * item.count) / total()).toLocaleString(getLocale(), {
											maximumFractionDigits: 1,
										})
									: "0"}
								%
							</span>
						</li>
					)}
				</For>
			</ul>
		</Card>
	);
}

export function Ranking(props: {
	kind: "ip" | "character";
	periodLabel: string;
	ipName?: string;
	items: LibraryStatistics["ips"];
	selected?: string;
	select: (id: string) => void;
}) {
	const isIp = () => props.kind === "ip";
	return (
		<Card class="min-w-0 overflow-hidden shadow-none">
			<div class="flex items-center justify-between gap-2 border-b border-border px-4 py-4 sm:px-5">
				<PanelTitle
					index={isIp() ? "03" : "04"}
					title={
						isIp() ? t("charts.iPRankings") : t("charts.characterRankings")
					}
				/>
				<span class="rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground">
					{t("charts.top10")}
				</span>
			</div>
			<p class="px-4 pt-2 text-xs text-muted-foreground sm:px-5">
				{t("charts.countsDirectAssociationsForMediaRegisteredInValue", {
					value0: props.periodLabel,
				})}
			</p>
			<Show when={props.ipName}>
				{(name) => (
					<p class="break-words px-4 pt-1 text-xs font-medium text-primary sm:px-5">
						{t("charts.charactersInIP", { name: name() })}
					</p>
				)}
			</Show>
			<ol class="divide-y divide-border px-2 py-2 sm:px-3">
				<For
					each={props.items}
					fallback={
						<li class="p-3 text-sm text-muted-foreground">
							{t("charts.noAssociatedMedia")}
						</li>
					}
				>
					{(item, index) => (
						<li>
							<Toggle
								class="h-auto min-h-11 w-full items-center justify-start gap-2 px-2 py-2.5 text-left sm:gap-3 hover:bg-muted hover:text-foreground data-[pressed]:bg-accent data-[pressed]:text-primary data-[pressed]:ring-1 data-[pressed]:ring-inset data-[pressed]:ring-primary data-[pressed]:hover:bg-accent"
								data-ranking={`${props.kind}-${item.id}`}
								onChange={() => props.select(item.id)}
								pressed={props.selected === item.id}
							>
								<span
									class={`pt-0.5 font-mono text-xs tabular-nums ${index() === 0 ? "font-semibold text-foreground" : "text-muted-foreground"}`}
								>
									{String(index() + 1).padStart(2, "0")}
								</span>
								<span class="flex min-w-0 flex-1 flex-col gap-1.5">
									<span class="flex items-baseline gap-2">
										<span class="min-w-0 flex-1 truncate" title={item.name}>
											{item.name}
										</span>
										<span class="shrink-0 text-xs tabular-nums">
											{t("charts.valueItems", {
												value0: String(item.count.toLocaleString()),
											})}
										</span>
									</span>
									<svg
										aria-hidden="true"
										height="5"
										width="100%"
										class="h-1.5 w-full overflow-hidden rounded-sm bg-muted"
									>
										<rect
											width={`${(100 * item.count) / props.items[0].count}%`}
											height="5"
											rx="2"
											class="fill-primary"
										/>
									</svg>
								</span>
								<span class="flex shrink-0 items-center justify-end gap-1 text-xs text-primary @lg:w-28">
									<Show
										when={props.selected === item.id}
										fallback={
											<>
												<span class="sr-only @lg:not-sr-only">
													{t("statisticsScreen.viewMedia")}
												</span>
												<ChevronRight aria-hidden="true" size={16} />
											</>
										}
									>
										<span class="sr-only @lg:not-sr-only">
											{t("actions.clear")}
										</span>
										<Check aria-hidden="true" size={16} />
									</Show>
								</span>
							</Toggle>
						</li>
					)}
				</For>
			</ol>
		</Card>
	);
}

/** Bar length encodes the share, while the label preserves its sample size. */
export function ModelFavorites(props: { models: LibraryStatistics["models"] }) {
	return (
		<Card class="min-w-0 p-4 shadow-none sm:p-5">
			<PanelTitle index="05" title={t("charts.favoritesByGenerationModel")} />
			<p class="mt-2 text-xs text-muted-foreground">
				{t("charts.top5ModelsByFavoritesEachBarShowsThe")}
			</p>
			<ul class="mt-4 divide-y divide-border border-t border-border">
				<For
					each={props.models}
					fallback={
						<li class="py-3 text-sm text-muted-foreground">
							{t("charts.noMediaWithARecordedGenerationModelInThis")}
						</li>
					}
				>
					{(model) => {
						const percent = () => (100 * model.favorites) / model.count;
						return (
							<li class="grid grid-cols-2 items-center gap-x-4 gap-y-2 py-3 text-sm @2xl:grid-cols-3">
								<span class="truncate font-medium" title={model.name}>
									{model.name}
								</span>
								<span class="text-right text-xs tabular-nums text-muted-foreground @2xl:order-last">
									{t("charts.valueValueValueItems", {
										value0: String(model.favorites.toLocaleString()),
										value2: String(model.count.toLocaleString()),
									})}
								</span>
								<span class="col-span-2 flex items-center gap-3 @2xl:col-span-1">
									<svg
										aria-hidden="true"
										class="h-2 min-w-0 flex-1 rounded-sm bg-muted"
									>
										<rect
											width={`${percent()}%`}
											height="100%"
											rx="2"
											class="fill-primary"
										/>
									</svg>
									<strong class="w-14 text-right font-medium tabular-nums">
										{percent().toLocaleString(getLocale(), {
											maximumFractionDigits: 1,
										})}
										%
									</strong>
								</span>
							</li>
						);
					}}
				</For>
			</ul>
		</Card>
	);
}
