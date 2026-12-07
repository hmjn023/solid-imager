import { useWorkspaceNavigation } from "~/presentation/workspace-navigation";
import { mediaContentPath } from "@solid-imager/core/http";
import type { MediaDetails } from "@solid-imager/core/media";
import { MediaActions as SharedMediaActions } from "@solid-imager/ui/media-actions";
import { activateSimilaritySearch } from "@solid-imager/ui/search/state";
import { useNavigate, useRouter } from "@tanstack/solid-router";
import { AiTaggingModal } from "~/components/media/ai-tagging-modal";
import CharacterCropModal from "~/components/media/character-crop-modal";
import { OppaiOracleModal } from "~/components/media/oppai-oracle-modal";
import { useBatchJobEvents } from "~/hooks/use-batch-job-events";
import {
	getCcipVectorStatus,
	startCcipExtraction,
	startEmbeddingExtraction,
} from "~/infrastructure/api-clients/ai-api";
import { deleteMedia } from "~/infrastructure/api-clients/media-api";

export type MediaActionsProps = {
	media: MediaDetails;
	onUpdate?: () => void;
};

export function MediaActions(props: MediaActionsProps) {
	const workspace = useWorkspaceNavigation();
	const navigate = useNavigate();
	const router = useRouter();

	return (
		<SharedMediaActions
			aiTaggingModal={(modalProps) => (
				<AiTaggingModal
					isOpen={modalProps.isOpen}
					mediaType={props.media.mediaType}
					mediaId={props.media.id}
					mediaSourceId={props.media.mediaSourceId}
					onClose={modalProps.onClose}
					onSuccess={props.onUpdate}
				/>
			)}
			characterCropModal={(modalProps) => (
				<CharacterCropModal
					isOpen={modalProps.isOpen}
					media={props.media}
					onClose={modalProps.onClose}
				/>
			)}
			getCcipVectorStatus={() =>
				getCcipVectorStatus(props.media.mediaSourceId, props.media.id)
			}
			onDelete={async () => {
				const { id, mediaSourceId } = props.media;
				await deleteMedia(mediaSourceId, id);
				const deletedLocation = router.buildLocation({
					to: "/sources/$mediaSourceId/$mediaId",
					params: { mediaSourceId, mediaId: id },
				});
				if (
					router.history.location.pathname.replace(/\/$/, "") !==
					deletedLocation.pathname.replace(/\/$/, "")
				)
					return;
				await navigate({
					params: { mediaSourceId },
					replace: true,
					to: "/sources/$mediaSourceId",
				});
			}}
			onDownload={() => {
				const anchor = document.createElement("a");
				anchor.href = mediaContentPath(
					props.media.mediaSourceId,
					props.media.id,
					props.media.modifiedAt,
				);
				anchor.download = props.media.fileName;
				anchor.click();
			}}
			onFindSimilar={(model) => {
				activateSimilaritySearch(props.media.id, model);
				void navigate({ to: "/search" });
			}}
			onUpdate={props.onUpdate}
			onViewJobs={(jobId) => void workspace.open({ kind: "job", jobId })}
			oppaiOracleModal={(modalProps) => (
				<OppaiOracleModal
					isOpen={modalProps.isOpen}
					mediaType={props.media.mediaType}
					mediaId={props.media.id}
					mediaSourceId={props.media.mediaSourceId}
					onClose={modalProps.onClose}
				/>
			)}
			startCcipExtraction={(force) =>
				startCcipExtraction(props.media.mediaSourceId, props.media.id, force)
			}
			useCcipJobEvents={useBatchJobEvents}
			startEmbeddingExtraction={() =>
				startEmbeddingExtraction(props.media.mediaSourceId, props.media.id)
			}
			media={props.media}
		/>
	);
}
