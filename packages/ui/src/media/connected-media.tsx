import type { Media, MediaDetails } from "@solid-imager/core/media";
import { t } from "@solid-imager/i18n";
import { useNavigate } from "@tanstack/solid-router";
import type { Accessor } from "solid-js";
import { AiTaggingModal as SharedAiTaggingModal } from "./ai-tagging-modal";
import { CharacterCropModal as SharedCharacterCropModal } from "./character-crop-modal";
import { MediaActions as SharedMediaActions } from "./media-actions";
import {
	type MediaGridImageLoadPolicy,
	type MediaGridLinkProps,
	MediaGridItem as SharedMediaGridItem,
} from "./media-grid-item";
import { MediaGridItemLink } from "./media-grid-item-link";
import { useMediaRuntime } from "./media-runtime-context";
import { MediaSidebarContent } from "./media-sidebar-content";
import {
	MoveCopyMediaDialog as SharedMoveCopyMediaDialog,
	type MoveCopyMediaDialogProps,
} from "./move-copy-media-dialog";
import { OppaiOracleModal as SharedOppaiOracleModal } from "./oppai-oracle-modal";
import {
	activateSimilaritySearch,
	activateTagSearch,
} from "../public/search/state";
import { UploadMediaModalContent } from "../imports/upload-media-modal-content";
import { getFetchedFilename } from "../utils/browser-download";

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

export type ConnectedMediaSidebarProps = {
	media: MediaDetails;
	isUpdating?: Accessor<boolean>;
	onSearchTag?: (tagName: string) => void;
	onUpdate?: () => void;
};

export function ConnectedMediaSidebar(props: ConnectedMediaSidebarProps) {
	const runtime = useMediaRuntime();
	const navigate = useNavigate();

	return (
		<MediaSidebarContent
			regionRuntime={runtime}
			activityApi={runtime.client.media}
			tagDictionaryLookup={runtime.client.tags}
			updatePositiveTags={runtime.client.media.updatePositiveTags}
			addCharacterToMedia={(_sourceId, mediaId, characterId) =>
				runtime.client.characters.addToMedia({ mediaId, characterId })
			}
			addIpToMedia={(_sourceId, mediaId, ipId) =>
				runtime.client.ips.addToMedia({ mediaId, ipId })
			}
			addProjectToMedia={(_sourceId, mediaId, projectId) =>
				runtime.client.projects.addToMedia({ mediaId, projectId })
			}
			allCharactersQueryOptions={runtime.queries.allCharactersQueryOptions}
			allIpsQueryOptions={runtime.queries.allIpsQueryOptions}
			allProjectsQueryOptions={runtime.queries.allProjectsQueryOptions}
			createCharacter={(data) => runtime.client.characters.create(data)}
			createIp={(data) => runtime.client.ips.create(data)}
			createProject={(data) => runtime.client.projects.create(data)}
			isUpdating={props.isUpdating}
			media={props.media}
			onSearchTag={
				props.onSearchTag ??
				((tagName) => {
					activateTagSearch(tagName);
					void navigate({ to: "/search" });
				})
			}
			onUpdate={props.onUpdate}
			projectsForMediaQueryOptions={
				runtime.queries.projectsForMediaQueryOptions
			}
			removeCharacterFromMedia={(_sourceId, mediaId, characterId) =>
				runtime.client.characters.removeFromMedia({ mediaId, characterId })
			}
			removeIpFromMedia={(_sourceId, mediaId, ipId) =>
				runtime.client.ips.removeFromMedia({ mediaId, ipId })
			}
			removeProjectFromMedia={(_sourceId, mediaId, projectId) =>
				runtime.client.projects.removeFromMedia({ mediaId, projectId })
			}
			updateMediaDescription={(mediaSourceId, mediaId, description) =>
				runtime.client.media.update({
					sourceId: mediaSourceId,
					mediaId,
					data: { description },
				})
			}
		/>
	);
}

export type ConnectedAiTaggingModalProps = {
	isOpen: boolean;
	onClose: () => void;
	mediaSourceId: string;
	mediaId: string;
	mediaType?: Media["mediaType"];
	onSuccess?: () => void;
};

export function ConnectedAiTaggingModal(props: ConnectedAiTaggingModalProps) {
	const runtime = useMediaRuntime();

	return (
		<SharedAiTaggingModal
			mediaType={props.mediaType}
			onSuccess={props.onSuccess}
			fetchTags={async () => {
				const result = await runtime.client.ai.tag({
					mediaSourceId: props.mediaSourceId,
					mediaId: props.mediaId,
				});
				if (!result) {
					throw new Error(t("aiTaggingModal.noTaggingResultReturned"));
				}
				return result;
			}}
			isOpen={props.isOpen}
			onClose={props.onClose}
		/>
	);
}

export type ConnectedOppaiOracleModalProps = {
	isOpen: boolean;
	onClose: () => void;
	mediaSourceId: string;
	mediaId: string;
	mediaType?: Media["mediaType"];
	onSuccess?: () => void;
};

export function ConnectedOppaiOracleModal(
	props: ConnectedOppaiOracleModalProps,
) {
	const runtime = useMediaRuntime();

	return (
		<SharedOppaiOracleModal
			mediaType={props.mediaType}
			onSuccess={props.onSuccess}
			fetchTags={async () => {
				const result = await runtime.client.ai.tagOppaiOracle({
					mediaSourceId: props.mediaSourceId,
					mediaId: props.mediaId,
				});
				if (!result) {
					throw new Error(t("oppaiOracleModal.noOppaiOracleResultReturned"));
				}
				return result;
			}}
			isOpen={props.isOpen}
			onClose={props.onClose}
		/>
	);
}

export type ConnectedCharacterCropModalProps = {
	isOpen: boolean;
	onClose: () => void;
	media: MediaDetails;
};

export function ConnectedCharacterCropModal(
	props: ConnectedCharacterCropModalProps,
) {
	const runtime = useMediaRuntime();

	return (
		<SharedCharacterCropModal
			jobs={runtime.client.jobs}
			api={runtime.client.ai}
			imageUrl={runtime.contentUrl(
				props.media.mediaSourceId,
				props.media.id,
				props.media.modifiedAt,
			)}
			isOpen={props.isOpen}
			media={props.media}
			onClose={props.onClose}
		/>
	);
}

export type ConnectedMediaActionsProps = {
	media: MediaDetails;
	onUpdate?: () => void;
};

export function ConnectedMediaActions(props: ConnectedMediaActionsProps) {
	const runtime = useMediaRuntime();
	const navigate = useNavigate();

	return (
		<SharedMediaActions
			aiTaggingModal={(modalProps) => (
				<ConnectedAiTaggingModal
					isOpen={modalProps.isOpen}
					mediaType={props.media.mediaType}
					mediaId={props.media.id}
					mediaSourceId={props.media.mediaSourceId}
					onClose={modalProps.onClose}
					onSuccess={props.onUpdate}
				/>
			)}
			characterCropModal={(modalProps) => (
				<ConnectedCharacterCropModal
					isOpen={modalProps.isOpen}
					media={props.media}
					onClose={modalProps.onClose}
				/>
			)}
			getCcipVectorStatus={() =>
				runtime.client.ai.ccipVectorStatus({
					mediaSourceId: props.media.mediaSourceId,
					mediaId: props.media.id,
				})
			}
			onDelete={async () => {
				// Snapshot the deleted row before awaiting: the viewer can move to
				// another media while the request runs, and props.media follows it.
				const deleted = {
					id: props.media.id,
					mediaSourceId: props.media.mediaSourceId,
				};
				await runtime.client.media.delete({
					sourceId: deleted.mediaSourceId,
					mediaId: deleted.id,
				});
				if (runtime.onAfterDeleteMedia) {
					await runtime.onAfterDeleteMedia(deleted);
					return;
				}
				await navigate({
					params: { mediaSourceId: deleted.mediaSourceId },
					replace: true,
					to: "/sources/$mediaSourceId",
				});
			}}
			onDownload={() => runtime.downloadMedia(props.media)}
			onFindSimilar={(model) => {
				activateSimilaritySearch(props.media.id, model);
				void navigate({ to: "/search" });
			}}
			onUpdate={props.onUpdate}
			onViewJobs={(jobId) => runtime.openJobs(jobId)}
			oppaiOracleModal={(modalProps) => (
				<ConnectedOppaiOracleModal
					isOpen={modalProps.isOpen}
					mediaType={props.media.mediaType}
					mediaId={props.media.id}
					mediaSourceId={props.media.mediaSourceId}
					onClose={modalProps.onClose}
				/>
			)}
			startCcipExtraction={(force) =>
				runtime.client.ai.startCcipExtraction({
					mediaSourceId: props.media.mediaSourceId,
					mediaId: props.media.id,
					force,
				})
			}
			useCcipJobEvents={runtime.useBatchJobEvents}
			startEmbeddingExtraction={() =>
				runtime.client.ai.startEmbeddingExtraction({
					mediaSourceId: props.media.mediaSourceId,
					mediaId: props.media.id,
					force: true,
				})
			}
			media={props.media}
		/>
	);
}

export function ConnectedMoveCopyMediaDialog(
	props: Omit<MoveCopyMediaDialogProps, "listSources">,
) {
	const runtime = useMediaRuntime();

	return (
		<SharedMoveCopyMediaDialog
			{...props}
			listSources={() => runtime.client.sources.list()}
		/>
	);
}

export type ConnectedUploadMediaModalProps = {
	sourceId?: string;
	isOpen: boolean;
	onClose: () => void;
	onUpload: (options: {
		file: File;
		reservationId?: string;
		filename: string;
		description: string;
		sourceUrl?: string;
		overwrite: boolean;
		autoIncrement: boolean;
	}) => Promise<void>;
	initialFile: File | null;
	initialFiles?: File[];
	pastedUrl: string | null;
};

export function ConnectedUploadMediaModal(
	props: ConnectedUploadMediaModalProps,
) {
	const runtime = useMediaRuntime();
	const reserveUploads = () => {
		const sourceId = props.sourceId;
		if (!sourceId) return undefined;
		return async (filenames: string[]) => {
			const { reservations } = await runtime.client.media.reserveUploads({
				sourceId,
				filenames,
			});
			return reservations;
		};
	};

	return (
		<UploadMediaModalContent
			initialFile={props.initialFile}
			initialFiles={props.initialFiles}
			isOpen={props.isOpen}
			onClose={props.onClose}
			onFetchUrl={async (url) => {
				const blob = await runtime.fetchUploadBlob(url);
				return new File([blob], getFetchedFilename(url, blob.type), {
					type: blob.type,
				});
			}}
			reserveUploads={reserveUploads()}
			onUpload={props.onUpload}
			pastedUrl={props.pastedUrl}
		/>
	);
}
