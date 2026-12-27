import { checkRegistration } from "./registration";
import assert from "node:assert/strict";
import { mock } from "bun:test";
import { SQL } from "bun";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { activeRuns } from "@solid-imager/db";
import { tagDictionaryTags } from "@solid-imager/db/schema";
import { db } from "@solid-imager/backend/db";
import { services } from "@solid-imager/backend/service-registry";
import { ServerConfigService } from "@solid-imager/backend/services/server-config-service";
import {
	AuthorRepository,
	TagDictionaryRepository,
	JobRepository,
} from "@solid-imager/backend/db/repositories";
import { regionFixture } from "./region-fixture";
import { similarRegions } from "@solid-imager/backend/services/similar-regions";
import { queueRegionTags } from "@solid-imager/backend/jobs/region-tagging";
import { retryPayload } from "@solid-imager/backend/jobs/job-payloads";

// Runs last in the isolated PG18 process. Fail the upload after checkpointing,
// before any application file or AI provider could be accessed.
export async function checkJsonbBindings(root: string) {
	const client = db.$client;
	assert.ok(client instanceof SQL);
	try {
		const [cluster] = await client`show data_directory`;
		assert.equal(cluster.data_directory, join(root, "pgdata"));
		services.registerConfigService(new ServerConfigService());
		const { sourceId, regions, anchor, seed } = regionFixture();
		await seed(root);
		await checkRegistration(root, sourceId, anchor.mediaId);
		const results = await similarRegions({ ...anchor, topK: 1 });
		assert.deepEqual(
			results.matches.map((row) => row.id),
			[regions[1]],
		);
		const targets = [
			{ mediaId: anchor.mediaId, id: anchor.id, revision: anchor.revision },
		];
		const first = await queueRegionTags({ targets });
		assert.equal(first.length, 1);
		assert.deepEqual(await queueRegionTags({ targets }), first);

		const names = ['作者 "one"', "作家'二"];
		const authors = await AuthorRepository.findOrCreateBulk(
			names.map((name) => ({ name, accountId: null })),
		);
		assert.deepEqual(
			authors.map((author) => author.name),
			names,
		);
		const name = "binding_check";
		await db.insert(tagDictionaryTags).values({
			name,
			category: 0,
			postCount: 1,
			japanese: "波状",
			aliases: ["wave_alias"],
			searchText: name,
		});
		const matches = await TagDictionaryRepository.matchNames([
			"波状",
			"wave_alias",
			"unknown",
		]);
		assert.deepEqual(
			matches,
			new Map([
				["波状", name],
				["wave_alias", name],
			]),
		);
		await db.delete(tagDictionaryTags).where(eq(tagDictionaryTags.name, name));

		await mock.module("@solid-imager/backend/services/media-service", () => ({
			MediaService: {
				uploadMedia: async () => {
					throw new Error("checkpoint written");
				},
			},
		}));
		const { reserveImportFiles } =
			await import("@solid-imager/backend/services/import-submission");
		const { submitBatchUpload } =
			await import("@solid-imager/backend/services/import-submission-retry");
		const filename = '画像 "a".png';
		const {
			jobId,
			reservations: [id],
		} = await reserveImportFiles(sourceId, [filename], "import_upload");
		await assert.rejects(
			submitBatchUpload(sourceId, id, new File(["image"], filename), {
				overwrite: true,
			}),
			/checkpoint written/,
		);
		const [stored] = await db
			.select({ kind: sql<string>`jsonb_typeof(payload->'uploadInput')` })
			.from(activeRuns)
			.where(eq(activeRuns.id, id));
		assert.equal(stored.kind, "object");
		// Emulate an old failed upload. Retrying must keep the original checkpoint usable.
		await db
			.update(activeRuns)
			.set({
				payload: sql`jsonb_set(payload,'{uploadInput}',to_jsonb(payload->>'uploadInput'))`,
			})
			.where(eq(activeRuns.id, id));
		assert.ok(await JobRepository.retryFailedBatch(jobId));
		const [reopened] = await JobRepository.claimPending(1, {
			includeTypes: ["import_upload"],
		});
		assert.equal(reopened.id, id);
		const upload = retryPayload.assert(reopened.payload).uploadInput;
		assert.equal(upload?.options.filename, filename);
		assert.equal(upload?.options.overwrite, true);
		console.log(
			"Bun.SQL jsonb: crop search, tag deduplication, authors, dictionary and upload checkpoint passed",
		);
	} finally {
		await client.close();
	}
}
