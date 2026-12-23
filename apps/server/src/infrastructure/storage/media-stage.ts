import fs from "node:fs/promises";
import path from "node:path";
import { and, eq, sql, or } from "drizzle-orm";
import * as ark from "@solid-imager/core/validation";
import { activeRuns, bindJsonb } from "@solid-imager/db";
import { mediaPublications } from "@solid-imager/db/schema";
import { db } from "../db";
import { logger } from "../logger";
import { videoCheckpointSchema } from "./video-checkpoint";

export const STAGE_DIRECTORY =
	/^\.(?:solid-imager|xtracter-ugoira)-[a-zA-Z0-9]{6}$/;
const stageIntent = ark.object({
	kind: ark.literal("staging"),
	owner: ark.object({ jobId: ark.uuid(), token: ark.uuid() }).optional(),
});
const staging = (id: string) =>
	and(eq(mediaPublications.id, id), sql`intent->>'kind' = 'staging'`);
export const stageDeadline = sql`extract(epoch from (clock_timestamp() + interval '1 hour'))`;

async function directoryIdentity(dir: string) {
	const stat = await fs
		.lstat(dir, { bigint: true })
		.catch((e: NodeJS.ErrnoException) => {
			if (e.code !== "ENOENT") throw e;
			return null;
		});
	if (!stat) return null;
	if (!stat.isDirectory() || !stat.ino)
		throw new Error("Invalid media staging directory");
	return [stat.dev, stat.ino, stat.birthtimeNs].join(":");
}

/** Reserve a private directory before writing any bytes. A video uses the job lease. */
export async function reserveStage(
	sourceId: string,
	base: string,
	dir: string,
	owner?: { jobId: string; token: string },
) {
	const identity = await directoryIdentity(dir);
	if (!identity) throw new Error("Missing media staging directory");
	const [row] = await db
		.insert(mediaPublications)
		.values({
			sourceId,
			sourcePath: path.resolve(base),
			filePath: path.relative(base, dir),
			stage: path.basename(dir),
			identity,
			intent: sql`${bindJsonb(stageIntent.parse({ kind: "staging", owner }))} || jsonb_build_object('expires',${stageDeadline})`,
		})
		.returning({ id: mediaPublications.id });
	return row.id;
}

export function renewStage(id: string) {
	const timer = setInterval(() => {
		void db
			.update(mediaPublications)
			.set({
				intent: sql`intent || jsonb_build_object('expires',${stageDeadline})`,
			})
			.where(and(staging(id), eq(mediaPublications.committed, false)))
			.catch((err) => logger.warn({ err, id }, "Could not renew media stage"));
	}, 300_000);
	timer.unref();
	return () => clearInterval(timer);
}

/** Keep a promoted but uncommitted journal even when the private name is gone. */
export async function forgetStage(id: string) {
	await db
		.delete(mediaPublications)
		.where(
			and(
				eq(mediaPublications.id, id),
				or(
					sql`intent->>'kind' = 'staging'`,
					eq(mediaPublications.committed, true),
				),
			),
		)
		.catch((err) => logger.warn({ err, id }, "Media stage cleanup deferred"));
}

/** Detach abandoned checkpoints before removing their files. The run lock serializes manual retries. */
export async function collectStage(
	row: typeof mediaPublications.$inferSelect,
	dir: string,
) {
	const { owner } = stageIntent.parse(row.intent);
	if (path.basename(dir) !== row.stage || !STAGE_DIRECTORY.test(row.stage))
		throw new Error("Invalid media stage");
	const claimed = await db.transaction(async (tx) => {
		if (owner) {
			const [job] = await tx
				.select()
				.from(activeRuns)
				.where(eq(activeRuns.id, owner.jobId))
				.for("update");
			if (job) {
				if (job.claimToken === owner.token && job.status === "in_progress")
					return false;
				if (job.mediaSourceId !== row.sourceId || job.type !== "downloadImage")
					throw new Error("Video stage owner changed");
				const {
					downloadOutputs = [],
					videoCount,
					nextOutput,
				} = videoCheckpointSchema.parse(job.payload);
				if (
					downloadOutputs
						.slice(nextOutput)
						.some(
							(output) =>
								output.stageId === row.id ||
								path.dirname(output.filePath) === dir,
						)
				) {
					// A partial X manifest has never entered the publication loop.
					if (
						!["failed", "cancelled"].includes(job.status) ||
						nextOutput !== 0 ||
						!videoCount ||
						downloadOutputs.length >= videoCount ||
						downloadOutputs.some((output) => output.publishedIdentity)
					)
						return false;
					await tx
						.update(activeRuns)
						.set({
							payload: sql`payload - 'downloadOutputs' - 'videoCount' - 'videoSet' - 'nextOutput'`,
						})
						.where(eq(activeRuns.id, job.id));
				}
			}
		}
		const [locked] = await tx
			.update(mediaPublications)
			.set({ committed: true })
			.where(
				and(
					staging(row.id),
					owner
						? undefined
						: sql`(intent->>'expires')::numeric <= extract(epoch from clock_timestamp())`,
				),
			)
			.returning({ id: mediaPublications.id });
		return !!locked;
	});
	if (!claimed) return;
	const identity = await directoryIdentity(dir);
	if (identity === row.identity)
		await fs.rm(dir, { recursive: true, force: true });
	await forgetStage(row.id);
}
