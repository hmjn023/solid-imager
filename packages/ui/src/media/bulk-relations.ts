import { t } from "@solid-imager/i18n";
import type { ManagerCrudEntityType } from "../hooks/manager-page.types";
import type { MediaRuntimeClient } from "./media-runtime-context";

export type RelationTarget = {
	kind: ManagerCrudEntityType;
	ips?: readonly { name: string }[];
	id: string;
	name: string;
};
export type RelationUpdate = {
	mediaId: string;
	targets: readonly RelationTarget[];
};

export type RelationSelection = RelationTarget & { unlink?: boolean };
export type LinkedTarget = RelationTarget & { mediaIds: Set<string> };

export type MediaSources = ReadonlyMap<string, string>;
type TagClient = Pick<
	MediaRuntimeClient["media"],
	"getTags" | "updatePositiveTags"
>;
async function positiveTags(
	client: TagClient,
	mediaId: string,
	sources: MediaSources,
	signal?: AbortSignal,
) {
	const sourceId = sources.get(mediaId);
	if (!sourceId) throw new Error(t("searchQuery.mediaSourceIDIsRequired"));
	const tags = await client.getTags({ sourceId, mediaId }, { signal });
	return {
		sourceId,
		expected: tags
			.filter((tag) => tag.type === "positive")
			.map(({ id, name }) => ({ id, name })),
	};
}

// Apply all selected tags in one guarded edit, preserving unrelated and negative tags.
async function editTags(
	client: TagClient,
	mediaId: string,
	sources: MediaSources,
	targets: RelationTarget[],
	unlink: boolean,
) {
	const { sourceId, expected } = await positiveTags(client, mediaId, sources);
	const names = new Set(expected.map((tag) => tag.name));
	if (unlink) {
		const removed = new Set(targets.map((tag) => tag.id));
		for (const tag of expected) if (removed.has(tag.id)) names.delete(tag.name);
	} else {
		for (const tag of targets) names.add(tag.name);
	}
	if (names.size === expected.length) return;
	await client.updatePositiveTags({
		mediaId,
		mediaSourceId: sourceId,
		expected,
		entries: [...names].map((name) => ({ name, fromDictionary: false })),
	});
}

export async function linkedTargets(
	client: Pick<
		MediaRuntimeClient,
		Exclude<ManagerCrudEntityType, "tags"> | "media"
	>,
	kind: RelationTarget["kind"],
	ids: string[],
	signal: AbortSignal,
	sources: MediaSources,
) {
	const byId = new Map<string, LinkedTarget>();
	const queue = ids.values();
	async function worker() {
		for (const mediaId of queue) {
			signal.throwIfAborted();
			const items: Omit<RelationTarget, "kind">[] =
				kind === "tags"
					? (await positiveTags(client.media, mediaId, sources, signal))
							.expected
					: await client[kind].listForMedia({ mediaId }, { signal });
			for (const item of items) {
				const { id, name } = item;
				const target = byId.get(id) ?? {
					id,
					name,
					kind,
					...(item.ips?.length ? { ips: item.ips } : {}),
					mediaIds: new Set<string>(),
				};
				target.mediaIds.add(mediaId);
				byId.set(id, target);
			}
		}
	}
	await Promise.all(Array.from({ length: Math.min(4, ids.length) }, worker));
	return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function removalUpdates(
	ids: string[],
	targets: LinkedTarget[],
): RelationUpdate[] {
	return ids
		.map((mediaId) => ({
			mediaId,
			targets: targets.filter((t) => t.mediaIds.has(mediaId)),
		}))
		.filter((update) => update.targets.length > 0);
}

type RelationClient = { media: TagClient } & {
	[K in Exclude<ManagerCrudEntityType, "tags">]: Pick<
		MediaRuntimeClient[K],
		"addToMedia" | "removeFromMedia"
	>;
};

// Serialize writes to the same media (a character can also link its IP).
// Limit concurrent media and retain only failed pairs for retry.
export async function updateMediaRelations(
	client: RelationClient,
	updates: RelationUpdate[],
	progress: (completed: number) => void,
	method: "addToMedia" | "removeFromMedia",
	sources: MediaSources,
) {
	const failed: RelationUpdate[] = [];
	let completed = 0;
	const queue = updates.values();
	async function worker() {
		for (const { mediaId, targets } of queue) {
			const pending: RelationTarget[] = [];
			const tags = targets.filter((t) => t.kind === "tags");
			if (tags.length) {
				try {
					await editTags(
						client.media,
						mediaId,
						sources,
						tags,
						method === "removeFromMedia",
					);
				} catch {
					pending.push(...tags);
				}
			}
			for (const target of targets) {
				try {
					switch (target.kind) {
						case "characters":
							await client.characters[method]({
								mediaId,
								characterId: target.id,
							});
							break;
						case "ips":
							await client.ips[method]({ mediaId, ipId: target.id });
							break;
						case "projects":
							await client.projects[method]({
								mediaId,
								projectId: target.id,
							});
							break;
					}
				} catch {
					pending.push(target);
				}
			}
			if (pending.length) failed.push({ mediaId, targets: pending });
			progress(++completed);
		}
	}
	await Promise.all(
		Array.from({ length: Math.min(4, updates.length) }, worker),
	);
	return failed;
}
