import { expect, it } from "vitest";
import {
	dragRegionBox,
	fitRegionBox,
	minimumRegionSize,
} from "./region-box-size";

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

it.each([
	["top", 0.25, 0, 0.75, 0.75],
	["bottom", 0.25, 0.25, 0.75, 1],
	["left", 0, 0.25, 0.75, 0.75],
	["right", 0.25, 0.25, 1, 0.75],
	["topLeft", 0, 0, 0.75, 0.75],
	["topRight", 0.25, 0, 1, 0.75],
	["bottomLeft", 0, 0.25, 0.75, 1],
	["bottomRight", 0.25, 0.25, 1, 1],
] as const)(
	"resizes %s without moving the opposite anchor",
	(handle, x, y, right, bottom) => {
		const start = { x: 0.25, y: 0.25, width: 0.5, height: 0.5 };
		const min = minimumRegionSize(100, 100);
		const dx = x === 0 ? -2 : 2,
			dy = y === 0 ? -2 : 2;
		const box = dragRegionBox(start, handle, dx, dy, min);
		expect(box).toEqual({ x, y, width: right - x, height: bottom - y });
		const tiny = dragRegionBox(start, handle, -dx, -dy, min);
		expect(tiny.width).toBeGreaterThanOrEqual(min.width);
		expect(tiny.height).toBeGreaterThanOrEqual(min.height);
		if (x === 0) expect(tiny.x + tiny.width).toBeCloseTo(0.75);
		if (y === 0) expect(tiny.y + tiny.height).toBeCloseTo(0.75);
	},
);
