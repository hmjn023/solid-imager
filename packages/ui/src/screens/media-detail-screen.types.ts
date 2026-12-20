import type { MediaDetails } from "@solid-imager/core/media";
import type {
	MediaChangedEvent,
	MediaDeletedEvent,
	ThumbnailGeneratedEvent,
} from "@solid-imager/core/events";
import type { QueryOptions } from "@tanstack/solid-query";
import type { Accessor } from "solid-js";
import type { JSX } from "@solidjs/web";
import type { MediaSourceEventTransport } from "../hooks/use-media-source-events";

export type MediaDetailScreenProps = {
	mediaSourceId: Accessor<string>;
	mediaId: Accessor<string>;
	// oxlint-disable-next-line typescript/no-explicit-any -- library type mismatch between oRPC and solid-query
	mediaDetailsQueryOptions: (
		mediaSourceId: string,
		mediaId: string,
	) => QueryOptions<MediaDetails> & { initialData?: undefined };
	sourceRootPath?: string;
	onAdditionalInvalidate?: () => Promise<void>;
	transport: MediaSourceEventTransport;
	renderMediaViewer: (
		media: MediaDetails,
		sourceRootPath?: string,
	) => JSX.Element;
	renderRelatedMedia?: (media: MediaDetails) => JSX.Element;
	renderMediaSidebar: (
		media: MediaDetails,
		isUpdating: Accessor<boolean>,
		onUpdate: () => void,
		sourceRootPath?: string,
	) => JSX.Element;
};

export type MediaDetailDataRenderProps = {
	details: MediaDetails;
	isPlaceholder?: Accessor<boolean>;
	isTransitioning: Accessor<boolean>;
	isUpdating: Accessor<boolean>;
	onUpdate: () => Promise<void>;
	sourceRootPath?: string;
};

export type MediaDetailEvent =
	| MediaChangedEvent
	| MediaDeletedEvent
	| ThumbnailGeneratedEvent;
