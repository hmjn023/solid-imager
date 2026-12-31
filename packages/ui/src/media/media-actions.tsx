import { ccipStatusLabel } from "../shared/display-labels";
import { t } from "@solid-imager/i18n";
import type { MediaDetails } from "@solid-imager/core/media";
import type {
	CcipVectorStatus,
	MediaCcipResponse,
	StartCcipExtractionResponse,
} from "@solid-imager/core/tagging";
import { getErrorMessage } from "@solid-imager/core/utils";

import Bookmark from "@lucide/solid/icons/bookmark";
import { GenerationMenuContext } from "./media-runtime-context";
import Copy from "@lucide/solid/icons/copy";
import ExternalLink from "@lucide/solid/icons/external-link";
import {
	type Accessor,
	createEffect,
	createSignal,
	createUniqueId,
	useContext,
	untrack,
} from "solid-js";
import { Button } from "../primitives/button";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "../primitives/dropdown-menu";
import type { ManagerJobHandlers } from "../hooks/batch-job-events.types";
import { useOpenOriginalMedia } from "./media-content-access";
import { MediaDeleteDialog } from "./media-delete-dialog";
import { useCopyMediaImage } from "./media-image-clipboard";
import { useRegionWorkspace } from "./region-workspace-context";
import { toast } from "../primitives/toast";
import {
	Binary,
	ChevronDown,
	Download,
	Ellipsis,
	Scan,
	ScanSearch,
	Sparkles,
	Trash2,
} from "../workspace/icons";

export { MediaContentAccessContext } from "./media-content-access";

export type MediaActionModalProps = {
	isOpen: boolean;
	onClose: () => void;
};

export type MediaActionsProps = {
	media: MediaDetails;
	onUpdate?: () => void;
	onFindSimilar?: (
		model?: import("@solid-imager/core/search").SimilarityModel,
	) => void;
	onDownload?: () => void | Promise<void>;
	onViewJobs?: (jobId: string) => void;
	onDelete?: () => void | Promise<void>;
	aiTaggingModal?: (
		props: MediaActionModalProps,
	) => import("@solidjs/web").JSX.Element;
	characterCropModal?: (
		props: MediaActionModalProps,
	) => import("@solidjs/web").JSX.Element;
	oppaiOracleModal?: (
		props: MediaActionModalProps,
	) => import("@solidjs/web").JSX.Element;
	getCcipVectorStatus?: () => Promise<CcipVectorStatus>;
	startCcipExtraction?: (force: boolean) => Promise<MediaCcipResponse>;
	startEmbeddingExtraction?: () => Promise<StartCcipExtractionResponse>;
	useCcipJobEvents?: (
		activeJobId: Accessor<string | null>,
		handlers: ManagerJobHandlers,
		options?: { subscribeImmediately?: boolean },
	) => void;
};

const CCIP_STATUS_REFRESH_INTERVAL_MS = 1_000;
const CCIP_MISSING_STATUS_LIMIT = 5;

export function MediaActions(props: MediaActionsProps) {
	const openGeneration = useContext(GenerationMenuContext);
	const regionWorkspace = useRegionWorkspace();
	const copyMediaImage = useCopyMediaImage();
	const openOriginalMedia = useOpenOriginalMedia();
	const [isAiTaggingModalOpen, setIsAiTaggingModalOpen] = createSignal(false);
	const [isOppaiOracleModalOpen, setIsOppaiOracleModalOpen] =
		createSignal(false);
	const [isCharacterCropModalOpen, setIsCharacterCropModalOpen] =
		createSignal(false);
	const [moreActionsOpen, setMoreActionsOpen] = createSignal(false);
	const [ccipStatus, setCcipStatus] = createSignal<
		"missing" | "processing" | "ready" | "stale" | "failed"
	>("missing");
	const [activeCcipJobId, setActiveCcipJobId] = createSignal<string | null>(
		null,
	);
	const [isCcipJobPending, setIsCcipJobPending] = createSignal(false);
	const [isExtractingCcip, setIsExtractingCcip] = createSignal(false);
	const [isExtractingEmbedding, setIsExtractingEmbedding] = createSignal(false);
	const [isDeleteDialogOpen, setIsDeleteDialogOpen] = createSignal(false);
	const [isDeleting, setIsDeleting] = createSignal(false);
	const [deleteError, setDeleteError] = createSignal<string | undefined>();
	const [ccipMissingStatusCount, setCcipMissingStatusCount] = createSignal(0);
	let ccipStatusRequestId = 0;
	const isImage = () => props.media.mediaType === "image";
	const supportsVisualAnalysis = () =>
		isImage() || props.media.mediaType === "video";

	const refreshCcipStatus = async () => {
		const requestId = ccipStatusRequestId + 1;
		ccipStatusRequestId = requestId;
		if (!supportsVisualAnalysis() || !props.getCcipVectorStatus) return;
		const activeJobIdAtRequest = activeCcipJobId();
		try {
			const result = await props.getCcipVectorStatus();
			if (ccipStatusRequestId !== requestId) return;
			if (
				result.status === "missing" &&
				activeJobIdAtRequest &&
				activeCcipJobId() === activeJobIdAtRequest
			) {
				const missingStatusCount = ccipMissingStatusCount() + 1;
				setCcipMissingStatusCount(missingStatusCount);
				if (missingStatusCount >= CCIP_MISSING_STATUS_LIMIT) {
					setCcipStatus("failed");
					setActiveCcipJobId(null);
					setIsCcipJobPending(false);
				}
				return;
			}
			setCcipMissingStatusCount(0);
			setCcipStatus(result.status);
			setActiveCcipJobId(result.jobId ?? null);
			setIsCcipJobPending(result.status === "processing");
		} catch {
			if (ccipStatusRequestId !== requestId) return;
			if (isCcipJobPending()) return;
			setCcipStatus("failed");
			setActiveCcipJobId(null);
			setIsCcipJobPending(false);
		}
	};

	createEffect(
		() => [props.media.id, props.media.mediaSourceId, props.media.mediaType],
		() => {
			setIsAiTaggingModalOpen(false);
			setIsOppaiOracleModalOpen(false);
			setIsCharacterCropModalOpen(false);
			setMoreActionsOpen(false);
			setIsExtractingCcip(false);
			setIsExtractingEmbedding(false);
			setIsCcipJobPending(false);
			setActiveCcipJobId(null);
			setCcipMissingStatusCount(0);
			untrack(() => {
				setCcipStatus(props.getCcipVectorStatus ? "missing" : "ready");
				void refreshCcipStatus();
			});
		},
	);

	const handleEmbeddingExtraction = async () => {
		if (
			!supportsVisualAnalysis() ||
			!props.startEmbeddingExtraction ||
			isExtractingEmbedding()
		)
			return;
		setMoreActionsOpen(false);
		setIsExtractingEmbedding(true);
		const mediaId = props.media.id;
		try {
			const result = await props.startEmbeddingExtraction();
			toast.success(t("mediaActions.embeddingGemma2ExtractionQueued"), {
				duration: 7_000,
				action: props.onViewJobs
					? {
							label: t("actions.viewJobs"),
							onClick: () => props.onViewJobs?.(result.jobId),
						}
					: undefined,
			});
		} catch (error) {
			toast.error(
				t("mediaActions.failedToExtractEmbeddingGemma2VectorValue", {
					value0: String(getErrorMessage(error)),
				}),
			);
		} finally {
			if (props.media.id === mediaId) setIsExtractingEmbedding(false);
		}
	};

	const handleCcipExtraction = async () => {
		if (!supportsVisualAnalysis() || !props.startCcipExtraction) return;
		setMoreActionsOpen(false);
		setIsExtractingCcip(true);
		const currentMediaId = props.media.id;
		const currentMediaSourceId = props.media.mediaSourceId;
		const isCurrentMedia = () =>
			props.media.id === currentMediaId &&
			props.media.mediaSourceId === currentMediaSourceId;
		try {
			const result = await props.startCcipExtraction(
				ccipStatus() === "ready" || ccipStatus() === "stale",
			);
			if (!isCurrentMedia()) return;
			setCcipStatus("processing");
			const jobId = result.jobId;
			setActiveCcipJobId(jobId ?? null);
			setIsCcipJobPending(true);
			setCcipMissingStatusCount(0);
			void refreshCcipStatus();
			toast.success(t("mediaActions.cCIPVectorExtractionQueued"), {
				duration: 7_000,
				action:
					jobId && props.onViewJobs
						? {
								label: t("actions.viewJobs"),
								onClick: () => props.onViewJobs?.(jobId),
							}
						: undefined,
			});
		} catch (error) {
			if (!isCurrentMedia()) return;
			toast.error(
				t("mediaActions.failedToExtractCCIPVectorValue", {
					value0: String(getErrorMessage(error)),
				}),
			);
		} finally {
			if (isCurrentMedia()) {
				setIsExtractingCcip(false);
			}
		}
	};

	if (props.useCcipJobEvents) {
		props.useCcipJobEvents(
			() => activeCcipJobId(),
			{
				handleJobProgress: () => {
					setCcipStatus("processing");
					setIsCcipJobPending(true);
					setCcipMissingStatusCount(0);
				},
				handleJobCompleted: () => {
					void refreshCcipStatus();
				},
				handleJobFailed: (event) => {
					setCcipStatus("failed");
					setActiveCcipJobId(null);
					setIsCcipJobPending(false);
					setCcipMissingStatusCount(0);
					if (event.error) {
						toast.error(
							t("mediaActions.failedToExtractCCIPVectorValue", {
								value0: String(event.error),
							}),
						);
					}
				},
			},
			{ subscribeImmediately: true },
		);
	}

	createEffect(
		() => isCcipJobPending(),
		(pending) => {
			if (!pending) return;
			const intervalId = setInterval(() => {
				if (!document.hidden) void refreshCcipStatus();
			}, CCIP_STATUS_REFRESH_INTERVAL_MS);
			return () => clearInterval(intervalId);
		},
	);

	const handleDownload = async () => {
		if (!props.onDownload) return;
		setMoreActionsOpen(false);
		try {
			await props.onDownload();
		} catch (error) {
			toast.error(
				t("mediaActions.failedToDownloadMediaValue", {
					value0: String(getErrorMessage(error)),
				}),
			);
		}
	};

	const openModalFromMoreActions = (openModal: () => void) => {
		setMoreActionsOpen(false);
		queueMicrotask(openModal);
	};

	const handleDelete = async () => {
		if (!props.onDelete || isDeleting()) return false;
		setIsDeleting(true);
		setDeleteError(undefined);
		try {
			await props.onDelete();
			setIsDeleteDialogOpen(false);
			toast.success(t("mediaActions.mediaDeleted"));
			return true;
		} catch (error) {
			const message = getErrorMessage(error);
			setDeleteError(message);
			toast.error(
				t("mediaActions.failedToDeleteMediaValue", {
					value0: String(message),
				}),
			);
			return false;
		} finally {
			setIsDeleting(false);
		}
	};

	const ccipActionLabel = () => {
		if (ccipStatus() === "ready" || ccipStatus() === "stale") {
			return t("mediaActions.reExtractCCIPVector");
		}
		if (ccipStatus() === "processing")
			return t("mediaActions.extractingCCIPVector");
		return t("mediaActions.extractCCIPVector");
	};
	const ccipStatusId = createUniqueId();
	const ccipStatusText = () =>
		t("mediaActions.cCIPStatusValue", {
			value0: ccipStatusLabel(ccipStatus()),
		});
	const hasCcipActions = () =>
		supportsVisualAnalysis() &&
		props.getCcipVectorStatus &&
		props.startCcipExtraction;
	const hasAnalysisActions = () =>
		(supportsVisualAnalysis() &&
			(props.oppaiOracleModal ||
				props.startEmbeddingExtraction ||
				props.onFindSimilar)) ||
		(isImage() && props.characterCropModal) ||
		hasCcipActions();
	const hasFileActions = () => isImage() || props.onDownload || props.onDelete;

	return (
		<>
			<div class="flex w-full flex-nowrap items-center gap-1.5 md:w-auto md:gap-2">
				<ShowAction when={supportsVisualAnalysis() && props.aiTaggingModal}>
					<Button
						class="min-h-11 min-w-0 flex-1 @max-[18rem]/detail:gap-1 @max-[18rem]/detail:px-1 md:h-9 md:min-h-9 md:flex-none"
						onClick={() => setIsAiTaggingModalOpen(true)}
						size="sm"
					>
						<Sparkles
							aria-hidden="true"
							class="@max-[14rem]/detail:hidden"
							size={15}
						/>
						<span class="whitespace-normal text-balance">
							{t("mediaActions.extractTags")}
						</span>
					</Button>
				</ShowAction>
				<ShowAction when={supportsVisualAnalysis() && props.onFindSimilar}>
					<Button
						class="min-h-11 min-w-0 flex-1 @max-[18rem]/detail:gap-1 @max-[18rem]/detail:px-1 disabled:border-border disabled:bg-muted disabled:text-muted-foreground disabled:opacity-90 md:h-9 md:min-h-9 md:flex-none"
						disabled={
							props.getCcipVectorStatus !== undefined &&
							ccipStatus() !== "ready"
						}
						onClick={() => props.onFindSimilar?.()}
						size="sm"
						title={
							ccipStatus() === "ready"
								? undefined
								: t("mediaActions.cCIPVectorIsRequiredBeforeSimilarSearch")
						}
						variant="outline"
					>
						<ScanSearch
							aria-hidden="true"
							class="@max-[14rem]/detail:hidden"
							size={15}
						/>
						<span class="whitespace-normal text-balance">
							{t("mediaActions.findSimilar")}
						</span>
					</Button>
				</ShowAction>
				<ShowAction when={hasAnalysisActions() || hasFileActions()}>
					<DropdownMenu
						onOpenChange={setMoreActionsOpen}
						open={moreActionsOpen()}
						placement="bottom-end"
					>
						<DropdownMenuTrigger
							class="flex size-11 @max-[18rem]/detail:w-touch-target shrink-0 items-center justify-center gap-1.5 rounded-md border border-input bg-card p-0 font-medium text-foreground text-xs outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring sm:w-auto sm:px-3 md:h-9 md:min-h-9"
							title={t("mediaActions.moreActions")}
						>
							<Ellipsis aria-hidden="true" class="sm:hidden" size={16} />
							<span class="sr-only sm:not-sr-only">
								{t("mediaActions.moreActions")}
							</span>
							<ChevronDown
								aria-hidden="true"
								class="hidden sm:inline"
								size={14}
							/>
						</DropdownMenuTrigger>
						<DropdownMenuContent class="workspace-theme w-76 max-w-full space-y-1 p-1.5 shadow-xl">
							<ShowAction when={openGeneration && isImage()}>
								<DropdownMenuItem
									class="min-h-11 md:min-h-9"
									onSelect={() => openGeneration?.({ media: props.media })}
								>
									<Bookmark aria-hidden="true" size={14} />
									{t("generation.registerPreset")}
								</DropdownMenuItem>
								<DropdownMenuSeparator />
							</ShowAction>
							<ShowAction
								when={props.onFindSimilar && supportsVisualAnalysis()}
							>
								<DropdownMenuItem
									class="min-h-11 md:min-h-9 whitespace-normal"
									onSelect={() => {
										setMoreActionsOpen(false);
										props.onFindSimilar?.("embeddinggemma2");
									}}
								>
									<ScanSearch aria-hidden="true" size={14} />
									{t("mediaActions.findSimilarEmbeddingGemma2")}
								</DropdownMenuItem>
							</ShowAction>
							<ShowAction
								when={
									props.startEmbeddingExtraction && supportsVisualAnalysis()
								}
							>
								<DropdownMenuItem
									class="min-h-11 md:min-h-9 whitespace-normal"
									disabled={isExtractingEmbedding()}
									onSelect={() => void handleEmbeddingExtraction()}
								>
									<Binary aria-hidden="true" size={14} />
									{t("mediaActions.extractEmbeddingGemma2Vector")}
								</DropdownMenuItem>
							</ShowAction>
							<ShowAction
								when={supportsVisualAnalysis() && props.oppaiOracleModal}
							>
								<DropdownMenuItem
									class="min-h-11 md:min-h-9"
									onSelect={() =>
										openModalFromMoreActions(() =>
											setIsOppaiOracleModalOpen(true),
										)
									}
								>
									<Sparkles aria-hidden="true" size={14} />
									{t("mediaActions.extractTagsOppaiOracle")}
								</DropdownMenuItem>
							</ShowAction>
							<ShowAction
								when={
									isImage() && (regionWorkspace || props.characterCropModal)
								}
							>
								<DropdownMenuItem
									class="min-h-11 md:min-h-9"
									onSelect={() => {
										if (regionWorkspace) {
											setMoreActionsOpen(false);
											regionWorkspace.switchTab("regions");
											return;
										}
										openModalFromMoreActions(() =>
											setIsCharacterCropModalOpen(true),
										);
									}}
								>
									<Scan aria-hidden="true" size={14} />
									{t("mediaActions.detectCropCharacters")}
								</DropdownMenuItem>
							</ShowAction>
							<ShowAction when={hasCcipActions()}>
								<DropdownMenuItem
									class="min-h-11 md:min-h-9"
									aria-describedby={ccipStatusId}
									disabled={isExtractingCcip() || isCcipJobPending()}
									onSelect={() => void handleCcipExtraction()}
								>
									<Binary aria-hidden="true" size={14} />
									<span class="flex flex-col">
										{ccipActionLabel()}
										<span
											aria-hidden="true"
											class="text-label-sm text-muted-foreground"
										>
											{ccipStatusText()}
										</span>
									</span>
								</DropdownMenuItem>
							</ShowAction>
							<ShowAction when={hasAnalysisActions() && hasFileActions()}>
								<DropdownMenuSeparator />
							</ShowAction>
							<ShowAction when={isImage()}>
								<DropdownMenuItem
									class="min-h-11 md:min-h-9"
									onSelect={() => void copyMediaImage(props.media)}
								>
									<Copy aria-hidden="true" size={14} />
									{t("actions.copyImage")}
								</DropdownMenuItem>
							</ShowAction>
							<ShowAction when={props.onDownload}>
								<DropdownMenuItem
									class="min-h-11 md:min-h-9"
									onSelect={() => openOriginalMedia(props.media)}
								>
									<ExternalLink aria-hidden="true" size={14} />
									{t("actions.openOriginalInNewTab")}
								</DropdownMenuItem>
								<DropdownMenuItem
									class="min-h-11 md:min-h-9"
									onSelect={() => void handleDownload()}
								>
									<Download aria-hidden="true" size={14} />
									{t("mediaActions.downloadOriginal")}
								</DropdownMenuItem>
							</ShowAction>
							<ShowAction when={props.onDelete}>
								<DropdownMenuItem
									class="min-h-11 text-destructive focus:bg-destructive/10 focus:text-destructive md:min-h-9"
									onSelect={() =>
										openModalFromMoreActions(() => {
											setDeleteError(undefined);
											setIsDeleteDialogOpen(true);
										})
									}
								>
									<Trash2 aria-hidden="true" size={14} />
									{t("mediaActions.deleteMedia")}
								</DropdownMenuItem>
							</ShowAction>
						</DropdownMenuContent>
					</DropdownMenu>
					<ShowAction when={hasCcipActions()}>
						<p id={ccipStatusId} class="sr-only" aria-live="polite">
							{ccipStatusText()}
						</p>
					</ShowAction>
				</ShowAction>
			</div>
			<ShowAction
				when={
					props.media.mediaType === "video" &&
					(props.aiTaggingModal || hasAnalysisActions())
				}
			>
				<p class="mt-1 text-xs text-muted-foreground">
					{t("mediaActions.aIAnalyzesThisVideoSRepresentativeThumbnail")}
				</p>
			</ShowAction>

			<ShowAction when={supportsVisualAnalysis() && props.aiTaggingModal}>
				{props.aiTaggingModal?.({
					isOpen: isAiTaggingModalOpen(),
					onClose: () => setIsAiTaggingModalOpen(false),
				})}
			</ShowAction>
			<ShowAction when={supportsVisualAnalysis() && props.oppaiOracleModal}>
				{props.oppaiOracleModal?.({
					isOpen: isOppaiOracleModalOpen(),
					onClose: () => setIsOppaiOracleModalOpen(false),
				})}
			</ShowAction>
			<ShowAction when={isImage() && props.characterCropModal}>
				{props.characterCropModal?.({
					isOpen: isCharacterCropModalOpen(),
					onClose: () => setIsCharacterCropModalOpen(false),
				})}
			</ShowAction>
			<ShowAction when={props.onDelete}>
				<MediaDeleteDialog
					error={deleteError()}
					fileName={props.media.fileName}
					isSubmitting={isDeleting()}
					onConfirm={handleDelete}
					onOpenChange={setIsDeleteDialogOpen}
					open={isDeleteDialogOpen()}
				/>
			</ShowAction>
		</>
	);
}

type ShowActionProps = {
	when: unknown;
	children: import("@solidjs/web").JSX.Element;
};

function ShowAction(props: ShowActionProps) {
	return <>{props.when ? props.children : null}</>;
}
