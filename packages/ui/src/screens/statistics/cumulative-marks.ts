import type { LibraryStatistics } from "@solid-imager/core/statistics";
import { t } from "@solid-imager/i18n";
import { areaY, lineY } from "@tanstack/charts";
import { decorative } from "@tanstack/charts/mark/decorative";

export function cumulativeMarks(
	trend: LibraryStatistics["trend"],
	color: string,
) {
	// Only the line should contribute focus, selection and tooltip points.
	return [
		decorative(
			areaY(trend, {
				id: t("charts.libraryTotal"),
				x: "bucket",
				y: "cumulative",
				y1: 0,
				fill: color,
				fillOpacity: 0.1,
			}),
		),
		lineY(trend, {
			id: t("charts.cumulative"),
			x: "bucket",
			y: "cumulative",
			stroke: color,
			points: trend.length < 2,
		}),
	];
}
