import { refreshRegionCheckpoints } from "../services/region-review";
import { resolveRemoteAiUrl } from "@solid-imager/core/config";
import { createClient } from "@solid-imager/client";
import { appContract } from "@solid-imager/core/contract";
import { detectAndCropResponseSchema } from "@solid-imager/core/tagging";
import type { JobOutput } from "@solid-imager/core/jobs";
import {
	activeRuns,
	createFixedMediaBatch,
	lockRegionSource,
} from "@solid-imager/db";
import { medias, mediaSources, regionReviews } from "@solid-imager/db/schema";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { tmpdir } from "node:os";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { inferenceLifecycle } from "../ai/inference-lifecycle";
import { nativeInferenceProcess } from "../ai/native-inference-process";
import { createNativeInferenceOptions } from "../ai/inference-options";
import { regionSource, savePersonBoxes } from "../services/region-source";
import { services } from "../service-registry";
import { db } from "../db";
import { getExecutor } from "../db/executor";
// Native detectors and older peers may ignore EXIF. Give them the same
// upright pixels as the editor, retaining the original bytes when possible.
export async function withDetectionImage<T>(
	input:
		| Buffer
		| Pick<
				Awaited<ReturnType<typeof regionSource>>,
				"fullPath" | "orientation"
		  >,
	detect: (imagePath: string) => Promise<T>,
) {
	const { orientation, format } = Buffer.isBuffer(input)
		? await sharp(input).metadata()
		: { orientation: input.orientation, format: "png" };
	const image = Buffer.isBuffer(input) ? input : input.fullPath;
	const orient = orientation !== undefined && orientation > 1;
	if (!orient && typeof image === "string") return detect(image);
	const directory = await mkdtemp(path.join(tmpdir(), "crop-"));
	try {
		// ISNetIS selects its decoder by extension. Use the detected format, never the upload name.
		const imagePath = path.join(
			directory,
			orient ? "oriented.png" : `upload.${format}`,
		);
		if (orient) await sharp(image).autoOrient().png().toFile(imagePath);
		else await Bun.write(imagePath, image);
		return await detect(imagePath);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
}

async function callRemoteCrop(
	remoteUrl: string,
	fileBuffer: Buffer,
	fileName: string,
	transparent: boolean,
	timeoutMs: number,
): Promise<unknown> {
	const file = new File([new Uint8Array(fileBuffer)], fileName);
	const remoteOrpc = createClient(appContract, { url: remoteUrl, timeoutMs });
	// Older peers reject multipart boolean fields. Their default is already opaque.
	return remoteOrpc.ai.detectAndCropCharacters(
		transparent ? { file, transparent } : { file },
	);
}

export function detectPeople(
	imagePath: string,
	inferenceOptions: ReturnType<typeof createNativeInferenceOptions>,
) {
	return inferenceLifecycle.run("detection", async () =>
		nativeInferenceProcess.call(
			"detectPerson",
			imagePath,
			undefined,
			undefined,
			undefined,
			undefined,
			inferenceOptions,
		),
	);
}
export async function remotePeople(
	remoteUrl: string,
	imagePath: string,
	transparent: boolean,
	timeoutMs: number,
) {
	return detectAndCropResponseSchema.assert(
		await callRemoteCrop(
			remoteUrl,
			Buffer.from(await Bun.file(imagePath).bytes()),
			path.basename(imagePath),
			transparent,
			timeoutMs,
		),
	);
}

async function activeDetection(executor: Pick<typeof db, "select">) {
	const [existing] = await executor
		.select({
			id: activeRuns.id,
			total: sql<number>`(${activeRuns.payload}->>'total')::int`,
		})
		.from(activeRuns)
		.where(
			and(
				eq(activeRuns.type, "region_detection_parent"),
				inArray(activeRuns.status, ["pending", "in_progress"]),
			),
		)
		.limit(1);
	return existing;
}

export async function queueRegionDetection() {
	const running = await activeDetection(db);
	if (running) return running;
	await refreshRegionCheckpoints("detect");
	return db.transaction(async (tx) => {
		// Multiple tabs must share the same active batch.
		await tx.execute(
			sql`select pg_advisory_xact_lock(hashtextextended('region_detection_parent',0))`,
		);
		const existing = await activeDetection(tx);
		if (existing) return existing;
		const targets = tx
			.select({
				id: medias.id,
				source: medias.mediaSourceId,
				label: medias.fileName,
			})
			.from(medias)
			.innerJoin(mediaSources, eq(mediaSources.id, medias.mediaSourceId))
			.leftJoin(
				regionReviews,
				and(
					eq(regionReviews.mediaId, medias.id),
					eq(regionReviews.sourceModifiedAt, medias.modifiedAt),
				),
			)
			.where(
				and(
					eq(mediaSources.type, "local"),
					eq(medias.mediaType, "image"),
					isNull(regionReviews.mediaId),
				),
			);
		return createFixedMediaBatch(tx, { kind: "regions" }, targets);
	});
}
export async function prepareRegionDetection(
	mediaId: string,
	sourceId: string,
	output: JobOutput,
) {
	const source = await regionSource(mediaId);
	if (source.mediaSourceId !== sourceId) throw new Error("Source changed");
	const { ai } = services.getConfigService().getConfig();
	const remoteUrl = resolveRemoteAiUrl(ai.baseUrl);
	const boxes = await withDetectionImage(source, async (imagePath) =>
		remoteUrl
			? (await remotePeople(remoteUrl, imagePath, false, ai.timeoutMs))
					.detections
			: detectPeople(imagePath, createNativeInferenceOptions(ai)),
	);
	output.write = async (transaction) => {
		const tx = getExecutor(transaction);
		await lockRegionSource(tx, source);
		// A manual detection or an earlier retry may already have been reviewed.
		const [done] = await tx
			.select({ revision: regionReviews.sourceRevision })
			.from(regionReviews)
			.where(eq(regionReviews.mediaId, mediaId));
		if (done?.revision === source.revision) return;
		await savePersonBoxes(source, boxes, Boolean(remoteUrl), tx);
	};
}
