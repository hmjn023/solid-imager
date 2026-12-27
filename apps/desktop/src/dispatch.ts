import type {
	AnySchema,
	ErrorMap,
	InferSchemaInput,
	ProcedureContract,
} from "@orpc/server";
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
	mediaPreferencesPatchSchema,
	updatePositiveMediaTagsSchema,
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

import {
	createPresetRequestSchema,
	updatePresetRequestSchema,
} from "@solid-imager/core/presets";
import { tagDictionarySearchSchema } from "@solid-imager/core/tags";
import { appContract } from "@solid-imager/core/contract";
import { defaultAppConfig, type AppConfig } from "@solid-imager/core/config";
const serializer = new RPCJsonSerializer();

const presetFields = ["name", "value", "sort", "order", "mode"];

function only(input: Record<string, unknown>, ...keys: string[]) {
	return Object.keys(input).every((key) => keys.includes(key));
}

function isPresetId(id: unknown): id is number {
	return typeof id === "number" && Number.isSafeInteger(id) && id > 0;
}

function validIds(ids: unknown): ids is string[] {
	return (
		Array.isArray(ids) &&
		ids.length > 0 &&
		ids.every((id) => uuidSchema.allows(id))
	);
}

function validFolder(value: unknown): value is string {
	return (
		typeof value === "string" &&
		!value.includes("\\") &&
		!value.includes("\0") &&
		!/^[A-Za-z]:/.test(value) &&
		value
			.replace(/\/$/, "")
			.split("/")
			.every((part) => part.trim() && part !== "." && part !== "..")
	);
}

// Validate the original wire input against the same synchronous ArkType contract
// as the local router. Only the router applies defaults and transformations.
function accepts<I extends AnySchema, O extends AnySchema, E extends ErrorMap>(
	contract: ProcedureContract<I, O, E>,
	input: unknown,
): input is InferSchemaInput<I> {
	const schemas = contract["~orpc"].inputSchemas;
	if (!schemas?.length) return input === undefined;
	if (schemas.length !== 1) return false;
	const result: unknown = schemas[0]["~standard"].validate(input);
	return isRecord(result) && "value" in result && !result.issues;
}

function localConfig(config: AppConfig) {
	return {
		...defaultAppConfig,
		jobs: config.jobs,
		downloads: config.downloads,
		media: config.media,
		logging: config.logging,
		tagDictionary: config.tagDictionary,
	};
}
function safeFilename(name: unknown) {
	return typeof name === "string" && validFolder(name) && !name.includes("/");
}
function remoteItem(item: unknown) {
	if (
		!isRecord(item) ||
		"filePath" in item ||
		("fileName" in item && !safeFilename(item.fileName))
	)
		return false;
	const target: unknown =
		item.targetUrl ??
		(Array.isArray(item.sourceUrls) ? item.sourceUrls[0] : undefined);
	if (typeof target !== "string" || !URL.canParse(target)) return false;
	const url = new URL(target);
	return (
		(url.protocol === "https:" || url.protocol === "http:") &&
		!url.username &&
		!url.password &&
		!/^(?:localhost\.?|127\.|0\.|\[::1\])/.test(url.hostname)
	);
}
function validateLocalInput(operation: string, input: unknown) {
	const args = isRecord(input) ? input : {};
	switch (operation) {
		case "config.update":
			return (
				Object.keys(args).length > 0 &&
				only(args, "jobs", "downloads", "media", "logging", "tagDictionary")
			);
		case "media.bulkEdit":
			return (
				isRecord(args.updates) &&
				only(args.updates, "description") &&
				"description" in args.updates
			);
		case "media.reserveUploads":
			return (
				Array.isArray(args.filenames) && args.filenames.every(safeFilename)
			);
		case "directories.create":
			return (
				(args.path === "" || validFolder(args.path)) && safeFilename(args.name)
			);
		case "directories.list":
			return (
				args.path === undefined || args.path === "" || validFolder(args.path)
			);
		case "directories.delete":
			return validFolder(args.path) && !args.force;
		case "directories.rename":
			return validFolder(args.oldPath) && validFolder(args.newPath);
		case "imports.bulkAdd":
		case "downloads.start":
			return Array.isArray(args.items) && args.items.every(remoteItem);
		default:
			return true;
	}
}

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
	if (!validateLocalInput(operation, input)) throw new ORPCError("BAD_REQUEST");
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
		case "media.update":
			if (
				only(args, "sourceId", "mediaId", "data") &&
				uuidSchema.allows(sourceId) &&
				uuidSchema.allows(mediaId) &&
				isRecord(args.data) &&
				only(args.data, "description") &&
				(typeof args.data.description === "string" ||
					args.data.description === null)
			)
				return client.media.update({
					sourceId,
					mediaId,
					data: { description: args.data.description },
				});
			break;
		case "media.updatePreferences":
			if (
				only(args, "sourceId", "mediaId", "data") &&
				uuidSchema.allows(sourceId) &&
				uuidSchema.allows(mediaId) &&
				mediaPreferencesPatchSchema.allows(args.data) &&
				only(args.data, "favorite", "rating")
			)
				return client.media.updatePreferences({
					sourceId,
					mediaId,
					data: args.data,
				});
			break;
		case "media.updatePositiveTags": {
			if (!only(args, "mediaSourceId", "mediaId", "expected", "entries")) break;
			const tags = updatePositiveMediaTagsSchema(input);
			if ("mediaId" in tags) return client.media.updatePositiveTags(tags);
			break;
		}
		case "media.delete":
			if (
				only(args, "sourceId", "mediaId") &&
				uuidSchema.allows(sourceId) &&
				uuidSchema.allows(mediaId)
			)
				return client.media.delete({ sourceId, mediaId });
			break;
		case "media.copy":
		case "media.move": {
			const { targetSourceId } = args;
			if (
				!only(args, "mediaId", "targetSourceId") ||
				!uuidSchema.allows(mediaId) ||
				!uuidSchema.allows(targetSourceId)
			)
				break;
			return operation === "media.copy"
				? client.media.copy({ mediaId, targetSourceId })
				: client.media.move({ mediaId, targetSourceId });
		}
		case "media.sync":
		case "media.bulkDelete":
		case "media.bulkMove":
		case "media.bulkMoveToSource":
		case "media.bulkCopyToSource": {
			const { targetSourceId, destinationPath } = args;
			if (!validIds(args.mediaIds)) break;
			const mediaIds = [...new Set(args.mediaIds)];
			if (operation === "media.sync") {
				if (only(args, "sourceId", "mediaIds") && uuidSchema.allows(sourceId))
					return client.media.sync({ sourceId, mediaIds });
				break;
			}
			if (!uuidSchema.allows(mediaSourceId)) break;
			const group = { mediaSourceId, mediaIds };
			if (operation === "media.bulkDelete") {
				if (only(args, "mediaSourceId", "mediaIds"))
					return client.media.bulkDelete(group);
				break;
			}
			if (operation === "media.bulkMove") {
				if (
					only(args, "mediaSourceId", "mediaIds", "destinationPath") &&
					validFolder(destinationPath)
				)
					return client.media.bulkMove({ ...group, destinationPath });
				break;
			}
			if (
				!only(args, "mediaSourceId", "mediaIds", "targetSourceId") ||
				!uuidSchema.allows(targetSourceId) ||
				targetSourceId === mediaSourceId
			)
				break;
			return operation === "media.bulkMoveToSource"
				? client.media.bulkMoveToSource({ ...group, targetSourceId })
				: client.media.bulkCopyToSource({ ...group, targetSourceId });
		}
		case "tags.dictionarySearch": {
			if (!only(args, "query", "offset", "category")) break;
			const data = tagDictionarySearchSchema(input);
			if ("query" in data) return client.tags.dictionarySearch(data);
			break;
		}
		case "tags.dictionaryDetail":
			if (
				only(args, "name") &&
				typeof args.name === "string" &&
				args.name.trim() &&
				args.name.trim().length <= 200
			)
				return client.tags.dictionaryDetail({ name: args.name.trim() });
			break;
		case "presets.create":
			if (
				only(args, ...presetFields) &&
				createPresetRequestSchema.allows(input) &&
				input.name.trim()
			)
				return client.presets.create(input);
			break;
		case "presets.getByName":
			if (
				only(args, "name") &&
				typeof args.name === "string" &&
				args.name.trim()
			)
				return client.presets.getByName({ name: args.name });
			break;
		case "presets.get":
		case "presets.delete":
			if (only(args, "id") && isPresetId(id))
				return operation === "presets.get"
					? client.presets.get({ id })
					: client.presets.delete({ id });
			break;
		case "presets.update":
			if (
				only(args, "id", "data") &&
				isPresetId(id) &&
				updatePresetRequestSchema.allows(args.data) &&
				only(args.data, ...presetFields) &&
				Object.keys(args.data).length &&
				(args.data.name === undefined || args.data.name.trim())
			)
				return client.presets.update({ id, data: args.data });
			break;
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
		case "ai.changeRegion":
			if (accepts(appContract.ai.changeRegion, input))
				return input.action === "tag"
					? withModel("pixai", () => client.ai.changeRegion(input))
					: client.ai.changeRegion(input);
			break;
		case "ai.detectAndCropCharacters":
			if (accepts(appContract.ai.detectAndCropCharacters, input))
				return client.ai.detectAndCropCharacters(input);
			break;
		case "ai.health":
			if (input === undefined) return client.ai.health();
			break;
		case "ai.materializeRegion":
			if (accepts(appContract.ai.materializeRegion, input))
				return client.ai.materializeRegion(input);
			break;
		case "ai.offload":
			if (accepts(appContract.ai.offload, input))
				return client.ai.offload(input);
			break;
		case "ai.queueRegionTags":
			if (accepts(appContract.ai.queueRegionTags, input)) {
				const extract = input.extraction;
				const submit = () => client.ai.queueRegionTags(input);
				const pixai = () =>
					!extract || extract.pixai ? withModel("pixai", submit) : submit();
				const ccip = () => (extract?.ccip ? withModel("ccip", pixai) : pixai());
				return extract?.gemma2 ? withModel("gemma", ccip) : ccip();
			}
			break;
		case "ai.regionSimilarityStatus":
			if (accepts(appContract.ai.regionSimilarityStatus, input))
				return client.ai.regionSimilarityStatus(input);
			break;
		case "ai.regionTargets":
			if (accepts(appContract.ai.regionTargets, input))
				return client.ai.regionTargets(input);
			break;
		case "ai.renderRegion":
			if (accepts(appContract.ai.renderRegion, input))
				return client.ai.renderRegion(input);
			break;
		case "ai.searchRegions":
			if (accepts(appContract.ai.searchRegions, input))
				return client.ai.searchRegions(input);
			break;
		case "ai.similarRegions":
			if (accepts(appContract.ai.similarRegions, input))
				return withModel(
					input.model === "embeddinggemma2" ? "gemma" : "ccip",
					() => client.ai.similarRegions(input),
				);
			break;
		case "ai.tag":
			if (accepts(appContract.ai.tag, input))
				return withModel("pixai", () => client.ai.tag(input));
			break;
		case "ai.tagOppaiOracle":
			if (accepts(appContract.ai.tagOppaiOracle, input))
				return client.ai.tagOppaiOracle(input);
			break;
		case "authors.beginAccountVerification":
			if (accepts(appContract.authors.beginAccountVerification, input))
				return client.authors.beginAccountVerification(input);
			break;
		case "authors.confirmAccountVerification":
			if (accepts(appContract.authors.confirmAccountVerification, input))
				return client.authors.confirmAccountVerification(input);
			break;
		case "authors.correctMedia":
			if (accepts(appContract.authors.correctMedia, input))
				return client.authors.correctMedia(input);
			break;
		case "authors.create":
			if (accepts(appContract.authors.create, input))
				return client.authors.create(input);
			break;
		case "authors.getAccountVerification":
			if (accepts(appContract.authors.getAccountVerification, input))
				return client.authors.getAccountVerification(input);
			break;
		case "authors.listMedia":
			if (accepts(appContract.authors.listMedia, input))
				return client.authors.listMedia(input);
			break;
		case "authors.merge":
			if (accepts(appContract.authors.merge, input))
				return client.authors.merge(input);
			break;
		case "authors.submitAccountVerification":
			if (accepts(appContract.authors.submitAccountVerification, input))
				return client.authors.submitAccountVerification(input);
			break;
		case "authors.updateName":
			if (accepts(appContract.authors.updateName, input))
				return client.authors.updateName(input);
			break;
		case "categories.create":
			if (accepts(appContract.categories.create, input))
				return client.categories.create(input);
			break;
		case "categories.delete":
			if (accepts(appContract.categories.delete, input))
				return client.categories.delete(input);
			break;
		case "categories.get":
			if (accepts(appContract.categories.get, input))
				return client.categories.get(input);
			break;
		case "categories.list":
			if (input === undefined) return client.categories.list();
			break;
		case "categories.update":
			if (accepts(appContract.categories.update, input))
				return client.categories.update(input);
			break;
		case "characters.addToMedia":
			if (accepts(appContract.characters.addToMedia, input))
				return client.characters.addToMedia(input);
			break;
		case "characters.clusteringGroups":
			if (accepts(appContract.characters.clusteringGroups, input))
				return client.characters.clusteringGroups(input);
			break;
		case "characters.clusteringMedia":
			if (accepts(appContract.characters.clusteringMedia, input))
				return client.characters.clusteringMedia(input);
			break;
		case "characters.clusteringRuns":
			if (input === undefined) return client.characters.clusteringRuns();
			break;
		case "characters.create":
			if (accepts(appContract.characters.create, input))
				return client.characters.create(input);
			break;
		case "characters.delete":
			if (accepts(appContract.characters.delete, input))
				return client.characters.delete(input);
			break;
		case "characters.get":
			if (accepts(appContract.characters.get, input))
				return client.characters.get(input);
			break;
		case "characters.listForMedia":
			if (accepts(appContract.characters.listForMedia, input))
				return client.characters.listForMedia(input);
			break;
		case "characters.removeFromMedia":
			if (accepts(appContract.characters.removeFromMedia, input))
				return client.characters.removeFromMedia(input);
			break;
		case "characters.startClustering":
			if (accepts(appContract.characters.startClustering, input))
				return client.characters.startClustering(input);
			break;
		case "characters.update":
			if (accepts(appContract.characters.update, input))
				return client.characters.update(input);
			break;
		case "config.get":
			if (input === undefined) return localConfig(await client.config.get());
			break;
		case "config.update":
			if (accepts(appContract.config.update, input))
				return localConfig(await client.config.update(input));
			break;
		case "danbooru.getPost":
			if (accepts(appContract.danbooru.getPost, input))
				return client.danbooru.getPost(input);
			break;
		case "danbooru.search":
			if (accepts(appContract.danbooru.search, input))
				return client.danbooru.search(input);
			break;
		case "danbooru.suggestTags":
			if (accepts(appContract.danbooru.suggestTags, input))
				return client.danbooru.suggestTags(input);
			break;
		case "directories.create":
			if (accepts(appContract.directories.create, input))
				return client.directories.create(input);
			break;
		case "directories.delete":
			if (accepts(appContract.directories.delete, input))
				return client.directories.delete(input);
			break;
		case "directories.list":
			if (accepts(appContract.directories.list, input))
				return client.directories.list(input);
			break;
		case "directories.rename":
			if (accepts(appContract.directories.rename, input))
				return client.directories.rename(input);
			break;
		case "downloads.start":
			if (accepts(appContract.downloads.start, input))
				return client.downloads.start(input);
			break;
		case "imports.bulkAdd":
			if (accepts(appContract.imports.bulkAdd, input))
				return client.imports.bulkAdd(input);
			break;
		case "imports.cancel":
			if (accepts(appContract.imports.cancel, input))
				return client.imports.cancel(input);
			break;
		case "imports.countPending":
			if (input === undefined) return client.imports.countPending();
			break;
		case "imports.existingRequestIds":
			if (accepts(appContract.imports.existingRequestIds, input))
				return client.imports.existingRequestIds(input);
			break;
		case "imports.listPending":
			if (input === undefined) return client.imports.listPending();
			break;
		case "imports.process":
			if (accepts(appContract.imports.process, input))
				return client.imports.process(input);
			break;
		case "ips.addToMedia":
			if (accepts(appContract.ips.addToMedia, input))
				return client.ips.addToMedia(input);
			break;
		case "ips.create":
			if (accepts(appContract.ips.create, input))
				return client.ips.create(input);
			break;
		case "ips.delete":
			if (accepts(appContract.ips.delete, input))
				return client.ips.delete(input);
			break;
		case "ips.get":
			if (accepts(appContract.ips.get, input)) return client.ips.get(input);
			break;
		case "ips.listForMedia":
			if (accepts(appContract.ips.listForMedia, input))
				return client.ips.listForMedia(input);
			break;
		case "ips.removeFromMedia":
			if (accepts(appContract.ips.removeFromMedia, input))
				return client.ips.removeFromMedia(input);
			break;
		case "ips.update":
			if (accepts(appContract.ips.update, input))
				return client.ips.update(input);
			break;
		case "media.bulkEdit":
			if (accepts(appContract.media.bulkEdit, input))
				return client.media.bulkEdit(input);
			break;
		case "media.bulkTag":
			if (accepts(appContract.media.bulkTag, input))
				return client.media.bulkTag(input);
			break;
		case "media.findDuplicates":
			if (accepts(appContract.media.findDuplicates, input))
				return client.media.findDuplicates(input);
			break;
		case "media.get":
			if (accepts(appContract.media.get, input)) return client.media.get(input);
			break;
		case "media.getTags":
			if (accepts(appContract.media.getTags, input))
				return client.media.getTags(input);
			break;
		case "media.reserveUploads":
			if (accepts(appContract.media.reserveUploads, input))
				return client.media.reserveUploads(input);
			break;
		case "media.statistics":
			if (accepts(appContract.media.statistics, input))
				return client.media.statistics(input);
			break;
		case "projects.addToMedia":
			if (accepts(appContract.projects.addToMedia, input))
				return client.projects.addToMedia(input);
			break;
		case "projects.delete":
			if (accepts(appContract.projects.delete, input))
				return client.projects.delete(input);
			break;
		case "projects.removeFromMedia":
			if (accepts(appContract.projects.removeFromMedia, input))
				return client.projects.removeFromMedia(input);
			break;
		case "projects.update":
			if (accepts(appContract.projects.update, input))
				return client.projects.update(input);
			break;
		case "sources.enqueueExport":
			if (accepts(appContract.sources.enqueueExport, input))
				return client.sources.enqueueExport(input);
			break;
		case "sources.get":
			if (accepts(appContract.sources.get, input))
				return client.sources.get(input);
			break;
		case "sources.status":
			if (accepts(appContract.sources.status, input))
				return client.sources.status(input);
			break;
		case "tags.create":
			if (accepts(appContract.tags.create, input))
				return client.tags.create(input);
			break;
		case "tags.delete":
			if (accepts(appContract.tags.delete, input))
				return client.tags.delete(input);
			break;
		case "tags.dictionaryLegacy":
			if (accepts(appContract.tags.dictionaryLegacy, input))
				return client.tags.dictionaryLegacy(input);
			break;
		case "tags.dictionaryMigrate":
			if (accepts(appContract.tags.dictionaryMigrate, input))
				return client.tags.dictionaryMigrate(input);
			break;
		case "tags.dictionaryRefresh":
			if (input === undefined) return client.tags.dictionaryRefresh();
			break;
		case "tags.dictionaryStatus":
			if (input === undefined) return client.tags.dictionaryStatus();
			break;
		case "tags.get":
			if (accepts(appContract.tags.get, input)) return client.tags.get(input);
			break;
		case "tags.update":
			if (accepts(appContract.tags.update, input))
				return client.tags.update(input);
			break;
		case "thumbnails.clear":
			if (accepts(appContract.thumbnails.clear, input))
				return client.thumbnails.clear(input);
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
