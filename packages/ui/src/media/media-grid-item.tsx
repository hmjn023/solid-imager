import Check from "@lucide/solid/icons/check";
import { mediaTypeLabel } from "../shared/display-labels";
import type { Media } from "@solid-imager/core/media";
import type { JSX } from "@solidjs/web";
import { createContext, merge, Show, useContext } from "solid-js";
import { cn } from "../utils/cn";

/** WebKitGTK keeps fetching detached images. Defer new loads during rapid scrolling. */
export const WebKitGridScrollContext = createContext(false);

/** Set by SourceMediaGrid when it renders its own interactive top-left selection button. */
export const MediaGridSelectionControlContext = createContext<() => boolean>(
	() => false,
);

export const MEDIA_GRID_IMAGE_SIZES =
	"(min-width: 1536px) 12vw, (min-width: 1120px) 14vw, (min-width: 960px) 17vw, (min-width: 640px) 25vw, 50vw";

export type MediaGridImageLoadPolicy = {
	cancelOnUnmount?: boolean;
	onSettled?: () => void;
	enabled?: boolean;
	fetchpriority?: "high" | "low" | "auto";
	loading?: "eager" | "lazy";
};

export type MediaGridMedia = Pick<
	Media,
	"id" | "mediaSourceId" | "fileName" | "mediaType" | "width" | "height"
>;

type TileThumbnailProps = {
	cancelOnUnmount?: boolean;
	onSettled?: () => void;
	alt: string;
	class: string;
	enabled?: boolean;
	fetchpriority?: "high" | "low" | "auto";
	height?: number | null;
	loading: "eager" | "lazy";
	sizes?: string;
	width?: number | null;
};

export type MediaGridThumbnailProps<TMedia extends MediaGridMedia = Media> =
	TileThumbnailProps & { media: TMedia; sourceRootPath?: string };

export type MediaGridLinkProps = {
	children: JSX.Element;
	class: string;
	"data-media-id": string;
	href: string;
	"aria-current"?:
		| "date"
		| "false"
		| "location"
		| "page"
		| "step"
		| "time"
		| "true";
	onClick?: (event: MouseEvent) => void;
	onContextMenu: (event: MouseEvent) => void;
};

type MediaTileStyleProps = {
	imageLoadPolicy?: MediaGridImageLoadPolicy;
	priority?: boolean;
	onContextMenu?: (event: MouseEvent) => void;
	linkComponent: (props: MediaGridLinkProps) => JSX.Element;
	class?: string;
	thumbnailClass?: string;
	overlayClass?: string;
	isBulkSelectMode?: boolean;
	isPreviewSelected?: boolean;
	isSelected?: boolean;
};

type MediaGridItemProps<TMedia extends MediaGridMedia> = MediaTileStyleProps & {
	media: TMedia;
	detailHash?: string;
	linkPrefix?: string;
	sourceRootPath?: string;
	canRenderThumbnail?: (media: TMedia) => boolean;
	renderThumbnail: (props: MediaGridThumbnailProps<TMedia>) => JSX.Element;
};

export function MediaGridItem<TMedia extends MediaGridMedia>(
	props: MediaGridItemProps<TMedia>,
) {
	const href = () => {
		const base = props.linkPrefix
			? `${props.linkPrefix}/${props.media.id}`
			: `/sources/${props.media.mediaSourceId}/${props.media.id}`;
		return props.detailHash ? `${base}#${props.detailHash}` : base;
	};
	const canRenderThumbnail = () =>
		props.canRenderThumbnail?.(props.media) ??
		props.media.mediaType !== "audio";

	return (
		<MediaGridTile
			class={props.class}
			thumbnailClass={props.thumbnailClass}
			overlayClass={props.overlayClass}
			imageLoadPolicy={props.imageLoadPolicy}
			priority={props.priority}
			onContextMenu={props.onContextMenu}
			linkComponent={props.linkComponent}
			isBulkSelectMode={props.isBulkSelectMode}
			isPreviewSelected={props.isPreviewSelected}
			isSelected={props.isSelected}
			id={props.media.id}
			href={href()}
			title={props.media.fileName}
			width={props.media.width}
			height={props.media.height}
			hasThumbnail={canRenderThumbnail()}
			fallbackLabel={mediaTypeLabel(props.media.mediaType)}
			renderThumbnail={(thumbnail) =>
				props.renderThumbnail(
					merge(thumbnail, {
						get media() {
							return props.media;
						},
						get sourceRootPath() {
							return props.sourceRootPath;
						},
					}),
				)
			}
		/>
	);
}

// Only caller-supplied overrides need Tailwind conflict resolution.
function tileClass(base: string, override?: string) {
	return override ? cn(base, override) : base;
}

/** A collection tile can link to a library item or an external provider's detail route. */
export function MediaGridTile(
	props: MediaTileStyleProps & {
		id: string;
		href: string;
		title: string;
		info?: string;
		width?: number | null;
		height?: number | null;
		hasThumbnail: boolean;
		fallbackLabel: string;
		renderThumbnail: (props: TileThumbnailProps) => JSX.Element;
	},
) {
	const LinkComponent = props.linkComponent;
	const hasExternalSelectionControl = useContext(
		MediaGridSelectionControlContext,
	);

	return (
		<LinkComponent
			class={tileClass(
				"group relative block aspect-landscape w-full in-data-[masonry]:h-full overflow-hidden rounded-md bg-muted text-start outline-none ring-offset-2 ring-offset-background focus-visible:ring-2 focus-visible:ring-ring" +
					(props.isSelected
						? " ring-2 ring-primary"
						: props.isPreviewSelected
							? " ring-2 ring-foreground"
							: ""),
				props.class,
			)}
			data-media-id={props.id}
			href={props.href}
			aria-current={props.isPreviewSelected ? "true" : undefined}
			onClick={undefined}
			onContextMenu={(event) => props.onContextMenu?.(event)}
		>
			<Show
				when={
					!hasExternalSelectionControl() &&
					(props.isBulkSelectMode || Boolean(props.isSelected))
				}
			>
				<span
					aria-hidden="true"
					class={cn(
						"absolute top-2 left-2 z-10 flex size-6 items-center justify-center rounded-full border shadow-sm backdrop-blur-xs motion-safe:transition-colors",
						props.isSelected
							? "border-primary bg-primary text-primary-foreground"
							: "border-white/90 bg-black/45 text-white",
					)}
				>
					<Show when={props.isSelected}>
						<Check
							aria-hidden="true"
							class="motion-safe:transition-transform motion-safe:duration-150 motion-safe:ease-out motion-safe:starting:scale-50"
							size={14}
							stroke-width={2.75}
						/>
					</Show>
				</span>
			</Show>

			<Show
				fallback={
					<div class="flex h-full w-full items-center justify-center bg-muted text-muted-foreground">
						{props.fallbackLabel}
					</div>
				}
				when={props.hasThumbnail}
			>
				{props.renderThumbnail({
					alt: props.title,
					class: tileClass(
						"h-full w-full object-cover in-data-[media-view=fit]:object-contain transition-transform duration-200 motion-safe:group-hover:scale-105 in-data-[media-view=fit]:scale-none! motion-reduce:transition-none",
						props.thumbnailClass,
					),
					height: props.height,
					get onSettled() {
						return props.imageLoadPolicy?.onSettled;
					},
					get cancelOnUnmount() {
						return props.imageLoadPolicy?.cancelOnUnmount;
					},
					get enabled() {
						return props.imageLoadPolicy?.enabled;
					},
					get fetchpriority() {
						return props.imageLoadPolicy?.fetchpriority;
					},
					get loading() {
						return (
							props.imageLoadPolicy?.loading ??
							(props.priority ? "eager" : "lazy")
						);
					},
					sizes: MEDIA_GRID_IMAGE_SIZES,
					width: props.width,
				})}
			</Show>

			{/* Subtle inner frame so white-background illustrations separate cleanly from the canvas. */}
			<span
				aria-hidden="true"
				class="pointer-events-none absolute inset-0 rounded-md ring-1 ring-inset ring-black/10 dark:ring-white/10"
			/>

			<div
				class={tileClass(
					"absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/60 to-transparent p-2 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100",
					props.overlayClass,
				)}
			>
				<p class="truncate font-medium text-white text-xs" title={props.title}>
					{props.title}
				</p>
				<Show when={props.info}>
					<p class="truncate text-white text-xs">{props.info}</p>
				</Show>
			</div>
		</LinkComponent>
	);
}
