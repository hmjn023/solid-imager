import { t } from "@solid-imager/i18n";
import { Show } from "solid-js";
import { ErrorState } from "../../../primitives/async-state";
import { Button } from "../../../primitives/button";
import { ManagedThumbnailImage } from "../../../media/managed-thumbnail-image";

export function ClusteringThumbnail(props: {
	src: string | Promise<string>;
	alt: string;
	eager?: boolean;
	releaseUrl?: (url: string) => void;
}) {
	return (
		<div class="relative aspect-4/3 min-w-0 overflow-hidden rounded-md">
			<ManagedThumbnailImage
				alt={props.alt}
				class="h-full w-full object-contain"
				fallback={t("characterClustering.couldNotLoadImages")}
				fetchpriority={props.eager ? "high" : undefined}
				height={256}
				loading={props.eager ? "eager" : "lazy"}
				src={props.src}
				releaseUrl={props.releaseUrl}
				width={256}
			/>
		</div>
	);
}

export function ClusteringContinuation(props: {
	loaded: number;
	total: number;
	loading: boolean;
	hasMore: boolean;
	failed: boolean;
	paused: boolean;
	onLoad: () => void;
}) {
	return (
		<div class="space-y-3 border-t pt-3">
			<p aria-live="polite" class="text-sm text-muted-foreground">
				{t("characterClustering.loadedValueValueValueItems", {
					value0: String(props.loaded.toLocaleString()),
					value2: String(props.total.toLocaleString()),
				})}
			</p>
			<Show when={props.failed}>
				<ErrorState
					title={t("characterClustering.couldNotLoadMore")}
					onRetry={props.onLoad}
				/>
			</Show>
			<Show when={props.hasMore && !props.failed}>
				<Button
					disabled={props.loading || props.paused}
					onClick={props.onLoad}
					variant="outline"
				>
					{props.loading
						? t("characterClustering.loadingMore")
						: t("actions.loadMore")}
				</Button>
			</Show>
		</div>
	);
}
