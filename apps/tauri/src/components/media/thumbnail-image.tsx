import type { MediaSafe } from "@solid-imager/core/media";
import { ThumbnailImage as SharedThumbnailImage } from "@solid-imager/ui/thumbnail-image";
import {
	type BuildThumbnailUrlArgs,
	createHttpThumbnailSource,
	type ThumbnailRequestSize,
} from "@solid-imager/ui/thumbnail-source";
import { buildThumbnailUrl } from "~/infrastructure/media/thumbnail-runtime";

type ThumbnailImageProps = {
	cancelOnUnmount?: boolean;
	onSettled?: () => void;
	alt: string;
	class?: string;
	enabled?: boolean;
	fallback?: string;
	fetchpriority?: "high" | "low" | "auto";
	height?: number | null;
	loading?: "eager" | "lazy";
	maxRetries?: number;
	media: MediaSafe;
	retryDelayMs?: number;
	requestedSize?: ThumbnailRequestSize;
	sizes?: string;
	sourceRootPath?: string;
	width?: number | null;
};

function buildUrl(args: BuildThumbnailUrlArgs): string {
	return buildThumbnailUrl(args);
}

const RESPONSIVE_SIZES = [256, 512] as const;

export function ThumbnailImage(props: ThumbnailImageProps) {
	const source = createHttpThumbnailSource({
		buildUrl,
		get defaultSize() {
			return props.requestedSize ?? (props.sizes ? 512 : undefined);
		},
		get maxRetries() {
			return props.maxRetries;
		},
		get mediaId() {
			return props.media.id;
		},
		get mediaSourceId() {
			return props.media.mediaSourceId;
		},
		get modifiedAt() {
			return props.media.modifiedAt;
		},
		get responsiveSizes() {
			return props.sizes ? RESPONSIVE_SIZES : undefined;
		},
		get retryDelayMs() {
			return props.retryDelayMs;
		},
	});
	return (
		<SharedThumbnailImage
			cancelOnUnmount={props.cancelOnUnmount}
			alt={props.alt}
			class={props.class}
			enabled={props.enabled}
			fallback={props.fallback}
			fetchpriority={props.fetchpriority}
			height={props.height}
			loading={props.loading}
			onSettled={props.onSettled}
			sizes={props.sizes}
			source={source}
			width={props.width}
		/>
	);
}
