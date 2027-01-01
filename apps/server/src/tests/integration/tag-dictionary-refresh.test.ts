import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@solid-imager/backend/db";
import {
	DrizzleCharacterRepository,
	IpRepository,
	JobRepository,
} from "@solid-imager/backend/db/repositories";
import {
	processTagDictionaryRefresh,
	syncExistingCharacterIpsFromDictionary,
} from "@solid-imager/backend/services/tag-dictionary-service";
import {
	ATTRIBUTES_VERSION,
	CHARACTER_IPS_VERSION,
	WIKI_VERSION,
} from "@solid-imager/backend/services/tag-dictionary-sources";
import { TAG_DICTIONARY_JOB } from "@solid-imager/core/tags";
import { activeRuns } from "@solid-imager/db";
import * as schema from "@solid-imager/db/schema";

const { withCharacterIpsSnapshotMock, readDictionaryCharacterIpsMock } =
	vi.hoisted(() => ({
		withCharacterIpsSnapshotMock: vi.fn<
			<T>(consume: (filename: string) => Promise<T>) => Promise<T>
		>((consume) => consume("/tmp/mock-character-ips.csv")),
		readDictionaryCharacterIpsMock: vi.fn(async function* () {
			yield [
				{ characterName: "retry_heroine", ipName: "manual_ip" },
				{ characterName: "retry_heroine", ipName: "dict_only_ip" },
			];
		}),
	}));

vi.mock(
	"@solid-imager/backend/services/tag-dictionary-sources",
	async (importOriginal) => {
		const actual =
			await importOriginal<
				typeof import("@solid-imager/backend/services/tag-dictionary-sources")
			>();
		return {
			...actual,
			withCharacterIpsSnapshot: withCharacterIpsSnapshotMock,
			readDictionaryCharacterIps: readDictionaryCharacterIpsMock,
		};
	},
);

const TAGS_VERSION = "2026-11-16T11:00:00Z";

async function claimRefreshJob() {
	await JobRepository.createIfUnique({
		type: TAG_DICTIONARY_JOB,
		payload: { trigger: "manual" },
	});
	const [running] = await JobRepository.claimPending(1, {
		includeTypes: [TAG_DICTIONARY_JOB],
	});
	if (!running) {
		throw new Error("Expected claimed tag dictionary refresh job");
	}
	return running;
}

describe("processTagDictionaryRefresh character_ips sync retry", () => {
	beforeEach(async () => {
		withCharacterIpsSnapshotMock.mockClear();
		readDictionaryCharacterIpsMock.mockClear();
		withCharacterIpsSnapshotMock.mockImplementation((consume) =>
			consume("/tmp/mock-character-ips.csv"),
		);
		readDictionaryCharacterIpsMock.mockImplementation(async function* () {
			yield [
				{ characterName: "retry_heroine", ipName: "manual_ip" },
				{ characterName: "retry_heroine", ipName: "dict_only_ip" },
			];
		});

		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: string | URL) => {
				const url = String(input);
				if (url.endsWith("/meta.json")) {
					return Response.json({
						generated_at: TAGS_VERSION,
						tag_count_total: 2,
					});
				}
				throw new Error(`Unexpected fetch URL: ${url}`);
			}),
		);

		await db.insert(schema.tagDictionaryTags).values([
			{
				name: "manual_ip",
				category: 3,
				postCount: 100,
				japanese: null,
				aliases: [],
				searchText: "manual ip",
			},
			{
				name: "dict_only_ip",
				category: 3,
				postCount: 200,
				japanese: null,
				aliases: [],
				searchText: "dict only ip",
			},
		]);
	});

	afterEach(async () => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
		await db.delete(activeRuns);
		await db.delete(schema.mediaSources);
		await db.delete(schema.characters);
		await db.delete(schema.ips);
		await db.delete(schema.tagDictionaryCharacterIps);
		await db.delete(schema.tagDictionaryTags);
		await db.delete(schema.tagDictionarySnapshots);
	});

	it("skips downloading character_ips when already installed yet still syncs existing characters", async () => {
		await db.insert(schema.tagDictionarySnapshots).values([
			{ source: "tags", version: TAGS_VERSION, count: 2 },
			{ source: "wiki", version: WIKI_VERSION, count: 1 },
			{ source: "attributes", version: ATTRIBUTES_VERSION, count: 1 },
			{ source: "character_ips", version: CHARACTER_IPS_VERSION, count: 2 },
		]);
		await db.insert(schema.tagDictionaryCharacterIps).values([
			{ characterName: "retry_heroine", ipName: "manual_ip" },
			{ characterName: "retry_heroine", ipName: "dict_only_ip" },
		]);

		const [source] = await db
			.insert(schema.mediaSources)
			.values({
				name: "Sync Retry Source",
				type: "local",
				connectionInfo: { path: "/isolated-retry" },
			})
			.returning();
		const [media] = await db
			.insert(schema.medias)
			.values({
				mediaSourceId: source.id,
				fileName: "sample.png",
				filePath: "sample.png",
				mediaType: "image",
				width: 10,
				height: 10,
			})
			.returning();

		const manualIp = await IpRepository.create({
			name: "manual_ip",
			description: "",
			source: "manual",
		});
		const heroine = await DrizzleCharacterRepository.create({
			name: "retry_heroine",
			description: "",
			source: "manual",
			ipIds: [manualIp.id],
		});

		const job = await claimRefreshJob();
		await processTagDictionaryRefresh(job);

		expect(withCharacterIpsSnapshotMock).not.toHaveBeenCalled();

		const dictOnlyIp = await IpRepository.findByName("dict_only_ip");
		expect(dictOnlyIp).not.toBeNull();
		const links = await db
			.select()
			.from(schema.characterIps)
			.where(eq(schema.characterIps.characterId, heroine.id));
		expect(links).toHaveLength(2);
		expect(links).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					characterId: heroine.id,
					ipId: manualIp.id,
					source: "manual",
				}),
				expect.objectContaining({
					characterId: heroine.id,
					ipId: dictOnlyIp?.id,
					source: "dictionary",
				}),
			]),
		);

		const mediaIpRows = await db
			.select()
			.from(schema.mediaIps)
			.where(eq(schema.mediaIps.mediaId, media.id));
		expect(mediaIpRows).toEqual([]);
	});

	it("retries character IP synchronization on the next refresh after a post-replace sync failure", async () => {
		await db.insert(schema.tagDictionarySnapshots).values([
			{ source: "tags", version: TAGS_VERSION, count: 2 },
			{ source: "wiki", version: WIKI_VERSION, count: 1 },
			{ source: "attributes", version: ATTRIBUTES_VERSION, count: 1 },
		]);

		const manualIp = await IpRepository.create({
			name: "manual_ip",
			description: "",
			source: "manual",
		});
		const heroine = await DrizzleCharacterRepository.create({
			name: "retry_heroine",
			description: "",
			source: "manual",
			ipIds: [manualIp.id],
		});

		const updateSpy = vi
			.spyOn(DrizzleCharacterRepository, "updateIpsBulk")
			.mockRejectedValueOnce(new Error("transient sync failure"));

		const firstJob = await claimRefreshJob();
		await expect(processTagDictionaryRefresh(firstJob)).rejects.toThrow(
			"Tag dictionary refresh failed: character_ips",
		);
		expect(withCharacterIpsSnapshotMock).toHaveBeenCalledTimes(1);
		expect(updateSpy).toHaveBeenCalledTimes(1);

		// Snapshot version is already recorded as installed even though sync failed.
		const snapshots = await db.select().from(schema.tagDictionarySnapshots);
		expect(snapshots).toContainEqual(
			expect.objectContaining({
				source: "character_ips",
				version: CHARACTER_IPS_VERSION,
				count: 2,
			}),
		);
		expect(
			await db
				.select()
				.from(schema.characterIps)
				.where(eq(schema.characterIps.characterId, heroine.id)),
		).toEqual([
			expect.objectContaining({ ipId: manualIp.id, source: "manual" }),
		]);

		await JobRepository.finishAttempt(
			firstJob.id,
			firstJob.attemptCount ?? 0,
			{ status: "failed", error: "transient sync failure" },
			firstJob.claimToken,
		);

		const secondJob = await claimRefreshJob();
		await processTagDictionaryRefresh(secondJob);

		expect(withCharacterIpsSnapshotMock).toHaveBeenCalledTimes(1);
		expect(updateSpy).toHaveBeenCalledTimes(2);

		const dictOnlyIp = await IpRepository.findByName("dict_only_ip");
		expect(dictOnlyIp).not.toBeNull();
		const links = await db
			.select()
			.from(schema.characterIps)
			.where(eq(schema.characterIps.characterId, heroine.id));
		expect(links).toHaveLength(2);
		expect(links).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ ipId: manualIp.id, source: "manual" }),
				expect.objectContaining({
					ipId: dictOnlyIp?.id,
					source: "dictionary",
				}),
			]),
		);
	});

	it("bounds dictionary writes by link count even for a single character", async () => {
		const heroine = await DrizzleCharacterRepository.create({
			name: "many_ips",
			description: "",
			source: "manual",
		});
		await db.insert(schema.tagDictionaryCharacterIps).values(
			Array.from({ length: 2001 }, (_, i) => ({
				characterName: "many_ips",
				ipName: "series_" + i,
			})),
		);
		const update = vi.spyOn(DrizzleCharacterRepository, "updateIpsBulk");
		await syncExistingCharacterIpsFromDictionary();
		expect(
			update.mock.calls.map(
				([rows]) => rows.flatMap((row) => row.ipIds).length,
			),
		).toEqual([2000, 1]);
		expect(
			await db
				.select()
				.from(schema.characterIps)
				.where(eq(schema.characterIps.characterId, heroine.id)),
		).toHaveLength(2001);
	});

	it("aborts syncExistingCharacterIpsFromDictionary before mutating DB when the claim guard returns false", async () => {
		await db
			.insert(schema.tagDictionaryCharacterIps)
			.values([{ characterName: "retry_heroine", ipName: "dict_only_ip" }]);
		const heroine = await DrizzleCharacterRepository.create({
			name: "retry_heroine",
			description: "",
			source: "manual",
		});

		const findOrCreateSpy = vi.spyOn(IpRepository, "findOrCreateBulk");
		const updateSpy = vi.spyOn(DrizzleCharacterRepository, "updateIpsBulk");

		await syncExistingCharacterIpsFromDictionary(() => Promise.resolve(false));

		expect(findOrCreateSpy).not.toHaveBeenCalled();
		expect(updateSpy).not.toHaveBeenCalled();
		expect(await IpRepository.findByName("dict_only_ip")).toBeNull();
		expect(
			await db
				.select()
				.from(schema.characterIps)
				.where(eq(schema.characterIps.characterId, heroine.id)),
		).toEqual([]);
	});
});
