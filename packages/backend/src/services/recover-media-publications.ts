import { originalDigest } from "./region-source";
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
import {
	generationArtifacts,
	medias,
	mediaPublications,
	mediaSources,
} from "@solid-imager/db/schema";
import { db } from "../db";
import { JobRepository, MediaRepository } from "../db/repositories";
import { requestMediaProcessing } from "../jobs/media-tasks";
import { logger } from "../logger";
import { isRecord } from "@solid-imager/core/utils";
import { collectStage, STAGE_DIRECTORY } from "../storage/media-stage";
import { fileIdentity } from "../storage/media-publication";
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
		path.resolve(localConnectionSchema.assert(source.connectionInfo).path) !==
			base
	)
		throw new Error("Publication source changed");
	resolveSafePath(
		await fs.realpath(base),
		await fs.realpath(path.dirname(target)),
	);
	if (isRecord(row.intent) && row.intent.kind === "staging")
		return collectStage(row, target);
	const intent = publicationIntentSchema.assert(row.intent);
	const metadata =
		!row.committed &&
		intent.kind === "upload" &&
		(await fileIdentity(target)) === row.identity
			? await ServerMediaStorage.getFileMetadata(target)
			: undefined;
	const done = await db.transaction(async (tx) => {
		// Match the publisher's lock order. Never retire a marker between reservation and link.
		if (intent.kind !== "upload")
			await tx
				.select({ id: activeRuns.id })
				.from(activeRuns)
				.where(eq(activeRuns.id, intent.workId))
				.for("update");
		const [current] = await tx
			.select({
				committed: mediaPublications.committed,
				recent: sql<boolean>`(intent->>'expires')::numeric > extract(epoch from clock_timestamp())`,
			})
			.from(mediaPublications)
			.where(key)
			.for("update");
		if (!current || current.committed) return !!current;
		if ((await fileIdentity(target)) === row.identity) {
			if (intent.kind === "upload") {
				if (!metadata) throw new Error("Publication changed during recovery");
				// A retry can finish in another source before startup recovery.
				// Keep the winning link and retire this journal without re-registering it.
				if (intent.generation) {
					const { runId, output } = intent.generation;
					const [winner] = await tx
						.select({
							sourceId: medias.mediaSourceId,
							filePath: medias.filePath,
							connection: mediaSources.connectionInfo,
						})
						.from(generationArtifacts)
						.innerJoin(medias, eq(medias.id, generationArtifacts.mediaId))
						.innerJoin(mediaSources, eq(mediaSources.id, medias.mediaSourceId))
						.where(
							and(
								eq(generationArtifacts.runId, runId),
								eq(generationArtifacts.artifactId, output.artifactId),
							),
						)
						.for("update", { of: generationArtifacts });
					if (
						winner &&
						(winner.sourceId !== row.sourceId ||
							winner.filePath !== row.filePath)
					) {
						// Never remove a registered, replaced or shared file, or the only remaining copy.
						const winnerPath = resolveSafePath(
							localConnectionSchema.assert(winner.connection).path,
							winner.filePath,
						);
						const identity = await fileIdentity(winnerPath);
						if (
							identity &&
							identity !== row.identity &&
							(await originalDigest(target)) ===
								(await originalDigest(winnerPath)) &&
							(await fileIdentity(winnerPath)) === identity &&
							!(await MediaRepository.findByPath(
								row.sourceId,
								row.filePath,
								tx,
							)) &&
							(await fileIdentity(target)) === row.identity
						)
							await fs.unlink(target);
						await tx
							.update(mediaPublications)
							.set({ committed: true })
							.where(key);
						return true;
					}
				}
				const mediaId = await registerUploadedMedia(
					MediaRepository,
					{ ...JobRepository, requestMediaProcessing },
					tx,
					row.sourceId,
					base,
					{ ...metadata, fileName: name, filePath: row.filePath },
					intent,
				);
				if (intent.generation) {
					const { runId, output } = intent.generation;
					// A retry may already have linked this media after the crash.
					const [linked] = await tx
						.insert(generationArtifacts)
						.values({
							mediaId,
							runId,
							artifactId: output.artifactId,
							output: bindJsonb(output),
						})
						.onConflictDoNothing()
						.returning({ mediaId: generationArtifacts.mediaId });
					if (!linked) {
						const [existing] = await tx
							.select({ mediaId: generationArtifacts.mediaId })
							.from(generationArtifacts)
							.where(
								and(
									eq(generationArtifacts.runId, runId),
									eq(generationArtifacts.artifactId, output.artifactId),
								),
							);
						if (existing?.mediaId !== mediaId)
							throw new Error("Generation artifact conflict during recovery");
					}
				}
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
		} else if (
			current.recent &&
			(await fileIdentity(path.join(stage, name))) === row.identity
		)
			return false;
		await tx.update(mediaPublications).set({ committed: true }).where(key);
		return true;
	});
	if (!done) return;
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
