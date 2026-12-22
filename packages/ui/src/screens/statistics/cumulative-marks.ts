import type { LibraryStatistics } from "@solid-imager/core/statistics";
import { t } from "@solid-imager/i18n";
import { areaY, dot, lineY } from "@tanstack/charts";
import { decorative } from "@tanstack/charts/mark/decorative";

export function cumulativeMarks(
	trend: LibraryStatistics["trend"],
	color: string,
	selected?: string,
) {
	// Only the line should contribute focus, selection and tooltip points.
	const marker = selected
		? trend.filter((item) => item.bucket === selected)
		: trend.slice(-1);
	return [
		decorative(
			areaY(trend, {
				id: t("charts.libraryTotal"),
				x: "bucket",
				y: "cumulative",
				y1: 0,
				fill: "url(#trend)",
				fillOpacity: 1,
			}),
		),
		lineY(trend, {
			id: t("charts.cumulative"),
			x: "bucket",
			y: "cumulative",
			stroke: color,
			strokeWidth: 3,
		}),
		decorative(
			dot(marker, {
				x: "bucket",
				y: "cumulative",
				r: 9,
				fill: color,
				fillOpacity: 0.18,
			}),
		),
		decorative(
			dot(marker, {
				x: "bucket",
				y: "cumulative",
				r: 5,
				fill: color,
				stroke: "hsl(var(--card))",
				strokeWidth: 2,
			}),
		),
	];
}
