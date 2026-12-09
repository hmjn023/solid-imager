export function triggerBlobDownload(
	blob: Blob,
	fileName: string,
	revokeDelayMs = 1000,
): void {
	const url = URL.createObjectURL(blob);
	const anchor = document.createElement("a");
	anchor.href = url;
	anchor.download = fileName;
	document.body.appendChild(anchor);
	anchor.click();
	anchor.remove();
	setTimeout(() => URL.revokeObjectURL(url), revokeDelayMs);
}

export function getFetchedFilename(url: string, type: string): string {
	let filename: string | undefined;
	try {
		const parsedUrl = new URL(url, "http://localhost");
		filename = parsedUrl.pathname.split("/").pop();
		if (filename) {
			try {
				filename = decodeURIComponent(filename);
			} catch {
				// Keep the encoded name if it is not valid percent encoding.
			}
		}

		const normalizedType = type.split(";")[0]?.toLowerCase();
		const [typeGroup, rawSubtype] = normalizedType?.split("/") ?? [];
		const subtype = rawSubtype?.split("+")[0];
		const extensionFromType =
			normalizedType === "image/jpeg"
				? "jpg"
				: typeGroup === "image" ||
					  typeGroup === "video" ||
					  typeGroup === "audio"
					? subtype?.replace(/[^a-z0-9]/gi, "")
					: undefined;
		const extensionFromUrl = parsedUrl.searchParams
			.get("format")
			?.replace(/[^a-z0-9]/gi, "");
		const extension = extensionFromType || extensionFromUrl;
		if (!filename) {
			return extension ? `download.${extension}` : "download";
		}
		return /\.[^./\\]+$/.test(filename) || !extension
			? filename
			: `${filename}.${extension}`;
	} catch {
		return url.substring(url.lastIndexOf("/") + 1) || "fetched-image";
	}
}
