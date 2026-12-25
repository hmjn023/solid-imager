// The decorative Skeleton uses the Solid UI v2 skeleton registry recipe.
import type { ParentProps } from "solid-js";
import type { ComponentProps } from "@solidjs/web";
import { Repeat } from "solid-js";
import { Card, CardContent, CardHeader } from "./card";
import {
	getMediaGridClassName,
	getMediaGridColumnCount,
	getMediaGridGapPx,
	getRootFontSizePx,
	MEDIA_GRID_DENSITY_VALUES,
	mediaGridClassName,
	parseMediaGridDensity,
	type MediaGridDensity,
} from "./media-grid-layout";
import { cn } from "../utils/cn";

export {
	getMediaGridClassName,
	getMediaGridColumnCount,
	getMediaGridGapPx,
	getRootFontSizePx,
	MEDIA_GRID_DENSITY_VALUES,
	mediaGridClassName,
	parseMediaGridDensity,
	type MediaGridDensity,
};

export type SkeletonProps = Omit<ComponentProps<"div">, "aria-hidden">;

/** Decorative placeholder. Announce loading once on the containing region. */
export function Skeleton(props: SkeletonProps) {
	return (
		<div
			data-slot="skeleton"
			{...props}
			aria-hidden="true"
			class={cn("motion-safe:animate-pulse rounded-md bg-muted", props.class)}
		/>
	);
}

export type LoadingRegionProps = ParentProps<{
	class?: string;
	label: string;
}>;

/** Owns the single loading announcement for a group of decorative skeletons. */
export function LoadingRegion(props: LoadingRegionProps) {
	return (
		<>
			<output class="sr-only">{props.label}</output>
			<section aria-busy="true" class={props.class} data-state-ui="pending">
				{props.children}
			</section>
		</>
	);
}

export type CardSkeletonProps = {
	class?: string;
};

export function CardSkeleton(props: CardSkeletonProps) {
	return (
		<Card class={cn("min-h-44", props.class)} aria-hidden="true">
			<CardHeader class="space-y-3">
				<Skeleton class="h-5 w-2/3" />
				<Skeleton class="h-4 w-5/6" />
			</CardHeader>
			<CardContent class="space-y-2">
				<Skeleton class="h-4 w-1/2" />
				<Skeleton class="h-4 w-3/4" />
			</CardContent>
		</Card>
	);
}

export type CardGridSkeletonProps = {
	class?: string;
	count?: number;
};

function normalizeSkeletonCount(count: number): number {
	return count > 0 ? Math.trunc(count) : 0;
}

export function CardGridSkeleton(props: CardGridSkeletonProps) {
	return (
		<div
			aria-hidden="true"
			class={cn("grid gap-4 md:grid-cols-2 lg:grid-cols-3", props.class)}
			data-skeleton="card-grid"
		>
			<Repeat count={normalizeSkeletonCount(props.count ?? 6)}>
				{() => <CardSkeleton />}
			</Repeat>
		</div>
	);
}

export type ListSkeletonProps = {
	class?: string;
	count?: number;
};

export function ListSkeleton(props: ListSkeletonProps) {
	return (
		<div
			aria-hidden="true"
			class={cn("space-y-4", props.class)}
			data-skeleton="list"
		>
			<Repeat count={normalizeSkeletonCount(props.count ?? 5)}>
				{() => (
					<div class="space-y-2">
						<Skeleton class="h-4 w-1/3" />
						<Skeleton class="h-10 w-full" />
					</div>
				)}
			</Repeat>
		</div>
	);
}

export type MediaGridSkeletonProps = {
	aspectRatio?: "3/4" | "4/3";
	class?: string;
	count?: number;
	density?: MediaGridDensity;
};

export function MediaGridSkeleton(props: MediaGridSkeletonProps) {
	return (
		<div
			aria-hidden="true"
			class="@container w-full"
			data-skeleton="media-grid"
		>
			<div class={cn(getMediaGridClassName(props.density), props.class)}>
				<Repeat count={normalizeSkeletonCount(props.count ?? 32)}>
					{() => (
						<Skeleton
							class={cn(
								"w-full rounded-md",
								props.aspectRatio === "3/4"
									? "aspect-portrait"
									: "aspect-landscape",
							)}
						/>
					)}
				</Repeat>
			</div>
		</div>
	);
}

export type ConfigSkeletonProps = {
	class?: string;
};

export type ManagerSkeletonProps = {
	class?: string;
};

export function ManagerSkeleton(props: ManagerSkeletonProps) {
	return (
		<div
			aria-hidden="true"
			class={cn("space-y-6", props.class)}
			data-skeleton="manager"
		>
			<div class="flex gap-4 overflow-hidden border-b">
				<Repeat count={6}>
					{() => <Skeleton class="h-10 w-24 shrink-0 rounded-none" />}
				</Repeat>
			</div>
			<div class="min-h-6" />
			<CardGridSkeleton />
		</div>
	);
}

export function ConfigSkeleton(props: ConfigSkeletonProps) {
	return (
		<div
			aria-hidden="true"
			class={cn(
				"grid w-full min-w-0 gap-6 @3xl/config:grid-cols-settings-sidebar @5xl/config:gap-8",
				props.class,
			)}
			data-skeleton="config"
		>
			<div class="flex gap-2 overflow-hidden @3xl/config:flex-col">
				<Repeat count={6}>
					{() => <Skeleton class="h-10 w-24 shrink-0 @3xl/config:w-full" />}
				</Repeat>
			</div>
			<div class="min-w-0 space-y-5 rounded-lg border bg-card p-4">
				<Skeleton class="h-6 w-1/3" />
				<ListSkeleton count={4} />
			</div>
		</div>
	);
}
