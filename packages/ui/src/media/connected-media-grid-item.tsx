import type { Media } from "@solid-imager/core/media";
import {
	type MediaGridImageLoadPolicy,
	type MediaGridLinkProps,
	MediaGridItem as SharedMediaGridItem,
} from "./media-grid-item";
import { MediaGridItemLink } from "./media-grid-item-link";
import { useMediaRuntime } from "./media-runtime-context";

export type ConnectedMediaGridItemProps = {
	detailHash?: string;
	linkPrefix?: string;
	media: Media;
	imageLoadPolicy?: MediaGridImageLoadPolicy;
	onContextMenu?: (event: MouseEvent) => void;
	priority?: boolean;
	sourceRootPath?: string;
	isBulkSelectMode?: boolean;
	isPreviewSelected?: boolean;
	isSelected?: boolean;
	onToggleSelect?: () => void;
	onPrepareMediaDetail?: () => void;
	onPreviewSelect?: () => void;
	onSelectGesture?: (event: MouseEvent | KeyboardEvent) => void;
	onOpenMediaDetail?: () => void;
};

export function ConnectedMediaGridItem(props: ConnectedMediaGridItemProps) {
	const runtime = useMediaRuntime();

	return (
		<SharedMediaGridItem
			isBulkSelectMode={props.isBulkSelectMode}
			isPreviewSelected={props.isPreviewSelected}
			isSelected={props.isSelected}
			imageLoadPolicy={props.imageLoadPolicy}
			linkComponent={(linkProps: MediaGridLinkProps) => (
				<MediaGridItemLink
					detailHash={props.detailHash}
					isBulkSelectMode={props.isBulkSelectMode}
					isSelected={props.isSelected}
					linkProps={linkProps}
					media={props.media}
					onOpenMediaDetail={props.onOpenMediaDetail}
					onPrepareMediaDetail={props.onPrepareMediaDetail}
					onPreviewSelect={props.onPreviewSelect}
					onSelectGesture={props.onSelectGesture}
					onToggleSelect={props.onToggleSelect}
				>
					{linkProps.children}
				</MediaGridItemLink>
			)}
			detailHash={props.detailHash}
			linkPrefix={props.linkPrefix}
			media={props.media}
			onContextMenu={props.onContextMenu}
			priority={props.priority}
			renderThumbnail={(thumbnailProps) =>
				runtime.renderThumbnail(thumbnailProps)
			}
			sourceRootPath={props.sourceRootPath}
		/>
	);
}
