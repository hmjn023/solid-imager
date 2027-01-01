import type { PixivCard } from "@solid-imager/core/external-viewer";
import { t } from "@solid-imager/i18n";
import type { AppContractClient } from "@solid-imager/core/contract";
import type { DownloadItem } from "@solid-imager/core/media";
import { createSignal } from "solid-js";
import { toast } from "../primitives/toast";

type QueuedImports = Pick<
	Awaited<ReturnType<AppContractClient["imports"]["bulkAdd"]>>,
	"createdRequests"
>;

/** Keep the state of an import with its URL as the viewer moves between posts and pages. */
export function createViewerImports(
	enqueue: (items: DownloadItem[]) => Promise<QueuedImports | void>,
	findExisting?: (jobIds: string[]) => Promise<string[]>,
) {
	type ImportTarget =
		| { state: "pending" }
		| { state: "queued"; requestId?: string; artwork?: string };
	// Reserve URLs synchronously so overlapping submissions cannot enqueue them twice.
	const queuedPages = new Map<string, number>();
	const targets = new Map<string, ImportTarget>();
	const [targetsVersion, setTargetsVersion] = createSignal(0);
	let additionsInFlight = 0;
	let connectionRevision = 0;
	// A different tab can cancel a committed request before its enqueue response arrives.
	const recentlyCancelled = new Set<string>();

	async function addBatch(items: DownloadItem[]) {
		const batch = new Map<string, DownloadItem>();
		for (const item of items) {
			if (item.targetUrl && !targets.has(item.targetUrl)) {
				batch.set(item.targetUrl, item);
			}
		}
		if (!batch.size) return 0;

		function setBatchTargets(
			targetFor: (url: string) => ImportTarget | undefined,
		) {
			for (const url of batch.keys()) {
				const target = targetFor(url);
				if (target) targets.set(url, target);
				else targets.delete(url);
			}
			setTargetsVersion((version) => version + 1);
		}
		additionsInFlight++;
		const revision = connectionRevision;
		setBatchTargets(() => ({ state: "pending" }));
		try {
			const result = await enqueue([...batch.values()]);
			const requestIds =
				result?.createdRequests &&
				new Map(
					result.createdRequests.map((request) => [
						request.targetUrl,
						request.id,
					]),
				);
			let count = 0;
			setBatchTargets((url) => {
				const requestId = requestIds?.get(url);
				if (requestIds && (!requestId || recentlyCancelled.has(requestId)))
					return;
				count++;
				const artwork = batch
					.get(url)
					?.sourceUrls?.find((source) =>
						source.startsWith("https://www.pixiv.net/artworks/"),
					);
				if (artwork)
					queuedPages.set(artwork, (queuedPages.get(artwork) ?? 0) + 1);
				return { state: "queued", requestId, artwork };
			});
			if (count && revision !== connectionRevision)
				void reconcile().catch(() => undefined);
			return count;
		} catch (error) {
			setBatchTargets(() => undefined);
			throw error;
		} finally {
			additionsInFlight--;
			if (!additionsInFlight) recentlyCancelled.clear();
		}
	}
	async function add(items: DownloadItem[]) {
		try {
			if (await addBatch(items)) {
				toast.success(t("detail.addedToImportInbox"), {
					description: t(
						"detail.chooseADestinationFromTheSidebarImportInboxTo",
					),
				});
			}
		} catch (error) {
			toast.error(t("detail.couldNotAddToImportInbox"), {
				description:
					error instanceof Error ? error.message : t("detail.pleaseRetry"),
			});
		}
	}
	function clearCancelled(jobIds: string[]) {
		const cancelled = new Set(jobIds);
		if (additionsInFlight)
			for (const id of cancelled) recentlyCancelled.add(id);
		const previousSize = targets.size;
		for (const [url, target] of targets) {
			if (
				target.state === "queued" &&
				target.requestId &&
				cancelled.has(target.requestId)
			) {
				targets.delete(url);
				if (target.artwork) {
					const remaining = (queuedPages.get(target.artwork) ?? 1) - 1;
					if (remaining) queuedPages.set(target.artwork, remaining);
					else queuedPages.delete(target.artwork);
				}
			}
		}
		if (targets.size !== previousSize)
			setTargetsVersion((version) => version + 1);
	}
	async function reconcile() {
		if (!findExisting) return;
		const jobIds = Array.from(targets.values()).flatMap((target) =>
			target.state === "queued" && target.requestId ? [target.requestId] : [],
		);
		// A full search can exceed the database parameter limit in a single lookup.
		const existing = new Set<string>();
		const batchSize = 1000;
		for (let index = 0; index < jobIds.length; index += batchSize) {
			const found = await findExisting(jobIds.slice(index, index + batchSize));
			for (const id of found) existing.add(id);
		}
		clearCancelled(jobIds.filter((id) => !existing.has(id)));
	}
	async function onConnected() {
		connectionRevision++;
		await reconcile();
	}
	return {
		pixivQueued: (post: PixivCard) => {
			targetsVersion();
			return (
				(queuedPages.get("https://www.pixiv.net/artworks/" + post.id) ?? 0) >=
				post.pageCount
			);
		},
		state: (url?: string) => {
			targetsVersion();
			return url ? targets.get(url)?.state : undefined;
		},
		add,
		addBatch,
		clearCancelled,
		onConnected,
	};
}
