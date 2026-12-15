import { createSignal, For, Show, createEffect } from "solid-js";
import { Link } from "@tanstack/solid-router";
import { t } from "@solid-imager/i18n";
import type {
	RegionRef,
	SimilarRegionsResult,
} from "@solid-imager/core/tagging";
import type { MediaRuntimeValue } from "./media-runtime-context";
import {
	Dialog,
	DialogContent,
	DialogTitle,
	DialogDescription,
} from "../primitives/dialog";
import { boxStyle } from "./region-box-editor";

export function SimilarRegionsDialog(props: {
	runtime: MediaRuntimeValue;
	anchor: RegionRef;
	onClose: () => void;
}) {
	const [result, setResult] = createSignal<SimilarRegionsResult>();
	const [failed, setFailed] = createSignal(false);

	createEffect(
		() => ({ anchor: props.anchor, api: props.runtime.client.ai }),
		({ anchor, api }) => {
			let closed = false;
			setResult(undefined);
			setFailed(false);
			void api
				.similarRegions({ ...anchor, topK: 24 })
				.then((response) => {
					if (!closed) setResult(response);
				})
				.catch(() => {
					if (!closed) setFailed(true);
				});
			return () => {
				closed = true;
			};
		},
	);
	function status() {
		const response = result();
		if (failed()) return t("regions.error");
		if (!response) return t("regions.working");
		if (response.status === "disabled") return t("regions.similarDisabled");
		if (response.status === "unavailable")
			return t("regions.similarUnavailable");
		return response.matches.length
			? t("regions.similarCount", { count: String(response.matches.length) })
			: t("regions.noResults");
	}
	return (
		<Dialog
			open
			onOpenChange={(open) => {
				if (!open) props.onClose();
			}}
		>
			<DialogContent class="sm:max-w-dialog-xl">
				<DialogTitle>{t("regions.similar")}</DialogTitle>
				<DialogDescription>{t("regions.similarInfo")}</DialogDescription>
				<div class="region-body min-w-0 space-y-3 overflow-y-auto overscroll-contain">
					<output aria-live="polite" class="block text-sm">
						{status()}
					</output>
					<Show when={result()?.truncated}>
						<p class="text-sm text-muted-foreground">
							{t("regions.truncated")}
						</p>
					</Show>
					<div class="grid grid-cols-2 gap-3 sm:grid-cols-3">
						<For each={result()?.matches}>
							{(row, index) => (
								<Link
									class="flex min-w-0 flex-col gap-1 rounded-lg border p-2 text-sm hover:bg-muted"
									to="/sources/$mediaSourceId/$mediaId"
									params={{
										mediaSourceId: row.mediaSourceId,
										mediaId: row.mediaId,
									}}
									hash={`region-${row.id}`}
									onClick={props.onClose}
								>
									<div class="flex h-48 items-center justify-center overflow-hidden rounded-md bg-muted">
										<div class="relative">
											<img
												loading="lazy"
												class="block max-h-48 max-w-full"
												src={props.runtime.contentUrl(
													row.mediaSourceId,
													row.mediaId,
												)}
												alt=""
											/>
											<span
												class="region-box absolute border-2 border-primary bg-primary/10 ring-1 ring-white"
												style={{ "--region-box": boxStyle(row.box) }}
											/>
										</div>
									</div>
									<span class="truncate">
										{row.label ||
											t("regions.region", { number: String(index() + 1) })}
									</span>
									<span class="text-xs text-muted-foreground tabular-nums">
										{t("regions.distance", {
											distance: row.ccipDistance.toFixed(4),
										})}
									</span>
								</Link>
							)}
						</For>
					</div>
				</div>
			</DialogContent>
		</Dialog>
	);
}
