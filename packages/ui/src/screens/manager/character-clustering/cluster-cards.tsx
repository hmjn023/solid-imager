import type { ClusteringGroupsResponse } from "@solid-imager/core/characters";
import { t } from "@solid-imager/i18n";
import type { Accessor } from "solid-js";
import { For, Show } from "solid-js";
import { Badge } from "../../../primitives/badge";
import { Button } from "../../../primitives/button";
import { Skeleton } from "../../../primitives/skeleton";
import { ClusteringVirtualGrid } from "../clustering-virtual-grid";
import { ClusteringThumbnail } from "./shared";
import type { CharacterClusteringReviewActions } from "./types";

export function ClusteringGroupGrid(props: {
	scrollRoot: Accessor<HTMLElement | undefined>;
	groups: ClusteringGroupsResponse["groups"];
	total: number;
	resetKey: string;
	isPending: boolean;
	paused: boolean;
	canLoadMore: boolean;
	detailId: number | null;
	actions: CharacterClusteringReviewActions;
	onLoadMore: () => void;
	onOpenDetail: (groupId: number) => void;
	onFilterCharacter: (characterName: string) => void;
}) {
	return (
		<>
			<Show when={props.isPending && !props.paused}>
				<div class="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
					<For each={Array.from({ length: 6 })}>
						{() => <Skeleton class="aspect-4/3 w-full" />}
					</For>
				</div>
			</Show>
			<p class="text-xs text-muted-foreground">
				{t("characterClustering.strongMembersAreOnTopWeakerMembersBelowUp")}
			</p>
			<ClusteringVirtualGrid
				scrollRoot={props.scrollRoot}
				items={props.groups}
				itemKey={(group) => group.id}
				label={t("characterClustering.clusterList")}
				layout="groups"
				resetKey={props.resetKey}
				total={props.total}
				canLoadMore={props.canLoadMore}
				onLoadMore={props.onLoadMore}
			>
				{(group, index) => (
					<article class="relative grid min-w-0 gap-2 rounded-lg border p-3 transition-colors hover:border-primary/50 focus-within:border-primary/50">
						<Button
							aria-expanded={props.detailId === group.id}
							aria-haspopup="dialog"
							aria-label={t(
								"characterClustering.reviewValueImagesInGroupValue",
								{
									value0: String(group.id),
									value1: String(group.size),
								},
							)}
							class="absolute inset-0 z-10 h-full w-full rounded-lg p-0 hover:bg-transparent sm:h-full"
							onClick={() => props.onOpenDetail(group.id)}
							variant="ghost"
						>
							<span class="sr-only">
								{t("characterClustering.viewAllValueImagesInGroupValue", {
									value0: String(group.id),
									value1: String(group.size),
								})}
							</span>
						</Button>
						<div class="flex flex-wrap items-center justify-between gap-2">
							<h3 class="font-semibold">
								{t("characterClustering.groupValue", {
									value0: String(group.id),
								})}
							</h3>
							<span class="text-sm tabular-nums">
								{t("characterClustering.valueImages", {
									value0: String(group.size),
								})}
							</span>
						</div>
						<div class="grid w-full grid-cols-3 gap-1">
							<For each={group.previews}>
								{(image, imageIndex) => (
									<ClusteringThumbnail
										releaseUrl={props.actions.releaseThumbnailUrl}
										alt=""
										eager={index === 0 && imageIndex() === 0}
										src={props.actions.thumbnailUrl(
											image.mediaSourceId,
											image.id,
											image.modifiedAt,
										)}
									/>
								)}
							</For>
						</div>
						<div class="flex flex-wrap gap-1">
							<Show when={group.labelKinds > 1}>
								<Badge variant="outline">
									{t("characterClustering.valueExistingLabels", {
										value0: String(group.labelKinds),
									})}
								</Badge>
							</Show>
							<For each={group.characters}>
								{(character) => (
									<Button
										class="relative z-20 h-auto min-h-11 sm:min-h-8 max-w-full whitespace-normal px-1 text-xs"
										onClick={() => props.onFilterCharacter(character.name)}
										variant="link"
									>
										{character.name} ({character.count})
									</Button>
								)}
							</For>
							<Show when={!group.characters.length}>
								<span class="text-xs text-muted-foreground">
									{t("characterClustering.noExistingLabels")}
								</span>
							</Show>
						</div>
						<p class="text-xs text-muted-foreground">
							{t(
								"characterClustering.membershipStrengthAverageValueMinimumValue",
								{
									value0: String(Math.round(group.meanStrength * 100)),
									value1: String(Math.round(group.minimumStrength * 100)),
								},
							)}
						</p>
						<Show when={group.comparison}>
							{(stats) => (
								<p class="text-xs text-muted-foreground">
									{t(
										"characterClustering.comparisonValueGroupsValueNoiseImagesValue",
										{
											value0: String(stats().clusters),
											value1: String(stats().noise),
											value2: String(
												stats().missing
													? t("characterClustering.valueImagesExcluded", {
															value0: String(stats().missing),
														})
													: "",
											),
										},
									)}
								</p>
							)}
						</Show>
					</article>
				)}
			</ClusteringVirtualGrid>
		</>
	);
}
