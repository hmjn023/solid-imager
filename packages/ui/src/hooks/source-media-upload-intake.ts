import "@solid-imager/core/ark-config";
import {
	type DownloadItem,
	downloadItemSchema,
} from "@solid-imager/core/media";
import { urlSchema } from "@solid-imager/core/primitives";
import { getErrorMessage } from "@solid-imager/core/utils";
import { t } from "@solid-imager/i18n";
import { type } from "arktype";
import { createSignal, onSettled, type Setter } from "solid-js";
import { toast } from "../primitives/toast";
import type {
	SourceMediaPageActions,
	UploadOptions,
} from "./source-media-page.types";

const downloadItemsSchema = downloadItemSchema.array();

export function useSourceMediaUploadIntake(options: {
	sourceId: () => string | undefined;
	actions: Pick<SourceMediaPageActions, "uploadMedia" | "startDownloadJobs">;
	onUploaded: () => void;
	navigateToJobs: () => void;
}) {
	const [showUploadModal, setShowUploadModal] = createSignal(false);
	const [filesToUpload, setFilesToUpload] = createSignal<File[]>([]);
	const fileToUpload = () => filesToUpload()[0] ?? null;
	const setFileToUpload: Setter<File | null> = (value) =>
		setFilesToUpload((previous) => {
			const resolved =
				typeof value === "function" ? value(previous[0] ?? null) : value;
			return resolved ? [resolved] : [];
		});
	const [pastedUrl, setPastedUrl] = createSignal<string | null>(null);

	const handleUpload = async (uploadOptions: UploadOptions) => {
		const result = await options.actions.uploadMedia(
			options.sourceId() || "",
			uploadOptions.file,
			{
				filename: uploadOptions.filename,
				reservationId: uploadOptions.reservationId,
				description: uploadOptions.description,
				sourceUrl: uploadOptions.sourceUrl,
				overwrite: uploadOptions.overwrite,
				autoIncrement: uploadOptions.autoIncrement,
			},
		);
		if (!result.success) {
			toast.info(
				t("useSourceMediaPage.skippedValueBecauseItAlreadyExists", {
					value0: String(
						result.conflict?.existingFile ?? uploadOptions.filename,
					),
				}),
			);
			return;
		}
		toast.success(t("useSourceMediaPage.mediaUploadedSuccessfully"));
		options.onUploaded();
	};

	const handleJsonFileUpload = async (file: File) => {
		try {
			const text = await file.text();
			const jsonContent: unknown = JSON.parse(text);
			const record =
				typeof jsonContent === "object" &&
				jsonContent !== null &&
				!Array.isArray(jsonContent)
					? jsonContent
					: null;
			const candidateItems = Array.isArray(jsonContent)
				? jsonContent
				: record && "items" in record && Array.isArray(record.items)
					? record.items
					: null;
			if (!candidateItems) {
				throw new Error(
					t("useSourceMediaPage.theJSONFileMustBeAnArrayOfItems"),
				);
			}
			const parsedItems = downloadItemsSchema(candidateItems);
			if (parsedItems instanceof type.errors) {
				throw new Error(
					t("useSourceMediaPage.theJSONFileContainsInvalidDownloadData"),
				);
			}
			const items: DownloadItem[] = parsedItems;
			if (items.length === 0) {
				throw new Error(
					t("useSourceMediaPage.theJSONFileContainsNoItemsToDownload"),
				);
			}

			await options.actions.startDownloadJobs(options.sourceId() || "", items);
			toast.success(t("useSourceMediaPage.bulkDownloadStarted"), {
				duration: 7_000,
				action: {
					label: t("actions.viewJobs"),
					onClick: options.navigateToJobs,
				},
			});
		} catch (error) {
			toast.error(
				t("useSourceMediaPage.failedToStartDownloadValue", {
					value0: String(getErrorMessage(error)),
				}),
			);
		}
	};

	const openUploadWithFiles = (files: File[]) => {
		if (files.length === 0) return;
		setFilesToUpload(files);
		setShowUploadModal(true);
	};

	const acceptPickedFiles = async (files: readonly File[]) => {
		const jsonFiles: File[] = [];
		const mediaFiles: File[] = [];
		for (const file of files) {
			if (
				file.type === "application/json" ||
				file.name.toLowerCase().endsWith(".json")
			) {
				jsonFiles.push(file);
			} else {
				mediaFiles.push(file);
			}
		}

		for (const jsonFile of jsonFiles) {
			await handleJsonFileUpload(jsonFile);
		}
		openUploadWithFiles(mediaFiles);
	};

	const handleImagePasteItem = (
		item: DataTransferItem,
		e: ClipboardEvent,
	): boolean => {
		if (item.type.indexOf("image") !== -1) {
			const blob = item.getAsFile();
			if (blob) {
				const subtype = blob.type.split("/")[1]?.split(";")[0];
				const extension =
					blob.type === "image/jpeg"
						? "jpg"
						: subtype?.replace(/[^a-z0-9]/gi, "") || "png";
				const file = new File(
					[blob],
					`pasted-image-${Date.now()}.${extension}`,
					{ type: blob.type },
				);
				setFileToUpload(file);
				setShowUploadModal(true);
				e.preventDefault();
				return true;
			}
		}
		return false;
	};

	const handleUrlPasteItem = async (
		item: DataTransferItem,
		e: ClipboardEvent,
	): Promise<boolean> => {
		if (item.type === "text/plain") {
			const text = await new Promise<string | null>((resolve) => {
				item.getAsString((str) => resolve(str));
			});
			const normalizedText = text?.trim();
			if (
				normalizedText &&
				!(urlSchema(normalizedText) instanceof type.errors)
			) {
				setPastedUrl(normalizedText);
				setShowUploadModal(true);
				e.preventDefault();
				return true;
			}
		}
		return false;
	};

	const handlePaste = async (e: ClipboardEvent) => {
		const target = e.target;
		if (
			e.defaultPrevented ||
			(target instanceof Element &&
				(target.closest("input, textarea, select, [contenteditable]") ||
					target.closest("[role='textbox']")))
		) {
			return;
		}
		const items = e.clipboardData?.items;
		if (!items) return;

		for (const item of items) {
			if (handleImagePasteItem(item, e)) return;
		}
		for (const item of items) {
			if (await handleUrlPasteItem(item, e)) return;
		}
	};

	const handlePasteListener = (event: ClipboardEvent) => {
		void handlePaste(event);
	};

	onSettled(() => {
		document.addEventListener("paste", handlePasteListener);
		return () => document.removeEventListener("paste", handlePasteListener);
	});

	return {
		showUploadModal,
		setShowUploadModal,
		filesToUpload,
		setFilesToUpload,
		fileToUpload,
		setFileToUpload,
		pastedUrl,
		setPastedUrl,
		handleUpload,
		acceptPickedFiles,
		openUploadWithFiles,
	};
}
