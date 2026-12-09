import { mediaContentPath } from "@solid-imager/core/http";
import type { MediaDetails } from "@solid-imager/core/media";
import { MediaViewer as SharedMediaViewer } from "@solid-imager/ui/media-viewer";
import { createMemo } from "solid-js";

export function MediaViewer(props: { media: MediaDetails }) {
	const source = createMemo(() => ({
		type: props.media.mediaType,
		url: mediaContentPath(
			props.media.mediaSourceId,
			props.media.id,
			props.media.modifiedAt,
		),
	}));
	return (
		<SharedMediaViewer
			fileName={props.media.fileName}
			height={props.media.height}
			source={source()}
			width={props.media.width}
		/>
	);
}
