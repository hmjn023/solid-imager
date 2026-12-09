import { getLocale, t } from "@solid-imager/i18n";
import type { Media } from "@solid-imager/core/media";
import ExternalLink from "@lucide/solid/icons/external-link";
import X from "@lucide/solid/icons/x";
import type { Accessor } from "solid-js";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, onSettled, Show } from "solid-js";
import { Button } from "../primitives/button";
import type { QueryUiState } from "../shared/query-state";
import { reconcileCollectionPreviewId } from "./collection-navigation";

export function createCollectionInspector(options: {
	media: Accessor<Media[]>;
	enabled: Accessor<boolean>;
	phase: Accessor<QueryUiState<Media[]>["phase"]>;
}) {
	const [isWide, setIsWide] = createSignal(false);
	const [isOpen, setIsOpen] = createSignal(true);
	const [previewId, setPreviewId] = createSignal<string | null>(
		(previousId) =>
			options.enabled()
				? reconcileCollectionPreviewId(options.media(), previousId)
				: null,
		{ loadingValue: null },
	);
	const shouldRender = () =>
		options.enabled() &&
		isOpen() &&
		(options.phase() === "pending" || options.phase() === "data");

	onSettled(() => {
		// CSS handles the initial layout. Match its 2xl breakpoint for client-side
		// preview work and the tile's pointer action.
		const viewport = window.matchMedia("(min-width: 96rem)");
		const update = () => setIsWide(viewport.matches);
		update();
		viewport.addEventListener("change", update);
		return () => viewport.removeEventListener("change", update);
	});

	const selectMedia = (media: Media) => {
		setPreviewId(media.id);
		setIsOpen(true);
	};
	const previewSelection = createMemo(() =>
		isWide() && options.enabled() && isOpen() ? selectMedia : undefined,
	);

	return {
		shouldRender,
		canToggle: options.enabled,
		isWide,
		isOpen,
		open: () => setIsOpen(true),
		toggle: () => setIsOpen((open) => !open),
		previewId: () => (isWide() && shouldRender() ? previewId() : null),
		media: () => options.media().find((item) => item.id === previewId()),
		previewSelection,
		close: () => setIsOpen(false),
	};
}

type CollectionInspectorProps = {
	media: Media | undefined;
	isWide: boolean;
	sourceName?: string;
	onClose?: () => void;
	onOpenDetail?: (media: Media) => void;
	renderPreview: (media: Media) => JSX.Element;
};

function formatFileSize(bytes: number | null): string {
	if (bytes === null) return "—";
	const units = ["B", "KB", "MB", "GB"];
	let value = bytes;
	let unitIndex = 0;
	while (value >= 1024 && unitIndex < units.length - 1) {
		value /= 1024;
		unitIndex += 1;
	}
	return t("characterCropModal.valueValue", {
		value0: String(
			value >= 10 || unitIndex === 0 ? value.toFixed(0) : value.toFixed(1),
		),
		value1: String(units[unitIndex]),
	});
}

/** Called in the browser so the timestamp uses the user's local time zone. */
function formatDate(date: Date) {
	return new Intl.DateTimeFormat(getLocale(), {
		dateStyle: "medium",
		timeStyle: "short",
	}).format(date);
}

export function CollectionInspector(props: CollectionInspectorProps) {
	return (
		<aside
			aria-label={t("labels.selectedMedia")}
			class="hidden h-full min-h-0 w-96 shrink-0 flex-col overflow-hidden border-border border-l bg-surface-subtle 2xl:flex"
		>
			<header class="z-10 flex h-12 shrink-0 items-center border-border border-b bg-surface-subtle px-4">
				<h2 class="min-w-0 flex-1 truncate font-semibold text-base text-foreground">
					{t("labels.selectedMedia")}
				</h2>
				<Show when={props.onClose}>
					<Button
						aria-label={t("collectionInspector.closeInspector")}
						class="size-11 shrink-0 p-0 text-muted-foreground sm:size-8"
						onClick={() => props.onClose?.()}
						size="icon"
						variant="ghost"
					>
						<X aria-hidden="true" size={15} />
					</Button>
				</Show>
			</header>

			<div class="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 scrollbar-stable">
				<Show
					fallback={
						<div class="space-y-4">
							<div class="flex aspect-landscape items-center justify-center rounded-md bg-muted px-6 text-center text-muted-foreground text-sm">
								{t("collectionInspector.selectMediaToShowAPreview")}
							</div>
							<p class="text-center text-muted-foreground text-xs leading-5">
								{t("collectionInspector.selectMediaFromTheList")}
							</p>
						</div>
					}
					when={props.media}
				>
					{(media) => (
						<>
							<div class="aspect-landscape overflow-hidden rounded-md bg-muted">
								<Show keyed when={props.isWide && media()}>
									{(preview) => props.renderPreview(preview)}
								</Show>
							</div>
							<section class="border-border border-b py-4">
								<h3
									class="break-words font-semibold text-foreground text-sm"
									title={media().fileName}
								>
									{media().fileName}
								</h3>
								<p class="mt-2 whitespace-pre-wrap break-words text-muted-foreground text-xs leading-5">
									{media().description?.trim() || t("labels.noDescription")}
								</p>
							</section>
							<dl class="grid grid-cols-label-field gap-x-3 gap-y-2.5 py-4 text-xs">
								<dt class="text-muted-foreground">
									{t("collectionInspector.resolution")}
								</dt>
								<dd class="text-right text-foreground">
									{media().width && media().height
										? `${media().width} × ${media().height}`
										: "—"}
								</dd>
								<dt class="text-muted-foreground">
									{t("collectionInspector.size")}
								</dt>
								<dd class="text-right text-foreground">
									{formatFileSize(media().fileSize)}
								</dd>
								<dt class="text-muted-foreground">{t("labels.source")}</dt>
								<dd
									class="truncate text-right text-foreground"
									title={props.sourceName}
								>
									{props.sourceName ?? "—"}
								</dd>
								<dt class="text-muted-foreground">
									{t("collectionInspector.created")}
								</dt>
								<dd class="text-right text-foreground">
									{props.isWide ? formatDate(media().createdAt) : "—"}
								</dd>
								<dt class="text-muted-foreground">
									{t("collectionInspector.updated")}
								</dt>
								<dd class="text-right text-foreground">
									{props.isWide ? formatDate(media().modifiedAt) : "—"}
								</dd>
							</dl>
						</>
					)}
				</Show>
			</div>

			<Show when={props.media && props.onOpenDetail ? props.media : undefined}>
				{(media) => (
					<footer class="shrink-0 border-border border-t bg-surface-subtle p-3">
						<Button
							class="min-h-11 w-full sm:min-h-9"
							onClick={() => props.onOpenDetail?.(media())}
							size="sm"
						>
							<ExternalLink aria-hidden="true" size={14} />
							{t("collectionInspector.openDetails")}
						</Button>
					</footer>
				)}
			</Show>
		</aside>
	);
}
