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

type RelationClient = {
	[K in ManagerCrudEntityType]: Pick<MediaRuntimeClient[K], "addToMedia">;
};

// Serialize writes to the same media (a character can also link its IP).
// Limit concurrent media and retain only failed pairs for retry.
export async function addMediaRelations(
	client: RelationClient,
	updates: RelationUpdate[],
	progress: (completed: number) => void,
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
							await client.characters.addToMedia({
								mediaId,
								characterId: target.id,
							});
							break;
						case "ips":
							await client.ips.addToMedia({ mediaId, ipId: target.id });
							break;
						case "projects":
							await client.projects.addToMedia({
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
