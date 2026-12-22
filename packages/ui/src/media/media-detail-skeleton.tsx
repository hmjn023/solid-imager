import { Show } from "solid-js";
import { Skeleton } from "../primitives/skeleton";
import { cn } from "../utils/cn";

export type MediaDetailSkeletonProps = {
	class?: string;
	includeHeader?: boolean;
};

export function MediaDetailSkeleton(props: MediaDetailSkeletonProps) {
	return (
		<div
			aria-hidden="true"
			class={cn("@container/detail flex h-full min-h-0 flex-col", props.class)}
			data-skeleton="media-detail"
		>
			<Show when={props.includeHeader !== false}>
				<div class="flex min-h-14 shrink-0 items-center gap-3 border-b px-4">
					<Skeleton class="size-9" />
					<div class="min-w-0 flex-1 space-y-2">
						<Skeleton class="h-4 w-56 max-w-full" />
						<Skeleton class="h-3 w-32 max-w-full" />
					</div>
					<Skeleton class="h-9 w-28" />
				</div>
			</Show>
			<div class="min-h-0 flex-1 @[50rem]/detail:grid @[50rem]/detail:grid-cols-detail-sidebar">
				<div
					data-media-viewer-placeholder
					class="flex min-h-media-detail items-center justify-center p-4 @[50rem]/detail:min-h-0"
				>
					<Skeleton class="h-full max-h-media-detail-stack w-full rounded-none @[50rem]/detail:max-h-full" />
				</div>
				<div class="space-y-4 border-t p-4 @[50rem]/detail:border-t-0 @[50rem]/detail:border-l">
					<Skeleton class="h-6 w-2/3" />
					<Skeleton class="h-20 w-full" />
					<Skeleton class="h-28 w-full" />
					<Skeleton class="h-10 w-full" />
				</div>
			</div>
		</div>
	);
}
