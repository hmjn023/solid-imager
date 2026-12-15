import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import {
	activeRuns as jobs,
	requestRegionVector,
	assertRegion,
	lockRegionSource,
	changeRegion,
} from "@solid-imager/db";
import {
	mediaRegions,
	regionProcessingStates,
	ccipEmbeddings,
	regionImageEmbeddings,
} from "@solid-imager/db/schema";
import {
	CCIP_MODEL,
	CCIP_EMBEDDING_VERSION,
	EMBEDDING_GEMMA_MODEL,
	EMBEDDING_GEMMA_VERSION,
	embeddingVectorSchema,
} from "@solid-imager/core/search";
import { vectorInput } from "./region-vectors";
import { regionVectorKindSchema } from "@solid-imager/core/processing";
import { services } from "../service-registry";
import {
	regionJobSchema,
	type QueueRegions,
	type RegionJob,
} from "@solid-imager/core/tagging";
import type { JobOutput } from "@solid-imager/core/jobs";
import { db } from "../db";
import { getExecutor } from "../db/executor";
import { regionSource, verifySource } from "../services/region-source";
import { render } from "../services/region-render";
import { taggingService } from "../services/tagging-service";

// Jobs created before model selection only requested PixAI.
const legacyExtraction = { ccip: false, gemma2: false, pixai: true };
export async function queueRegionTags({
	targets,
	register,
	extraction = legacyExtraction,
}: QueueRegions) {
	const source = await regionSource(targets[0].mediaId);
	return db.transaction(async (tx) => {
		await lockRegionSource(tx, source);
		const ids = new Set<string>();
		const seen = new Set<string>();
		for (const target of targets) {
			if (target.mediaId !== source.mediaId)
				throw new Error("Select regions from one image");
			if (seen.has(target.id)) continue;
			seen.add(target.id);
			const region = await assertRegion(tx, source, target);
			let revision = region.revision;
			if (register && region.state !== "registered") {
				revision++;
				await tx
					.update(mediaRegions)
					.set({ state: "registered", revision, updatedAt: new Date() })
					.where(eq(mediaRegions.id, region.id));
			} else if (region.state !== "registered")
				throw new Error("Only registered regions can be queued");
			if (!extraction.ccip && !extraction.gemma2 && !extraction.pixai) continue;
			const ref = { ...target, revision };
			const [existing] = await tx
				.select({ id: jobs.id, payload: jobs.payload })
				.from(jobs)
				.where(
					and(
						eq(jobs.type, "region_tagging"),
						eq(jobs.mediaSourceId, source.mediaSourceId),
						inArray(jobs.status, ["pending", "in_progress"]),
						isNull(jobs.cancelRequestedAt),
						sql`${jobs.payload} @> ${JSON.stringify(ref)}::jsonb`,
					),
				)
				.limit(1);
			if (existing) {
				const active =
					regionJobSchema.parse(existing.payload).extraction ??
					legacyExtraction;
				// Do not let an older combined job race a new independent vector writer.
				if (active.ccip || active.gemma2) {
					if (
						active.ccip !== extraction.ccip ||
						active.gemma2 !== extraction.gemma2 ||
						active.pixai !== extraction.pixai
					)
						throw new Error(
							"Region extraction already running with different models",
						);
					ids.add(existing.id);
					continue;
				}
			}
			for (const kind of regionVectorKindSchema.options) {
				if (extraction[kind])
					await requestRegionVector(
						tx,
						vectorInput(source, { ...region, revision }, kind),
					);
			}
			if (!extraction.pixai) continue;
			if (existing) {
				ids.add(existing.id);
				continue;
			}
			const [job] = await tx
				.insert(jobs)
				.values({
					type: "region_tagging",
					mediaSourceId: source.mediaSourceId,
					payload: { ...ref, extraction: legacyExtraction },
				})
				.returning({ id: jobs.id });
			ids.add(job.id);
		}
		return Array.from(ids);
	});
}

export async function prepareRegionTags(
	ref: RegionJob,
	sourceId: string,
	output: JobOutput,
) {
	const source = await regionSource(ref.mediaId);
	if (source.mediaSourceId !== sourceId)
		throw new Error("Mismatched region source");
	const region = await assertRegion(db, source, ref);
	if (region.state !== "registered")
		throw new Error("Region no longer registered");
	const crop = await render(source, ref, false);
	const bytes = new Uint8Array(Buffer.from(crop.imageBase64, "base64")).buffer;
	const extraction = ref.extraction ?? legacyExtraction;
	const ccip = extraction.ccip
		? embeddingVectorSchema.parse(
				(await taggingService.getCcipFeature(bytes)).feature,
			)
		: null;
	const gemma = extraction.gemma2
		? embeddingVectorSchema.parse(
				await services.getAiClient().extractImageEmbedding(bytes),
			)
		: null;
	const tags = extraction.pixai ? await taggingService.getTags(bytes) : null;
	await verifySource(source);
	// All requested outputs commit under the same lease and region revision.
	output.write = async (transaction) => {
		const tx = getExecutor(transaction);
		await lockRegionSource(tx, source);
		const current = await assertRegion(tx, source, ref);
		if (current.state !== "registered")
			throw new Error("Region no longer registered");
		const common = {
			regionId: ref.id,
			mediaModifiedAt: source.modifiedAt,
			extractedAt: new Date(),
		};
		if (ccip) {
			const values = {
				...common,
				embedding: ccip,
				model: CCIP_MODEL,
				embeddingVersion: CCIP_EMBEDDING_VERSION,
			};
			await tx
				.insert(ccipEmbeddings)
				.values(values)
				.onConflictDoUpdate({
					target: [
						ccipEmbeddings.regionId,
						ccipEmbeddings.model,
						ccipEmbeddings.embeddingVersion,
					],
					set: { ...values, updatedAt: common.extractedAt },
				});
		}
		if (gemma) {
			const values = {
				...common,
				embedding: gemma,
				model: EMBEDDING_GEMMA_MODEL,
				version: EMBEDDING_GEMMA_VERSION,
			};
			await tx
				.insert(regionImageEmbeddings)
				.values(values)
				.onConflictDoUpdate({
					target: [
						regionImageEmbeddings.regionId,
						regionImageEmbeddings.model,
						regionImageEmbeddings.version,
					],
					set: values,
				});
		}
		if (tags) {
			await changeRegion(tx, source, { ...ref, action: "tag" }, tags);
			// Tagging increments the region revision without changing crop pixels. Fence any
			// concurrent vector computation and carry its request over to the new revision.
			const active = await tx
				.select({ kind: regionProcessingStates.taskKind })
				.from(regionProcessingStates)
				.where(
					and(
						eq(regionProcessingStates.regionId, ref.id),
						inArray(regionProcessingStates.status, ["pending", "in_progress"]),
					),
				)
				.for("update");
			for (const row of active)
				await requestRegionVector(
					tx,
					vectorInput(
						source,
						{ ...current, revision: ref.revision + 1 },
						regionVectorKindSchema.parse(row.kind),
					),
				);
		}
	};
}
