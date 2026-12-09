import { mediaThumbnailPath } from "@solid-imager/core/http";
import type { MediaSafe } from "@solid-imager/core/media";
import { StaticThumbnailImage } from "@solid-imager/ui/thumbnail-image";
import {
	type BuildThumbnailUrlArgs,
	type ThumbnailRequestSize,
} from "@solid-imager/ui/thumbnail-source";
import { createMemo } from "solid-js";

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

export function buildThumbnailUrl(args: BuildThumbnailUrlArgs): string {
	return mediaThumbnailPath(args.mediaSourceId, args.mediaId, args);
}

export function ThumbnailImage(props: ThumbnailImageProps) {
	const source = createMemo(() => {
		const { id: mediaId, mediaSourceId, modifiedAt } = props.media;
		const sizes = Boolean(props.sizes);
		const size = props.requestedSize ?? (sizes ? 512 : undefined);
		const urls = (cacheKey: number) => ({
			url: buildThumbnailUrl({ mediaId, mediaSourceId, cacheKey, size }),
			srcSet: sizes
				? ([256, 512] as const)
						.map(
							(size) =>
								`${buildThumbnailUrl({ mediaId, mediaSourceId, cacheKey, size })} ${size}w`,
						)
						.join(", ")
				: undefined,
		});
		return {
			...urls(new Date(modifiedAt).getTime()),
			retry: {
				build: () => urls(Date.now()),
				delayMs: props.retryDelayMs ?? 1500,
				maxAttempts: props.maxRetries ?? 10,
			},
		};
	});
	return (
		<StaticThumbnailImage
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
			source={source()}
			width={props.width}
		/>
	);
}
