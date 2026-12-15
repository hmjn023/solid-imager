import { differs, oracleProperty, pass } from "@tanstack/oracles";
import fc from "fast-check";
import { it, expect } from "vitest";
import { evaluateCrops } from "../../../../scripts/evaluate-crops";
import fixture from "../../../../scripts/crop-synthetic.json";

const law = "crop-scope-best-parent-before-top-k";
const row = fc.record({
	parent: fc.integer({ min: 0, max: 5 }),
	full: fc.boolean(),
	distance: fc.integer({ min: 0, max: 4 }),
	cosine: fc.integer({ min: 0, max: 3 }),
});
const best = { parent: 1, full: false, distance: 0, cosine: 1 };
oracleProperty({
	id: law,
	law: {
		statement:
			"Only other parents' crops compete. Rank the best region per parent before applying topK, independent of input order.",
		authority: "#618 crop evaluation protocol",
		limits: "Synthetic distances, no model inference or vector index.",
	},
	owns: ["scripts/evaluate-crops.ts#evaluateCrops"],
	histories: {
		arbitrary: fc.record({
			topK: fc.integer({ min: 1, max: 5 }),
			rows: fc.array(row, { minLength: 1, maxLength: 45 }),
		}),
		runs: 100,
		fixedSeeds: [618],
		fixed: [
			{
				name: "duplicate parent ahead of next match",
				history: {
					topK: 2,
					rows: [
						best,
						best,
						{ ...best, parent: 2, distance: 1 },
						{ ...best, parent: 0 },
						{ ...best, parent: 3, full: true },
					],
				},
			},
		],
	},
	model: ({ topK, rows }) => {
		const seen = new Set<number>();
		return rows
			.map((r, index) => ({ ...r, index }))
			.filter((r) => !r.full && r.parent !== 0)
			.sort(
				(a, b) =>
					a.distance - b.distance ||
					a.cosine - b.cosine ||
					a.parent - b.parent ||
					a.index - b.index,
			)
			.filter((r) => {
				if (seen.has(r.parent)) return false;
				seen.add(r.parent);
				return true;
			})
			.slice(0, topK)
			.map((r) => String(r.index).padStart(3, "0"));
	},
	driver: ({ topK, rows }, observe) => {
		const candidates = rows.map((r, i) => ({
			...fixture.queries[0].candidates[0],
			regionId: String(i).padStart(3, "0"),
			mediaId: String(r.parent),
			kind: r.full ? "full" : "person",
			distance: r.distance / 10,
			cosine: r.cosine / 10,
		}));
		for (const order of [candidates, [...candidates].reverse()]) {
			const report = evaluateCrops({
				...fixture,
				topK,
				queries: [
					{ anchorMediaId: "0", anchorRegionId: "anchor", candidates: order },
				],
			});
			observe(
				"matches",
				report.policies[0].results[0].matches.map((c) => c.regionId),
			);
		}
	},
	check: (_history, trace, expected) =>
		differs(
			"matches",
			law,
			trace.map((entry) => entry.value),
			[expected, expected],
		) ?? pass,
	calibrations: [
		{
			name: "truncate before parent aggregation",
			law,
			history: { fixed: "duplicate parent ahead of next match" },
			corrupt: (trace) => trace.map((entry) => ({ ...entry, value: ["000"] })),
		},
	],
});
it("counts missed parents even when filtering removes their only positive region", () => {
	const [all, selective] = evaluateCrops(fixture).policies;
	expect(all.metrics[0]).toMatchObject({
		correct: 1,
		returned: 2,
		relevant: 3,
	});
	expect(selective.metrics[1]).toMatchObject({
		correct: 2,
		returned: 2,
		relevant: 3,
		precision: 1,
		recall: 2 / 3,
	});
	expect(selective.results[0].matches.map((c) => c.regionId)).toEqual([
		"b2",
		"e1",
	]);
});
it("rejects duplicate candidates and invalid distance inputs", () => {
	const q = fixture.queries[0];
	const first = q.candidates[0];
	for (const candidates of [
		[first, first],
		[{ ...first, distance: NaN }],
		[{ ...first, cosine: 3 }],
	]) {
		expect(() =>
			evaluateCrops({ ...fixture, queries: [{ ...q, candidates }] }),
		).toThrow();
	}
});

const selectionLaw = "crop-selection-without-label-leakage";
oracleProperty({
	id: selectionLaw,
	law: {
		statement:
			"Manual crops are retained. An automatic crop needs both thresholds and another qualifying crop of the same parent. Truth labels never affect selection.",
		authority: "#618 experiment-1",
		limits: "Complete candidate sets with synthetic scores.",
	},
	owns: ["scripts/evaluate-crops.ts#evaluateCrops"],
	histories: {
		arbitrary: fc.array(
			fc.record({
				parent: fc.integer({ min: 1, max: 4 }),
				manual: fc.boolean(),
				score: fc.constantFrom(null, 0.6, 0.7, 0.8),
				coverage: fc.constantFrom(0.02, 0.04, 0.1),
			}),
			{ minLength: 1, maxLength: 20 },
		),
		runs: 80,
		fixedSeeds: [618],
		fixed: [
			{
				name: "one automatic detection",
				history: [{ parent: 1, manual: false, score: 0.8, coverage: 0.1 }],
			},
		],
	},
	model: (rows) => {
		const eligible = (r: (typeof rows)[number]) =>
			r.manual || (r.coverage >= 0.04 && (r.score ?? 0) >= 0.7);
		return rows.filter(
			(r, i) =>
				r.manual ||
				(eligible(r) &&
					rows.some((o, j) => i !== j && r.parent === o.parent && eligible(o))),
		).length;
	},
	driver: (rows, observe) => {
		for (const label of [true, false]) {
			const candidates = rows.map((r, i) => ({
				...fixture.queries[0].candidates[0],
				regionId: String(i),
				mediaId: String(r.parent),
				kind: r.manual ? "manual" : "person",
				coverage: r.coverage,
				score: r.score,
				sameCharacter: label,
			}));
			const report = evaluateCrops({
				...fixture,
				queries: [{ ...fixture.queries[0], candidates }],
			});
			observe("count", report.policies[1].uniqueRegions);
		}
	},
	check: (_history, trace, expected) =>
		differs(
			"count",
			selectionLaw,
			trace.map((entry) => entry.value),
			[expected, expected],
		) ?? pass,
	calibrations: [
		{
			name: "accept single automatic crop",
			law: selectionLaw,
			history: { fixed: "one automatic detection" },
			corrupt: (trace) => trace.map((entry) => ({ ...entry, value: 1 })),
		},
	],
});
