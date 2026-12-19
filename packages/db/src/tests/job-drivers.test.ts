import type { Observation } from "@tanstack/oracles";
import { expect, it } from "vitest";
import { jobDrivers } from "./job-drivers";

it.each(["duplicate", "lost", "stale"])(
	"identifies the first divergence in a %s adapter",
	async (fault) => {
		const history = [1, 2, 3];
		const expected = history.map((attempt) => ({
			checkpoint: "attempt " + attempt,
			value: [attempt],
		}));
		const pair = jobDrivers<number[]>("attempt results", {
			async current(actions, emit) {
				for (const n of actions) emit("attempt " + n, [n]);
				actions.length = 0;
			},
			async candidate(actions, emit) {
				for (const n of actions)
					emit(
						"attempt " + n,
						n === 1
							? [n]
							: fault === "duplicate"
								? [n, n]
								: fault === "lost"
									? []
									: [n - 1],
					);
			},
		});
		const trace: Observation[] = [];
		await pair.driver(history, (checkpoint, value) =>
			trace.push({ checkpoint, value }),
		);
		expect(pair.check(history, trace, expected)).toMatchObject({
			kind: "violation",
			checkpoint: "candidate attempt 2",
			values: { expected: { value: { value: [2] } } },
		});
	},
);
