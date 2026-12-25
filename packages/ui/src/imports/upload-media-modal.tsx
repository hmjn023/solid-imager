import { urlSchema } from "@solid-imager/core/primitives";
import { getErrorMessage } from "@solid-imager/core/utils";
import { t } from "@solid-imager/i18n";
import type { FileInputValueChangeDetails } from "@ui-sdk/solid/file-input";
import { type } from "arktype";
import { createEffect, createSignal, onCleanup, untrack } from "solid-js";
import { Button } from "../primitives/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "../primitives/dialog";
import { FormError, getFormErrorMessage } from "../primitives/form-message";
import { uploadFormSchema } from "../shared/form-schemas";
import { createUploadDraft } from "./upload-draft";
import {
	DiscardUploadDialog,
	UploadConflictResolutionField,
	UploadConflictsAlert,
	UploadProgressIndicator,
} from "./upload-media-modal/conflict-resolution";
import { UploadFileDropZone } from "./upload-media-modal/drop-zone";
import {
	buildUploadSubmitOptions,
	EMPTY_UPLOAD_FORM,
	isIgnoredFileInputChange,
	mergeUniqueFiles,
	resolveInitialUploadFiles,
	type UploadConflict,
	type UploadConflictResolution,
	type UploadMediaModalContentProps,
	type UploadMediaModalSubmitOptions,
	type UploadProgress,
} from "./upload-media-modal/helpers";
import {
	UploadDescriptionField,
	UploadFilenameField,
	UploadSourceUrlField,
} from "./upload-media-modal/metadata-fields";
import { createForm } from "../utils/create-form";

export type {
	UploadConflict,
	UploadConflictResolution,
	UploadMediaModalContentProps,
	UploadMediaModalSubmitOptions,
	UploadProgress,
};

export function UploadMediaModalContent(props: UploadMediaModalContentProps) {
	const draft = createUploadDraft({
		fetchFile: props.onFetchUrl,
		createPreview: (file) => URL.createObjectURL(file),
		revokePreview: (url) => URL.revokeObjectURL(url),
	});
	const selectedFiles = draft.files;
	const previewUrl = draft.previewUrl;
	const isFetchingUrl = draft.fetching;
	const asyncError = draft.error;
	const setAsyncError = draft.setError;
	const [showDiscardDialog, setShowDiscardDialog] = createSignal(false);
	const [submitError, setSubmitError] = createSignal<string | null>(null);
	let filePickMode: "append" | "replace" = "replace";

	const form = createForm(() => ({
		defaultValues: EMPTY_UPLOAD_FORM,
		validators: { onSubmit: uploadFormSchema },
		onSubmit: async ({ value }) => {
			const epoch = draft.version();
			let files = [...selectedFiles()];
			let filename = value.filename;
			if (files.length === 0 && value.sourceUrl && props.onFetchUrl) {
				try {
					const file = await draft.loadUrl(value.sourceUrl);
					if (!file || !draft.isCurrent(epoch)) return;
					files = [file];
					filename ||= file.name;
				} catch (fetchError) {
					setAsyncError(getErrorMessage(fetchError));
					return;
				}
			}
			if (files.length === 0) {
				setSubmitError(t("uploadMediaModal.thereAreNoFilesToUpload"));
				return;
			}
			filename ||= files[0]?.name ?? "";

			setSubmitError(null);
			setAsyncError(null);
			try {
				await props.onUploadStart(
					buildUploadSubmitOptions(files, filename, value),
				);
				if (draft.isCurrent(epoch)) {
					draft.close();
					props.onClose();
				}
			} catch (error) {
				if (!draft.isCurrent(epoch)) return;
				setSubmitError(getErrorMessage(error));
			}
		},
	}));
	const sourceUrl = form.useSelector((state) => state.values.sourceUrl);
	const isSubmitting = form.useSelector((state) => state.isSubmitting);

	const setFiles = (files: File[]) => {
		const previousAutoName = selectedFiles()[0]?.name;
		draft.selectFiles(files);
		setSubmitError(null);
		const filename = form.getFieldValue("filename");
		if (files[0] && (!filename || filename === previousAutoName)) {
			form.setFieldValue("filename", files[0].name);
		} else if (files.length === 0 && filename === previousAutoName) {
			form.setFieldValue("filename", "");
		}
	};

	const appendFiles = (incoming: File[]) => {
		const merged = mergeUniqueFiles(selectedFiles(), incoming);
		if (merged) {
			setFiles(merged);
		}
	};

	const removeFileAt = (index: number) => {
		const next = selectedFiles().filter(
			(_, currentIndex) => currentIndex !== index,
		);
		setFiles(next);
	};

	const handleUrlFetch = async (url: string) => {
		const epoch = draft.version();
		const file = await draft.loadUrl(url);
		if (file && draft.isCurrent(epoch))
			form.setFieldValue("filename", file.name);
	};

	const receiveFiles = (
		files: File[],
		details: FileInputValueChangeDetails,
	) => {
		details.cancel();
		if (isIgnoredFileInputChange(details)) return;

		setAsyncError(null);
		const replace = details.reason === "picker" && filePickMode === "replace";
		if (details.reason === "picker") filePickMode = "replace";
		if (replace || selectedFiles().length === 0) {
			setFiles(files);
		} else {
			appendFiles(files);
		}
	};

	createEffect(
		() => props.isOpen,
		(isOpen) => {
			if (!isOpen) {
				draft.close();
				return;
			}
			// Take a new draft snapshot only when the dialog opens.
			const { files, pastedUrl } = untrack(() => ({
				files: resolveInitialUploadFiles(props.initialFile, props.initialFiles),
				pastedUrl: props.pastedUrl ?? "",
			}));
			filePickMode = "replace";
			draft.open(files);
			form.reset({
				...EMPTY_UPLOAD_FORM,
				filename: files[0]?.name ?? "",
				sourceUrl: pastedUrl,
			});
			setSubmitError(null);
			setShowDiscardDialog(false);
		},
	);
	createEffect(
		() => ({
			open: props.isOpen,
			url: sourceUrl(),
			canFetch: Boolean(props.onFetchUrl) && selectedFiles().length === 0,
		}),
		({ open, url, canFetch }) => {
			draft.changeUrl(url);
			if (
				open &&
				canFetch &&
				url &&
				!(urlSchema(url) instanceof type.errors) &&
				url !== draft.lastFetchedUrl()
			)
				void handleUrlFetch(url);
		},
	);

	onCleanup(draft.dispose);

	const requestClose = () => {
		if (isSubmitting()) return false;
		if (form.state.isDirty || selectedFiles().length > 0 || isFetchingUrl()) {
			setShowDiscardDialog(true);
			return false;
		}
		draft.close();
		props.onClose();
		return true;
	};
	const discardAndClose = () => {
		setShowDiscardDialog(false);
		setSubmitError(null);
		draft.close();
		props.onClose();
	};

	return (
		<>
			<Dialog
				onOpenChange={(open, details) => {
					if (!open && !requestClose()) details.cancel();
				}}
				open={props.isOpen}
			>
				<DialogContent
					class="sm:max-w-dialog-md"
					closeDisabled={isSubmitting()}
				>
					<DialogHeader>
						<DialogTitle>{t("uploadMediaModal.uploadMedia")}</DialogTitle>
						<DialogDescription>
							{t("uploadMediaModal.enterDetailsForTheMediaYouWantToUpload")}
						</DialogDescription>
					</DialogHeader>

					<form
						onSubmit={(event) => {
							event.preventDefault();
							event.stopPropagation();
							void form.handleSubmit();
						}}
					>
						<div class="grid gap-4 py-4">
							<UploadFileDropZone
								disabled={isSubmitting()}
								files={selectedFiles()}
								onReceiveFiles={receiveFiles}
								onRemoveFileAt={removeFileAt}
								onSelectPickMode={(mode) => {
									filePickMode = mode;
								}}
							/>

							<form.Field name="filename">
								{(field) => (
									<UploadFilenameField
										error={getFormErrorMessage(field().state.meta.errors[0])}
										hasError={field().state.meta.errors.length > 0}
										hasMultipleFiles={selectedFiles().length > 1}
										name={field().name}
										onBlur={field().handleBlur}
										onChange={(value) => field().handleChange(value)}
										value={field().state.value}
									/>
								)}
							</form.Field>

							<form.Field name="description">
								{(field) => (
									<UploadDescriptionField
										name={field().name}
										onBlur={field().handleBlur}
										onChange={(value) => field().handleChange(value)}
										value={field().state.value}
									/>
								)}
							</form.Field>

							<form.Field name="sourceUrl">
								{(field) => (
									<UploadSourceUrlField
										error={getFormErrorMessage(field().state.meta.errors[0])}
										hasError={field().state.meta.errors.length > 0}
										hasMultipleFiles={selectedFiles().length > 1}
										isFetchingUrl={isFetchingUrl()}
										isFirstFileImage={Boolean(
											selectedFiles()[0]?.type.startsWith("image/"),
										)}
										name={field().name}
										onBlur={field().handleBlur}
										onChange={(value) => field().handleChange(value)}
										previewUrl={previewUrl()}
										value={field().state.value}
									/>
								)}
							</form.Field>

							<form.Field name="conflictResolution">
								{(field) => (
									<UploadConflictResolutionField
										name={field().name}
										onChange={(value) => field().handleChange(value)}
										value={field().state.value}
									/>
								)}
							</form.Field>

							<UploadConflictsAlert conflicts={props.conflicts} />
							<UploadProgressIndicator progress={props.uploadProgress} />

							<FormError message={asyncError()} />
							<FormError message={submitError()} />
						</div>

						<DialogFooter>
							<Button
								disabled={isSubmitting()}
								onClick={requestClose}
								type="button"
								variant="outline"
							>
								{t("actions.cancel")}
							</Button>
							<form.Subscribe
								selector={(state) => ({
									canSubmit: state.canSubmit,
									isSubmitting: state.isSubmitting,
								})}
							>
								{(state) => (
									<Button
										aria-busy={state().isSubmitting ? "true" : "false"}
										disabled={
											!state().canSubmit ||
											state().isSubmitting ||
											isFetchingUrl()
										}
										type="submit"
									>
										{state().isSubmitting
											? t("uploadMediaModal.uploading2")
											: t("uploadMediaModal.upload")}
									</Button>
								)}
							</form.Subscribe>
						</DialogFooter>
					</form>
				</DialogContent>
			</Dialog>
			<DiscardUploadDialog
				onDiscard={discardAndClose}
				onOpenChange={setShowDiscardDialog}
				open={showDiscardDialog()}
			/>
		</>
	);
}

export { UploadMediaModalContent as UploadMediaModal };
