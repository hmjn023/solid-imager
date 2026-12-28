import { t } from "@solid-imager/i18n";
import type { MediaDetails } from "@solid-imager/core/media";
import {
	type MediaSource,
	MediaViewer as SharedMediaViewer,
} from "@solid-imager/ui/media-viewer";
import { createMemo } from "solid-js";
import { buildMediaContentUrl } from "~/infrastructure/media/thumbnail-runtime";
import { mediaPreviewPath } from "@solid-imager/core/http";
import { buildAbsoluteUrl, getApiFetch } from "~/infrastructure/fetch-helpers";

const MIME_BY_EXTENSION: Record<string, string> = {
	mp4: "video/mp4",
	webm: "video/webm",
	mov: "video/quicktime",
	mp3: "audio/mpeg",
	wav: "audio/wav",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	png: "image/png",
	webp: "image/webp",
	gif: "image/gif",
	bmp: "image/bmp",
	svg: "image/svg+xml",
};

function resolveMimeType(fileName: string) {
	const extension = fileName.split(".").pop()?.toLowerCase();
	return (
		(extension && MIME_BY_EXTENSION[extension]) || "application/octet-stream"
	);
}

type MediaSourceIdentity = Pick<
	MediaDetails,
	"id" | "mediaSourceId" | "mediaType" | "fileName"
>;

class ApiMediaSource implements MediaSource {
	readonly type: "image" | "video" | "audio";

	constructor(private readonly media: MediaSourceIdentity) {
		this.type =
			media.mediaType === "video"
				? "video"
				: media.mediaType === "audio"
					? "audio"
					: "image";
	}

	matches(media: MediaSourceIdentity) {
		return (
			this.media.id === media.id &&
			this.media.mediaSourceId === media.mediaSourceId &&
			this.media.mediaType === media.mediaType &&
			this.media.fileName === media.fileName
		);
	}

	async getUrl(signal?: AbortSignal) {
		const url = buildAbsoluteUrl(mediaPreviewPath(this.media));
		// Like thumbnails, native media elements can load the remote URL without a JS CORS fetch.
		if (this.type !== "image") return url;
		const response = await getApiFetch()(url, { cache: "no-store", signal });
		if (!response.ok) {
			throw new Error(
				t("mediaViewer.failedToFetchMediaValue", {
					value0: String(response.status),
				}),
			);
		}
		const blob = await response.blob();
		const typedBlob = new Blob([blob], {
			type:
				blob.type === "image/png"
					? blob.type
					: resolveMimeType(this.media.fileName),
		});
		return URL.createObjectURL(typedBlob);
	}

	revokeUrl(url: string) {
		if (!url.startsWith("blob:")) return;
		// SharedMediaViewer owns each URL until its effect is disposed. Let
		// the browser finish updating the outgoing image before revoking it.
		setTimeout(() => URL.revokeObjectURL(url), 0);
	}
}

export function MediaViewer(props: { media: MediaDetails }) {
	const source = createMemo((prev: ApiMediaSource | undefined) => {
		const { id, mediaSourceId, mediaType, fileName } = props.media;
		const identity = { id, mediaSourceId, mediaType, fileName };
		if (prev?.matches(identity)) return prev;
		return new ApiMediaSource(identity);
	});

	return (
		<SharedMediaViewer
			fileName={props.media.fileName}
			height={props.media.height}
			loadPsd={(signal) =>
				getApiFetch()(
					buildMediaContentUrl(props.media.mediaSourceId, props.media.id),
					{ signal },
				)
			}
			source={source()}
			width={props.media.width}
		/>
	);
}
