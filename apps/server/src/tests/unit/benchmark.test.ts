import { expect, it } from "vitest";
import { quantiles, difference } from "../../../scripts/bench/report";
import { dataset } from "../../../scripts/bench/data";
import { assertSafeRuntimeDir } from "../../../scripts/isolated-runtime";
import { searchCases, requestStats } from "../../../scripts/bench/search";

it("uses nearest ranks and omits estimates with too few observations", () => {
	const values = Array.from({ length: 100 }, (_, i) => 100 - i);
	expect(quantiles(values)).toEqual({ p50: 50, p95: 95, p99: 99 });
	expect(quantiles(values.slice(0, 20))).toEqual({ p50: 90, p95: 99 });
	expect(quantiles([2, 1])).toEqual({ p50: 1 });
	expect(() => quantiles([])).toThrow();
});

const baseline = {
	valid: true,
	conditions: { size: 1000, smoke: false },
	metrics: { "search ms p95": 10, "api req/s p50": 100, "api errors% p50": 0 },
};
it("identifies latency and throughput regressions, with absolute changes at zero", () => {
	const result = difference(baseline, {
		...baseline,
		metrics: { "search ms p95": 11, "api req/s p50": 90, "api errors% p50": 1 },
	});
	expect(result).toContain("10.00%\tslower");
	expect(result).toContain("-10.00%\tslower");
	expect(result).toContain("1.000\t—");
});
it("rejects incomparable measurements", () => {
	for (const change of [
		{ valid: false },
		{ conditions: { ...baseline.conditions, size: 2000 } },
		{ metrics: {} },
	]) {
		expect(() => difference(baseline, { ...baseline, ...change })).toThrow();
	}
	const smoke = {
		...baseline,
		conditions: { ...baseline.conditions, smoke: true },
	};
	expect(() => difference(smoke, smoke)).toThrow();
});
it("does not allow the runtime root or sibling as a cleanup target", () => {
	for (const dir of ["/tmp/bench", "/tmp/bench/../elsewhere", "/tmp/bench-2"])
		expect(() => assertSafeRuntimeDir(dir, "/tmp/bench")).toThrow();
});
it("reproduces the corpus and rejects a false empty result", async () => {
	const data = dataset(100, 42);
	expect(dataset(100, 42)).toEqual(data);
	expect(dataset(100, 43).rows[0].id).not.toBe(data.rows[0].id);
	const empty = { media: [], total: 0 };
	const cases = await searchCases(data, async () => ({
		...empty,
		nextCursor: {
			id: data.rows[31].id,
			value: "2025-01-01T00:00:00.000000",
			total: 100,
		},
	}));
	expect(cases).toHaveLength(6);
	for (const scenario of cases) {
		if (scenario.name === "empty") scenario.check(empty);
		else expect(() => scenario.check(empty)).toThrow();
	}
});

it("counts failures in the error denominator and excludes them from throughput", () => {
	expect(requestStats(8, 2, 2000)).toEqual({
		attempts: 10,
		errorRate: 20,
		rps: 4,
	});
	expect(requestStats(0, 2, 1000)).toEqual({
		attempts: 2,
		errorRate: 100,
		rps: 0,
	});
});
