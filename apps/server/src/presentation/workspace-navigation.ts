import { mediaPreviewPath } from "@solid-imager/core/http";
import type { Media } from "@solid-imager/core/media";
import {
	saveMediaContext,
	type MediaContextItem,
} from "@solid-imager/ui/media-context";
import { useLocation, useRouter } from "@tanstack/solid-router";

type DetailTarget = MediaContextItem &
	Partial<Pick<Media, "mediaType" | "modifiedAt" | "fileName">>;

// Start the selected image while the router still loads and mounts the detail screen.
// Preparing a tile and opening it can happen in the same event.
let pendingPreview: HTMLImageElement | undefined;
function preparePreview(media: DetailTarget) {
	if (
		media.mediaType !== "image" ||
		!media.modifiedAt ||
		typeof Image === "undefined"
	)
		return;
	const url = mediaPreviewPath(media);
	if (pendingPreview?.getAttribute("src") === url) return;
	const image = new Image();
	pendingPreview = image;
	image.fetchPriority = "high";
	image.src = url;
	void image
		.decode()
		.catch(() => undefined)
		.finally(() => {
			if (pendingPreview === image) pendingPreview = undefined;
		});
}

export type WorkspaceTarget =
	| { kind: "media"; sourceId: string; mediaId: string; hash?: string }
	| { kind: "search"; snapshotId: string }
	| { kind: "job"; jobId: string };

function destination(target: WorkspaceTarget) {
	switch (target.kind) {
		case "media":
			return {
				to: "/sources/$mediaSourceId/$mediaId",
				params: { mediaSourceId: target.sourceId, mediaId: target.mediaId },
				...(target.hash ? { hash: target.hash } : {}),
			} as const;
		case "job":
			return { to: "/jobs", search: { jobId: target.jobId } } as const;
		case "search":
			return { to: "/search", search: { search: target.snapshotId } } as const;
	}
}

// Human navigation and assisted navigation use the same route and return history.
export type WorkspaceNavigation = {
	href: () => string;
	regionReview: () => boolean;
	setRegionReview: (open: boolean) => void;
	selectedJobId: () => string | undefined;
	clearSelectedJob: () => void;
	pathname: () => string;
	open: (
		target: WorkspaceTarget,
		items?: readonly MediaContextItem[],
	) => Promise<void>;
	at: (target: WorkspaceTarget) => boolean;
	prepareMediaDetail: (
		media: DetailTarget,
		items?: readonly MediaContextItem[],
	) => void;
	openMediaDetail: (
		media: DetailTarget,
		items?: readonly MediaContextItem[],
		hash?: string,
	) => void;
};
export function useWorkspaceNavigation(): WorkspaceNavigation {
	const router = useRouter();
	const location = useLocation();
	const remember = (items: readonly MediaContextItem[]) =>
		saveMediaContext(location().href, items);
	function open(target: WorkspaceTarget, items?: readonly MediaContextItem[]) {
		if (items) remember(items);
		return router.navigate(destination(target));
	}
	return {
		// The browser history already changed while the next route is still rendering.
		href: () => router.history.location.href,
		regionReview: () => location().search.review === true,
		setRegionReview: (open) =>
			void router.navigate({
				to: "/manager",
				search: open ? { review: true } : {},
			}),
		selectedJobId: () => location().search.jobId,
		clearSelectedJob: () =>
			void router.navigate({ to: "/jobs", search: { jobId: undefined } }),
		pathname: () => router.history.location.pathname,
		open,
		at(target: WorkspaceTarget) {
			const current = location();
			const route = router.buildLocation(destination(target));
			return (
				current.pathname.replace(/\/$/, "") ===
					route.pathname.replace(/\/$/, "") &&
				(target.kind !== "job" || current.search.jobId === target.jobId) &&
				(target.kind !== "search" ||
					current.search.search === target.snapshotId)
			);
		},
		prepareMediaDetail: (
			media: DetailTarget,
			items?: readonly MediaContextItem[],
		) => {
			preparePreview(media);
			remember(items ?? [media]);
		},
		openMediaDetail: (
			media: DetailTarget,
			items?: readonly MediaContextItem[],
			hash?: string,
		) => {
			preparePreview(media);
			void open(
				{
					kind: "media",
					sourceId: media.mediaSourceId,
					mediaId: media.id,
					...(hash ? { hash } : {}),
				},
				items ?? [media],
			);
		},
	};
}

export function usePresetRegistration() {
	const router = useRouter();
	return (presetSourceId: string, presetMediaId: string) =>
		router.navigate({
			to: "/manager",
			search: { presetSourceId, presetMediaId },
		});
}
