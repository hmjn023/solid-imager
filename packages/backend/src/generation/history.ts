import { bindJsonb } from "@solid-imager/db";
import type { Transaction } from "@solid-imager/core/ports";
import { createHash } from "node:crypto";
import { eq, and } from "drizzle-orm";
import {
	generationArtifacts,
	generationRuns,
	medias,
} from "@solid-imager/db/schema";
import {
	generationHistory,
	generationOutput,
	generationSnapshot,
} from "@solid-imager/core/generation-presets";
import { MediaRepository } from "../db/repositories";
import { getExecutor } from "../db/executor";
import { MediaService } from "../services/media-service";
import { readOriginalMediaFile } from "../services/media-files";
import { isDeepStrictEqual } from "node:util";
import type {
	GenerationRecord,
	GenerationHistory,
} from "@solid-imager/core/generation-presets";
import sharp from "sharp";
import { GenerationError } from "./errors";

export async function history(mediaId: string) {
	const [record] = await getExecutor()
		.select({
			run: generationRuns,
			artifact: generationArtifacts,
			sourceId: medias.mediaSourceId,
		})
		.from(generationArtifacts)
		.innerJoin(generationRuns, eq(generationRuns.id, generationArtifacts.runId))
		.innerJoin(medias, eq(medias.id, generationArtifacts.mediaId))
		.where(eq(generationArtifacts.mediaId, mediaId));
	if (!record) return null;
	return generationHistory.assert({
		id: record.run.id,
		sourceId: record.sourceId,
		mediaId,
		promptId: record.run.promptId,
		snapshot: generationSnapshot.assert(record.run.snapshot),
		output: generationOutput.assert(record.artifact.output),
	});
}

async function previous(runId: string, artifactId: string) {
	const [found] = await getExecutor()
		.select({ mediaId: generationArtifacts.mediaId })
		.from(generationArtifacts)
		.where(
			and(
				eq(generationArtifacts.runId, runId),
				eq(generationArtifacts.artifactId, artifactId),
			),
		);
	return found ? history(found.mediaId) : null;
}

// A run may have several outputs. Never replace a snapshot shared by other images.
async function ensureRun(
	{ id, promptId, snapshot }: GenerationRecord,
	tx?: Transaction,
) {
	const db = getExecutor(tx);
	await db
		.insert(generationRuns)
		.values({ id, promptId, planId: "external", snapshot: bindJsonb(snapshot) })
		.onConflictDoNothing();
	const [run] = await db
		.select()
		.from(generationRuns)
		.where(eq(generationRuns.id, id));
	if (
		run.promptId !== promptId ||
		!isDeepStrictEqual(generationSnapshot.assert(run.snapshot), snapshot)
	)
		throw new GenerationError("Run ID already has different settings");
}

function sameOutput(saved: GenerationHistory | null, record: GenerationRecord) {
	if (
		!saved ||
		saved.id !== record.id ||
		!isDeepStrictEqual(saved.output, record.output)
	)
		throw new GenerationError("Generation record conflict");
	return saved;
}

export async function register(mediaId: string, record: GenerationRecord) {
	await getExecutor().transaction(async (tx) => {
		const [media] = await tx
			.select({ type: medias.mediaType })
			.from(medias)
			.where(eq(medias.id, mediaId))
			.for("update");
		if (media?.type !== "image") throw new GenerationError("Image not found");
		await ensureRun(record, tx);
		await tx
			.insert(generationArtifacts)
			.values({
				runId: record.id,
				artifactId: record.output.artifactId,
				mediaId,
				output: bindJsonb(record.output),
			})
			.onConflictDoNothing();
		const [link] = await tx
			.select()
			.from(generationArtifacts)
			.where(eq(generationArtifacts.mediaId, mediaId));
		if (
			!link ||
			link.runId !== record.id ||
			!isDeepStrictEqual(generationOutput.assert(link.output), record.output)
		)
			throw new GenerationError("Generation record conflict");
	});
	return sameOutput(await history(mediaId), record);
}

export async function importOutput(
	record: GenerationRecord,
	sourceId: string,
	blob: File,
) {
	const { id, output } = record;
	const { artifactId } = output;
	const ext = new Map([
		["image/png", "png"],
		["image/jpeg", "jpg"],
		["image/webp", "webp"],
	]).get(blob.type.split(";")[0]);
	if (!ext) throw new GenerationError("Unsupported artifact format");
	const info = await sharp(await blob.arrayBuffer())
		.metadata()
		.catch(() => null);
	if (!info || info.format !== (ext === "jpg" ? "jpeg" : ext))
		throw new GenerationError("Invalid image");
	await ensureRun(record);
	const existing = await previous(id, artifactId);
	if (existing) return sameOutput(existing, record);
	const digest = createHash("sha256")
		.update(id)
		.update(artifactId)
		.digest("hex");
	const name = "generated-" + digest + "." + ext;
	// Claim the artifact in the media registration transaction, before publishing
	// the staged file. A competing upload rolls back its media and job rows.
	const conflict = new GenerationError("Artifact link conflict");
	const link = async (mediaId: string, tx?: Transaction) => {
		const [claimed] = await getExecutor(tx)
			.insert(generationArtifacts)
			.values({ runId: id, artifactId, mediaId, output: bindJsonb(output) })
			.onConflictDoNothing()
			.returning({ mediaId: generationArtifacts.mediaId });
		if (!claimed) throw conflict;
	};
	try {
		const uploaded = await MediaService.uploadMedia(
			sourceId,
			blob,
			{ filename: name, autoIncrement: false, overwrite: false },
			undefined,
			undefined,
			{ generation: { runId: id, output }, link },
		);
		if (!uploaded.success) {
			const media = await MediaRepository.findByPath(
				sourceId,
				uploaded.filePath,
			);
			if (!media) throw new GenerationError("Media registration pending");
			// A retry can arrive after the file was registered but before the link was written.
			const original = await readOriginalMediaFile(sourceId, media.id);
			if (original.error)
				throw new GenerationError("Media is no longer available");
			try {
				const bytes = await new Response(original.file.stream()).arrayBuffer();
				if (!Buffer.from(bytes).equals(Buffer.from(await blob.arrayBuffer())))
					throw new GenerationError("Output file conflict");
			} finally {
				await original.close().catch(() => undefined);
			}
			await link(media.id);
		}
	} catch (error) {
		if (error !== conflict) throw error;
	}
	const saved = await previous(id, artifactId);
	if (!saved) throw conflict;
	return sameOutput(saved, record);
}
