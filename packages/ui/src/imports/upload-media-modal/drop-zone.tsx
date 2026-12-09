import { t } from "@solid-imager/i18n";
import {
	FileInput,
	FileInputDropzone,
	FileInputTrigger,
	type FileInputValueChangeDetails,
} from "@ui-sdk/solid/file-input";
import { Show } from "solid-js";
import { cn } from "../../utils/cn";
import { UploadFileQueueList } from "./file-queue-list";
import { EMPTY_FILE_SELECTION } from "./helpers";

export function UploadFileDropZone(props: {
	files: File[];
	disabled: boolean;
	onReceiveFiles: (files: File[], details: FileInputValueChangeDetails) => void;
	onSelectPickMode: (mode: "append" | "replace") => void;
	onRemoveFileAt: (index: number) => void;
}) {
	return (
		/* The draft owns the selection. The picker only reports each incoming batch. */
		<FileInput
			announcement={() => null}
			disabled={props.disabled}
			multiple
			onValueChange={props.onReceiveFiles}
			value={EMPTY_FILE_SELECTION}
		>
			<FileInputDropzone
				class={cn(
					"transition-colors data-[dragging]:border-primary data-[dragging]:bg-primary/5",
					props.files.length > 0
						? "rounded-md border p-3"
						: "rounded-lg border-2 border-dashed border-muted",
				)}
			>
				<Show
					when={props.files.length > 0}
					fallback={
						<FileInputTrigger
							class="block w-full rounded-lg p-6 text-center ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
							onClick={() => props.onSelectPickMode("replace")}
						>
							<span class="block font-medium text-sm">
								{t("uploadMediaModal.dragAndDropFiles")}
							</span>
							<span class="mt-1 block text-muted-foreground text-xs">
								{t("uploadMediaModal.orAddFilesUsingTheFilePicker")}
							</span>
							<span class="mt-3 inline-flex h-10 items-center justify-center rounded-md border border-input bg-background px-4 py-2 font-medium text-sm transition-colors hover:bg-accent hover:text-accent-foreground">
								{t("uploadMediaModal.chooseFiles")}
							</span>
						</FileInputTrigger>
					}
				>
					<UploadFileQueueList
						disabled={props.disabled}
						files={props.files}
						onRemoveFileAt={props.onRemoveFileAt}
						onSelectPickMode={props.onSelectPickMode}
					/>
				</Show>
			</FileInputDropzone>
		</FileInput>
	);
}
