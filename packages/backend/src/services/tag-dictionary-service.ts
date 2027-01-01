import { DictionarySnapshotChangedError } from "../jobs/job-retry";
import type { Job } from "@solid-imager/core/jobs";
import { PROVENANCE } from "@solid-imager/core/shared";
import {
	canonicalTagName,
	tagDictionaryJobPayloadSchema,
	type TagDictionarySource,
} from "@solid-imager/core/tags";
import {
	DrizzleCharacterRepository,
	IpRepository,
	JobRepository,
	TagDictionaryRepository,
} from "../db/repositories";
import { notifyJob } from "../events/state-notifications";
import { logger } from "../logger";
import { services } from "../service-registry";
import { danbooruService } from "./danbooru-service";
import {
	ATTRIBUTES_VERSION,
	CHARACTER_IPS_VERSION,
	fetchDictionaryAttributes,
	fetchDictionaryTags,
	fetchTagDictionaryVersion,
	readDictionaryAttributes,
	readDictionaryCharacterIps,
	readDictionaryWiki,
	WIKI_VERSION,
	withCharacterIpsSnapshot,
	withWikiSnapshot,
} from "./tag-dictionary-sources";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const DICTIONARY_SOURCE_COUNT = 4;
const DICTIONARY_BATCH_SIZE = 2000;

export async function queueTagDictionaryRefresh(
	trigger: "manual" | "automatic",
) {
	const now = Date.now();
	const jobId = await TagDictionaryRepository.queueRefresh(
		trigger === "automatic"
			? {
					trigger,
					completedBefore: new Date(now - 7 * DAY_MS),
					retryBefore: new Date(now - DAY_MS),
				}
			: { trigger },
	);
	if (jobId) {
		notifyJob("job-progress", {
			jobId,
			created: true,
			processed: 0,
			total: DICTIONARY_SOURCE_COUNT,
		});
	}
	return { jobId };
}

/** Automatic checks begin after the user initializes the dictionary. */
export function startTagDictionarySchedule() {
	let pending: Promise<void> | undefined;
	const tick = () => {
		pending ??= queueTagDictionaryRefresh("automatic")
			.then(
				() => {},
				(err) => logger.warn({ err }, "Scheduled tag dictionary check failed"),
			)
			.finally(() => {
				pending = undefined;
			});
	};
	tick();
	const timer = setInterval(tick, HOUR_MS);
	timer.unref();
	return async () => {
		clearInterval(timer);
		await pending;
	};
}

export async function processTagDictionaryRefresh(job: Job) {
	tagDictionaryJobPayloadSchema.assert(job.payload);
	notifyJob("job-progress", {
		jobId: job.id,
		processed: 0,
		total: DICTIONARY_SOURCE_COUNT,
	});
	const { snapshots } = await TagDictionaryRepository.status();
	const attempt = {
		id: job.id,
		number: job.attemptCount ?? 0,
		claimToken: job.claimToken,
	};
	const isCurrentAttempt = async () => {
		const current = await JobRepository.findById(job.id);
		return (
			current?.status === "in_progress" &&
			current.attemptCount === attempt.number &&
			current.claimToken === attempt.claimToken &&
			!current.cancelRequestedAt
		);
	};
	const failures: TagDictionarySource[] = [];
	const causes: unknown[] = [];
	const installed = new Map(
		snapshots.map(({ source, version }) => [source, version]),
	);
	let processed = 0;
	const sync = async (
		source: TagDictionarySource,
		refresh: () => Promise<void>,
	) => {
		if (!(await isCurrentAttempt())) return false;
		try {
			await refresh();
		} catch (err) {
			if (!(await isCurrentAttempt())) return false;
			logger.warn(
				{ err, source, jobId: job.id },
				"Tag dictionary source refresh failed",
			);
			failures.push(source);
			causes.push(err);
		}
		processed++;
		notifyJob("job-progress", {
			jobId: job.id,
			processed,
			total: DICTIONARY_SOURCE_COUNT,
			failed: failures.length,
		});
		return true;
	};
	if (
		!(await sync("tags", async () => {
			const { version, count } = await fetchTagDictionaryVersion();
			const current = installed.get("tags");
			if (!current || Date.parse(current) < Date.parse(version)) {
				const rows = await fetchDictionaryTags(count);
				if (!(await isCurrentAttempt())) return;
				const verified = await fetchTagDictionaryVersion();
				if (verified.version !== version || verified.count !== count) {
					throw new DictionarySnapshotChangedError(
						"Tag snapshot changed during download",
					);
				}
				await TagDictionaryRepository.replace(
					{ source: "tags", rows },
					version,
					attempt,
				);
			}
			await TagDictionaryRepository.reconcileLegacy(attempt);
		}))
	)
		return;
	if (
		!(await sync("wiki", async () => {
			if (installed.get("wiki") === WIKI_VERSION) return;
			await withWikiSnapshot((filename) =>
				TagDictionaryRepository.replace(
					{
						source: "wiki",
						rows: readDictionaryWiki(filename),
					},
					WIKI_VERSION,
					attempt,
				),
			);
		}))
	)
		return;
	if (
		!(await sync("attributes", async () => {
			if (installed.get("attributes") === ATTRIBUTES_VERSION) return;
			const lines = await fetchDictionaryAttributes();
			await TagDictionaryRepository.replace(
				{
					source: "attributes",
					rows: readDictionaryAttributes(lines),
				},
				ATTRIBUTES_VERSION,
				attempt,
			);
		}))
	)
		return;
	if (
		!(await sync("character_ips", async () => {
			if (installed.get("character_ips") !== CHARACTER_IPS_VERSION) {
				await withCharacterIpsSnapshot((filename) =>
					TagDictionaryRepository.replace(
						{
							source: "character_ips",
							rows: readDictionaryCharacterIps(filename),
						},
						CHARACTER_IPS_VERSION,
						attempt,
					),
				);
			}
			if (!(await isCurrentAttempt())) return;
			await syncExistingCharacterIpsFromDictionary(isCurrentAttempt);
		}))
	)
		return;
	if (failures.length)
		throw new AggregateError(
			causes,
			`Tag dictionary refresh failed: ${failures.join(", ")}`,
		);
}

/** Link existing library characters to dictionary IPs without overwriting manual links or touching media_ips. */
export async function syncExistingCharacterIpsFromDictionary(
	assertCurrentAttempt: () => Promise<boolean> = () => Promise.resolve(true),
): Promise<void> {
	const existingCharacters = await DrizzleCharacterRepository.findAll();
	if (existingCharacters.length === 0) return;

	const charNames = existingCharacters.map((char) => char.name);
	const dictionaryIpsByChar =
		await TagDictionaryRepository.findCharacterIps(charNames);
	if (dictionaryIpsByChar.size === 0) return;

	const allIpNames = [
		...new Set(
			[...dictionaryIpsByChar.values()]
				.flat()
				.map((name) => name.trim())
				.filter((name) => name.length > 0),
		),
	];
	if (allIpNames.length === 0) return;

	const ipIdByName = new Map<string, string>();
	for (
		let start = 0;
		start < allIpNames.length;
		start += DICTIONARY_BATCH_SIZE
	) {
		if (!(await assertCurrentAttempt())) return;
		const ips = await IpRepository.findOrCreateBulk(
			allIpNames.slice(start, start + DICTIONARY_BATCH_SIZE),
			PROVENANCE.DICTIONARY,
		);
		for (const ip of ips) ipIdByName.set(ip.name, ip.id);
	}

	// Count links, not characters: one character can exhaust a statement's parameter budget.
	const updates: Array<{ id: string; ipIds: string[] }> = [];
	let links = 0;
	async function flush() {
		if (!(await assertCurrentAttempt())) return false;
		await DrizzleCharacterRepository.updateIpsBulk(
			updates.splice(0),
			PROVENANCE.DICTIONARY,
		);
		links = 0;
		return true;
	}
	for (const char of existingCharacters) {
		const names = dictionaryIpsByChar.get(char.name);
		if (!names?.length) continue;
		const ipIds = [
			...new Set(
				names
					.map((name) => ipIdByName.get(name.trim()))
					.filter((id) => id !== undefined),
			),
		];
		for (let start = 0; start < ipIds.length;) {
			const batch = ipIds.slice(start, start + DICTIONARY_BATCH_SIZE - links);
			updates.push({ id: char.id, ipIds: batch });
			links += batch.length;
			start += batch.length;
			if (links === DICTIONARY_BATCH_SIZE && !(await flush())) return;
		}
	}
	if (links) await flush();
}

export async function getTagDictionaryDetail(input: string) {
	const name = canonicalTagName(input);
	const entry = await TagDictionaryRepository.detail(name);
	if (
		!entry ||
		entry.body ||
		!services.getConfigService().getConfig().tagDictionary.fetchMissingWiki
	) {
		return entry;
	}
	try {
		const page = await danbooruService.wikiPage(entry.name);
		return page
			? {
					...entry,
					body: page.body.trim() || null,
					wikiNames: page.other_names,
					wikiUpdatedAt: new Date(page.updated_at).toISOString(),
					wikiSource: "danbooru" as const,
				}
			: entry;
	} catch {
		return entry;
	}
}
