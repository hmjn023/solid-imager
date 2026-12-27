import { t } from "@solid-imager/i18n";
export function sourceSyncError(message?: string | null) {
	if (message === "Source path is not accessible")
		return t("sourceList.unavailable");
	if (message === "Directory sync failed") return t("sourceList.retrySync");
	return message;
}
