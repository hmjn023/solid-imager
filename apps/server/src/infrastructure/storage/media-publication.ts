import fs from "node:fs/promises";
import path from "node:path";
import { and, eq } from "drizzle-orm";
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

export const STAGE_DIRECTORY = /^\.solid-imager-[a-zA-Z0-9]{6}$/;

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
	basePath: string,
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
	// This insert must commit before entering the registration/claim transaction.
	const [row] = await db
		.insert(mediaPublications)
		.values({
			sourceId: recovery.sourceId,
			sourcePath: path.resolve(basePath),
			filePath: info.filePath,
			stage: path.basename(path.dirname(stagedPath)),
			identity,
			intent: bindJsonb(publicationIntentSchema.parse(recovery.intent(info))),
		})
		.returning({ id: mediaPublications.id });
	const pending = eq(mediaPublications.id, row.id);
	let published = false;
	const forget = async () => {
		await db
			.delete(mediaPublications)
			.where(pending)
			.catch((err) =>
				logger.warn({ err, id: row.id }, "Media publication cleanup deferred"),
			);
	};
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
		// Keep the committed marker until the hidden stage has been removed.
		return forget;
	} catch (error) {
		// A lost commit response leaves a recoverable row, never delete the destination.
		if (!published) await forget();
		throw error;
	}
}
