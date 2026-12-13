import type { Job } from "@solid-imager/core/jobs";
import type { Transaction } from "@solid-imager/core/ports";
import { lockCurrentJob } from "./claim-guard";
import { lockTagNames, requireJobTransaction } from "@solid-imager/db";
import { medias } from "@solid-imager/db/schema";
import { and, eq, sql } from "drizzle-orm";
import { db } from "~/infrastructure/db";

/** Capture the exact database timestamp before inference; JS Date loses microseconds. */
export async function prepareMediaGuard(
	sourceId: string,
	mediaId: string,
	path?: string,
	revisionAtAdmission?: unknown,
) {
	const revision = sql<string>`extract(epoch from ${medias.modifiedAt})::text`;
	const target = and(
		eq(medias.id, mediaId),
		eq(medias.mediaSourceId, sourceId),
	);
	const [initial] = await db
		.select({ revision, path: medias.filePath })
		.from(medias)
		.where(target);
	if (
		!initial ||
		(revisionAtAdmission !== undefined &&
			initial.revision !== revisionAtAdmission) ||
		(path !== undefined && path !== initial.path)
	)
		throw new Error("Media not found in source");
	return async (transaction: Transaction) => {
		const tx = requireJobTransaction(transaction);
		if (path === undefined) await lockTagNames(tx, true);
		const [current] = await tx
			.select({ revision, path: medias.filePath })
			.from(medias)
			.where(target)
			.for("update");
		if (
			!current ||
			current.revision !== initial.revision ||
			current.path !== initial.path
		)
			throw new Error("Media changed during job processing");
	};
}

/** Render outside the transaction. Serialize only publication against claim recovery. */
export async function preparePublication(
	job: Job,
	mediaId: string,
	path: string,
) {
	if (!job.mediaSourceId || !job.claimToken)
		throw new Error("Missing thumbnail claim");
	const guard = await prepareMediaGuard(job.mediaSourceId, mediaId, path);
	return {
		token: job.claimToken,
		publish: async (rename: () => Promise<void>) =>
			db.transaction(async (tx) => {
				await lockCurrentJob(tx, job);
				await guard(tx);
				// The media row lock might have blocked past the lease deadline.
				await lockCurrentJob(tx, job);
				await rename();
			}),
	};
}
