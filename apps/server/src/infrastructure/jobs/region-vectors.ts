import { and, eq, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { defaultAppConfig, type AppConfig } from "@solid-imager/core/config";
import {
	regionVectorInputSchema,
	type RegionClaim,
	type RegionVectorKind,
} from "@solid-imager/core/processing";
import {
	CCIP_MODEL,
	CCIP_EMBEDDING_VERSION,
	EMBEDDING_GEMMA_MODEL,
	EMBEDDING_GEMMA_VERSION,
} from "@solid-imager/core/search";
import {
	assertRegion,
	lockRegionSource,
	regionVectorRevision,
	replaceRegionClaim,
	claimRegionVector,
	failRegionVector,
	heartbeatRegionVector,
	completeRegionVector,
	requestRegionVector,
	type RegionSource,
} from "@solid-imager/db";
import {
	mediaRegions,
	regionProcessingStates as states,
} from "@solid-imager/db/schema";
import { db } from "../db";
import { JobRepository } from "../db/repositories";
import { services } from "../service-registry";
import { logger } from "../logger";
import { regionSource } from "../services/region-source";
import { transient } from "./job-retry";
import type { JobOutput } from "@solid-imager/core/jobs";

export function regionVectorProfile(
	kind: RegionVectorKind,
	ai: AppConfig["ai"],
) {
	return {
		kind,
		model: kind === "ccip" ? CCIP_MODEL : EMBEDDING_GEMMA_MODEL,
		embeddingVersion:
			kind === "ccip" ? CCIP_EMBEDDING_VERSION : EMBEDDING_GEMMA_VERSION,
		modelRevision: createHash("sha256")
			.update(JSON.stringify([1, ai.baseUrl]))
			.digest("hex"),
		provider: ai.provider,
		device: ai.device ?? null,
		rendererVersion: 1 as const,
		transparent: false as const,
	};
}

export function currentRegionVectorProfile(kind: RegionVectorKind) {
	return regionVectorProfile(kind, services.getConfigService().getConfig().ai);
}

export function tryCurrentRegionVectorProfile(kind: RegionVectorKind) {
	if (typeof services?.getConfigService !== "function") {
		return regionVectorProfile(kind, defaultAppConfig.ai);
	}
	try {
		return currentRegionVectorProfile(kind);
	} catch (error) {
		if (
			error instanceof Error &&
			error.message.includes("ConfigService has not been registered")
		) {
			return regionVectorProfile(kind, defaultAppConfig.ai);
		}
		throw error;
	}
}

export function vectorInput(
	source: RegionSource,
	row: typeof mediaRegions.$inferSelect,
	kind: RegionVectorKind,
) {
	return regionVectorInputSchema.assert({
		...currentRegionVectorProfile(kind),
		regionId: row.id,
		mediaId: source.mediaId,
		sourceId: source.mediaSourceId,
		sourceRevision: source.revision,
		revision: row.revision,
		box: [row.x, row.y, row.width, row.height],
	});
}
export async function retryRegionVector(
	mediaId: string,
	regionId: string,
	kind: RegionVectorKind,
	revision: string,
) {
	const source = await regionSource(mediaId);
	return db.transaction(async (tx) => {
		await lockRegionSource(tx, source);
		const [row] = await tx
			.select()
			.from(mediaRegions)
			.where(
				and(
					eq(mediaRegions.id, regionId),
					eq(mediaRegions.mediaId, mediaId),
					eq(mediaRegions.state, "registered"),
					eq(mediaRegions.sourceRevision, source.revision),
				),
			);
		if (!row || row.kind === "full") return false;
		return requestRegionVector(tx, vectorInput(source, row, kind), revision);
	});
}
export async function hasDueRegionVectors() {
	const [row] = await db
		.select({ id: states.regionId })
		.from(states)
		.where(
			and(
				eq(states.status, "pending"),
				sql`${states.availableAt}<=statement_timestamp()`,
			),
		)
		.limit(1);
	return !!row;
}
export async function nextRegionVector(kind: RegionVectorKind, limit: number) {
	const claim = await claimRegionVector(db, kind, limit);
	return claim ? () => runRegionVector(claim) : null;
}
export async function runRegionVector(claim: RegionClaim) {
	const { input } = claim;
	const ref = {
		mediaId: input.mediaId,
		id: input.regionId,
		revision: input.revision,
	};
	const heartbeat = setInterval(
		() =>
			void heartbeatRegionVector(db, claim).catch((err) =>
				logger.warn({ err }, "Region heartbeat failed"),
			),
		300000,
	);
	try {
		const generation = services.getConfigService().aiGeneration;
		const source = await regionSource(input.mediaId);
		const valid = (row: typeof mediaRegions.$inferSelect) =>
			row.state === "registered" &&
			generation === services.getConfigService().aiGeneration &&
			regionVectorRevision(vectorInput(source, row, input.kind)) ===
				claim.requestedRevision;
		const initial = await assertRegion(db, source, ref);
		if (initial.state !== "registered") throw new Error("Region input changed");
		if (!valid(initial)) {
			await replaceRegionClaim(
				db,
				claim,
				vectorInput(source, initial, input.kind),
			);
			return;
		}
		const { prepareRegionTags } = await import("./region-tagging");
		const output: JobOutput = {};
		await prepareRegionTags(
			{
				...ref,
				extraction: {
					ccip: input.kind === "ccip",
					gemma2: input.kind === "gemma2",
					pixai: false,
				},
			},
			input.sourceId,
			output,
		);
		const write = output.write;
		if (!write) throw new Error("Missing region output");
		await db.transaction(async (tx) => {
			await lockRegionSource(tx, source);
			// The shared output writer verifies the original under this lock before publishing.
			const current = await assertRegion(tx, source, ref);
			if (current.state !== "registered")
				throw new Error("Region input changed");
			if (!valid(current)) {
				await replaceRegionClaim(
					tx,
					claim,
					vectorInput(source, current, input.kind),
				);
				return;
			}
			await completeRegionVector(tx, claim, async () => {
				await write(tx, JobRepository);
				if (!valid(current)) throw new Error("Region input changed");
			});
		});
	} catch (error) {
		const message =
			error instanceof Error ? error.message : "Region processing failed";
		await failRegionVector(db, claim, message, transient(error));
	} finally {
		clearInterval(heartbeat);
	}
}
