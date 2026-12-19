import fs from "node:fs/promises";
import path from "node:path";
import { and, eq, isNull, sql } from "drizzle-orm";
import { registerUploadedMedia } from "@solid-imager/application/media";
import {
	publicationIntentSchema,
	uploadCheckpoint,
} from "@solid-imager/core/media";
import { localConnectionSchema } from "@solid-imager/core/sources";
import { activeRuns, bindJsonb } from "@solid-imager/db";
import { mediaPublications, mediaSources } from "@solid-imager/db/schema";
import { db } from "../db";
import { JobRepository, MediaRepository } from "../db/repositories";
import { requestMediaProcessing } from "../jobs/media-tasks";
import { logger } from "../logger";
import { fileIdentity, STAGE_DIRECTORY } from "../storage/media-publication";
import {
	resolveSafePath,
	ServerMediaStorage,
} from "../storage/server-media-storage";

async function cleanStage(stage: string, name: string, identity: string) {
	try {
		if (!(await fs.lstat(stage)).isDirectory()) return;
		const file = path.join(stage, name);
		if ((await fileIdentity(file)) === identity) await fs.unlink(file);
		await fs.rmdir(stage);
	} catch (error) {
		if (!(error instanceof Error && "code" in error && error.code === "ENOENT"))
			throw error;
	}
}

async function recover(row: typeof mediaPublications.$inferSelect) {
	const base = row.sourcePath;
	const target = resolveSafePath(base, row.filePath);
	if (!STAGE_DIRECTORY.test(row.stage))
		throw new Error("Invalid publication stage");
	const stage = path.join(path.dirname(target), row.stage);
	const name = path.basename(target);
	const key = eq(mediaPublications.id, row.id);
	const [source] = await db
		.select()
		.from(mediaSources)
		.where(eq(mediaSources.id, row.sourceId));
	if (
		!source ||
		source.type !== "local" ||
		path.resolve(localConnectionSchema.parse(source.connectionInfo).path) !==
			base
	)
		throw new Error("Publication source changed");
	resolveSafePath(
		await fs.realpath(base),
		await fs.realpath(path.dirname(target)),
	);
	const intent = publicationIntentSchema.parse(row.intent);
	const metadata =
		!row.committed &&
		intent.kind === "upload" &&
		(await fileIdentity(target)) === row.identity
			? await ServerMediaStorage.getFileMetadata(target)
			: undefined;
	await db.transaction(async (tx) => {
		const [current] = await tx
			.select()
			.from(mediaPublications)
			.where(key)
			.for("update");
		if (!current || current.committed) return;
		if ((await fileIdentity(target)) === row.identity) {
			if (intent.kind === "upload") {
				if (!metadata) throw new Error("Publication changed during recovery");
				await registerUploadedMedia(
					MediaRepository,
					{ ...JobRepository, requestMediaProcessing },
					tx,
					row.sourceId,
					base,
					{ ...metadata, fileName: name, filePath: row.filePath },
					intent,
				);
			} else {
				// Restore only the interrupted attempt's checkpoint, never renew its lease or run it here.
				const checkpoint =
					intent.kind === "import_upload"
						? uploadCheckpoint(row.filePath)
						: { savedDownload: intent.savedDownload };
				await tx
					.update(activeRuns)
					.set({ payload: sql`payload || ${bindJsonb(checkpoint)}` })
					.where(
						and(
							eq(activeRuns.id, intent.workId),
							eq(activeRuns.type, intent.kind),
							eq(activeRuns.mediaSourceId, row.sourceId),
							eq(activeRuns.status, "in_progress"),
							eq(activeRuns.attemptCount, intent.attempt),
							eq(activeRuns.claimToken, intent.claimToken),
							isNull(activeRuns.cancelRequestedAt),
							intent.kind === "import_upload"
								? sql`payload->>'savedUploadPath' IS NULL`
								: sql`payload->>'savedDownload' IS NULL`,
						),
					);
			}
			if ((await fileIdentity(target)) !== row.identity)
				throw new Error("Published media changed during recovery");
		}
		await tx.update(mediaPublications).set({ committed: true }).where(key);
	});
	await cleanStage(stage, name, row.identity);
	await db.delete(mediaPublications).where(key);
}

/** Run before workers reclaim expired attempts or watchers discover the files. */
export async function recoverMediaPublications() {
	for (const row of await db.select().from(mediaPublications)) {
		try {
			await recover(row);
		} catch (err) {
			logger.error({ err, id: row.id }, "Media publication recovery deferred");
		}
	}
}
