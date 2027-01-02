import { renderPsd } from "../../processing/psd";
import { webReadableToNodeStream } from "../../utils/stream-utils";
import { reserveImportFiles } from "../../services/import-submission";
import {
	isUploadBatchCancelled,
	submitBatchUpload,
} from "../../services/import-submission-retry";
import { implement, ORPCError } from "@orpc/server";
import { mcp } from "@orpc/mcp";
import { mediaContract } from "@solid-imager/core/contract";
import type { ResponseHeadersHandlerPluginContext } from "@orpc/server/plugins";
import type { MediaPreferencesPatch } from "@solid-imager/core/media";
import {
	ResourceConflictError,
	ResourceNotFoundError,
} from "@solid-imager/core/errors";
import { asyncPool } from "@solid-imager/core/utils";
import { services } from "../../service-registry";
import { notifySource } from "../../events/state-notifications";
import { logger } from "../../logger";
import {
	createMediaFileResponse,
	createPsdPreviewResponse,
	mediaFileSandbox,
} from "../../http/media-file-response";
import { BulkOperationService } from "../../services/bulk-operation-service";
import { ccipVectorService } from "../../services/ccip-vector-service";
import {
	libraryStatisticsCache,
	readMediaSearch,
} from "../../services/library-read-cache";
import { MediaService } from "../../services/media-service";
import { getEmbeddingSearchService } from "../../services/embedding-search-service";
import { getRelatedMediaService } from "../../services/related-media-service";
import { readCurrentRegionAnchorVector } from "../../services/similar-regions";
import {
	mediaAccelerationPath,
	readMediaThumbnail,
	readOriginalMediaFile,
} from "../../services/media-files";

/**
 * Media Router Implementation
 */
const readOnlyIdempotent = mcp.tool({
	annotations: { readOnlyHint: true, idempotentHint: true },
});
const os = implement({
	...mediaContract,
	bulkTag: mediaContract.bulkTag.meta(
		mcp.tool({ annotations: { readOnlyHint: false } }),
	),
	aggregate: mediaContract.aggregate.meta(readOnlyIdempotent),
	batchGetDetails: mediaContract.batchGetDetails.meta(readOnlyIdempotent),
	searchSemantic: mediaContract.searchSemantic.meta(readOnlyIdempotent),
	searchSimilar: mediaContract.searchSimilar.meta(readOnlyIdempotent),
}).$context<ResponseHeadersHandlerPluginContext & { headers?: Headers }>();

function requestHeaders(input?: Record<string, string | undefined>) {
	const headers = new Headers();
	for (const [name, value] of Object.entries(input ?? {})) {
		if (value !== undefined) headers.set(name, value);
	}
	return headers;
}

/** Conditional requests must reach the code that owns the validators. */
function hasConditionalHeaders(headers: Headers): boolean {
	return [...headers.keys()].some((name) => name.startsWith("if-"));
}

async function mediaFileResponse(
	location: { sourceId: string; mediaId: string },
	request: Pick<Request, "method" | "headers">,
	context: ResponseHeadersHandlerPluginContext & { headers?: Headers },
	preview?: "png",
) {
	const media = await readOriginalMediaFile(
		location.sourceId,
		location.mediaId,
	);
	if (media.error) {
		throw new ORPCError(media.error, { message: media.message });
	}
	const headers = context.headers ?? request.headers;
	const canAccelerate =
		request.method === "GET" &&
		context.headers?.get("X-Solid-Imager-Accel") === "1" &&
		!!context.resHeaders &&
		!headers.has("Range") &&
		!hasConditionalHeaders(headers);
	try {
		if (
			preview === "png" &&
			media.contentType === "image/vnd.adobe.photoshop"
		) {
			return await createPsdPreviewResponse(request, media, async () => {
				const png = await renderPsd(media.file.size, () =>
					webReadableToNodeStream(media.file.stream()),
				);
				return new Blob([new Uint8Array(png)]);
			});
		}
		const accelerationPath = await mediaAccelerationPath(
			media.filePath,
			canAccelerate,
		);
		if (accelerationPath) {
			await media.close();
			context.resHeaders?.set("X-Accel-Redirect", accelerationPath);
			// nginx runs with `etag off`: this is the only validator a later
			// conditional or range request (served by Bun) can match.
			context.resHeaders?.set("ETag", media.revision.etag);
			return new Response(new Blob(), {
				headers: {
					"Cache-Control": "private, no-cache",
					"Content-Type": media.contentType,
					"Content-Security-Policy": mediaFileSandbox(media.contentType),
					"X-Content-Type-Options": "nosniff",
				},
			});
		}

		const response = createMediaFileResponse(
			request,
			media.file,
			media.contentType,
			media.revision,
		);
		if (!response.body) await media.close();
		if (
			response.status === 206 &&
			Number(response.headers.get("Content-Length")) <= 64 * 1024
		) {
			// Bun retains Content-Length for fixed-size bodies. Bound buffering to small ranges.
			return new Response(await response.arrayBuffer(), {
				status: response.status,
				headers: response.headers,
			});
		}
		return response;
	} catch (error) {
		await media.close();
		throw error;
	}
}

async function updateActivity(
	sourceId: string,
	mediaId: string,
	change: MediaPreferencesPatch | { viewId: string },
) {
	try {
		return await services
			.getMediaRepository()
			.updateActivity(sourceId, mediaId, change);
	} catch (error) {
		if (error instanceof ResourceNotFoundError)
			throw new ORPCError("NOT_FOUND", { message: error.message });
		if (error instanceof ResourceConflictError)
			throw new ORPCError("CONFLICT", { message: error.message });
		throw error;
	}
}

import { getEntityCovers } from "./entity-covers";
export const mediaRouter = os.router({
	entityCovers: os.entityCovers.handler(({ input }) => getEntityCovers(input)),
	getRelated: os.getRelated.handler(async ({ input }) => {
		try {
			return await getRelatedMediaService().getRelated(input);
		} catch (error) {
			if (error instanceof ResourceNotFoundError) {
				throw new ORPCError("NOT_FOUND", { message: error.message });
			}
			throw error;
		}
	}),
	statistics: os.statistics.handler(({ input }) =>
		libraryStatisticsCache.read(JSON.stringify(input), () =>
			services.getMediaRepository().getStatistics(input),
		),
	),
	updatePreferences: os.updatePreferences.handler(({ input }) =>
		updateActivity(input.sourceId, input.mediaId, input.data),
	),
	recordView: os.recordView.handler(({ input }) =>
		updateActivity(input.sourceId, input.mediaId, { viewId: input.viewId }),
	),
	searchSemantic: os.searchSemantic.handler(({ input }) =>
		getEmbeddingSearchService().searchText(input),
	),
	/**
	 * Search media in a source
	 */
	search: os.search.handler(({ input }) =>
		readMediaSearch(input.sourceId, input.params, () =>
			MediaService.searchValidatedMedia(input.sourceId, input.params),
		),
	),

	aggregate: os.aggregate.handler(({ input }) =>
		services.getMediaRepository().aggregateMedia(input),
	),

	batchGetDetails: os.batchGetDetails.handler(({ input }) =>
		services.getMediaRepository().getBatchDetails(input),
	),

	searchSimilar: os.searchSimilar.handler(async ({ input }) => {
		const startedAt = Date.now();
		logger.info(
			{
				anchorMediaId: input.anchorMediaId,
				anchorRegionId: input.anchorRegionId,
				mediaSourceId: input.mediaSourceId,
				topK: input.topK,
			},
			"Vector similarity search started",
		);
		try {
			const service =
				input.model === "embeddinggemma2"
					? getEmbeddingSearchService()
					: ccipVectorService;
			let result;
			if (input.anchorRegionId) {
				const anchor = await readCurrentRegionAnchorVector(
					input.anchorRegionId,
					input.model,
					input.anchorMediaId,
				);
				result = await service.searchSimilarByVector(
					anchor.vector,
					anchor.anchorMediaId,
					input.topK,
					input.mediaSourceId,
					input.limit,
					input.offset,
					input.scope,
				);
			} else {
				if (!input.anchorMediaId) {
					throw new ORPCError("BAD_REQUEST", {
						message: "Either anchorMediaId or anchorRegionId is required",
					});
				}
				result =
					input.scope !== undefined
						? await service.searchSimilar(
								input.anchorMediaId,
								input.topK,
								input.mediaSourceId,
								input.limit,
								input.offset,
								input.scope,
							)
						: await service.searchSimilar(
								input.anchorMediaId,
								input.topK,
								input.mediaSourceId,
								input.limit,
								input.offset,
							);
			}
			logger.info(
				{
					anchorMediaId: input.anchorMediaId,
					anchorRegionId: input.anchorRegionId,
					mediaSourceId: input.mediaSourceId,
					topK: input.topK,
					resultCount: result.media.length,
					durationMs: Date.now() - startedAt,
				},
				"Vector similarity search completed",
			);
			return result;
		} catch (error) {
			logger.error(
				{
					err: error,
					anchorMediaId: input.anchorMediaId,
					anchorRegionId: input.anchorRegionId,
					mediaSourceId: input.mediaSourceId,
					topK: input.topK,
					durationMs: Date.now() - startedAt,
				},
				"Vector similarity search failed",
			);
			throw error;
		}
	}),

	/**
	 * Get a specific media file
	 */
	get: os.get.handler(async ({ input }) => {
		const media = await MediaService.getMedia(input.sourceId, input.mediaId);
		if (!media) {
			throw new ResourceNotFoundError("Media", input.mediaId);
		}
		return media;
	}),

	/**
	 * Get media details (with tags, category, IP, characters, etc.)
	 */
	getDetails: os.getDetails.handler(
		async ({ input }) =>
			await MediaService.getMediaDetails(input.sourceId, input.mediaId),
	),

	/**
	 * Find duplicate media by filename pattern and source URL matching
	 */
	findDuplicates: os.findDuplicates.handler(
		async ({ input }) => await MediaService.findDuplicates(input ?? {}),
	),

	getContent: os.getContent.handler(async ({ input, context, errors }) => {
		const response = await mediaFileResponse(
			input.params,
			{
				method: "GET",
				headers: requestHeaders(input.headers),
			},
			context,
			input.query?.preview,
		);
		const { status, body } = response;
		const headers = Object.fromEntries(response.headers);
		if (status === 304) return { status, headers };
		if (status === 416) {
			for (const name of ["content-range", "accept-ranges"]) {
				const value = response.headers.get(name);
				if (value !== null) context.resHeaders?.set(name, value);
			}
			throw errors.RANGE_NOT_SATISFIABLE();
		}
		if ((status !== 200 && status !== 206) || !body) {
			throw new TypeError("Expected a binary media response");
		}
		return { status, headers, body };
	}),

	headContent: os.headContent.handler(async ({ input, context }) => {
		const response = await mediaFileResponse(
			input,
			{
				method: "HEAD",
				headers: context.headers ?? new Headers(),
			},
			context,
			input.preview,
		);
		const headers = Object.fromEntries(response.headers);
		if (response.status === 304) return { status: 304, headers };
		return {
			status: 200,
			headers,
			// Preserve representation headers through the fetch adapter.
			body: new ReadableStream<Uint8Array>({
				start(controller) {
					controller.close();
				},
			}),
		};
	}),

	getThumbnail: os.getThumbnail.handler(async ({ input, context }) => {
		const response = await readMediaThumbnail(
			input.sourceId,
			input.mediaId,
			input.size,
			input.t,
			context.headers?.get("X-Solid-Imager-Accel") === "1" &&
				!!context.resHeaders &&
				!!context.headers &&
				!hasConditionalHeaders(context.headers),
			context.headers?.get("if-none-match") ?? undefined,
		);
		if (response.error)
			throw new ORPCError(response.error, { message: response.message });
		if ("accelerationPath" in response && response.accelerationPath) {
			context.resHeaders?.set("X-Accel-Redirect", response.accelerationPath);
		}
		return response;
	}),

	/**
	 * Get tags for a media file
	 */
	getTags: os.getTags.handler(
		async ({ input }) =>
			await MediaService.getMediaTags(input.sourceId, input.mediaId),
	),

	/**
	 * Update media metadata
	 */
	update: os.update.handler(async ({ input }) => {
		const media = await MediaService.updateMedia(
			input.sourceId,
			input.mediaId,
			input.data,
		);
		notifySource(input.sourceId, "media-changed", {
			mediaSourceId: input.sourceId,
			mediaId: media.id,
			filePath: media.filePath,
		});
		return media;
	}),

	/**
	 * Sync (reprocess) multiple media items
	 */
	sync: os.sync.handler(async ({ input }) => {
		const results: { id: string; success: boolean; error?: string }[] = [];

		async function processMedia(mediaId: string) {
			await MediaService.reprocessMetadata(input.sourceId, mediaId);
		}

		const poolResults = await asyncPool(input.mediaIds, 5, processMedia);

		for (const [index, pr] of poolResults.entries()) {
			const mediaId = input.mediaIds[index];
			if (pr.status === "fulfilled") {
				results.push({ id: mediaId, success: true });
			} else {
				results.push({
					id: mediaId,
					success: false,
					error: String(pr.reason),
				});
			}
		}

		return { results };
	}),

	/**
	 * Delete a media file
	 */
	delete: os.delete.handler(async ({ input }) => {
		await MediaService.deleteMedia(input.sourceId, input.mediaId);
		return { success: true };
	}),

	/**
	 * Copy a media item to another source
	 */
	copy: os.copy.handler(
		async ({ input }) =>
			await MediaService.copyMedia(input.mediaId, input.targetSourceId),
	),

	/**
	 * Move a media item to another source
	 */
	move: os.move.handler(({ input }) =>
		MediaService.moveMedia(input.mediaId, input.targetSourceId),
	),

	reserveUploads: os.reserveUploads.handler(({ input }) =>
		reserveImportFiles(input.sourceId, input.filenames, "import_upload"),
	),
	upload: os.upload.handler(async ({ input, errors }) => {
		const options = {
			filename: input.filename,
			description: input.description,
			sourceUrl: input.sourceUrl,
			overwrite: input.overwrite === "true",
			autoIncrement: input.autoIncrement === "true",
		};
		if (!input.reservationId)
			return MediaService.uploadMedia(input.sourceId, input.file, options);
		try {
			return await submitBatchUpload(
				input.sourceId,
				input.reservationId,
				input.file,
				options,
			);
		} catch (error) {
			if (await isUploadBatchCancelled(input.sourceId, input.reservationId))
				throw errors.BATCH_CANCELLED();
			throw error;
		}
	}),

	/**
	 * Bulk edit multiple media metadata
	 */
	bulkEdit: os.bulkEdit.handler(async ({ input }) => {
		await BulkOperationService.bulkEditMedia(
			input.mediaSourceId,
			input.mediaIds,
			input.updates,
		);
		return { success: true };
	}),

	/**
	 * Bulk delete multiple media items
	 */
	bulkDelete: os.bulkDelete.handler(async ({ input }) => {
		await BulkOperationService.bulkDeleteMedia(
			input.mediaSourceId,
			input.mediaIds,
		);
		return { success: true };
	}),

	/**
	 * Bulk move multiple media items within the source
	 */
	bulkMove: os.bulkMove.handler(async ({ input }) => {
		return BulkOperationService.bulkMoveMedia(
			input.mediaSourceId,
			input.mediaIds,
			input.destinationPath,
		);
	}),

	/**
	 * Bulk add/remove tags on multiple media items
	 */
	bulkTag: os.bulkTag.handler(async ({ input }) => {
		try {
			await BulkOperationService.bulkTagMedia(
				input.mediaSourceId,
				input.mediaIds,
				input.tagsToAdd,
				input.tagsToRemove,
			);
		} catch (error) {
			if (error instanceof ResourceConflictError)
				throw new ORPCError("CONFLICT", { message: error.message });
			throw error;
		}
		return { success: true };
	}),

	updatePositiveTags: os.updatePositiveTags.handler(async ({ input }) => {
		try {
			await services.getMediaRepository().updatePositiveTags(input);
		} catch (error) {
			if (error instanceof ResourceNotFoundError)
				throw new ORPCError("NOT_FOUND", { message: error.message });
			if (error instanceof ResourceConflictError)
				throw new ORPCError("CONFLICT", { message: error.message });
			throw error;
		}
		return { success: true };
	}),

	/**
	 * Bulk copy multiple media items to another source
	 */
	bulkCopyToSource: os.bulkCopyToSource.handler(async ({ input }) => {
		return BulkOperationService.bulkCopyToSource(
			input.mediaSourceId,
			input.mediaIds,
			input.targetSourceId,
		);
	}),

	/**
	 * Bulk move multiple media items to another source
	 */
	bulkMoveToSource: os.bulkMoveToSource.handler(async ({ input }) => {
		return BulkOperationService.bulkMoveToSource(
			input.mediaSourceId,
			input.mediaIds,
			input.targetSourceId,
		);
	}),
});
