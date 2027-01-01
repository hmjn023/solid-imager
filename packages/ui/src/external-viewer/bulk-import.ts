import type { DownloadItem } from "@solid-imager/core/media";
export type ViewerProgress = { added: number; skipped: number };
export type ViewerBatchOptions = {
	addBatch: (items: DownloadItem[]) => Promise<number>;
	project?: string;
	signal: AbortSignal;
	onProgress: (progress: ViewerProgress) => void;
};
export type ViewerBatch = (
	options: ViewerBatchOptions,
) => Promise<ViewerProgress & { limited: boolean }>;
