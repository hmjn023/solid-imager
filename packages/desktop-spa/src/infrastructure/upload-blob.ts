import { host } from "#desktop-host";
import { t } from "@solid-imager/i18n";
export async function fetchUploadBlob(url: string) {
	const response = await host.fetch(url, {
		credentials: "omit",
		referrerPolicy: "no-referrer",
		mode: "cors",
	});
	if (!response.ok) {
		throw new Error(
			t("uploadMediaModalContent.failedToFetchURLValue", {
				value0: String(response.status),
			}),
		);
	}
	return response.blob();
}
