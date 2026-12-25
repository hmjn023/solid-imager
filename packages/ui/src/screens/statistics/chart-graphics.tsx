import { t } from "@solid-imager/i18n";
import type { MediaType } from "@solid-imager/core/media";
import type { LibraryStatistics } from "@solid-imager/core/statistics";
import {
	barY,
	ruleY,
	defineChart,
	type ChartHostOptions,
	type ChartValue,
} from "@tanstack/charts";
import { createChartAdapter } from "@tanstack/charts/adapter";
import { cumulativeMarks } from "./cumulative-marks";
import { pie, polar, radialArc } from "@tanstack/charts/polar";
import { scaleBand } from "@tanstack/charts/scales/band";
import { scaleLinear } from "@tanstack/charts/scales/linear";
import { tooltip } from "@tanstack/charts/tooltip";
import {
	createMemo,
	createRenderEffect,
	createUniqueId,
	onCleanup,
	onSettled,
	untrack,
} from "solid-js";

const chartPrimary = "hsl(var(--primary))";
const chartTheme = {
	foreground: "hsl(var(--foreground))",
	muted: "hsl(var(--foreground))",
	grid: "hsl(var(--border))",
	background: "hsl(var(--card))",
};

function Chart<TDatum, TXValue extends ChartValue, TYValue extends ChartValue>(
	props: ChartHostOptions<TDatum, TXValue, TYValue> & { height: number },
) {
	const idPrefix = `ts-chart-${createUniqueId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
	const options = () => ({
		definition: props.definition,
		height: props.height,
		ariaLabel: props.ariaLabel,
		onSelect: props.onSelect,
		idPrefix,
	});
	const adapter = createChartAdapter(untrack(options));
	const initialSvg = adapter.prerender();
	let surface: HTMLDivElement | undefined;
	createRenderEffect(options, adapter.update);
	onSettled(() => {
		if (surface) adapter.mount(surface);
	});
	onCleanup(adapter.destroy);

	return (
		<div
			class="ts-chart-host h-(--chart-height)"
			style={{ "--chart-height": `${props.height}px` }}
		>
			<div
				ref={(element) => {
					surface = element;
				}}
				class="ts-chart-surface"
				innerHTML={initialSvg}
			/>
		</div>
	);
}

export type TrendGraphProps = {
	trend: LibraryStatistics["trend"];
	monthly: boolean;
	average: number;
	peakBucket?: string;
	cumulative: boolean;
	selected?: string;
	select: (bucket: string) => void;
};

export function TrendGraph(props: TrendGraphProps) {
	const chart = createMemo(() => {
		// Chart adapters read data and invoke formatters during layout, outside Solid tracking.
		const trend = props.trend.map(({ bucket, count, cumulative }) => ({
			bucket,
			count,
			cumulative,
		}));
		const { cumulative, monthly, selected, peakBucket, average } = props;
		return defineChart({
			gradients: [
				{
					id: "trend",
					x1: 0,
					x2: 0,
					y1: 0,
					y2: 1,
					stops: [
						{
							offset: 0,
							color: chartPrimary,
							opacity: cumulative ? 0.28 : 0.78,
						},
						{
							offset: 1,
							color: chartPrimary,
							opacity: cumulative ? 0.01 : 0.42,
						},
					],
				},
			],
			marks: cumulative
				? cumulativeMarks(trend, chartPrimary, selected)
				: [
						barY(trend, {
							id: t("charts.imports"),
							x: "bucket",
							y: "count",
							maxThickness: 46,
							radius: [5, 5, 0, 0],
							fill: (item) => {
								if (selected)
									return selected === item.bucket
										? chartPrimary
										: "color-mix(in srgb, hsl(var(--primary)) 25%, hsl(var(--card)))";
								return item.bucket === peakBucket
									? chartPrimary
									: "url(#trend)";
							},
						}),
						ruleY([average], {
							stroke: "hsl(var(--muted-foreground))",
							strokeWidth: 1.5,
							strokeDasharray: "5 4",
						}),
					],
			scales: {
				x: {
					scale: () => scaleBand<string>().padding(0.26),
					axis: {
						line: false,
						ticks: {
							format: (value) => (monthly ? value.slice(0, 7) : value.slice(5)),
						},
						tickLabels: { thin: true },
					},
				},
				y: {
					scale: scaleLinear,
					nice: true,
					grid: { strokeDasharray: "2 4", strokeOpacity: 0.85 },
					axis: {
						line: false,
						ticks: {
							count: 4,
							format: (n) => (Number.isInteger(n) ? n.toLocaleString() : ""),
						},
					},
				},
			},
			theme: chartTheme,
			tooltip,
		});
	});
	return (
		<Chart
			ariaLabel={
				props.cumulative
					? t("charts.cumulativeMediaInLibrary")
					: t("charts.mediaImported")
			}
			definition={chart()}
			height={224}
			onSelect={(point) => {
				if (point) props.select(point.datum.bucket);
			}}
		/>
	);
}

export function CompositionGraph(props: {
	counts: { type: MediaType; count: number; label: string; fill: string }[];
}) {
	const chart = createMemo(() => {
		const nonzero = props.counts.filter((item) => item.count > 0);
		const slices = pie(nonzero, {
			value: "count",
			gapAngle: nonzero.length > 1 ? 0.035 : 0,
		});
		return defineChart({
			margin: 2,
			marks: [
				polar({
					scales: { angle: null, radius: null },
					marks: [
						radialArc(slices, {
							key: "type",
							z: "label",
							innerRadius: ({ radius }) => radius * 0.7,
							fill: (slice) => slice.fill,
							cornerRadius: 4,
						}),
					],
				}),
			],
			scales: { x: null, y: null },
			theme: chartTheme,
		});
	});
	return (
		<Chart
			ariaLabel={t("charts.imageVideoAndAudioDistribution")}
			definition={chart()}
			height={176}
		/>
	);
}
