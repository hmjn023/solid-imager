import { t } from "@solid-imager/i18n";
import { type Accessor, createSignal, Show } from "solid-js";
import { Alert, AlertDescription } from "../../primitives/alert";
import { Button } from "../../primitives/button";
import { observePageBoundary } from "../../hooks/observe-page-boundary";

export function JobsLoadMore(props: {
	hasMore: Accessor<boolean>;
	isRefreshing: Accessor<boolean>;
	isLoadingMore: Accessor<boolean>;
	loadMoreError: Accessor<boolean>;
	onLoadMore: () => void;
	root: Accessor<HTMLDivElement | undefined>;
}) {
	const [boundary, setBoundary] = createSignal<HTMLDivElement>();
	observePageBoundary({
		target: boundary,
		root: () => props.root(),
		enabled: () =>
			props.hasMore() &&
			!props.isRefreshing() &&
			!props.isLoadingMore() &&
			!props.loadMoreError(),
		rootMargin: "200px",
		load: () => props.onLoadMore(),
	});
	return (
		<div
			ref={setBoundary}
			class="mt-4 flex min-h-11 flex-col items-center gap-2"
		>
			<Show when={props.loadMoreError()}>
				<Alert variant="destructive">
					<AlertDescription>{t("jobsScreen.loadMoreFailed")}</AlertDescription>
				</Alert>
			</Show>
			<Show when={props.hasMore()}>
				<Button
					class="min-h-11 sm:min-h-9"
					variant="outline"
					onClick={props.onLoadMore}
					disabled={props.isLoadingMore()}
					aria-busy={props.isLoadingMore()}
				>
					{props.isLoadingMore()
						? t("jobsScreen.loadingJobs")
						: props.loadMoreError()
							? t("actions.retry")
							: t("actions.loadMore")}
				</Button>
			</Show>
		</div>
	);
}
