// The decorative Skeleton uses the Solid UI v2 skeleton registry recipe.
import type { ParentProps } from "solid-js";
import type { ComponentProps } from "@solidjs/web";
import { Repeat } from "solid-js";
import { Card, CardContent, CardHeader } from "./card";
import { cn } from "../utils/cn";

export type MediaGridDensity = "compact" | "default" | "large";

export const MEDIA_GRID_DENSITY_VALUES = [
	"compact",
	"default",
	"large",
] as const satisfies readonly MediaGridDensity[];

export function parseMediaGridDensity(
	value: string | null | undefined,
): MediaGridDensity {
	if (value === "compact" || value === "large") return value;
	return "default";
}

export const mediaGridClassName =
	"grid grid-cols-2 gap-3 @[30rem]:grid-cols-3 @[40rem]:grid-cols-4 @[50rem]:grid-cols-5 @[60rem]:grid-cols-6 @[65rem]:grid-cols-7 @[70rem]:grid-cols-8";

const MEDIA_GRID_COMPACT_CLASS_NAME =
	"grid grid-cols-3 gap-2 @[30rem]:grid-cols-4 @[40rem]:grid-cols-5 @[50rem]:grid-cols-7 @[60rem]:grid-cols-8 @[70rem]:grid-cols-10";

const MEDIA_GRID_LARGE_CLASS_NAME =
	"grid grid-cols-1 gap-4 @[24rem]:grid-cols-2 @[40rem]:grid-cols-3 @[55rem]:grid-cols-4 @[70rem]:grid-cols-5 @[88rem]:grid-cols-6";

export function getMediaGridClassName(
	density: MediaGridDensity = "default",
): string {
	if (density === "compact") return MEDIA_GRID_COMPACT_CLASS_NAME;
	if (density === "large") return MEDIA_GRID_LARGE_CLASS_NAME;
	return mediaGridClassName;
}

export function getMediaGridGapPx(
	density: MediaGridDensity = "default",
): number {
	if (density === "compact") return 8;
	if (density === "large") return 16;
	return 12;
}

export function getMediaGridColumnCount(
	width: number,
	density: MediaGridDensity = "default",
): number {
	if (density === "compact") {
		if (width >= 1120) return 10;
		if (width >= 960) return 8;
		if (width >= 800) return 7;
		if (width >= 640) return 5;
		if (width >= 480) return 4;
		return 3;
	}
	if (density === "large") {
		if (width >= 1408) return 6;
		if (width >= 1120) return 5;
		if (width >= 880) return 4;
		if (width >= 640) return 3;
		if (width >= 384) return 2;
		return 1;
	}
	if (width >= 1120) return 8;
	if (width >= 1040) return 7;
	if (width >= 960) return 6;
	if (width >= 800) return 5;
	if (width >= 640) return 4;
	if (width >= 480) return 3;
	return 2;
}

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
