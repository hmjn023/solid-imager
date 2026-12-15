import { readFile } from "node:fs/promises";
import { z } from "zod";

const id = z.string().min(1);
const ratio = z.number().min(0).max(1);
const candidate = z.strictObject({
	mediaId: id,
	regionId: id,
	kind: z.enum(["manual", "person", "full"]),
	coverage: ratio.positive(),
	score: ratio.nullable(),
	cosine: z.number().min(0).max(2),
	distance: z.number().nonnegative(),
	sameCharacter: z.boolean(),
	scenario: z.enum([
		"ordinary",
		"falseDetection",
		"small",
		"occluded",
		"multiple",
	]),
});
type Candidate = z.infer<typeof candidate>;
const query = z
	.strictObject({
		anchorMediaId: id,
		anchorRegionId: id,
		candidates: z.array(candidate).min(1),
	})
	.refine(
		(q) =>
			new Set(q.candidates.map((c) => c.regionId)).size === q.candidates.length,
		"Duplicate candidate region",
	);
export const evaluationSchema = z.strictObject({
	dataset: id,
	synthetic: z.boolean(),
	model: id,
	modelRevision: id,
	embeddingVersion: z.number().int().positive(),
	renderProfile: id,
	policyVersion: id,
	minCoverage: ratio,
	minScore: ratio,
	thresholds: z.array(z.number().nonnegative()).min(1).max(100),
	topK: z.number().int().min(1).max(100),
	queries: z.array(query).min(1),
});

const compareId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
function compare(a: Candidate, b: Candidate) {
	return (
		a.distance - b.distance ||
		a.cosine - b.cosine ||
		compareId(a.mediaId, b.mediaId) ||
		compareId(a.regionId, b.regionId)
	);
}

// Distances are precomputed by the evaluator. Never use truth labels to choose a crop.
export function bestParents(rows: Candidate[], topK: number) {
	const winners = new Map<string, Candidate>();
	for (const row of rows) {
		const current = winners.get(row.mediaId);
		if (!current || compare(row, current) < 0) winners.set(row.mediaId, row);
	}
	return [...winners.values()].sort(compare).slice(0, topK);
}

export function evaluateCrops(input: unknown) {
	const { queries, ...profile } = evaluationSchema.parse(input);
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
				r.matches.filter((c) => c.distance <= threshold),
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
