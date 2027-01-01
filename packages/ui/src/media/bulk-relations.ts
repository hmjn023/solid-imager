import type { ManagerCrudEntityType } from "../hooks/manager-page.types";
import type { MediaRuntimeClient } from "./media-runtime-context";

export type RelationTarget = {
	kind: ManagerCrudEntityType;
	id: string;
	name: string;
};
export type RelationUpdate = {
	mediaId: string;
	targets: readonly RelationTarget[];
};

export type RelationSelection = RelationTarget & { unlink?: boolean };
export type LinkedTarget = RelationTarget & { mediaIds: Set<string> };

export async function linkedTargets(
	client: Pick<MediaRuntimeClient, ManagerCrudEntityType>,
	kind: ManagerCrudEntityType,
	ids: string[],
	signal: AbortSignal,
) {
	const byId = new Map<string, LinkedTarget>();
	const queue = ids.values();
	async function worker() {
		for (const mediaId of queue) {
			signal.throwIfAborted();
			const items = await client[kind].listForMedia({ mediaId }, { signal });
			for (const { id, name } of items) {
				const target = byId.get(id) ?? {
					id,
					name,
					kind,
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

type RelationClient = {
	[K in ManagerCrudEntityType]: Pick<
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
) {
	const failed: RelationUpdate[] = [];
	let completed = 0;
	const queue = updates.values();
	async function worker() {
		for (const { mediaId, targets } of queue) {
			const pending: RelationTarget[] = [];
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
