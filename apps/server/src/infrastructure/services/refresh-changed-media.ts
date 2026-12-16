import path from "node:path";
import { MediaRepository } from "../db/repositories";
import { RealtimeEventBus } from "../events/realtime-event-bus";
import { services } from "../service-registry";
import { ServerMediaStorage } from "../storage/server-media-storage";
import {
	applySourceChange,
	type PathChange,
	type Scan,
} from "./source-sync-lease";

export async function refreshChangedMedia(
	mediaSourceId: string,
	mediaId: string,
	basePath: string,
	change: PathChange,
	scan?: Scan,
) {
	const relativePath = change.filePath;
	// Update file metadata (size, dimensions, mtime)
	const fileMetadata = await ServerMediaStorage.getFileMetadata(
		path.join(basePath, relativePath),
	);
	const persist = async () => {
		await MediaRepository.update(mediaId, {
			width: fileMetadata.width,
			height: fileMetadata.height,
			fileSize: fileMetadata.size,
			modifiedAt: fileMetadata.modifiedAt,
		});

		// Queue processMedia job for thumbnail regeneration and metadata re-extraction
		const jobRepo = services.getJobRepository();
		if (jobRepo.requestMediaProcessing)
			await jobRepo.requestMediaProcessing(mediaSourceId, mediaId, {
				refresh: true,
			});
		else
			await jobRepo.create({
				type: "processMedia",
				mediaSourceId,
				payload: {
					mediaId,
					sourcePath: basePath,
				},
			});
	};
	if (!(await applySourceChange(change, persist, scan))) return;

	// Notify
	RealtimeEventBus.publishSource(mediaSourceId, "media-changed", {
		mediaId,
		filePath: relativePath,
	});
}
