import { ORPCError } from "@orpc/client";
import { describe, expect, it, vi } from "vitest";
import { createApiHandler } from "./dispatch";
import { defaultAppConfig } from "@solid-imager/core/config";
import {
	createDesktopClient,
	createImportEvents,
	type DesktopClient,
} from "./ipc";

function setup() {
	const backend = {
		imports: {
			process: vi.fn<DesktopClient["imports"]["process"]>(),
			listPending: vi.fn<DesktopClient["imports"]["listPending"]>(),
			existingRequestIds:
				vi.fn<DesktopClient["imports"]["existingRequestIds"]>(),
			countPending: vi.fn<DesktopClient["imports"]["countPending"]>(),
			cancel: vi.fn<DesktopClient["imports"]["cancel"]>(),
			bulkAdd: vi.fn<DesktopClient["imports"]["bulkAdd"]>(),
		},
		downloads: {
			start: vi.fn<DesktopClient["downloads"]["start"]>(),
		},
		directories: {
			rename: vi.fn<DesktopClient["directories"]["rename"]>(),
			list: vi.fn<DesktopClient["directories"]["list"]>(),
			delete: vi.fn<DesktopClient["directories"]["delete"]>(),
			create: vi.fn<DesktopClient["directories"]["create"]>(),
		},
		danbooru: {
			suggestTags: vi.fn<DesktopClient["danbooru"]["suggestTags"]>(),
			search: vi.fn<DesktopClient["danbooru"]["search"]>(),
			getPost: vi.fn<DesktopClient["danbooru"]["getPost"]>(),
		},
		config: {
			update: vi.fn<DesktopClient["config"]["update"]>(),
			get: vi.fn<DesktopClient["config"]["get"]>(),
		},
		categories: {
			update: vi.fn<DesktopClient["categories"]["update"]>(),
			list: vi.fn<DesktopClient["categories"]["list"]>(),
			get: vi.fn<DesktopClient["categories"]["get"]>(),
			delete: vi.fn<DesktopClient["categories"]["delete"]>(),
			create: vi.fn<DesktopClient["categories"]["create"]>(),
		},
		ai: {
			tagOppaiOracle: vi.fn<DesktopClient["ai"]["tagOppaiOracle"]>(),
			tag: vi.fn<DesktopClient["ai"]["tag"]>(),
			similarRegions: vi.fn<DesktopClient["ai"]["similarRegions"]>(),
			searchRegions: vi.fn<DesktopClient["ai"]["searchRegions"]>(),
			renderRegion: vi.fn<DesktopClient["ai"]["renderRegion"]>(),
			regionTargets: vi.fn<DesktopClient["ai"]["regionTargets"]>(),
			regionSimilarityStatus:
				vi.fn<DesktopClient["ai"]["regionSimilarityStatus"]>(),
			queueRegionTags: vi.fn<DesktopClient["ai"]["queueRegionTags"]>(),
			offload: vi.fn<DesktopClient["ai"]["offload"]>(),
			materializeRegion: vi.fn<DesktopClient["ai"]["materializeRegion"]>(),
			health: vi.fn<DesktopClient["ai"]["health"]>(),
			detectAndCropCharacters:
				vi.fn<DesktopClient["ai"]["detectAndCropCharacters"]>(),
			changeRegion: vi.fn<DesktopClient["ai"]["changeRegion"]>(),
			scanBatchTaggingTargets:
				vi.fn<DesktopClient["ai"]["scanBatchTaggingTargets"]>(),
			startBatchTagging: vi.fn<DesktopClient["ai"]["startBatchTagging"]>(),
			scanBatchCcipTargets:
				vi.fn<DesktopClient["ai"]["scanBatchCcipTargets"]>(),
			startBatchCcipExtraction:
				vi.fn<DesktopClient["ai"]["startBatchCcipExtraction"]>(),
			scanBatchEmbeddingTargets:
				vi.fn<DesktopClient["ai"]["scanBatchEmbeddingTargets"]>(),
			startBatchEmbeddingExtraction:
				vi.fn<DesktopClient["ai"]["startBatchEmbeddingExtraction"]>(),
			startCcipExtraction: vi.fn<DesktopClient["ai"]["startCcipExtraction"]>(),
			startEmbeddingExtraction:
				vi.fn<DesktopClient["ai"]["startEmbeddingExtraction"]>(),
			ccipVectorStatus: vi.fn<DesktopClient["ai"]["ccipVectorStatus"]>(),
			listRegions: vi.fn<DesktopClient["ai"]["listRegions"]>(),
		},
		media: {
			statistics: vi.fn<DesktopClient["media"]["statistics"]>(),
			reserveUploads: vi.fn<DesktopClient["media"]["reserveUploads"]>(),
			getTags: vi.fn<DesktopClient["media"]["getTags"]>(),
			get: vi.fn<DesktopClient["media"]["get"]>(),
			findDuplicates: vi.fn<DesktopClient["media"]["findDuplicates"]>(),
			bulkTag: vi.fn<DesktopClient["media"]["bulkTag"]>(),
			bulkEdit: vi.fn<DesktopClient["media"]["bulkEdit"]>(),
			bulkCopyToSource: vi.fn<DesktopClient["media"]["bulkCopyToSource"]>(),
			bulkDelete: vi.fn<DesktopClient["media"]["bulkDelete"]>(),
			bulkMove: vi.fn<DesktopClient["media"]["bulkMove"]>(),
			bulkMoveToSource: vi.fn<DesktopClient["media"]["bulkMoveToSource"]>(),
			copy: vi.fn<DesktopClient["media"]["copy"]>(),
			delete: vi.fn<DesktopClient["media"]["delete"]>(),
			move: vi.fn<DesktopClient["media"]["move"]>(),
			sync: vi.fn<DesktopClient["media"]["sync"]>(),
			update: vi.fn<DesktopClient["media"]["update"]>(),
			updatePositiveTags: vi.fn<DesktopClient["media"]["updatePositiveTags"]>(),
			updatePreferences: vi.fn<DesktopClient["media"]["updatePreferences"]>(),

			recordView: vi.fn<DesktopClient["media"]["recordView"]>(),
			searchSimilar: vi.fn<DesktopClient["media"]["searchSimilar"]>(),
			searchSemantic: vi.fn<DesktopClient["media"]["searchSemantic"]>(),
			search: vi.fn<DesktopClient["media"]["search"]>(),
			getDetails: vi.fn<DesktopClient["media"]["getDetails"]>(),
			getRelated: vi.fn<DesktopClient["media"]["getRelated"]>(),
		},
		tags: {
			update: vi.fn<DesktopClient["tags"]["update"]>(),
			get: vi.fn<DesktopClient["tags"]["get"]>(),
			dictionaryStatus: vi.fn<DesktopClient["tags"]["dictionaryStatus"]>(),
			dictionaryRefresh: vi.fn<DesktopClient["tags"]["dictionaryRefresh"]>(),
			dictionaryMigrate: vi.fn<DesktopClient["tags"]["dictionaryMigrate"]>(),
			dictionaryLegacy: vi.fn<DesktopClient["tags"]["dictionaryLegacy"]>(),
			delete: vi.fn<DesktopClient["tags"]["delete"]>(),
			create: vi.fn<DesktopClient["tags"]["create"]>(),
			dictionaryDetail: vi.fn<DesktopClient["tags"]["dictionaryDetail"]>(),
			dictionarySearch: vi.fn<DesktopClient["tags"]["dictionarySearch"]>(),
			list: vi.fn<DesktopClient["tags"]["list"]>(),
		},
		authors: {
			updateName: vi.fn<DesktopClient["authors"]["updateName"]>(),
			submitAccountVerification:
				vi.fn<DesktopClient["authors"]["submitAccountVerification"]>(),
			merge: vi.fn<DesktopClient["authors"]["merge"]>(),
			listMedia: vi.fn<DesktopClient["authors"]["listMedia"]>(),
			getAccountVerification:
				vi.fn<DesktopClient["authors"]["getAccountVerification"]>(),
			create: vi.fn<DesktopClient["authors"]["create"]>(),
			correctMedia: vi.fn<DesktopClient["authors"]["correctMedia"]>(),
			confirmAccountVerification:
				vi.fn<DesktopClient["authors"]["confirmAccountVerification"]>(),
			beginAccountVerification:
				vi.fn<DesktopClient["authors"]["beginAccountVerification"]>(),
			list: vi.fn<DesktopClient["authors"]["list"]>(),
		},
		presets: {
			create: vi.fn<DesktopClient["presets"]["create"]>(),
			delete: vi.fn<DesktopClient["presets"]["delete"]>(),
			get: vi.fn<DesktopClient["presets"]["get"]>(),
			getByName: vi.fn<DesktopClient["presets"]["getByName"]>(),
			update: vi.fn<DesktopClient["presets"]["update"]>(),
			list: vi.fn<DesktopClient["presets"]["list"]>(),
		},
		searchSnapshots: {
			capture: vi.fn<DesktopClient["searchSnapshots"]["capture"]>(),
			get: vi.fn<DesktopClient["searchSnapshots"]["get"]>(),
		},
		health: vi.fn<DesktopClient["health"]>(),
		ips: {
			update: vi.fn<DesktopClient["ips"]["update"]>(),
			removeFromMedia: vi.fn<DesktopClient["ips"]["removeFromMedia"]>(),
			listForMedia: vi.fn<DesktopClient["ips"]["listForMedia"]>(),
			get: vi.fn<DesktopClient["ips"]["get"]>(),
			delete: vi.fn<DesktopClient["ips"]["delete"]>(),
			create: vi.fn<DesktopClient["ips"]["create"]>(),
			addToMedia: vi.fn<DesktopClient["ips"]["addToMedia"]>(),
			list: vi.fn<DesktopClient["ips"]["list"]>(),
		},
		characters: {
			update: vi.fn<DesktopClient["characters"]["update"]>(),
			startClustering: vi.fn<DesktopClient["characters"]["startClustering"]>(),
			removeFromMedia: vi.fn<DesktopClient["characters"]["removeFromMedia"]>(),
			listForMedia: vi.fn<DesktopClient["characters"]["listForMedia"]>(),
			get: vi.fn<DesktopClient["characters"]["get"]>(),
			delete: vi.fn<DesktopClient["characters"]["delete"]>(),
			create: vi.fn<DesktopClient["characters"]["create"]>(),
			clusteringRuns: vi.fn<DesktopClient["characters"]["clusteringRuns"]>(),
			clusteringMedia: vi.fn<DesktopClient["characters"]["clusteringMedia"]>(),
			clusteringGroups:
				vi.fn<DesktopClient["characters"]["clusteringGroups"]>(),
			addToMedia: vi.fn<DesktopClient["characters"]["addToMedia"]>(),
			list: vi.fn<DesktopClient["characters"]["list"]>(),
		},
		jobs: {
			activeBatches: vi.fn<DesktopClient["jobs"]["activeBatches"]>(),
			badge: vi.fn<DesktopClient["jobs"]["badge"]>(),
			types: vi.fn<DesktopClient["jobs"]["types"]>(),
			list: vi.fn<DesktopClient["jobs"]["list"]>(),
			get: vi.fn<DesktopClient["jobs"]["get"]>(),
			targets: vi.fn<DesktopClient["jobs"]["targets"]>(),
			processing: vi.fn<DesktopClient["jobs"]["processing"]>(),
			processingSummary: vi.fn<DesktopClient["jobs"]["processingSummary"]>(),
			retryProcessing: vi.fn<DesktopClient["jobs"]["retryProcessing"]>(),
			retry: vi.fn<DesktopClient["jobs"]["retry"]>(),
			cancel: vi.fn<DesktopClient["jobs"]["cancel"]>(),
			delete: vi.fn<DesktopClient["jobs"]["delete"]>(),
		},
		thumbnails: {
			clear: vi.fn<DesktopClient["thumbnails"]["clear"]>(),
			generate: vi.fn<DesktopClient["thumbnails"]["generate"]>(),
		},
		sources: {
			status: vi.fn<DesktopClient["sources"]["status"]>(),
			get: vi.fn<DesktopClient["sources"]["get"]>(),
			enqueueExport: vi.fn<DesktopClient["sources"]["enqueueExport"]>(),
			update: vi.fn<DesktopClient["sources"]["update"]>(),
			delete: vi.fn<DesktopClient["sources"]["delete"]>(),
			sync: vi.fn<DesktopClient["sources"]["sync"]>(),
			list: vi.fn<DesktopClient["sources"]["list"]>(),
		},
		projects: {
			update: vi.fn<DesktopClient["projects"]["update"]>(),
			removeFromMedia: vi.fn<DesktopClient["projects"]["removeFromMedia"]>(),
			delete: vi.fn<DesktopClient["projects"]["delete"]>(),
			addToMedia: vi.fn<DesktopClient["projects"]["addToMedia"]>(),
			listForMedia: vi.fn<DesktopClient["projects"]["listForMedia"]>(),
			list: vi.fn<DesktopClient["projects"]["list"]>(),
			get: vi.fn<DesktopClient["projects"]["get"]>(),
			create: vi.fn<DesktopClient["projects"]["create"]>(),
		},
	};
	const prepared: string[] = [];
	const handle = createApiHandler(backend, (id, submit) => {
		prepared.push(id);
		return submit();
	});
	const client = createDesktopClient(async (request) =>
		JSON.parse(
			JSON.stringify(await handle(JSON.parse(JSON.stringify(request)))),
		),
	);
	return { backend, handle, client, prepared };
}

describe("WebView IPC", () => {
	it("allows manager reads while keeping other job and entity operations private", async () => {
		const { backend, client, handle } = setup();
		backend.ips.list.mockResolvedValue([]);
		backend.characters.list.mockResolvedValue([]);
		backend.jobs.activeBatches.mockResolvedValue([]);
		await expect(
			Promise.all([
				client.ips.list(),
				client.characters.list(),
				client.jobs.activeBatches({}),
			]),
		).resolves.toEqual([[], [], []]);
		expect(backend.jobs.activeBatches).toHaveBeenCalledWith({});
		for (const path of [
			["jobs", "downloadArtifact"],
			["tools", "create_local_source"],
			["viewer", "issuePixivBrowserCode"],
		]) {
			expect(await handle({ path })).toEqual({ ok: false, code: "FORBIDDEN" });
		}
		expect(
			await handle({ path: ["jobs", "activeBatches"], input: { extra: true } }),
		).toEqual({ ok: false, code: "FORBIDDEN" });
		expect(backend.jobs.activeBatches).toHaveBeenCalledTimes(1);
	});

	it("passes validated searches and blocks binary and write procedures", async () => {
		const { backend, handle, client } = setup();
		const input = {
			sourceId: crypto.randomUUID(),
			params: { offset: 0, limit: 24, order: "desc" as const },
		};
		backend.media.search.mockResolvedValue({ media: [], total: 0 });
		expect(await client.media.search(input)).toEqual({ media: [], total: 0 });
		expect(backend.media.search).toHaveBeenCalledWith(input);
		for (const invalid of [
			{ params: { offset: -1 } },
			{ sourceId: "invalid", params: {} },
			null,
		]) {
			expect(
				await handle({ path: ["media", "search"], input: invalid }),
			).toEqual({ ok: false, code: "BAD_REQUEST" });
		}
		expect(backend.media.search).toHaveBeenCalledTimes(1);
		for (const name of ["getContent", "getThumbnail", "upload", "headContent"])
			expect(await handle({ path: ["media", name], input })).toEqual({
				ok: false,
				code: "FORBIDDEN",
			});
	});

	it("prepares the selected encoder for a single local media reference", async () => {
		const { client, handle, backend, prepared } = setup();
		const input = {
			mediaSourceId: crypto.randomUUID(),
			mediaId: crypto.randomUUID(),
		};
		for (const name of ["startCcipExtraction", "startEmbeddingExtraction"]) {
			expect(
				await handle({
					path: ["ai", name],
					input: { ...input, path: "/tmp/file" },
				}),
			).toEqual({ ok: false, code: "BAD_REQUEST" });
		}
		expect(prepared).toEqual([]);
		await client.ai.startCcipExtraction(input);
		await client.ai.startEmbeddingExtraction({ ...input, force: true });
		expect(backend.ai.startCcipExtraction).toHaveBeenCalledWith({
			...input,
			force: false,
		});
		expect(backend.ai.startEmbeddingExtraction).toHaveBeenCalledWith({
			...input,
			force: true,
		});
		expect(prepared).toEqual(["ccip", "gemma"]);
	});
	it("validates vector searches before preparing models and preserves ranked scores", async () => {
		const { client, handle, backend, prepared } = setup();
		const anchorMediaId = crypto.randomUUID();
		const mediaSourceId = crypto.randomUUID();
		for (const input of [
			{},
			{ anchorMediaId: "bad" },
			{ anchorMediaId, scope: "unknown" },
			{ anchorMediaId, model: "custom" },
			{ anchorMediaId, limit: 201 },
			{ anchorMediaId, vector: [1] },
		])
			expect(await handle({ path: ["media", "searchSimilar"], input })).toEqual(
				{ ok: false, code: "BAD_REQUEST" },
			);
		for (const input of [
			{ text: "   " },
			{ text: "x".repeat(2001) },
			{ text: "test", offset: -1 },
			{ text: "test", mediaSourceId: "bad" },
			{ text: "test", url: "file:///" },
		])
			expect(
				await handle({ path: ["media", "searchSemantic"], input }),
			).toEqual({ ok: false, code: "BAD_REQUEST" });
		expect(prepared).toEqual([]);
		expect(backend.media.searchSemantic).not.toHaveBeenCalled();
		expect(backend.media.searchSimilar).not.toHaveBeenCalled();
		const page = {
			media: [],
			total: 1,
			scores: [{ mediaId: crypto.randomUUID(), cosineDistance: 0.125 }],
		};
		backend.media.searchSimilar.mockResolvedValue(page);
		backend.media.searchSemantic.mockResolvedValue(page);
		expect(await client.media.searchSimilar({ anchorMediaId })).toEqual(page);
		expect(backend.media.searchSimilar).toHaveBeenCalledWith({
			anchorMediaId,
			model: "ccip",
			limit: 20,
			topK: 1000,
			offset: 0,
		});
		const options = { mediaSourceId, topK: 40, offset: 2, limit: 5 };
		const region = {
			...options,
			anchorRegionId: crypto.randomUUID(),
			scope: "crop" as const,
			model: "embeddinggemma2" as const,
		};
		await client.media.searchSimilar(region);
		expect(backend.media.searchSimilar).toHaveBeenCalledWith(region);
		expect(prepared).toEqual([]);
		await client.media.searchSimilar({
			...options,
			anchorMediaId,
			model: "embeddinggemma2",
		});
		expect(
			await client.media.searchSemantic({
				...options,
				text: "  緑色の空と山  ",
			}),
		).toEqual(page);
		expect(backend.media.searchSemantic).toHaveBeenCalledWith({
			...options,
			text: "緑色の空と山",
		});
		expect(prepared).toEqual(["gemma", "gemma"]);
	});
	it("only allows existing source ids for rescans, never a renderer-supplied folder", async () => {
		const { backend, handle, client } = setup();
		const id = crypto.randomUUID();
		backend.sources.sync.mockResolvedValue({ results: [] });
		await client.sources.sync({ ids: [id] });
		expect(backend.sources.sync).toHaveBeenCalledWith({ ids: [id] });
		expect(
			await handle({ path: ["sources", "sync"], input: { ids: ["/tmp"] } }),
		).toEqual({ ok: false, code: "BAD_REQUEST" });
		expect(
			await handle({
				path: ["sources", "create"],
				input: { type: "local", connectionInfo: { path: "/tmp" } },
			}),
		).toEqual({ ok: false, code: "FORBIDDEN" });
		expect(backend.sources.sync).toHaveBeenCalledOnce();
	});

	it("preserves contract inputs and native dates through JSON", async () => {
		const { backend, client } = setup();
		const input = { name: "画像", description: "IPC" };
		const project = {
			...input,
			id: crypto.randomUUID(),
			createdAt: new Date(),
			updatedAt: new Date(),
			archivedAt: null,
		};
		backend.projects.create.mockResolvedValue(project);
		backend.projects.list.mockResolvedValue([project]);
		expect(await client.projects.create(input)).toEqual(project);
		expect(backend.projects.create).toHaveBeenCalledWith(input);
		expect(await client.projects.list()).toEqual([project]);
	});

	it("rejects malformed input and paths outside the explicit allowlist", async () => {
		const { backend, handle } = setup();
		for (const path of [
			["projects.create"],
			["projects", "create", "extra"],
			["utils", "fetchUrl"],
			["config", "callWebTool"],
			["__proto__", "constructor"],
			[["projects"], "create"],
		]) {
			expect(await handle({ path, input: { name: "test" } })).toEqual({
				ok: false,
				code: "FORBIDDEN",
			});
		}
		for (const request of [
			null,
			{ path: "health" },
			{ path: ["projects", "create"], input: { name: 42 } },
			{ path: ["projects", "get"], input: null },
		]) {
			expect(await handle(request)).toEqual({ ok: false, code: "BAD_REQUEST" });
		}
		expect(backend.projects.create).not.toHaveBeenCalled();
		expect(backend.projects.get).not.toHaveBeenCalled();
	});

	it("rejects unsafe media edits, transfers, and malformed presets before dispatch", async () => {
		const { backend, handle } = setup();
		const sourceId = crypto.randomUUID();
		const mediaId = crypto.randomUUID();
		const ref = { sourceId, mediaId };
		const group = { mediaSourceId: sourceId, mediaIds: [mediaId] };
		for (const [method, input] of [
			[
				"media.update",
				{ ...ref, data: { description: "ok", filePath: "elsewhere" } },
			],
			["media.updatePreferences", { ...ref, data: { rating: 6 } }],
			["media.updatePreferences", { ...ref, data: { favorite: "false" } }],
			[
				"media.updatePositiveTags",
				{
					mediaSourceId: sourceId,
					mediaId,
					expected: [],
					entries: [{ name: " ", fromDictionary: false }],
				},
			],
			["media.delete", { ...ref, path: "other" }],
			["media.bulkDelete", { ...group, mediaIds: [] }],
			["media.bulkMoveToSource", { ...group, targetSourceId: sourceId }],
			["media.copy", { mediaId, targetSourceId: "invalid" }],
			["presets.delete", { id: 0 }],
			["presets.create", { name: "bad", value: { conditions: [null] } }],
			["presets.update", { id: 1, data: { name: " " } }],
		] as const)
			expect(await handle({ path: method.split("."), input }), method).toEqual({
				ok: false,
				code: "BAD_REQUEST",
			});
		for (const destinationPath of [
			"../outside",
			"/absolute",
			"a//b",
			"a/../b",
			"C:/outside",
			"a\\b",
			"a\0b",
		])
			expect(
				await handle({
					path: ["media", "bulkMove"],
					input: { ...group, destinationPath },
				}),
			).toEqual({ ok: false, code: "BAD_REQUEST" });
		for (const fn of [
			...Object.values(backend.media),
			...Object.values(backend.presets),
		])
			expect(fn).not.toHaveBeenCalled();
		await handle({
			path: ["media", "bulkDelete"],
			input: { ...group, mediaIds: [mediaId, mediaId] },
		});
		expect(backend.media.bulkDelete).toHaveBeenCalledWith(group);
	});

	it("limits source edits to metadata and validates deletion before dispatch", async () => {
		const { backend, handle, client } = setup();
		const id = crypto.randomUUID();
		const data = { name: "Pictures", description: null };
		for (const invalid of [
			{ ...data, name: " " },
			{ ...data, description: 42 },
			{ ...data, connectionInfo: { path: "/" } },
			{ ...data, type: "sftp" },
		]) {
			expect(
				await handle({
					path: ["sources", "update"],
					input: { id, data: invalid },
				}),
			).toEqual({ ok: false, code: "BAD_REQUEST" });
		}
		for (const input of [{ id: "bad" }, { id, deleteFiles: true }])
			expect(await handle({ path: ["sources", "delete"], input })).toEqual({
				ok: false,
				code: "BAD_REQUEST",
			});
		expect(backend.sources.update).not.toHaveBeenCalled();
		expect(backend.sources.delete).not.toHaveBeenCalled();
		await client.sources.update({
			id,
			data: { name: " Pictures ", description: " " },
		});
		expect(backend.sources.update).toHaveBeenCalledWith({ id, data });
		await client.sources.delete({ id });
		expect(backend.sources.delete).toHaveBeenCalledWith({ id });
	});

	it("forwards public codes without exposing server error details", async () => {
		const { backend, handle, client } = setup();
		backend.projects.get.mockRejectedValue(
			new ORPCError("NOT_FOUND", { message: "private" }),
		);
		await expect(
			client.projects.get({ id: crypto.randomUUID() }),
		).rejects.toMatchObject({
			code: "NOT_FOUND",
			message: expect.not.stringContaining("private"),
		});
		backend.health.mockRejectedValue(new Error("secret"));
		expect(await handle({ path: ["health"] })).toEqual({
			ok: false,
			code: "INTERNAL_SERVER_ERROR",
		});
	});
});

describe("desktop background jobs", () => {
	it("routes the jobs list, details, target pages, cancellation and retries", async () => {
		const { backend, client } = setup();
		const id = crypto.randomUUID();
		await client.jobs.list({ status: "active", limit: 50, offset: 0 });
		await client.jobs.get({ id });
		await client.jobs.targets({ id, offset: 0, limit: 25 });
		await client.jobs.cancel({ id });
		backend.jobs.get.mockResolvedValueOnce({
			type: "batch_ccip_parent",
		} as Awaited<ReturnType<DesktopClient["jobs"]["get"]>>);
		await client.jobs.retry({ id });
		expect(backend.jobs.list).toHaveBeenCalledWith({
			status: "active",
			limit: 50,
			offset: 0,
		});
		expect(backend.jobs.targets).toHaveBeenCalledWith({
			id,
			offset: 0,
			limit: 25,
		});
		for (const call of [
			backend.jobs.get,
			backend.jobs.cancel,
			backend.jobs.retry,
		])
			expect(call).toHaveBeenCalledWith({ id });
	});
	it("only queues schema-validated work and never accepts arbitrary job payloads", async () => {
		const { prepared, handle, backend, client } = setup();
		const sourceId = crypto.randomUUID();
		for (const [operation, input] of [
			["jobs.list", { limit: 201 }],
			["jobs.get", { id: "path" }],
			["jobs.targets", { id: sourceId, offset: -1 }],
			["jobs.cancel", { id: sourceId, all: true }],
			["jobs.retry", { id: "bad" }],
			["jobs.retryProcessing", { mediaId: sourceId }],
			["thumbnails.generate", { sourceId, size: 1024 }],
			["ai.startBatchTagging", { mediaSourceId: "/tmp" }],
			["ai.startBatchEmbeddingExtraction", { mediaSourceId: "bad" }],
			["ai.startBatchCcipExtraction", { force: "true" }],
		] as const)
			expect(await handle({ path: operation.split("."), input })).toEqual({
				ok: false,
				code: "BAD_REQUEST",
			});
		expect(
			await handle({
				path: ["jobs", "create"],
				input: { type: "downloadImage" },
			}),
		).toEqual({ ok: false, code: "FORBIDDEN" });
		expect(backend.jobs.cancel).not.toHaveBeenCalled();
		expect(backend.jobs.retry).not.toHaveBeenCalled();
		const scope = { mediaSourceId: sourceId, force: true };
		expect(prepared).toEqual([]);
		await client.ai.startBatchTagging(scope);
		await client.ai.startBatchCcipExtraction(scope);
		await client.ai.startBatchEmbeddingExtraction(scope);
		expect(prepared).toEqual(["pixai", "ccip", "gemma"]);
		for (const call of [
			backend.ai.startBatchTagging,
			backend.ai.startBatchCcipExtraction,
			backend.ai.startBatchEmbeddingExtraction,
		])
			expect(call).toHaveBeenCalledExactlyOnceWith(scope);
		await client.thumbnails.generate({
			sourceId,
			size: 256,
			missingOnly: true,
		});
		expect(backend.thumbnails.generate).toHaveBeenCalledExactlyOnceWith({
			sourceId,
			size: 256,
			missingOnly: true,
		});
	});
});

it("blocks privileged settings, raw filesystem paths and source escapes", async () => {
	const { handle, backend } = setup();
	const sourceId = crypto.randomUUID();
	for (const [key, input] of [
		["config.update", { storage: { thumbnailDir: "/tmp" } }],
		["config.update", { ai: { baseUrl: "https://example.org" } }],
		["config.update", { mcp: { web: ["search_media"] } }],
		["directories.create", { sourceId, path: "", name: "../escape" }],
		["directories.rename", { sourceId, oldPath: "a", newPath: "/outside" }],
		["directories.delete", { sourceId, path: "" }],
		["directories.delete", { sourceId, path: "album", force: true }],
		[
			"media.bulkEdit",
			{
				mediaSourceId: sourceId,
				mediaIds: [sourceId],
				updates: { filePath: "x" },
			},
		],
		["media.reserveUploads", { sourceId, filenames: ["../x"] }],
		["imports.bulkAdd", { items: [{ filePath: "/outside" }] }],
		[
			"downloads.start",
			{ mediaSourceId: sourceId, items: [{ targetUrl: "file:///outside" }] },
		],
	] as const)
		expect(await handle({ path: key.split("."), input }), key).toEqual({
			ok: false,
			code: "BAD_REQUEST",
		});
	expect(backend.config.update).not.toHaveBeenCalled();
	expect(backend.directories.delete).not.toHaveBeenCalled();
});

it("keeps private paths and provider settings out of both config responses", async () => {
	const { backend, client } = setup();
	const stored = {
		...defaultAppConfig,
		ai: { ...defaultAppConfig.ai, baseUrl: "https://private.example.org" },
		storage: { ...defaultAppConfig.storage, thumbnailDir: "/private/cache" },
		logging: { level: "warn" as const },
	};
	backend.config.get.mockResolvedValue(stored);
	backend.config.update.mockResolvedValue(stored);
	const change = { logging: stored.logging };
	expect(await client.config.get()).toEqual({ ...defaultAppConfig, ...change });
	expect(await client.config.update(change)).toEqual({
		...defaultAppConfig,
		...change,
	});
	expect(backend.config.update).toHaveBeenCalledExactlyOnceWith(change);
});

it("stops only the aborted import subscription and releases returned iterators", async () => {
	const events = createImportEvents();
	const request = vi.fn();
	const client = createDesktopClient(request, undefined, events);
	const abort = new AbortController();
	const first = await client.imports.events(undefined, {
		signal: abort.signal,
	});
	const second = await client.imports.events();
	const waiting = first.next();
	abort.abort();
	expect((await waiting).done).toBe(true);
	const removed = {
		event: "import-request:deleted" as const,
		data: { jobIds: [crypto.randomUUID()] },
	};
	events.publish(removed);
	expect((await second.next()).value).toEqual(removed);
	await second.return?.();
	events.publish(removed);
	expect(request).not.toHaveBeenCalled();
});
