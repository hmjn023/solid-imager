import { differs, oracleProperty, pass } from "@tanstack/oracles";
import * as fc from "fast-check";
import { createScrollThumbnailQueue } from "./scroll-thumbnail-queue";

const LAW = "scroll-thumbnail-direction-and-settlement";
const frame = fc.record({
	start: fc.integer({ min: 1, max: 6 }),
	backward: fc.boolean(),
	settle: fc.integer({ min: 0, max: 35 }),
});
const reversal = [
	{ start: 1, backward: false, settle: 0 },
	{ start: 5, backward: false, settle: 4 },
	{ start: 2, backward: true, settle: 20 },
];

oracleProperty({
	id: LAW,
	law: {
		statement:
			"On a fast four-column grid, every visible tile and the next row are enabled immediately. Only completed tiles stay enabled outside that window.",
		authority: "Scroll thumbnail queue admission and cancellation policy",
		limits:
			"Two visible rows, four columns and twelve available slots. Network timing and decoding are measured separately.",
	},
	owns: ["src/media/scroll-thumbnail-queue.ts#createScrollThumbnailQueue"],
	histories: {
		arbitrary: fc.array(frame, { minLength: 1, maxLength: 40 }),
		runs: 100,
		fixedSeeds: [42],
		fixed: [{ name: "reverse", history: reversal }],
	},
	model(history) {
		const completed = new Set<number>();
		let active = new Set<number>();
		return history.map(({ start, backward, settle }, index) => {
			if (active.has(settle)) completed.add(settle);
			const first = 4 * (backward ? start - 1 : start);
			active = new Set([
				...completed,
				...Array.from({ length: 12 }, (_, i) => first + i),
			]);
			return {
				checkpoint: String(index),
				value: [...active].sort((a, b) => a - b),
			};
		});
	},
	driver(history, observe) {
		const queue = createScrollThumbnailQueue();
		const enabled = new Set<number>();
		const gates = Array.from({ length: 36 }, (_, i) =>
			queue.register(Math.floor(i / 4), i % 4, false, (on) => {
				if (on) enabled.add(i);
				else enabled.delete(i);
			}),
		);
		history.forEach(({ start, backward, settle }, index) => {
			if (enabled.has(settle)) gates[settle].settle();
			queue.update(
				{ startIndex: start, endIndex: start + 1 },
				"fast",
				backward ? "backward" : "forward",
			);
			observe(
				String(index),
				[...enabled].sort((a, b) => a - b),
			);
		});
	},
	check: (_history, trace, expected) =>
		differs("enabled tiles", LAW, trace, expected) ?? pass,
	calibrations: [
		{
			name: "detect missing leading row",
			law: LAW,
			history: { fixed: "reverse" },
			corrupt: (trace) => trace.map((entry) => ({ ...entry, value: [] })),
		},
	],
});
