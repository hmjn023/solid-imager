import { t } from "@solid-imager/i18n";
import { Show } from "solid-js";
import { FormFieldMessage } from "../../primitives/form-message";
import { Input } from "../../primitives/input";
import { Label } from "../../primitives/label";

export function UploadFilenameField(props: {
	name: string;
	value: string;
	error: string | undefined;
	hasError: boolean;
	hasMultipleFiles: boolean;
	onBlur: () => void;
	onChange: (value: string) => void;
}) {
	return (
		<div class="grid gap-2 sm:grid-cols-4 sm:items-center sm:gap-4">
			<Label class="sm:text-right" for={props.name}>
				{t("uploadMediaModal.filename")}
			</Label>
			<div class="space-y-2 sm:col-span-3">
				<Input
					aria-describedby={`${props.name}-error`}
					aria-invalid={props.hasError ? "true" : "false"}
					id={props.name}
					onBlur={props.onBlur}
					onInput={(event) => props.onChange(event.currentTarget.value)}
					value={props.value}
				/>
				<Show when={props.hasMultipleFiles}>
					<p class="text-muted-foreground text-xs">
						{t("uploadMediaModal.firstFileScopeHint")}
					</p>
				</Show>
				<FormFieldMessage id={`${props.name}-error`} message={props.error} />
			</div>
		</div>
	);
}

export function UploadDescriptionField(props: {
	name: string;
	value: string;
	onBlur: () => void;
	onChange: (value: string) => void;
}) {
	return (
		<div class="grid gap-2 sm:grid-cols-4 sm:items-center sm:gap-4">
			<Label class="sm:text-right" for={props.name}>
				{t("labels.description")}
			</Label>
			<Input
				class="sm:col-span-3"
				id={props.name}
				onBlur={props.onBlur}
				onInput={(event) => props.onChange(event.currentTarget.value)}
				value={props.value}
			/>
		</div>
	);
}

export function UploadSourceUrlField(props: {
	name: string;
	value: string;
	error: string | undefined;
	hasError: boolean;
	isFetchingUrl: boolean;
	hasMultipleFiles: boolean;
	previewUrl: string | null;
	isFirstFileImage: boolean;
	onBlur: () => void;
	onChange: (value: string) => void;
}) {
	return (
		<div class="grid gap-2 sm:grid-cols-4 sm:items-center sm:gap-4">
			<Label class="sm:text-right" for={props.name}>
				{t("uploadMediaModal.sourceURL")}
			</Label>
			<div class="relative space-y-2 sm:col-span-3">
				<Input
					aria-describedby={`${props.name}-error`}
					aria-invalid={props.hasError ? "true" : "false"}
					id={props.name}
					onBlur={props.onBlur}
					onInput={(event) => props.onChange(event.currentTarget.value)}
					value={props.value}
				/>
				<Show when={props.isFetchingUrl}>
					<div class="-translate-y-1/2 absolute top-1/2 right-2 text-muted-foreground text-xs">
						{t("status.loading")}
					</div>
				</Show>
				<Show when={props.hasMultipleFiles}>
					<p class="text-muted-foreground text-xs">
						{t("uploadMediaModal.firstFileScopeHint")}
					</p>
				</Show>
				<FormFieldMessage id={`${props.name}-error`} message={props.error} />
			</div>
			<Show when={props.previewUrl && props.isFirstFileImage}>
				<div class="mt-2 flex justify-center sm:col-span-4">
					<img
						alt={t("uploadMediaModal.fetchedPreview")}
						class="max-h-48 rounded-md object-contain"
						src={props.previewUrl || undefined}
					/>
				</div>
			</Show>
		</div>
	);
}
