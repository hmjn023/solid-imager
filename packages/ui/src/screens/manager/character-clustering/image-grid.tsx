import type { ClusteringReviewMedia } from "@solid-imager/core/characters";
import { t } from "@solid-imager/i18n";
import type { Accessor } from "solid-js";
import { Show } from "solid-js";
import { Button } from "../../../primitives/button";
import { ClusteringVirtualGrid } from "../clustering-virtual-grid";
import { ClusteringThumbnail } from "./shared";
import type { CharacterClusteringReviewActions } from "./types";

export function ClusteringImageGrid(props: {
	scrollRoot: Accessor<HTMLElement | undefined>;
	resetKey: string;
	total: number;
	canLoadMore: boolean;
	onLoadMore: () => void;
	label: string;
	media: ClusteringReviewMedia[];
	actions: CharacterClusteringReviewActions;
	comparing: boolean;
	large: boolean;
	onFollow: (cluster: number) => void;
}) {
	return (
		<ClusteringVirtualGrid
			scrollRoot={props.scrollRoot}
			items={props.media}
			itemKey={(image) => image.id}
			label={props.label}
			layout={props.large ? "large-images" : "images"}
			resetKey={props.resetKey}
			total={props.total}
			canLoadMore={props.canLoadMore}
			onLoadMore={props.onLoadMore}
		>
			{(media, index) => (
				<article class="min-w-0 space-y-1">
					<a
						aria-label={t("characterClustering.openValue", {
							value0: String(media.fileName),
						})}
						class="block rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
						href={`/sources/${media.mediaSourceId}/${media.id}`}
						onClick={(event) => {
							if (
								event.defaultPrevented ||
								event.button !== 0 ||
								event.metaKey ||
								event.ctrlKey ||
								event.shiftKey ||
								event.altKey
							)
								return;
							event.preventDefault();
							props.actions.openMedia(media);
						}}
					>
						<ClusteringThumbnail
							releaseUrl={props.actions.releaseThumbnailUrl}
							alt={media.fileName}
							eager={index === 0}
							src={props.actions.thumbnailUrl(
								media.mediaSourceId,
								media.id,
								media.modifiedAt,
							)}
						/>
					</a>
					<p class="truncate text-xs" title={media.fileName}>
						{media.fileName}
					</p>
					<p class="truncate text-xs text-muted-foreground">
						{media.characters.map((character) => character.name).join("、") ||
							t("characterClustering.noExistingLabels")}
					</p>
					<Show when={media.clusterId >= 0}>
						<p class="text-xs text-muted-foreground">
							{t("characterClustering.membershipStrengthValue", {
								value0: String(Math.round(media.membershipStrength * 100)),
							})}
						</p>
					</Show>
					<Show when={props.comparing}>
						<Show
							when={media.comparisonClusterId !== null}
							fallback={
								<span class="text-xs text-muted-foreground">
									{t("characterClustering.notIncludedInTheComparison")}
								</span>
							}
						>
							<Button
								class="h-auto min-h-11 sm:min-h-8 max-w-full whitespace-normal px-1 text-left text-xs"
								onClick={() => {
									if (media.comparisonClusterId !== null)
										props.onFollow(media.comparisonClusterId);
								}}
								variant="link"
							>
								{t("characterClustering.comparisonValueValue", {
									value1: String(
										media.comparisonClusterId === -1
											? t("characterClustering.noise")
											: t("characterClustering.groupValue", {
													value0: String(media.comparisonClusterId),
												}),
									),
								})}
							</Button>
						</Show>
					</Show>
				</article>
			)}
		</ClusteringVirtualGrid>
	);
}
