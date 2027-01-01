import {
	createBulkSelection,
	BulkToolbar,
} from "../external-viewer/bulk-toolbar";
import type { ViewerBulkOperations } from "../external-viewer/bulk-import-dialog";
import {
	createDanbooruBatch,
	type DanbooruBatchSearch,
} from "../danbooru/bulk-import";
import { getDanbooruMediaType } from "@solid-imager/core/danbooru";
import { t } from "@solid-imager/i18n";
import type {
	DanbooruPost,
	DanbooruSearchResult,
} from "@solid-imager/core/danbooru";
import type {
	ExternalSearch,
	ViewerTag,
} from "@solid-imager/core/external-viewer";
import { useObservedQuery } from "../utils/observe-query";
import { createSignal, onSettled, untrack } from "solid-js";
import { DanbooruPostDetail } from "../external-viewer/danbooru-post-detail";

import {
	danbooruRatingLabel,
	danbooruThumbnailHref,
} from "../external-viewer/post-media";
import { createViewerSearch } from "../external-viewer/use-viewer-search";
import { viewerPostQueryOptions } from "../external-viewer/query-options";
import {
	ViewerWorkspace,
	type ViewerNavigation,
} from "../external-viewer/workspace";

export type DanbooruScreenProps = ViewerNavigation &
	ViewerBulkOperations & {
		searchBatch: DanbooruBatchSearch;
		apiBase: () => string;
		search: (input: ExternalSearch) => Promise<DanbooruSearchResult>;
		getPost: (id: number) => Promise<DanbooruPost>;
		suggestTags: (query: string) => Promise<ViewerTag[]>;
	};

export function DanbooruScreen(props: DanbooruScreenProps) {
	const [mounted, setMounted] = createSignal(false);
	onSettled(() => {
		setMounted(true);
	});
	const browse = createViewerSearch(
		"danbooru",
		(input) => props.search(input),
		undefined,
		() => props.selectedPostId,
	);
	const posts = () => browse.state().data?.posts ?? [];
	function unavailable(post: DanbooruPost) {
		if (!post.fileUrl || !getDanbooruMediaType(post.fileExt))
			return t("viewerBulk.unsupported");
		const state = props.imports.state(post.fileUrl);
		if (state)
			return state === "queued"
				? t("detail.alreadyInImportInbox")
				: t("detail.adding");
	}
	const bulk = createBulkSelection(posts, browse.committedTags, unavailable);
	const detail = useObservedQuery(() => {
		const id = props.selectedPostId;
		return {
			...viewerPostQueryOptions("danbooru", id, props.getPost),
			enabled: mounted() && id !== undefined,
			initialData: () =>
				id === undefined
					? undefined
					: untrack(() =>
							browse.state().data?.posts.find((post) => post.id === id),
						),
		};
	});
	return (
		<ViewerWorkspace
			{...props}
			providerName="Danbooru"
			toolbarContent={
				<BulkToolbar
					bulk={bulk}
					projects={props.projects}
					imports={props.imports}
					provider="Danbooru"
					query={browse.committedTags() || t("viewerBulk.noTags")}
					prepare={(selected) => {
						const enqueue = createDanbooruBatch(
							selected ? { posts: selected } : { tags: browse.committedTags() },
						);
						return (options) =>
							enqueue({ ...options, search: props.searchBatch });
					}}
				/>
			}
			siteUrl="https://danbooru.donmai.us"
			browse={browse}
			errorTitle={t("danbooruScreen.couldNotLoadDanbooru")}
			emptyTitle={t("danbooruScreen.noMatchingPosts")}
			describePost={(post) => ({
				selection: bulk.selection(post),
				title: t("danbooruScreen.danbooruValue", { value0: String(post.id) }),
				thumbnail: post.previewUrl
					? {
							url: danbooruThumbnailHref(props.apiBase(), post.previewUrl),
						}
					: null,
				info: `${post.fileExt.toUpperCase()} · ${danbooruRatingLabel(post.rating)}`,
				width: post.width || undefined,
				height: post.height || undefined,
			})}
			renderDetail={(navigation, openNewCollection) => (
				<DanbooruPostDetail
					{...navigation}
					query={detail()}
					imports={props.imports}
					onSearchTag={(tag) => {
						browse.submit(tag);
						openNewCollection();
					}}
				/>
			)}
		/>
	);
}
