import { createChartScene, defineChart } from "@tanstack/charts";
import { expect, it } from "vitest";
import { cumulativeMarks } from "./cumulative-marks";
import { scaleBand } from "@tanstack/charts/scales/band";
import { scaleLinear } from "@tanstack/charts/scales/linear";

it("has one interaction point per cumulative bucket", () => {
	const trend = [
		{ bucket: "2026-01-01", count: 2, cumulative: 2 },
		{ bucket: "2026-02-01", count: 3, cumulative: 5 },
	];
	const definition = defineChart({
		marks: cumulativeMarks(trend, "teal"),
		scales: {
			x: { scale: () => scaleBand<string>() },
			y: { scale: scaleLinear },
		},
	});
	const scene = createChartScene(definition, { width: 640, height: 192 });
	expect(scene.points.map((point) => point.datum.bucket)).toEqual(
		trend.map((row) => row.bucket),
	);
});
