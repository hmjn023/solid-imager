import { t } from "@solid-imager/i18n";
import type { Accessor } from "solid-js";
import { Show } from "solid-js";
import {
	EmptyState,
	ErrorState,
	OfflineState,
	QueryStatus,
} from "../../primitives/async-state";
import { Button } from "../../primitives/button";
import { ClusteringGroupGrid } from "./character-clustering/cluster-cards";
import { ClusteringDetailDialog } from "./character-clustering/detail-dialog";
import { ClusteringImageGrid } from "./character-clustering/image-grid";
import { ClusteringRunControls } from "./character-clustering/run-controls";
import { ClusteringContinuation } from "./character-clustering/shared";
import type { CharacterClusteringReviewActions } from "./character-clustering/types";
import { useClusteringReviewState } from "./character-clustering/use-review-state";
import { CharacterClusteringStart } from "./character-clustering-start";
import { ManagerSectionHeader } from "./section-header";

export type { CharacterClusteringReviewActions } from "./character-clustering/types";

export function CharacterClusteringReviewPanel(props: {
	scrollRoot: Accessor<HTMLElement | undefined>;
	actions: CharacterClusteringReviewActions;
}) {
	const state = useClusteringReviewState(() => props.actions);

	return (
		<div class="space-y-5">
			<ManagerSectionHeader
				actions={
					<Button
						class="w-full sm:w-auto"
						disabled={state.runs().isFetching}
						onClick={state.refresh}
						variant="outline"
					>
						{t("characterClustering.reloadResults")}
					</Button>
				}
				description={t(
					"characterClustering.compareMixedOrSplitGroupsWithUnclassifiedImages",
				)}
				title={t("jobTypes.character_clustering")}
			/>
			<Show when={props.actions.startClustering}>
				{(start) => (
					<CharacterClusteringStart
						start={start()}
						openJobs={() => props.actions.openJobs?.()}
					/>
				)}
			</Show>
			<Show
				when={state.runs().isPending && state.runs().fetchStatus !== "paused"}
			>
				<p aria-live="polite" class="text-sm">
					{t("characterClustering.loadingAnalysisResults")}
				</p>
			</Show>
			<Show when={state.runs().fetchStatus === "paused" && !state.runsData()}>
				<OfflineState onRetry={state.refresh} />
			</Show>
			<Show when={state.runs().isError}>
				<ErrorState
					title={t("characterClustering.couldNotLoadAnalysisResults")}
					onRetry={() => void state.runs().refetch()}
				/>
			</Show>
			<Show when={state.runsData() && state.runsData()?.length === 0}>
				<EmptyState
					title={t("characterClustering.noSavedAnalysisResults")}
					description={t(
						"characterClustering.startClusteringThenReloadResultsAfterTheJobCompletes",
					)}
				/>
			</Show>
			<Show when={state.current()}>
				{(run) => (
					<>
						<ClusteringRunControls
							runs={state.runsData() ?? []}
							current={run()}
							comparisonOptions={state.comparisonOptions()}
							comparison={state.comparison()}
							view={state.view()}
							large={state.large()}
							query={state.query()}
							appliedQuery={state.appliedQuery()}
							sort={state.sort()}
							onSelectRun={(value) => {
								state.setChosenRun(value.id);
								state.reset();
							}}
							onSelectComparison={(id) => {
								if (id !== state.chosenComparison()) {
									state.setChosenComparison(id);
								}
							}}
							onChangeView={(value) => {
								state.setView(value);
								state.reset();
							}}
							onChangeLarge={state.setLarge}
							onChangeQuery={state.setQuery}
							onApplyQuery={state.setAppliedQuery}
							onClearQuery={() => {
								state.setQuery("");
								state.setAppliedQuery("");
							}}
							onChangeSort={state.setSort}
						/>
						<Show when={state.fetching() && !state.hasPage()}>
							<p aria-live="polite" class="text-sm text-muted-foreground">
								{t("characterClustering.loadingImages")}
							</p>
						</Show>
						<QueryStatus
							fetchState={
								state.paused()
									? "paused"
									: state.fetching() && state.hasPage() && !state.fetchingMore()
										? "background-fetching"
										: "idle"
							}
							hasData={state.hasPage()}
							hasError={
								state.view() === "groups"
									? state.groups().isError &&
										!state.groups().isFetchNextPageError
									: state.noise().isError && !state.noise().isFetchNextPageError
							}
							hideWhenIdle
							offlineLabel={t(
								"characterClustering.offlineShowingPreviouslyLoadedImages",
							)}
							updatingLabel={t("characterClustering.updatingImages")}
						/>
						<Show when={state.paused() && !state.hasPage()}>
							<OfflineState onRetry={state.refresh} />
						</Show>
						<Show when={state.visibleError()}>
							<ErrorState
								title={t("characterClustering.couldNotLoadTheImageList")}
								description={t(
									"characterClustering.checkTheSavedAnalysisResultsAndRetry",
								)}
								onRetry={state.refresh}
							/>
						</Show>
						<Show when={!state.visibleError() && state.view() === "groups"}>
							<ClusteringGroupGrid
								scrollRoot={props.scrollRoot}
								groups={state.groupItems()}
								total={state.total()}
								resetKey={state.reviewKey()}
								isPending={state.groups().isPending}
								paused={state.paused()}
								canLoadMore={
									Boolean(state.groups().hasNextPage) &&
									!state.groups().isFetching &&
									!state.groups().isError &&
									state.groups().fetchStatus !== "paused"
								}
								detailId={state.detailId()}
								actions={props.actions}
								onLoadMore={state.loadGroups}
								onOpenDetail={(groupId) => {
									state.setDetailId(groupId);
									state.setDetailOrder("weak");
								}}
								onFilterCharacter={(characterName) => {
									state.setQuery(characterName);
									state.setAppliedQuery(characterName);
								}}
							/>
						</Show>
						<Show when={!state.visibleError() && state.view() === "noise"}>
							<ClusteringImageGrid
								actions={props.actions}
								comparing={Boolean(state.comparison())}
								large={state.large()}
								scrollRoot={props.scrollRoot}
								media={state.noiseItems()}
								label={t("characterClustering.noiseImages")}
								resetKey={state.reviewKey()}
								total={state.total()}
								canLoadMore={
									Boolean(state.noise().hasNextPage) &&
									!state.noise().isFetching &&
									!state.noise().isError &&
									state.noise().fetchStatus !== "paused"
								}
								onLoadMore={state.loadNoise}
								onFollow={state.follow}
							/>
						</Show>
						<Show
							when={
								!state.pending() &&
								!state.fetching() &&
								!state.visibleError() &&
								state.total() === 0
							}
						>
							<EmptyState
								title={
									state.appliedQuery()
										? t("characterClustering.noImagesMatchTheseConditions")
										: state.view() === "noise"
											? t("characterClustering.thisAnalysisHasNoNoise")
											: t("characterClustering.thisAnalysisHasNoGroups")
								}
							/>
						</Show>
						<Show when={state.hasPage()}>
							<ClusteringContinuation
								loaded={
									state.view() === "groups"
										? state.groupItems().length
										: state.noiseItems().length
								}
								total={state.total()}
								loading={
									state.view() === "groups"
										? state.groups().isFetchingNextPage
										: state.noise().isFetchingNextPage
								}
								hasMore={Boolean(
									state.view() === "groups"
										? state.groups().hasNextPage
										: state.noise().hasNextPage,
								)}
								failed={
									state.view() === "groups"
										? state.groups().isFetchNextPageError
										: state.noise().isFetchNextPageError
								}
								paused={state.paused()}
								onLoad={
									state.view() === "groups" ? state.loadGroups : state.loadNoise
								}
							/>
						</Show>
					</>
				)}
			</Show>
			<ClusteringDetailDialog
				detailId={state.detailId()}
				detailOrder={state.detailOrder()}
				large={state.large()}
				comparing={Boolean(state.comparison())}
				resetKey={JSON.stringify(state.detailInput())}
				actions={props.actions}
				hasData={Boolean(state.detailData())}
				total={state.detailData()?.pages[0]?.total}
				items={state.detailItems()}
				isFetching={state.detail().isFetching}
				isFetchingNextPage={state.detail().isFetchingNextPage}
				fetchStatus={state.detail().fetchStatus}
				isError={state.detail().isError}
				hasNextPage={Boolean(state.detail().hasNextPage)}
				isFetchNextPageError={state.detail().isFetchNextPageError}
				onClose={() => state.setDetailId(null)}
				onChangeOrder={state.setDetailOrder}
				onChangeLarge={state.setLarge}
				onRefetch={() => void state.detail().refetch()}
				onLoadMore={state.loadDetail}
				onFollow={state.follow}
			/>
		</div>
	);
}
