import {
	mediaContentPath,
	mediaPreviewPath,
	mediaThumbnailPath,
} from "@solid-imager/core/http";
import type { MediaDetails } from "@solid-imager/core/media";
import { MediaViewer as SharedMediaViewer } from "@solid-imager/ui/media-viewer";
import { createMemo } from "solid-js";

export function MediaViewer(props: { media: MediaDetails }) {
	const source = createMemo(() => ({
		type: props.media.mediaType,
		url: mediaPreviewPath(props.media),
	}));
	const placeholderUrl = createMemo(() =>
		props.media.mediaType === "image"
			? mediaThumbnailPath(props.media.mediaSourceId, props.media.id, {
					cacheKey: new Date(props.media.modifiedAt).getTime(),
					size: 512,
				})
			: undefined,
	);
	return (
		<SharedMediaViewer
			fileName={props.media.fileName}
			height={props.media.height}
			loadPsd={(signal) =>
				fetch(
					mediaContentPath(
						props.media.mediaSourceId,
						props.media.id,
						props.media.modifiedAt,
					),
					{ signal },
				)
			}
			placeholderUrl={placeholderUrl()}
			source={source()}
			width={props.media.width}
		/>
	);
}
