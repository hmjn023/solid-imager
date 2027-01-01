import {
	danbooruPostToDownloadItem,
	type DanbooruPost,
	type DanbooruSearch,
	type DanbooruSearchResult,
} from "@solid-imager/core/danbooru";
import type { ViewerBatchOptions } from "../external-viewer/bulk-import";
import type { DownloadItem } from "@solid-imager/core/media";

export type DanbooruImportTarget = { posts: DanbooruPost[] } | { tags: string };
export type DanbooruBatchSearch = (
	input: DanbooruSearch,
	signal: AbortSignal,
) => Promise<DanbooruSearchResult>;

const PAGE_SIZE = 100;
const LAST_PAGE = 1000;

// Commit the page cursor and deduplication keys only after the inbox acknowledges the batch.
export function createDanbooruBatch(target: DanbooruImportTarget) {
	const ids = new Set<number>();
	const urls = new Set<string>();
	let added = 0,
		skipped = 0,
		page = 1;
	return async function enqueue(
		options: ViewerBatchOptions & { search: DanbooruBatchSearch },
	) {
		const { signal, project } = options;
		for (; page <= LAST_PAGE; page++) {
			signal.throwIfAborted();
			const offset = (page - 1) * PAGE_SIZE;
			const { posts, hasNextPage } =
				"posts" in target
					? {
							posts: target.posts.slice(offset, offset + PAGE_SIZE),
							hasNextPage: target.posts.length > offset + PAGE_SIZE,
						}
					: await options.search(
							{ tags: target.tags, page, limit: PAGE_SIZE },
							signal,
						);
			signal.throwIfAborted();
			const items: DownloadItem[] = [];
			const pageIds = new Set<number>();
			const pageUrls = new Set<string>();
			for (const post of posts) {
				if (ids.has(post.id) || pageIds.has(post.id)) continue;
				const item = danbooruPostToDownloadItem(post);
				if (
					!item?.targetUrl ||
					urls.has(item.targetUrl) ||
					pageUrls.has(item.targetUrl)
				)
					continue;
				pageIds.add(post.id);
				pageUrls.add(item.targetUrl);
				if (project) item.projects = [{ name: project }];
				items.push(item);
			}
			const count = items.length ? await options.addBatch(items) : 0;
			for (const id of pageIds) ids.add(id);
			for (const url of pageUrls) urls.add(url);
			added += count;
			skipped += posts.length - count;
			options.onProgress({ added, skipped });
			if (!hasNextPage)
				return {
					added,
					skipped,
					limited:
						"tags" in target &&
						page === LAST_PAGE &&
						posts.length === PAGE_SIZE,
				};
		}
		return { added, skipped, limited: true };
	};
}
