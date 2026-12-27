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
	expect(renderInventory([...operations, "media.future"])).toContain(
		"`media.future`",
	);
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
