import "@solid-imager/core/ark-config";
import { bestParents } from "@solid-imager/core/tagging";
import { readFile } from "node:fs/promises";
import { type } from "arktype";

const id = type("string >= 1");
const ratio = type("0 <= number <= 1");
const candidate = type({
	"+": "reject",
	mediaId: id,
	regionId: id,
	kind: "'manual' | 'person' | 'full'",
	coverage: type.number.moreThan(0).atMost(1),
	score: ratio.or("null"),
	cosine: "0 <= number <= 2",
	sameCharacter: "boolean",
	scenario: "'ordinary' | 'falseDetection' | 'small' | 'occluded' | 'multiple'",
});
const query = type({
	"+": "reject",
	anchorMediaId: id,
	anchorRegionId: id,
	candidates: candidate.array().atLeastLength(1),
}).narrow(
	(q, ctx) =>
		new Set(q.candidates.map((c) => c.regionId)).size === q.candidates.length ||
		ctx.reject({ message: "Duplicate candidate region" }),
);
export const evaluationSchema = type({
	"+": "reject",
	dataset: id,
	synthetic: "boolean",
	model: id,
	modelRevision: id,
	embeddingVersion: "1 <= number.integer <= 9007199254740991",
	renderProfile: id,
	policyVersion: id,
	minCoverage: ratio,
	minScore: ratio,
	thresholds: type("number >= 0").array().atLeastLength(1).atMostLength(100),
	topK: "1 <= number.integer <= 100",
	queries: query.array().atLeastLength(1),
});

export function evaluateCrops(input: unknown) {
	const { queries, ...profile } = evaluationSchema.assert(input);
	const samples = queries.map(
		({ anchorMediaId, anchorRegionId, candidates }) => {
			const crops = candidates.filter(
				(c) =>
					c.kind !== "full" &&
					c.mediaId !== anchorMediaId &&
					c.regionId !== anchorRegionId,
			);
			const counts = new Map<string, number>();
			const qualified = crops.filter(
				(c) =>
					c.kind === "manual" ||
					(Math.fround(c.coverage) >= Math.fround(profile.minCoverage) &&
						c.score !== null &&
						Math.fround(c.score) >= Math.fround(profile.minScore)),
			);
			for (const c of qualified)
				counts.set(c.mediaId, (counts.get(c.mediaId) ?? 0) + 1);
			const selective = qualified.filter(
				(c) => c.kind === "manual" || (counts.get(c.mediaId) ?? 0) > 1,
			);
			return {
				anchorRegionId,
				crops,
				selective,
				relevant: new Set(
					crops.filter((c) => c.sameCharacter).map((c) => c.mediaId),
				).size,
			};
		},
	);
	const policies = (["crops", "selective"] as const).map((policy) => {
		const results = samples.map((s) => ({
			anchorRegionId: s.anchorRegionId,
			relevant: s.relevant,
			matches: bestParents(s[policy], profile.topK),
		}));
		const selected = samples.flatMap((s) => s[policy]);
		const metrics = profile.thresholds.map((threshold) => {
			const hits = results.flatMap((r) =>
				r.matches.filter((c) => c.cosine <= threshold),
			);
			const correct = hits.filter((c) => c.sameCharacter).length;
			const relevant = results.reduce((n, r) => n + r.relevant, 0);
			return {
				threshold,
				correct,
				returned: hits.length,
				relevant,
				precision: hits.length ? correct / hits.length : null,
				recall: relevant ? correct / relevant : null,
			};
		});
		return {
			policy,
			uniqueRegions: new Set(selected.map((c) => c.regionId)).size,
			metrics,
			results,
		};
	});
	return { profile, policies };
}

if (import.meta.main) {
	const file = process.argv[2];
	if (!file) throw new Error("Expected a labeled crop evaluation JSON file");
	console.log(
		JSON.stringify(
			evaluateCrops(JSON.parse(await readFile(file, "utf8"))),
			null,
			2,
		),
	);
}
