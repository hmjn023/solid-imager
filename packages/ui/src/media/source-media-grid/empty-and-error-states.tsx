import { t } from "@solid-imager/i18n";
import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";
import {
	EmptyState,
	ErrorState,
	OfflineState,
} from "../../primitives/async-state";
import { Button } from "../../primitives/button";
import {
	ListSkeleton,
	LoadingRegion,
	type MediaGridDensity,
	MediaGridSkeleton,
} from "../../primitives/skeleton";
import { ScanSearch } from "../../workspace/icons";
import type { SourceMediaViewMode } from "./types";

export function SourceMediaPendingState(props: {
	viewMode: SourceMediaViewMode;
	scrollMode?: "element" | "window";
	itemAspectRatio?: number;
	density?: MediaGridDensity;
}) {
	return (
		<LoadingRegion label={t("sourceMediaScreen.loadingMediaList")}>
			<Show
				fallback={
					<MediaGridSkeleton
						aspectRatio={
							props.scrollMode === "element"
								? props.itemAspectRatio === 4 / 3
									? "4/3"
									: "3/4"
								: undefined
						}
						density={props.density}
					/>
				}
				when={props.viewMode === "list"}
			>
				<ListSkeleton />
			</Show>
		</LoadingRegion>
	);
}

export function SourceMediaErrorState(props: {
	error: unknown;
	errorTitle?: string;
	onRetry?: () => void | Promise<void>;
}) {
	const errorMessage = () =>
		props.error instanceof Error
			? props.error.message
			: t("sourceMediaGrid.couldNotConnectToTheAPI");

	return (
		<ErrorState
			description={errorMessage()}
			onRetry={props.onRetry}
			title={props.errorTitle ?? t("sourceMediaGrid.couldNotLoadTheMediaList")}
		/>
	);
}

export function SourceMediaOfflineState(props: {
	onRetry?: () => void | Promise<void>;
}) {
	return (
		<OfflineState
			description={t("sourceMediaGrid.checkYourConnectionAndRetry")}
			onRetry={props.onRetry}
		/>
	);
}

export function SourceMediaEmptyState(props: {
	emptyState?: JSX.Element;
	onClearSearch?: () => void;
}) {
	return (
		<>
			{props.emptyState ?? (
				<EmptyState
					description={t(
						"sourceMediaGrid.changeYourSearchConditionsAndTryAgain",
					)}
					icon={<ScanSearch size={20} />}
					title={t("sourceMediaGrid.noSearchResultsFound")}
				>
					<Show when={props.onClearSearch}>
						<Button onClick={props.onClearSearch} variant="outline">
							{t("actions.clearSearchConditions")}
						</Button>
					</Show>
				</EmptyState>
			)}
		</>
	);
}

export function SourceMediaLoadMoreSentinel(props: {
	isFetchingNextPage: boolean;
	hasNextPage?: boolean;
	isFetchNextPageError?: boolean;
	onLoadMore?: () => void;
	onRef: (el: HTMLDivElement) => void;
}) {
	return (
		<div
			aria-atomic="true"
			aria-live="polite"
			class="flex min-h-11 w-full items-center justify-center py-2 text-muted-foreground text-sm"
			data-testid="media-load-more-sentinel"
			ref={(el) => props.onRef(el)}
		>
			<Show
				fallback={
					<Show when={props.hasNextPage}>
						<Show
							when={props.isFetchNextPageError}
							fallback={
								<Show
									fallback={<p>{t("sourceMediaGrid.scrollToLoadMore")}</p>}
									when={props.onLoadMore}
								>
									<Button
										class="min-h-11 sm:min-h-9"
										onClick={props.onLoadMore}
										size="sm"
										variant="outline"
									>
										{t("actions.loadMore")}
									</Button>
								</Show>
							}
						>
							<Button
								class="min-h-11 sm:min-h-9"
								onClick={props.onLoadMore}
								size="sm"
								variant="outline"
							>
								{t("sourceMediaGrid.retryLoadingMore")}
							</Button>
						</Show>
					</Show>
				}
				when={props.isFetchingNextPage}
			>
				<p>{t("status.loading")}</p>
			</Show>
		</div>
	);
}
