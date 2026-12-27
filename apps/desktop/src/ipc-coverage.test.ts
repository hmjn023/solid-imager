import { createORPCClient } from "@orpc/client";
import { walkProcedureContractsAsync } from "@orpc/server";
import {
	appContract,
	type AppContractClient,
} from "@solid-imager/core/contract";
import { defaultState } from "@solid-imager/core/search";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import {
	contractOperations,
	renderInventory,
	reportFile,
} from "../scripts/ipc-coverage";
import { createApiHandler } from "./dispatch";
import { ipcOperations } from "./ipc-operations";

const operations = contractOperations();
const id = "0190e51c-91cf-7000-8000-000000000001";
const target = { mediaSourceId: id, mediaId: id };
const location = { sourceId: id, mediaId: id };
const transfer = {
	mediaId: id,
	targetSourceId: "0190e51c-91cf-7000-8000-000000000002",
};
const group = { mediaSourceId: id, mediaIds: [id] };
const inputs: Record<string, unknown> = {
	health: undefined,
	"ai.ccipVectorStatus": target,
	"ai.listRegions": { mediaId: id },
	"ai.scanBatchCcipTargets": {},
	"ai.scanBatchEmbeddingTargets": {},
	"ai.scanBatchTaggingTargets": {},
	"ai.startBatchCcipExtraction": {},
	"ai.startBatchEmbeddingExtraction": {},
	"ai.startBatchTagging": {},
	"ai.startCcipExtraction": target,
	"ai.startEmbeddingExtraction": target,
	"authors.list": undefined,
	"characters.list": undefined,
	"ips.list": undefined,
	"jobs.activeBatches": {},
	"jobs.badge": undefined,
	"jobs.cancel": { id },
	"jobs.delete": { id },
	"jobs.get": { id },
	"jobs.list": { status: "active", limit: 50, offset: 0 },
	"jobs.processing": {},
	"jobs.processingSummary": {},
	"jobs.retry": { id },
	"jobs.retryProcessing": {
		mediaId: id,
		kind: "thumbnail",
		revision: "0".repeat(64),
	},
	"jobs.targets": { id },
	"jobs.types": undefined,
	"media.getDetails": location,
	"media.update": { ...location, data: { description: "caption" } },
	"media.updatePreferences": {
		...location,
		data: { rating: 4, favorite: true },
	},
	"media.updatePositiveTags": {
		...target,
		expected: [],
		entries: [{ name: "tag", fromDictionary: false }],
	},
	"media.sync": { sourceId: id, mediaIds: [id] },
	"media.delete": location,
	"media.move": transfer,
	"media.copy": transfer,
	"media.bulkMove": { ...group, destinationPath: "album" },
	"media.bulkMoveToSource": {
		...group,
		targetSourceId: transfer.targetSourceId,
	},
	"media.bulkCopyToSource": {
		...group,
		targetSourceId: transfer.targetSourceId,
	},
	"media.bulkDelete": group,
	"tags.dictionarySearch": { query: "tag", offset: 0 },
	"tags.dictionaryDetail": { name: "tag" },
	"presets.create": {
		name: "probe",
		value: { type: "group", operator: "and", children: [] },
	},
	"presets.get": { id: 1 },
	"presets.getByName": { name: "probe" },
	"presets.update": { id: 1, data: { name: "renamed" } },
	"presets.delete": { id: 1 },
	"media.getRelated": location,
	"media.recordView": { ...location, viewId: id },
	"media.search": {
		sourceId: id,
		params: { offset: 0, limit: 24, order: "desc" },
	},
	"media.searchSemantic": { text: "lagoon" },
	"media.searchSimilar": { anchorMediaId: id },
	"presets.list": undefined,
	"projects.create": { name: "probe" },
	"projects.get": { id },
	"projects.list": undefined,
	"projects.listForMedia": { mediaId: id },
	"searchSnapshots.capture": { state: defaultState },
	"searchSnapshots.get": { id },
	"sources.delete": { id },
	"sources.list": undefined,
	"sources.sync": { ids: [id] },
	"sources.update": { id, data: { name: "probe", description: null } },
	"tags.list": undefined,
	"thumbnails.generate": { sourceId: id },
	"ai.changeRegion": { id, mediaId: id, revision: 1, action: "view" },
	"ai.detectAndCropCharacters": { mediaId: id },
	"ai.health": undefined,
	"ai.materializeRegion": { id, mediaId: id, revision: 1, transparent: false },
	"ai.offload": {},
	"ai.queueRegionTags": { targets: [{ id, mediaId: id, revision: 1 }] },
	"ai.regionSimilarityStatus": { id, mediaId: id },
	"ai.regionTargets": { kind: "tag", query: "test" },
	"ai.renderRegion": { id, mediaId: id, revision: 1, transparent: false },
	"ai.searchRegions": {
		favorite: false,
		offset: 0,
		rating: 0,
		sameRegion: false,
		targets: [],
	},
	"ai.similarRegions": { id, mediaId: id, revision: 1, topK: 4 },
	"ai.tag": target,
	"ai.tagOppaiOracle": target,
	"authors.beginAccountVerification": {
		authorId: id,
		username: "probe",
		accountId: null,
	},
	"authors.confirmAccountVerification": { verificationId: id },
	"authors.correctMedia": {
		sourceAuthorId: id,
		targetAuthorId: null,
		mediaIds: [id],
	},
	"authors.create": { name: "test" },
	"authors.getAccountVerification": { verificationId: id },
	"authors.listMedia": { authorId: id },
	"authors.merge": {
		sourceAuthorId: id,
		targetAuthorId: transfer.targetSourceId,
	},
	"authors.submitAccountVerification": {
		verificationId: id,
		profile: { username: "probe", displayName: "probe", remoteId: "123" },
	},
	"authors.updateName": { id, name: "test" },
	"categories.create": { name: "test" },
	"categories.delete": { id },
	"categories.get": { id },
	"categories.list": undefined,
	"categories.update": { id, data: { name: "test" } },
	"characters.addToMedia": { mediaId: id, characterId: id },
	"characters.clusteringGroups": { runId: id },
	"characters.clusteringMedia": { runId: id, clusterId: 1 },
	"characters.clusteringRuns": undefined,
	"characters.create": { name: "test" },
	"characters.delete": { id },
	"characters.get": { id },
	"characters.listForMedia": { mediaId: id },
	"characters.removeFromMedia": { mediaId: id, characterId: id },
	"characters.startClustering": {},
	"characters.update": { id, data: { name: "test" } },
	"config.get": undefined,
	"config.update": { logging: { level: "info" } },
	"danbooru.getPost": { id: 1 },
	"danbooru.search": {},
	"danbooru.suggestTags": { query: "cat" },
	"directories.create": { sourceId: id, path: "", name: "test" },
	"directories.delete": { sourceId: id, path: "test" },
	"directories.list": { sourceId: id, path: "test" },
	"directories.rename": { sourceId: id, oldPath: "a", newPath: "b" },
	"downloads.start": {
		mediaSourceId: id,
		items: [{ targetUrl: "https://example.org/a.png" }],
	},
	"imports.bulkAdd": { items: [{ targetUrl: "https://example.org/a.png" }] },
	"imports.cancel": { jobIds: [id] },
	"imports.countPending": undefined,
	"imports.existingRequestIds": { jobIds: [id] },
	"imports.listPending": undefined,
	"imports.process": { jobIds: [id], targetSourceId: id },
	"ips.addToMedia": { mediaId: id, ipId: id },
	"ips.create": { name: "test" },
	"ips.delete": { id },
	"ips.get": { id },
	"ips.listForMedia": { mediaId: id },
	"ips.removeFromMedia": { mediaId: id, ipId: id },
	"ips.update": { id, data: { name: "test" } },
	"media.bulkEdit": { ...group, updates: { description: "new" } },
	"media.bulkTag": { ...group, tagsToAdd: [id], tagsToRemove: [] },
	"media.findDuplicates": undefined,
	"media.get": location,
	"media.getTags": location,
	"media.reserveUploads": { sourceId: id, filenames: ["a.png"] },
	"media.statistics": {},
	"projects.addToMedia": { mediaId: id, projectId: id },
	"projects.delete": { id },
	"projects.removeFromMedia": { mediaId: id, projectId: id },
	"projects.update": { id, data: { name: "test" } },
	"sources.enqueueExport": { id },
	"sources.get": { id },
	"sources.status": { id },
	"tags.create": { name: "test" },
	"tags.delete": { id },
	"tags.dictionaryLegacy": {},
	"tags.dictionaryMigrate": { sourceName: "old", tagId: id, target: "new" },
	"tags.dictionaryRefresh": undefined,
	"tags.dictionaryStatus": undefined,
	"tags.get": { id },
	"tags.update": { id, data: { name: "test" } },
	"thumbnails.clear": { sourceId: id },
};

it("keeps the reviewed desktop inventory in sync with the shared contract", () => {
	expect(
		readFileSync(reportFile, "utf8"),
		"Run bun run --cwd apps/desktop ipc:generate and review IPC.md",
	).toBe(renderInventory(operations));
});

it("requires a sample for every direct operation and rejects obsolete samples", () => {
	expect(Object.keys(inputs).sort()).toEqual([...ipcOperations].sort());
});

it("uses inputs accepted by the shared contract", async () => {
	await walkProcedureContractsAsync(appContract, async (procedure, path) => {
		const key = path.join(".");
		if (!ipcOperations.has(key)) return;
		const schema = procedure["~orpc"].inputSchemas?.[0]?.["~standard"];
		if (schema)
			expect((await schema.validate(inputs[key])).issues, key).toBeUndefined();
	});
});

it("detects removed and newly introduced operations", () => {
	expect(() =>
		renderInventory(operations.filter((key) => key !== "media.search")),
	).toThrow("media.search");
	expect(() => renderInventory([...operations, "media.future"])).toThrow(
		"Unclassified IPC operations: media.future",
	);
	expect(() =>
		renderInventory(operations.filter((key) => key !== "utils.fetchUrl")),
	).toThrow("obsolete IPC priority: utils.fetchUrl");
});

it("routes each allowed request to the matching backend procedure and denies all other paths", async () => {
	const calls: string[] = [];
	const backend = createORPCClient<AppContractClient>({
		async call(path) {
			calls.push(path.join("."));
			return { type: "thumbnail_generation_parent" };
		},
	});
	const handle = createApiHandler(backend, (_id, submit) => submit());
	for (const operation of operations) {
		const path = operation.split(".");
		calls.length = 0;
		if (ipcOperations.has(operation)) {
			const result = await handle({ path, input: inputs[operation] });
			expect(result, operation).toMatchObject({ ok: true });
			expect(calls.at(-1), operation).toBe(operation);
		} else {
			for (const input of [undefined, {}]) {
				expect(await handle({ path, input }), operation).toEqual({
					ok: false,
					code: "FORBIDDEN",
				});
			}
			expect(calls, operation).toEqual([]);
		}
	}
});
