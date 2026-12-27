import {
	jobIdRequestSchema,
	jobListRequestSchema,
	batchTargetsInputSchema,
	retryJobRequestSchema,
} from "@solid-imager/core/jobs";
import {
	processingListSchema,
	processingTargetSchema,
} from "@solid-imager/core/processing";
import {
	batchCcipExtractionRequestSchema,
	batchTaggingRequestSchema,
	ccipExtractionRequestSchema,
	similarMediaRequestSchema,
} from "@solid-imager/core/tagging";
import { generateThumbnailsRequestSchema } from "@solid-imager/core/thumbnails";
import { isRecord } from "@solid-imager/core/utils";
import {
	mediaSearchRequestSchema,
	relatedMediaRequestSchema,
} from "@solid-imager/core/media";
import {
	captureSearchSnapshotRequestSchema,
	semanticSearchRequestSchema,
} from "@solid-imager/core/search";
import { uuidSchema } from "@solid-imager/core/primitives";
import { ORPCError, RPCJsonSerializer } from "@orpc/client";
import type { RequestApi } from "./ipc";
import { ipcOperations, type DesktopClient } from "./ipc-operations";

const serializer = new RPCJsonSerializer();

// The local client is privileged. Never walk it using renderer-supplied keys.
type WithModel = ReturnType<
	typeof import("./models").createModels
>["withModel"];
async function dispatch(
	client: DesktopClient,
	request: unknown,
	withModel: WithModel,
) {
	if (!isRecord(request) || !Array.isArray(request.path))
		throw new ORPCError("BAD_REQUEST");
	const { input } = request;
	const path: unknown[] = request.path;
	if (
		(path.length !== 1 && path.length !== 2) ||
		!path.every((part) => typeof part === "string" && !part.includes("."))
	)
		throw new ORPCError("FORBIDDEN");
	const operation = path.join(".");
	if (!ipcOperations.has(operation)) throw new ORPCError("FORBIDDEN");
	if (operation === "health" && input === undefined) return client.health();
	if (input === undefined) {
		switch (operation) {
			case "jobs.types":
				return client.jobs.types();
			case "jobs.badge":
				return client.jobs.badge();
			case "authors.list":
				return client.authors.list();
			case "tags.list":
				return client.tags.list();
			case "presets.list":
				return client.presets.list();
			case "sources.list":
				return client.sources.list();
			case "ips.list":
				return client.ips.list();
			case "characters.list":
				return client.characters.list();
			case "projects.list":
				return client.projects.list();
		}
	}
	if (
		operation === "jobs.activeBatches" &&
		isRecord(input) &&
		Object.keys(input).length === 0
	)
		return client.jobs.activeBatches({});
	const args = isRecord(input) ? input : {};
	const { mediaId, sourceId, mediaSourceId, viewId, id } = args;
	switch (operation) {
		case "jobs.processingSummary":
			if (isRecord(input) && Object.keys(input).length === 0)
				return client.jobs.processingSummary({});
			break;
		case "jobs.list":
			if (jobListRequestSchema.allows(input))
				return client.jobs.list(jobListRequestSchema.assert(input));
			break;
		case "jobs.targets":
			if (batchTargetsInputSchema.allows(input))
				return client.jobs.targets(batchTargetsInputSchema.assert(input));
			break;
		case "jobs.processing":
			if (processingListSchema.allows(input))
				return client.jobs.processing(processingListSchema.assert(input));
			break;
		case "jobs.retryProcessing":
			if (processingTargetSchema.allows(input)) {
				const retry = () => client.jobs.retryProcessing(input);
				if (input.kind === "tagging") return withModel("pixai", retry);
				if (input.kind === "ccip") return withModel("ccip", retry);
				if (input.kind === "gemma2") return withModel("gemma", retry);
				return retry();
			}
			break;
		case "jobs.get":
		case "jobs.cancel":
		case "jobs.delete":
			if (jobIdRequestSchema.allows(input) && Object.keys(input).length === 1) {
				if (operation === "jobs.get") return client.jobs.get({ id: input.id });
				if (operation === "jobs.cancel")
					return client.jobs.cancel({ id: input.id });
				return client.jobs.delete({ id: input.id });
			}
			break;
		case "jobs.retry":
			if (
				retryJobRequestSchema.allows(input) &&
				Object.keys(input).every(
					(key) => key === "id" || key === "replacementUploadId",
				)
			) {
				const job = await client.jobs.get({ id: input.id });
				const retry = () =>
					client.jobs.retry({
						id: input.id,
						replacementUploadId: input.replacementUploadId,
					});
				if (job.type === "bulk_tagging_parent" || job.type === "auto_tagging")
					return withModel("pixai", retry);
				if (
					job.type === "batch_ccip_parent" ||
					job.type === "extract_ccip_vector"
				)
					return withModel("ccip", retry);
				if (
					job.type === "batch_embedding_parent" ||
					job.type === "extract_embedding_vector"
				)
					return withModel("gemma", retry);
				return retry();
			}
			break;
		case "thumbnails.generate":
			if (generateThumbnailsRequestSchema.allows(input))
				return client.thumbnails.generate(
					generateThumbnailsRequestSchema.assert(input),
				);
			break;
		case "ai.scanBatchTaggingTargets":
		case "ai.startBatchTagging":
			if (
				batchTaggingRequestSchema.allows(input) &&
				Object.keys(input).every((key) =>
					["mediaSourceId", "force", "batchSize"].includes(key),
				) &&
				(input.mediaSourceId === undefined ||
					uuidSchema.allows(input.mediaSourceId)) &&
				(input.batchSize === undefined ||
					(Number.isSafeInteger(input.batchSize) && input.batchSize > 0))
			) {
				const data = {
					mediaSourceId: input.mediaSourceId,
					force: input.force,
					batchSize: input.batchSize,
				};

				return operation === "ai.startBatchTagging"
					? withModel("pixai", () => client.ai.startBatchTagging(data))
					: client.ai.scanBatchTaggingTargets(data);
			}
			break;
		case "ai.scanBatchCcipTargets":
		case "ai.startBatchCcipExtraction":
		case "ai.scanBatchEmbeddingTargets":
		case "ai.startBatchEmbeddingExtraction":
			if (
				batchCcipExtractionRequestSchema.allows(input) &&
				Object.keys(input).every(
					(key) => key === "force" || key === "mediaSourceId",
				)
			) {
				const data = batchCcipExtractionRequestSchema.assert(input);
				if (operation === "ai.scanBatchCcipTargets")
					return client.ai.scanBatchCcipTargets(data);

				if (operation === "ai.startBatchCcipExtraction")
					return withModel("ccip", () =>
						client.ai.startBatchCcipExtraction(data),
					);
				if (operation === "ai.scanBatchEmbeddingTargets")
					return client.ai.scanBatchEmbeddingTargets(data);
				return withModel("gemma", () =>
					client.ai.startBatchEmbeddingExtraction(data),
				);
			}
			break;
		case "sources.update": {
			const data = args.data;
			if (
				uuidSchema.allows(id) &&
				isRecord(data) &&
				Object.keys(data).every(
					(key) => key === "name" || key === "description",
				) &&
				typeof data.name === "string" &&
				data.name.trim() &&
				(typeof data.description === "string" || data.description === null)
			)
				return client.sources.update({
					id,
					data: {
						name: data.name.trim(),
						description: data.description?.trim() || null,
					},
				});
			break;
		}
		case "sources.delete":
			if (uuidSchema.allows(id) && Object.keys(args).length === 1)
				return client.sources.delete({ id });
			break;
		case "sources.sync":
			if (Array.isArray(args.ids)) {
				const ids: unknown[] = args.ids;
				if (ids.length && ids.every((id) => uuidSchema.allows(id)))
					return client.sources.sync({ ids: [...new Set(ids)] });
			}
			break;
		case "media.searchSimilar": {
			if (
				!isRecord(input) ||
				!Object.keys(input).every((key) =>
					[
						"anchorMediaId",
						"anchorRegionId",
						"model",
						"scope",
						"mediaSourceId",
						"topK",
						"limit",
						"offset",
					].includes(key),
				)
			)
				break;
			const data = similarMediaRequestSchema(input);
			if (!("model" in data)) break;
			const search = () => client.media.searchSimilar(data);
			// A missing or stale whole-image Gemma anchor can trigger image inference.
			return data.model === "embeddinggemma2" && !data.anchorRegionId
				? withModel("gemma", search)
				: search();
		}
		case "media.searchSemantic": {
			if (
				!isRecord(input) ||
				!Object.keys(input).every((key) =>
					["text", "mediaSourceId", "topK", "limit", "offset"].includes(key),
				)
			)
				break;
			const data = semanticSearchRequestSchema(input);
			if (!("text" in data)) break;
			return withModel("gemma", () => client.media.searchSemantic(data));
		}
		case "media.search":
			if (
				(sourceId === null ||
					sourceId === undefined ||
					uuidSchema.allows(sourceId)) &&
				mediaSearchRequestSchema.allows(args.params)
			)
				return client.media.search({ sourceId, params: args.params });
			break;
		case "media.getDetails":
			if (uuidSchema.allows(sourceId) && uuidSchema.allows(mediaId))
				return client.media.getDetails({ sourceId, mediaId });
			break;
		case "media.recordView":
			if (
				uuidSchema.allows(sourceId) &&
				uuidSchema.allows(mediaId) &&
				uuidSchema.allows(viewId)
			)
				return client.media.recordView({ sourceId, mediaId, viewId });
			break;
		case "media.getRelated":
			if (relatedMediaRequestSchema.allows(input))
				return client.media.getRelated(input);
			break;
		case "ai.startCcipExtraction":
		case "ai.startEmbeddingExtraction": {
			if (
				!isRecord(input) ||
				!Object.keys(input).every((key) =>
					["mediaSourceId", "mediaId", "force"].includes(key),
				)
			)
				break;
			const data = ccipExtractionRequestSchema(input);
			if (!("mediaId" in data)) break;
			return operation === "ai.startCcipExtraction"
				? withModel("ccip", () => client.ai.startCcipExtraction(data))
				: withModel("gemma", () => client.ai.startEmbeddingExtraction(data));
		}
		case "ai.ccipVectorStatus":
			if (uuidSchema.allows(mediaSourceId) && uuidSchema.allows(mediaId))
				return client.ai.ccipVectorStatus({ mediaSourceId, mediaId });
			break;
		case "ai.listRegions":
			if (uuidSchema.allows(mediaId)) return client.ai.listRegions({ mediaId });
			break;
		case "searchSnapshots.capture":
			if (captureSearchSnapshotRequestSchema.allows(input))
				return client.searchSnapshots.capture(input);
			break;
		case "searchSnapshots.get":
			if (uuidSchema.allows(id)) return client.searchSnapshots.get({ id });
			break;
		case "projects.listForMedia":
			if (uuidSchema.allows(mediaId))
				return client.projects.listForMedia({ mediaId });
			break;
		case "projects.get":
			if (uuidSchema.allows(id)) return client.projects.get({ id });
			break;
		case "projects.create":
			if (typeof args.name === "string") {
				if (args.description === undefined)
					return client.projects.create({ name: args.name });
				if (typeof args.description === "string")
					return client.projects.create({
						name: args.name,
						description: args.description,
					});
			}
			break;
		default:
			throw new ORPCError("FORBIDDEN");
	}
	throw new ORPCError("BAD_REQUEST");
}

export function createApiHandler(client: DesktopClient, withModel: WithModel) {
	return async (request: unknown): ReturnType<RequestApi> => {
		try {
			return {
				ok: true,
				value: serializer.serializeJson(
					await dispatch(client, request, withModel),
				),
			};
		} catch (error) {
			if (error instanceof ORPCError) {
				const code: unknown = error.code;
				if (
					code === "BAD_REQUEST" ||
					code === "FORBIDDEN" ||
					code === "CONFLICT" ||
					code === "NOT_FOUND"
				)
					return { ok: false, code };
			}
			return { ok: false, code: "INTERNAL_SERVER_ERROR" };
		}
	};
}
