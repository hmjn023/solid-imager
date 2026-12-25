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
import { lockWorkerPool } from "./run-claims";
import { leaseDeadline } from "./job-lease";

const releaseLease = {
	claimToken: null,
	leaseExpiresAt: null,
	claimedAt: null,
	heartbeatAt: null,
};
const now = sql`clock_timestamp()`;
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
	const next = {
		input,
		requestedRevision,
		status: "pending",
		attemptCount: 0,
		availableAt: now,
		lastError: null,
		updatedAt: now,
		...releaseLease,
	};
	if (retryRevision) {
		const rows = await tx
			.update(s)
			.set(next)
			.where(
				and(
					eq(s.regionId, input.regionId),
					eq(s.taskKind, input.kind),
					eq(s.requestedRevision, retryRevision),
					sql`${s.status} in ('failed','unverified')`,
				),
			)
			.returning({ id: s.regionId });
		return rows.length === 1;
	}
	await tx
		.insert(s)
		.values({ regionId: input.regionId, taskKind: input.kind, ...next })
		.onConflictDoUpdate({
			target: [s.regionId, s.taskKind],
			set: next,
			setWhere: sql`${s.requestedRevision}<>${requestedRevision} or ${s.status} in ('failed','unverified')`,
		});
	return true;
}
const due = sql`${s.status}='pending' AND ${s.availableAt}<=clock_timestamp()`;
export async function claimRegionVector(
	db: DrizzleExecutor,
	kind: RegionVectorKind,
	limit: number,
) {
	return db.transaction(async (tx) => {
		const { busy } = await lockWorkerPool(tx, "region_tagging");
		if (busy >= limit) return null;
		const [candidate] = await tx
			.select({ id: s.regionId })
			.from(s)
			.where(and(due, eq(s.taskKind, kind)))
			.orderBy(s.availableAt, s.regionId)
			.limit(1)
			.for("update", { skipLocked: true });
		if (!candidate) return null;
		const [row] = await tx
			.update(s)
			.set({
				status: "in_progress",
				claimToken: sql`gen_random_uuid()`,
				claimedAt: now,
				heartbeatAt: now,
				leaseExpiresAt: leaseDeadline,
				availableAt: null,
				attemptCount: sql`${s.attemptCount}+1`,
				updatedAt: now,
			})
			.where(and(eq(s.regionId, candidate.id), eq(s.taskKind, kind)))
			.returning();
		const claim = regionClaimSchema(row);
		if (
			claim instanceof type.errors ||
			regionVectorRevision(claim.input) !== row.requestedRevision
		) {
			// Quarantine a corrupt snapshot instead of rolling back the claim and starving the queue.
			await tx
				.update(s)
				.set({
					...releaseLease,
					status: "failed",
					lastError: "Invalid region processing revision",
					updatedAt: now,
				})
				.where(and(eq(s.regionId, row.regionId), eq(s.taskKind, row.taskKind)));
			return null;
		}
		return claim;
	});
}
function owns(c: RegionClaim) {
	return and(
		eq(s.regionId, c.input.regionId),
		eq(s.taskKind, c.input.kind),
		eq(s.requestedRevision, c.requestedRevision),
		eq(s.status, "in_progress"),
		eq(s.claimToken, c.claimToken),
		// As in activeClaim, a lock wait can outlast the lease without changing the row.
		sql`EXISTS (
			WITH lease AS MATERIALIZED (
				SELECT locked.lease_expires_at FROM region_processing_states AS locked
				WHERE locked.region_id = ${s.regionId} AND locked.task_kind = ${s.taskKind}
					AND locked.claim_token = ${c.claimToken}
				FOR UPDATE
			)
			SELECT 1 FROM lease WHERE lease_expires_at > clock_timestamp()
		)`,
	);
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
	await db
		.update(s)
		.set({
			...releaseLease,
			input,
			requestedRevision: regionVectorRevision(input),
			status: "pending",
			attemptCount: 0,
			availableAt: now,
			lastError: null,
			updatedAt: now,
		})
		.where(owns(claim));
}
export async function heartbeatRegionVector(
	db: DrizzleExecutor,
	c: RegionClaim,
) {
	await db
		.update(s)
		.set({ heartbeatAt: now, leaseExpiresAt: leaseDeadline })
		.where(owns(c));
}
export async function completeRegionVector(
	tx: DrizzleExecutor,
	c: RegionClaim,
	write: () => Promise<void>,
) {
	const [live] = await tx
		.select({ id: s.regionId })
		.from(s)
		.where(owns(c))
		.for("update");
	if (!live) return false;
	await write();
	const rows = await tx
		.update(s)
		.set({
			...releaseLease,
			status: "ready",
			completedRevision: c.requestedRevision,
			lastError: null,
			updatedAt: now,
		})
		.where(owns(c))
		.returning({ id: s.regionId });
	if (!rows.length) throw new Error("Region lease expired during publication");
	return true;
}
function failure(message: string, retry: boolean) {
	const again = sql`${retry} and ${s.attemptCount}<4`;
	return {
		...releaseLease,
		status: sql`case when ${again} then 'pending' else 'failed' end`,
		lastError: message,
		updatedAt: now,
		availableAt: sql`case when ${again} then clock_timestamp()+interval '5 seconds' * power(2,${s.attemptCount}-1)*(1+random()) else null end`,
	};
}
export async function failRegionVector(
	db: DrizzleExecutor,
	c: RegionClaim,
	message: string,
	retry: boolean,
) {
	await db.update(s).set(failure(message, retry)).where(owns(c));
}
export async function recoverRegionVectors(db: DrizzleExecutor, limit: number) {
	return db.transaction(async (tx) => {
		const expired = sql`${s.status}='in_progress' and ${s.leaseExpiresAt}<=clock_timestamp()`;
		const rows = await tx
			.select({ id: s.regionId, kind: s.taskKind })
			.from(s)
			.where(expired)
			.limit(limit)
			.for("update", { skipLocked: true });
		for (const row of rows)
			await tx
				.update(s)
				.set(failure("Region lease expired", true))
				.where(and(eq(s.regionId, row.id), eq(s.taskKind, row.kind), expired));
		return rows.length;
	});
}
