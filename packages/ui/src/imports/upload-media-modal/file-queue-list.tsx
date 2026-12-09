import X from "@lucide/solid/icons/x";
import { t } from "@solid-imager/i18n";
import { FileInputTrigger } from "@ui-sdk/solid/file-input";
import { For } from "solid-js";
import { Button } from "../../primitives/button";
import { fileSizeLabel } from "./helpers";

export function UploadFileQueueList(props: {
	files: File[];
	disabled: boolean;
	onSelectPickMode: (mode: "append" | "replace") => void;
	onRemoveFileAt: (index: number) => void;
}) {
	return (
		<>
			<div class="mb-2 flex flex-wrap items-center justify-between gap-2">
				<p class="font-medium text-sm">
					{t("uploadMediaModal.selectedFiles")} ({props.files.length})
				</p>
				<div class="flex flex-wrap gap-2">
					<FileInputTrigger
						class="min-h-11 sm:min-h-9"
						onClick={() => props.onSelectPickMode("append")}
						render={(partProps) => (
							<Button {...partProps} size="sm" variant="outline" />
						)}
					>
						{t("uploadMediaModal.addFiles")}
					</FileInputTrigger>
					<FileInputTrigger
						class="min-h-11 sm:min-h-9"
						onClick={() => props.onSelectPickMode("replace")}
						render={(partProps) => (
							<Button {...partProps} size="sm" variant="outline" />
						)}
					>
						{t("uploadMediaModal.changeFiles")}
					</FileInputTrigger>
				</div>
			</div>
			<ul class="max-h-40 space-y-1 overflow-y-auto overscroll-contain pr-1">
				<For each={props.files}>
					{(file, index) => (
						<li class="flex items-center justify-between gap-2 text-sm">
							<span class="min-w-0 flex-1 truncate" title={file.name}>
								{file.name}
							</span>
							<span class="shrink-0 text-muted-foreground text-xs">
								{fileSizeLabel(file)}
							</span>
							<Button
								aria-label={t("uploadMediaModal.removeFileValue", {
									value0: file.name,
								})}
								class="size-11 shrink-0 sm:size-8"
								disabled={props.disabled}
								onClick={() => props.onRemoveFileAt(index())}
								size="icon"
								type="button"
								variant="ghost"
							>
								<X aria-hidden="true" class="size-4" />
							</Button>
						</li>
					)}
				</For>
			</ul>
		</>
	);
}
