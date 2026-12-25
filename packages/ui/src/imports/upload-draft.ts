import { getErrorMessage } from "@solid-imager/core/utils";
import { createSignal } from "solid-js";

/** Owns one open upload draft. Requests from older drafts or file selections can never replace its files or preview. */
export function createUploadDraft(options: {
	fetchFile?: (url: string) => Promise<File>;
	createPreview: (file: File) => string;
	revokePreview: (url: string) => void;
}) {
	let active = false;
	let generation = 0;
	let requestId = 0;
	let fetchedFileUrl: string | null = null;
	let lastFetchedUrl: string | null = null;
	let activePreview: string | null = null;
	let currentRequest: { url: string; promise: Promise<File | null> } | null =
		null;
	const [files, setFiles] = createSignal<File[]>([]);
	const [previewUrl, setPreviewUrl] = createSignal<string | null>(null);
	const [fetching, setFetching] = createSignal(false);
	const [error, setError] = createSignal<string | null>(null);
	function invalidateRequest() {
		requestId++;
		currentRequest = null;
		setFetching(false);
	}
	function replaceFiles(next: File[]) {
		if (activePreview) options.revokePreview(activePreview);
		activePreview = next[0] ? options.createPreview(next[0]) : null;
		setFiles([...next]);
		setPreviewUrl(activePreview);
	}
	function reset(initialFiles: File[]) {
		generation++;
		fetchedFileUrl = null;
		invalidateRequest();
		lastFetchedUrl = null;
		setError(null);
		replaceFiles(initialFiles);
	}
	async function loadUrl(url: string): Promise<File | null> {
		const fetchFile = options.fetchFile;
		if (!active || !fetchFile) return null;
		if (currentRequest?.url === url) return currentRequest.promise;
		const id = ++requestId;
		const epoch = generation;
		setFetching(true);
		lastFetchedUrl = url;
		setError(null);
		const promise = (async () => {
			try {
				const file = await Promise.resolve().then(() => fetchFile(url));
				if (!active || epoch !== generation || id !== requestId) return null;
				fetchedFileUrl = url;
				replaceFiles([file]);
				return file;
			} catch (cause) {
				if (active && epoch === generation && id === requestId)
					setError(getErrorMessage(cause));
				return null;
			} finally {
				if (id === requestId) {
					currentRequest = null;
					setFetching(false);
				}
			}
		})();
		currentRequest = { url, promise };
		return promise;
	}
	return {
		files,
		previewUrl,
		fetching,
		error,
		setError,
		lastFetchedUrl: () => lastFetchedUrl,
		loadUrl,
		version: () => generation,
		isCurrent: (epoch: number) => active && generation === epoch,
		open: (initialFiles: File | File[] | null) => {
			active = true;
			const next = Array.isArray(initialFiles)
				? initialFiles
				: initialFiles
					? [initialFiles]
					: [];
			reset(next);
		},
		dispose: () => {
			active = false;
			requestId++;
			currentRequest = null;
			if (activePreview) options.revokePreview(activePreview);
			activePreview = null;
		},
		close: () => {
			active = false;
			reset([]);
		},
		selectFiles: (next: File[]) => {
			generation++;
			fetchedFileUrl = null;
			invalidateRequest();
			setError(null);
			replaceFiles(next);
		},
		changeUrl: (url: string) => {
			if (fetchedFileUrl && fetchedFileUrl !== url) {
				generation++;
				fetchedFileUrl = null;
				replaceFiles([]);
			}
			if (currentRequest && currentRequest.url !== url) invalidateRequest();
			if (lastFetchedUrl !== url) lastFetchedUrl = null;
		},
	};
}
