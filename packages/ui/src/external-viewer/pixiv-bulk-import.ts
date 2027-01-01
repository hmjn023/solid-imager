import {
	pixivDownloadItem,
	type PixivArtwork,
	type PixivCard,
	type PixivSearchResult,
} from "@solid-imager/core/external-viewer";
import type { ViewerBatch } from "./bulk-import";

type PixivBatchSource = {
	selected?: PixivCard[];
	queued?: (post: PixivCard) => boolean;
	search: (page: number, signal: AbortSignal) => Promise<PixivSearchResult>;
	artwork: (id: number, signal: AbortSignal) => Promise<PixivArtwork>;
};
const LAST_PAGE = 1000;

// Keep the current search page until all its works have been acknowledged.
// A transient failure can then resume at the same work without replaying others.
export function createPixivBatch(source: PixivBatchSource): ViewerBatch {
	const seen = new Set<number>();
	let page = 1,
		index = 0,
		added = 0,
		skipped = 0;
	let current: Pick<PixivSearchResult, "posts" | "hasNextPage"> | undefined =
		source.selected && { posts: source.selected, hasNextPage: false };
	return async ({ signal, project, addBatch, onProgress }) => {
		for (;;) {
			signal.throwIfAborted();
			current ??= await source.search(page, signal);
			signal.throwIfAborted();
			for (; index < current.posts.length; index++) {
				signal.throwIfAborted();
				const post = current.posts[index];
				const { id } = post;
				if (seen.has(id) || source.queued?.(post)) {
					skipped += post.pageCount;
					onProgress({ added, skipped });
					continue;
				}
				const work = await source
					.artwork(id, signal)
					.catch((error: unknown) => {
						if (
							error instanceof Error &&
							"code" in error &&
							error.code === "NOT_FOUND"
						)
							return null;
						throw error;
					});
				signal.throwIfAborted();
				const pages = work
					? work.isAnimation
						? 1
						: work.pages.length
					: post.pageCount;
				const items = [];
				if (work)
					for (let i = 0; i < pages; i++) {
						const item = pixivDownloadItem(work, i);
						if (!item) continue;
						if (project) item.projects = [{ name: project }];
						items.push(item);
					}
				const count = items.length ? await addBatch(items) : 0;
				seen.add(id);
				added += count;
				skipped += pages - count;
				onProgress({ added, skipped });
			}
			if (!current.hasNextPage || page === LAST_PAGE)
				return { added, skipped, limited: page === LAST_PAGE };
			page++;
			index = 0;
			current = undefined;
		}
	};
}
