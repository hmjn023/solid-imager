import type { VectorJobAttempt } from "@solid-imager/core/jobs";
import { isRecord } from "@solid-imager/core/utils";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { activeClaim } from "./job-lease";
import { activeRuns as jobs } from "../run-storage";
import { medias } from "../schema";
import type { DrizzleExecutor } from "../types";
import { normalizedPayloadExpression } from "./job-payload";

export const vectorStamp = sql<string>`extract(epoch from ${medias.modifiedAt})::text`;

export async function captureVectorStamps(
	db: DrizzleExecutor,
	sourceId: string,
	mediaIds: string[],
) {
	const rows = await db
		.select({ id: medias.id, stamp: vectorStamp })
		.from(medias)
		.where(
			and(eq(medias.mediaSourceId, sourceId), inArray(medias.id, mediaIds)),
		);
	return new Map(rows.map((row) => [row.id, row.stamp]));
}

export function vectorRevision(
	model: string,
	version: number,
	stamp: string | undefined,
) {
	return [model, version, stamp ?? "missing"].join("/");
}

/** Hold both ownership and media rows until the caller's vector write commits. */
export async function lockVectorWrite(
	tx: DrizzleExecutor,
	owner: VectorJobAttempt,
	type: "extract_ccip_vector" | "extract_embedding_vector",
	records: readonly {
		mediaId: string;
		mediaModifiedAt: Date;
		model: string;
		version: number;
	}[],
	allowPartial = false,
) {
	const [job] = await tx
		.select({
			type: jobs.type,
			source: jobs.mediaSourceId,
			payload: normalizedPayloadExpression().mapWith(jobs.payload),
		})
		.from(jobs)
		.where(
			and(
				eq(jobs.id, owner.id),
				eq(jobs.attemptCount, owner.attemptCount),
				activeClaim(owner.claimToken),
				eq(jobs.status, "in_progress"),
				isNull(jobs.cancelRequestedAt),
			),
		)
		.for("update");
	const batch =
		type === "extract_embedding_vector" &&
		job?.type === "extract_embedding_batch";
	if (
		!job ||
		(!batch && job.type !== type) ||
		(job.source !== owner.mediaSourceId && !(batch && !job.source)) ||
		!isRecord(job.payload)
	)
		throw new Error("Vector job no longer current");
	const payload = job.payload;
	const rows = await tx
		.select({
			id: medias.id,
			modifiedAt: medias.modifiedAt,
			stamp: vectorStamp,
		})
		.from(medias)
		.where(
			and(
				eq(medias.mediaSourceId, owner.mediaSourceId),
				inArray(
					medias.id,
					records.map((r) => r.mediaId),
				),
			),
		)
		.orderBy(medias.id)
		.for("share");
	const byId = new Map(rows.map((row) => [row.id, row]));
	const stale = new Set<string>();
	for (const record of records) {
		if (
			!batch &&
			payload.mediaId !== record.mediaId &&
			!(
				Array.isArray(payload.mediaIds) &&
				payload.mediaIds.includes(record.mediaId)
			)
		)
			throw new Error("Vector job no longer current");
		const media = byId.get(record.mediaId);
		if (
			!media ||
			media.modifiedAt.getTime() !== record.mediaModifiedAt.getTime() ||
			(payload.vectorRevision === undefined
				? owner.mediaStamps?.get(record.mediaId) !== media.stamp
				: payload.vectorRevision !==
					vectorRevision(record.model, record.version, media.stamp))
		) {
			if (
				!allowPartial ||
				type !== "extract_ccip_vector" ||
				!Array.isArray(payload.mediaIds)
			)
				throw new Error("Vector job no longer current");
			stale.add(record.mediaId);
		}
	}
	return stale;
}
