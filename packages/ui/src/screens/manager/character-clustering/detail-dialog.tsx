import type {
	ClusteringMediaRequest,
	ClusteringReviewMedia,
} from "@solid-imager/core/characters";
import { t } from "@solid-imager/i18n";
import { createSignal, Show } from "solid-js";
import { ErrorState, OfflineState } from "../../../primitives/async-state";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "../../../primitives/dialog";
import { Toggle } from "../../../primitives/toggle";
import { ToggleGroup, ToggleGroupItem } from "../../../primitives/toggle-group";
import { ClusteringImageGrid } from "./image-grid";
import { ClusteringContinuation } from "./shared";
import type { CharacterClusteringReviewActions } from "./types";

export function ClusteringDetailDialog(props: {
	detailId: number | null;
	detailOrder: ClusteringMediaRequest["order"];
	large: boolean;
	comparing: boolean;
	resetKey: string;
	actions: CharacterClusteringReviewActions;
	hasData: boolean;
	total: number | undefined;
	items: ClusteringReviewMedia[];
	isFetching: boolean;
	isFetchingNextPage: boolean;
	fetchStatus: "fetching" | "paused" | "idle";
	isError: boolean;
	hasNextPage: boolean;
	isFetchNextPageError: boolean;
	onClose: () => void;
	onChangeOrder: (order: "weak" | "strong") => void;
	onChangeLarge: (large: boolean) => void;
	onRefetch: () => void;
	onLoadMore: () => void;
	onFollow: (cluster: number) => void;
}) {
	const [detailScrollRoot, setDetailScrollRoot] =
		createSignal<HTMLDivElement>();

	return (
		<Dialog
			open={props.detailId !== null}
			onOpenChange={(open) => {
				if (!open) props.onClose();
			}}
		>
			<DialogContent
				class="max-w-7xl gap-3 p-3 sm:p-5"
				ref={setDetailScrollRoot}
				data-management-scroll
			>
				<DialogHeader class="static z-auto pr-8">
					<DialogTitle>
						{t("characterClustering.groupValueValueImages", {
							value0: String(props.detailId),
							value1: String(props.total ?? "…"),
						})}
					</DialogTitle>
					<DialogDescription>
						{t(
							"characterClustering.scrollThroughGroupMembersClickAThumbnailToOpen",
						)}
					</DialogDescription>
				</DialogHeader>
				<div class="flex flex-wrap items-center gap-2">
					<ToggleGroup
						class="flex-wrap justify-start gap-2"
						onChange={(value) => {
							if (value === "weak" || value === "strong") {
								props.onChangeOrder(value);
							}
						}}
						value={props.detailOrder}
						variant="outline"
					>
						<ToggleGroupItem class="min-h-11 px-4 sm:min-h-9" value="weak">
							{t("characterClustering.boundaryImagesFirst")}
						</ToggleGroupItem>
						<ToggleGroupItem class="min-h-11 px-4 sm:min-h-9" value="strong">
							{t("characterClustering.strongMembersFirst")}
						</ToggleGroupItem>
					</ToggleGroup>
					<Toggle
						class="min-h-11 px-4 hover:bg-muted hover:text-foreground data-[pressed]:bg-accent data-[pressed]:text-primary sm:min-h-9"
						onChange={props.onChangeLarge}
						pressed={props.large}
					>
						{props.large
							? t("characterClustering.smallerImages")
							: t("characterClustering.largerImages")}
					</Toggle>
				</div>
				<Show when={props.isFetching && !props.isFetchingNextPage}>
					<p aria-live="polite" class="text-sm">
						{t("characterClustering.loadingGroupImages")}
					</p>
				</Show>
				<Show when={props.fetchStatus === "paused"}>
					<OfflineState onRetry={props.onRefetch} />
				</Show>
				<Show when={props.isError && !props.hasData}>
					<ErrorState
						title={t("characterClustering.couldNotLoadGroupImages")}
						onRetry={props.onRefetch}
					/>
				</Show>
				<Show when={props.hasData}>
					<ClusteringImageGrid
						actions={props.actions}
						comparing={props.comparing}
						large={props.large}
						scrollRoot={detailScrollRoot}
						media={props.items}
						label={t("characterClustering.groupImages")}
						resetKey={props.resetKey}
						total={props.total ?? 0}
						canLoadMore={
							props.hasNextPage &&
							!props.isFetching &&
							!props.isError &&
							props.fetchStatus !== "paused"
						}
						onLoadMore={props.onLoadMore}
						onFollow={props.onFollow}
					/>
				</Show>
				<Show when={props.hasData}>
					<ClusteringContinuation
						loaded={props.items.length}
						total={props.total ?? 0}
						loading={props.isFetchingNextPage}
						hasMore={props.hasNextPage}
						failed={props.isFetchNextPageError}
						paused={props.fetchStatus === "paused"}
						onLoad={props.onLoadMore}
					/>
				</Show>
			</DialogContent>
		</Dialog>
	);
}
