import { createHash } from "node:crypto";
import { type } from "arktype";
import { and, eq, sql } from "drizzle-orm";
import {
	regionClaimSchema,
	regionVectorInputSchema,
	type RegionClaim,
	type RegionVectorInput,
	type RegionVectorKind,
} from "@solid-imager/core/processing";
import { regionProcessingStates as s } from "../schema";
import type { DrizzleExecutor } from "../types";
import { processingState, pending, RELEASE, NOW } from "./processing-state";
const state = processingState(s);
export function regionVectorRevision(input: RegionVectorInput) {
	const parsed = regionVectorInputSchema.assert(input);
	// Rebuild validated strict object in schema declaration order so revision hashes stay deterministic across JSONB round-trips.
	const canonical: RegionVectorInput = {
		regionId: parsed.regionId,
		mediaId: parsed.mediaId,
		sourceId: parsed.sourceId,
		sourceRevision: parsed.sourceRevision,
		revision: parsed.revision,
		box: parsed.box,
		kind: parsed.kind,
		model: parsed.model,
		modelRevision: parsed.modelRevision,
		provider: parsed.provider,
		device: parsed.device,
		embeddingVersion: parsed.embeddingVersion,
		rendererVersion: parsed.rendererVersion,
		transparent: parsed.transparent,
	};
	return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}
export async function requestRegionVector(
	tx: DrizzleExecutor,
	input: RegionVectorInput,
	retryRevision?: string,
) {
	const requestedRevision = regionVectorRevision(input);
	const next = pending(input, requestedRevision);
	if (retryRevision)
		return state.retry(tx, input.regionId, input.kind, retryRevision, next);
	await state.request(
		tx,
		input.regionId,
		input.kind,
		next,
		sql`${s.status}='failed'`,
	);
	return true;
}
export async function claimRegionVector(
	db: DrizzleExecutor,
	kind: RegionVectorKind,
	limit: number,
) {
	return db.transaction(async (tx) => {
		const row = await state.claim(tx, [kind], limit);
		if (!row) return null;
		const claim = regionClaimSchema(row);
		if (
			claim instanceof type.errors ||
			regionVectorRevision(claim.input) !== row.requestedRevision
		) {
			// Quarantine a corrupt snapshot instead of rolling back the claim and starving the queue.
			await tx
				.update(s)
				.set({
					...RELEASE,
					status: "failed",
					lastError: "Invalid region processing revision",
					updatedAt: NOW,
				})
				.where(and(eq(s.regionId, row.target), eq(s.taskKind, row.taskKind)));
			return null;
		}
		return claim;
	});
}
export async function replaceRegionClaim(
	db: DrizzleExecutor,
	claim: RegionClaim,
	input: RegionVectorInput,
) {
	if (
		claim.input.regionId !== input.regionId ||
		claim.input.kind !== input.kind
	)
		throw new Error("Mismatched region target");
	await state.replace(db, claim, pending(input, regionVectorRevision(input)));
}
export async function heartbeatRegionVector(
	db: DrizzleExecutor,
	c: RegionClaim,
) {
	await state.heartbeat(db, c);
}
export function completeRegionVector(
	tx: DrizzleExecutor,
	c: RegionClaim,
	write: () => Promise<void>,
) {
	return state.complete(
		tx,
		c,
		write,
		new Error("Region lease expired during publication"),
	);
}
export async function failRegionVector(
	db: DrizzleExecutor,
	c: RegionClaim,
	message: string,
	retry: boolean,
) {
	await state.fail(db, c, message, retry);
}
export function recoverRegionVectors(db: DrizzleExecutor, limit: number) {
	return state.recover(db, limit);
}
