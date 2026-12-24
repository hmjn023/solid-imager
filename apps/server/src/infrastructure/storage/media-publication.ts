import fs from "node:fs/promises";
import { and, eq, sql } from "drizzle-orm";
import { publicationIntentSchema } from "@solid-imager/core/media";
import type {
	IMediaStorage,
	MediaStorageResult,
} from "@solid-imager/core/ports";
import { bindJsonb, requireJobTransaction } from "@solid-imager/db";
import { mediaPublications } from "@solid-imager/db/schema";
import { db } from "../db";
import { getExecutor } from "../db/executor";
import { logger } from "../logger";
import { stageDeadline } from "./media-stage";

// Hard-link and rename preserve these fields, but change ctime and the link count.
export async function fileIdentity(file: string) {
	const stat = await fs
		.lstat(file, { bigint: true })
		.catch((error: NodeJS.ErrnoException) => {
			if (error.code !== "ENOENT") throw error;
			return null;
		});
	if (!stat?.isFile() || stat.ino === 0n) return null;
	return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.birthtimeNs].join(
		":",
	);
}

export async function publishWithJournal(
	stageId: string | undefined,
	stagedPath: string,
	info: MediaStorageResult,
	options: Parameters<IMediaStorage["saveFile"]>[2],
	publishFile: () => Promise<void>,
) {
	const { recovery, publish } = options;
	if (!publish) return publishFile();
	if (!recovery) return publish(info, publishFile);

	const identity = await fileIdentity(stagedPath);
	if (!identity) throw new Error("Cannot identify staged media");
	if (!stageId) throw new Error("Missing stage reservation");
	// Promote the same row so a concurrent collector cannot unlink an active publication.
	const [row] = await db
		.update(mediaPublications)
		.set({
			filePath: info.filePath,
			identity,
			intent: sql`${bindJsonb(publicationIntentSchema.assert(recovery.intent(info)))} || jsonb_build_object('expires',${stageDeadline})`,
		})
		.where(
			and(
				eq(mediaPublications.id, stageId),
				eq(mediaPublications.committed, false),
				sql`intent->>'kind'='staging'`,
			),
		)
		.returning({ id: mediaPublications.id });
	if (!row) throw new Error("Media stage expired");
	const pending = eq(mediaPublications.id, row.id);
	let published = false;
	try {
		await publish(info, async (tx) => {
			// A crash rolls back this marker together with the registration/checkpoint.
			const [locked] = await requireJobTransaction(getExecutor(tx))
				.update(mediaPublications)
				.set({ committed: true })
				.where(and(pending, eq(mediaPublications.committed, false)))
				.returning({ id: mediaPublications.id });
			if (!locked) throw new Error("Media publication no longer pending");
			await publishFile();
			published = true;
		});
	} catch (error) {
		// A lost commit response leaves a recoverable row, never delete the destination.
		if (!published)
			await db
				.update(mediaPublications)
				.set({ committed: true })
				.where(pending)
				.catch((err) =>
					logger.warn(
						{ err, id: row.id },
						"Media publication cleanup deferred",
					),
				);
		throw error;
	}
}
