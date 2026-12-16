import { expect, it } from "vitest";
import { fitRegionBox, minimumRegionSize } from "./region-box-size";

it.each([
	[500, 512],
	[1, 1],
	[3, 7],
	[2500, 1800],
])(
	"keeps a tiny box inside a %i × %i source and at least one pixel wide and tall",
	(width, height) => {
		const box = fitRegionBox(
			{ x: 1, y: 1, width: 0.001, height: 0.001 },
			minimumRegionSize(width, height),
		);
		expect(box.width * width).toBeGreaterThanOrEqual(1);
		expect(box.height * height).toBeGreaterThanOrEqual(1);
		expect(box.x + box.width).toBe(1);
		expect(box.y + box.height).toBe(1);
	},
);
it("retains valid fractional coordinates", () => {
	const box = { x: 0.125, y: 0.2, width: 0.5, height: 0.625 };
	expect(fitRegionBox(box, minimumRegionSize(80, 60))).toEqual(box);
});
