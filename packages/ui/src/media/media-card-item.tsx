import { mediaTypeLabel } from "../shared/display-labels";
import { t } from "@solid-imager/i18n";
import type { MediaSafe } from "@solid-imager/core/media";
import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";
import { Card } from "../primitives/card";
import {
	Checkbox,
	CheckboxControl,
	CheckboxLabel,
} from "../primitives/checkbox";
import { cn } from "../utils/cn";

export type MediaCardMedia = MediaSafe & {
	filePath?: string;
};

export type MediaCardThumbnailProps = {
	alt: string;
	class: string;
	height?: number | null;
	loading: "eager" | "lazy";
	media: MediaCardMedia;
	sourceRootPath?: string;
	width?: number | null;
};

export type MediaCardLinkProps = {
	children: JSX.Element;
	class: string;
	href: string;
	onClick: (event: MouseEvent) => void;
};

type MediaCardItemProps = {
	media: MediaCardMedia;
	selectable?: boolean;
	isSelected?: boolean;
	onSelect?: (id: string) => void;
	priority?: boolean;
	sourceRootPath?: string;
	canRenderThumbnail?: (media: MediaCardMedia) => boolean;
	linkComponent?: (props: MediaCardLinkProps) => JSX.Element;
	renderThumbnail: (props: MediaCardThumbnailProps) => JSX.Element;
	class?: string;
	thumbnailContainerClass?: string;
	thumbnailClass?: string;
	checkboxContainerClass?: string;
	dimensionSeparator?: string;
};

function formatFileSize(bytes: number | null | undefined) {
	if (!bytes) {
		return t("useSourceMediaPage.nA");
	}
	return t("uploadMediaModal.valueKB", {
		value0: String((bytes / 1024).toFixed(1)),
	});
}

function formatDimensions(media: MediaCardMedia, separator: string) {
	return media.width && media.height
		? t("mediaCardItem.valueValueValue", {
				value0: String(media.width),
				value1: String(separator),
				value2: String(media.height),
			})
		: t("useSourceMediaPage.nA");
}

export function MediaCardItem(props: MediaCardItemProps) {
	const canRenderThumbnail = () =>
		props.canRenderThumbnail?.(props.media) ??
		props.media.mediaType !== "audio";
	const selected = () => props.isSelected ?? false;
	const href = () => `/sources/${props.media.mediaSourceId}/${props.media.id}`;

	const handleSelect = () => {
		if (props.selectable) {
			props.onSelect?.(props.media.id);
		}
	};

	return (
		<Card
			class={cn(
				"overflow-hidden transition-colors hover:border-input",
				selected() && "ring-2 ring-primary",
				props.class,
			)}
			onClick={handleSelect}
		>
			<div class="group relative">
				<div
					class={cn(
						"flex aspect-video w-full items-center justify-center overflow-hidden bg-muted ring-1 ring-inset ring-foreground/10",
						props.thumbnailContainerClass,
					)}
				>
					<Show
						fallback={
							<div class="text-muted-foreground">
								{mediaTypeLabel(props.media.mediaType)}
							</div>
						}
						when={canRenderThumbnail()}
					>
						{props.renderThumbnail({
							alt: props.media.fileName,
							class: cn(
								"h-full w-full object-cover transition-transform duration-300 group-hover:scale-105",
								props.thumbnailClass,
							),
							height: props.media.height,
							loading: props.priority ? "eager" : "lazy",
							media: props.media,
							sourceRootPath: props.sourceRootPath,
							width: props.media.width,
						})}
					</Show>
				</div>

				<Show when={props.selectable}>
					<div
						class={cn(
							"absolute top-2 left-2 z-10",
							props.checkboxContainerClass,
						)}
					>
						<Checkbox
							checked={selected()}
							onClick={(event) => event.stopPropagation()}
							onChange={() => props.onSelect?.(props.media.id)}
						>
							<CheckboxControl class="size-5 rounded-full border-white/90 bg-black/45 text-white shadow-sm backdrop-blur-xs transition-colors hover:bg-black/65 data-[checked]:border-primary data-[checked]:bg-primary data-[checked]:text-primary-foreground focus-visible:ring-ring" />
							<CheckboxLabel class="sr-only">
								{t("actions.selectMedia")}
							</CheckboxLabel>
						</Checkbox>
					</div>
				</Show>
			</div>

			<div class="space-y-1 p-3">
				<h3 class="truncate font-semibold text-sm" title={props.media.fileName}>
					{props.media.fileName}
				</h3>
				<Show when={props.media.filePath}>
					<p
						class="truncate text-muted-foreground text-xs"
						title={props.media.filePath}
					>
						{props.media.filePath}
					</p>
				</Show>
				<div class="flex justify-between pt-1 text-muted-foreground text-xs">
					<span>
						{formatDimensions(
							props.media,
							props.dimensionSeparator ?? "\u00d7",
						)}
					</span>
					<span>{formatFileSize(props.media.fileSize)}</span>
				</div>

				<Show when={!props.selectable}>
					<Show
						fallback={
							<a
								class="mt-2 block text-center text-primary text-sm hover:underline"
								href={href()}
								onClick={(event) => event.stopPropagation()}
							>
								{t("mediaCardItem.checkDetails")}
							</a>
						}
						when={props.linkComponent}
					>
						{(linkComponent) =>
							linkComponent()({
								children: "Check Details",
								class:
									"mt-2 block text-center text-primary text-sm hover:underline",
								href: href(),
								onClick: (event) => event.stopPropagation(),
							})
						}
					</Show>
				</Show>
			</div>
		</Card>
	);
}
