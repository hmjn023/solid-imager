export type MediaFileRevision = {
	etag: string;
};

export function matchesEntityTag(header: string, etag: string): boolean {
	return (
		header.trim() === "*" ||
		(header.match(/(?:W\/)?"[^"]*"/g) ?? []).some(
			(tag) => tag.replace(/^W\//, "") === etag,
		)
	);
}

type ByteRange = { start: number; end: number };

type MediaFile = {
	size: number;
	stream(range?: ByteRange): ReadableStream<Uint8Array>;
};

function resolveRange(
	value: string,
	size: number,
): ByteRange | null | undefined {
	// Ignore unsupported units and multipart ranges rather than buffering a multipart response.
	const match = /^bytes=(\d*)-(\d*)$/i.exec(value.trim());
	if (!match || (!match[1] && !match[2])) return undefined;
	if (size === 0) return null;
	if (!match[1]) {
		const suffixLength = Number(match[2]);
		if (suffixLength === 0) return null;
		return { start: Math.max(0, size - suffixLength), end: size - 1 };
	}
	const start = Number(match[1]);
	const requestedEnd = match[2] ? Number(match[2]) : size - 1;
	if (start >= size || requestedEnd < start) return null;
	return { start, end: Math.min(requestedEnd, size - 1) };
}

export function mediaFileSandbox(contentType: string): string {
	// Chromium's standalone audio and video documents load the file again from the same origin.
	return /^(audio|video)\//.test(contentType)
		? "sandbox allow-same-origin"
		: "sandbox";
}

/** Revalidate the PNG before starting FFmpeg or reading the pinned PSD. */
export async function createPsdPreviewResponse(
	request: Pick<Request, "method" | "headers">,
	source: { revision: MediaFileRevision; close(): Promise<void> },
	render: () => Promise<Blob>,
): Promise<Response> {
	// Keep the PNG validator distinct from the original. Bump the version if the encoding changes.
	const etag = `"psd-png-v1-${source.revision.etag.slice(1, -1)}"`;
	const condition = request.headers.get("If-None-Match");
	if (condition && matchesEntityTag(condition, etag)) {
		await source.close();
		return new Response(null, {
			status: 304,
			headers: { ETag: etag, "Cache-Control": "private, no-cache" },
		});
	}
	return createMediaFileResponse(request, await render(), "image/png", {
		etag,
	});
}

/** Preserves byte-range streaming when a Bun file passes through Node/Nitro adapters. */
export function createMediaFileResponse(
	request: Pick<Request, "method" | "headers">,
	file: Blob | MediaFile,
	contentType: string,
	revision?: MediaFileRevision,
): Response {
	const size = file.size;
	const headers = new Headers({
		"Accept-Ranges": "bytes",
		"Cache-Control": revision ? "private, no-cache" : "no-store",
		"Content-Type": contentType,
		"Content-Security-Policy": mediaFileSandbox(contentType),
		"X-Content-Type-Options": "nosniff",
	});
	if (revision) {
		headers.set("ETag", revision.etag);
		const condition = request.headers.get("If-None-Match");
		if (condition && matchesEntityTag(condition, revision.etag)) {
			return new Response(null, { status: 304, headers });
		}
	}
	headers.set("Content-Length", String(size));
	const rangeHeader = request.headers.get("Range");
	const ifRange = request.headers.get("If-Range");
	const range =
		request.method === "GET" &&
		rangeHeader &&
		(ifRange === null || ifRange === revision?.etag)
			? resolveRange(rangeHeader, size)
			: undefined;
	if (range === null) {
		headers.set("Content-Range", `bytes */${size}`);
		headers.set("Content-Length", "0");
		return new Response(null, { status: 416, headers });
	}
	if (range) {
		headers.set("Content-Range", `bytes ${range.start}-${range.end}/${size}`);
		headers.set("Content-Length", String(range.end - range.start + 1));
		const body =
			file instanceof Blob
				? file.slice(range.start, range.end + 1)
				: file.stream(range);
		return new Response(body, {
			status: 206,
			headers,
		});
	}
	return new Response(
		request.method === "HEAD"
			? null
			: file instanceof Blob
				? file
				: file.stream(),
		{ headers },
	);
}
