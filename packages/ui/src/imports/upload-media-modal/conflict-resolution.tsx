import { t } from "@solid-imager/i18n";
import { For, Show } from "solid-js";
import { Alert, AlertDescription, AlertTitle } from "../../primitives/alert";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "../../primitives/alert-dialog";
import { Label } from "../../primitives/label";
import {
	RadioGroup,
	RadioGroupItem,
	RadioGroupItemLabel,
} from "../../primitives/radio-group";
import {
	getConflictResolutionOptions,
	getUploadProgressWidth,
	isUploadConflictResolution,
	type UploadConflict,
	type UploadConflictResolution,
	type UploadProgress,
} from "./helpers";

export function UploadConflictResolutionField(props: {
	name: string;
	value: UploadConflictResolution;
	onChange: (value: UploadConflictResolution) => void;
}) {
	return (
		<div class="space-y-2">
			<Label id="conflict-resolution-label">
				{t("uploadMediaModal.onFilenameConflict")}
			</Label>
			<RadioGroup
				aria-labelledby="conflict-resolution-label"
				class="grid gap-2 sm:grid-cols-3"
				name={props.name}
				onChange={(value) => {
					if (isUploadConflictResolution(value)) {
						props.onChange(value);
					}
				}}
				value={props.value}
			>
				<For each={getConflictResolutionOptions()}>
					{(option) => (
						<RadioGroupItem
							class="items-start rounded-md border p-3 text-sm has-[[aria-checked=true]]:border-primary has-[[aria-checked=true]]:bg-accent"
							value={option.value}
						>
							<RadioGroupItemLabel class="block cursor-pointer space-y-1 font-normal leading-normal">
								<span class="block font-medium leading-none">
									{option.label}
								</span>
								<span class="block text-muted-foreground text-xs">
									{option.description}
								</span>
							</RadioGroupItemLabel>
						</RadioGroupItem>
					)}
				</For>
			</RadioGroup>
		</div>
	);
}

export function UploadConflictsAlert(props: { conflicts?: UploadConflict[] }) {
	return (
		<Show when={(props.conflicts?.length ?? 0) > 0}>
			<Alert variant="warning">
				<AlertTitle>
					{t("uploadMediaModal.aFileWithThisNameAlreadyExists")}
				</AlertTitle>
				<AlertDescription>
					<ul class="mt-2 list-disc space-y-1 pl-5">
						<For each={props.conflicts}>
							{(conflict) => (
								<li>
									{conflict.filename}
									<Show when={conflict.suggestedName}>
										<span> → {conflict.suggestedName}</span>
									</Show>
								</li>
							)}
						</For>
					</ul>
				</AlertDescription>
			</Alert>
		</Show>
	);
}

export function UploadProgressIndicator(props: {
	progress?: UploadProgress | null;
}) {
	return (
		<Show when={props.progress}>
			{(progress) => (
				<div class="rounded-md border p-3 text-sm">
					<div class="flex justify-between gap-3">
						<span>
							{progress().filename || t("uploadMediaModal.uploading")}
						</span>
						<span class="text-muted-foreground">
							{progress().status ||
								(progress().total
									? t("uploadMediaModal.valueValue", {
											value0: String(progress().current ?? 0),
											value1: String(progress().total),
										})
									: t("uploadMediaModal.processing"))}
						</span>
					</div>
					<div class="mt-2 h-2 overflow-hidden rounded bg-muted">
						<div
							class="upload-progress-fill h-full bg-primary transition-all"
							style={{
								"--upload-progress-width": getUploadProgressWidth(progress()),
							}}
						/>
					</div>
				</div>
			)}
		</Show>
	);
}

export function DiscardUploadDialog(props: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	onDiscard: () => void;
}) {
	return (
		<AlertDialog onOpenChange={props.onOpenChange} open={props.open}>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>
						{t("uploadMediaModal.discardUploadChanges")}
					</AlertDialogTitle>
					<AlertDialogDescription>
						{t("uploadMediaModal.yourSelectedFilesAndInputHaveNotBeenSaved")}
					</AlertDialogDescription>
				</AlertDialogHeader>
				<AlertDialogFooter>
					<AlertDialogCancel>{t("configScreen.keepEditing")}</AlertDialogCancel>
					<AlertDialogAction onClick={props.onDiscard}>
						{t("importReviewModal.discardAndClose")}
					</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}
