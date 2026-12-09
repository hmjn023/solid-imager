import { t } from "@solid-imager/i18n";
import type { FileInputValueChangeDetails } from "@ui-sdk/solid/file-input";
import type { UploadFormValues } from "../../shared/form-schemas";

export type UploadConflictResolution = "overwrite" | "skip" | "rename";

export type UploadConflict = {
	filename: string;
	existingFile?: string;
	suggestedName?: string;
};

export type UploadProgress = {
	filename?: string;
	status?: string;
	current?: number;
	total?: number;
};

export type UploadMediaModalSubmitOptions = {
	files: File[];
	filename: string;
	description: string;
	sourceUrl?: string;
	conflictResolution: UploadConflictResolution;
	overwrite: boolean;
	autoIncrement: boolean;
};

export type UploadMediaModalContentProps = {
	isOpen: boolean;
	onClose: () => void;
	initialFile: File | null;
	initialFiles?: File[];
	pastedUrl: string | null;
	onUploadStart: (options: UploadMediaModalSubmitOptions) => Promise<void>;
	onFetchUrl?: (url: string) => Promise<File>;
	conflicts?: UploadConflict[];
	uploadProgress?: UploadProgress | null;
};

export const EMPTY_UPLOAD_FORM: UploadFormValues = {
	filename: "",
	description: "",
	sourceUrl: "",
	conflictResolution: "skip",
};

export const EMPTY_FILE_SELECTION: File[] = [];

export function isUploadConflictResolution(
	value: string,
): value is UploadConflictResolution {
	return value === "overwrite" || value === "skip" || value === "rename";
}

export function getConflictResolutionOptions(): Array<{
	value: UploadConflictResolution;
	label: string;
	description: string;
}> {
	return [
		{
			value: "overwrite",
			label: t("uploadMediaModal.overwrite"),
			description: t("uploadMediaModal.replaceTheExistingFileWhenNamesMatch"),
		},
		{
			value: "skip",
			label: t("uploadMediaModal.skip"),
			description: t("uploadMediaModal.doNotUploadFilesWhenNamesMatch"),
		},
		{
			value: "rename",
			label: t("uploadMediaModal.rename"),
			description: t("uploadMediaModal.addASequenceNumberWhenNamesMatch"),
		},
	];
}

export function fileSizeLabel(file: File): string {
	if (file.size < 1024) {
		return t("uploadMediaModal.valueB", { value0: String(file.size) });
	}
	if (file.size < 1024 * 1024) {
		return t("uploadMediaModal.valueKB", {
			value0: String((file.size / 1024).toFixed(1)),
		});
	}
	return t("uploadMediaModal.valueMB", {
		value0: String((file.size / (1024 * 1024)).toFixed(1)),
	});
}

export function mergeUniqueFiles(
	current: File[],
	incoming: File[],
): File[] | null {
	if (incoming.length === 0) return null;
	const seen = new Set(
		current.map((file) => `${file.name}\0${file.size}\0${file.lastModified}`),
	);
	const uniqueIncoming = incoming.filter((file) => {
		const key = `${file.name}\0${file.size}\0${file.lastModified}`;
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
	return uniqueIncoming.length > 0 ? [...current, ...uniqueIncoming] : null;
}

export function getUploadProgressWidth(progress: UploadProgress): string {
	const total = progress.total;
	return total
		? `${Math.min(100, ((progress.current ?? 0) / total) * 100)}%`
		: "35%";
}

export function resolveInitialUploadFiles(
	initialFile: File | null,
	initialFiles?: File[],
): File[] {
	if (initialFiles?.length) return [...initialFiles];
	return initialFile ? [initialFile] : [];
}

export function buildUploadSubmitOptions(
	files: File[],
	filename: string,
	values: UploadFormValues,
): UploadMediaModalSubmitOptions {
	const resolution = values.conflictResolution;
	return {
		files,
		filename,
		description: values.description,
		sourceUrl: values.sourceUrl || undefined,
		conflictResolution: resolution,
		overwrite: resolution === "overwrite",
		autoIncrement: resolution === "rename",
	};
}

export function isIgnoredFileInputChange(
	details: FileInputValueChangeDetails,
): boolean {
	if (details.reason !== "picker" && details.reason !== "drop") return true;
	return (
		details.reason === "drop" &&
		details.event?.target instanceof Node &&
		!details.event.target.isConnected
	);
}
