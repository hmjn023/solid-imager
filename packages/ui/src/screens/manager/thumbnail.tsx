import { t } from "@solid-imager/i18n";
import { Button } from "../../primitives/button";
import type { UseManagerPageResult } from "../../hooks/use-manager-page";
import { ManagerJobStatus } from "./job-status";
import { MANAGER_CARD_CLASS, ManagerSectionHeader } from "./section-header";
import { SourceSelect } from "./source-select";

export function ThumbnailWarmupPanel(props: { manager: UseManagerPageResult }) {
	const isStarting = () => props.manager.batchPendingAction() === "start";

	return (
		<div class="space-y-5">
			<ManagerSectionHeader
				description={t(
					"thumbnail.generateMissing256pxGridThumbnailsWithoutReplacingExisting512px",
				)}
				title={t("thumbnail.thumbnailWarmup")}
			/>

			<section class={MANAGER_CARD_CLASS}>
				<div class="space-y-1.5">
					<SourceSelect
						sources={props.manager.sources()}
						onChange={props.manager.setSelectedSourceId}
						value={props.manager.selectedSourceId()}
					/>
					<p class="text-xs text-muted-foreground">
						{t("thumbnail.onlyMissing256pxVariantsAreQueuedSelectOneSource")}
					</p>
				</div>
				<div class="mt-4 flex justify-end border-border border-t pt-4">
					<Button
						class="w-full sm:w-auto"
						disabled={
							isStarting() ||
							!!props.manager.activeJobId() ||
							!props.manager.selectedSourceId()
						}
						onClick={() => void props.manager.handleStartThumbnailWarmup()}
					>
						{isStarting()
							? t("thumbnail.submitting")
							: t("thumbnail.warmMissingThumbnails")}
					</Button>
				</div>
			</section>

			<ManagerJobStatus manager={props.manager} />
		</div>
	);
}
