import UserRound from "@lucide/solid/icons/user-round";
import Check from "@lucide/solid/icons/check";
import Folder from "@lucide/solid/icons/folder";
import Library from "@lucide/solid/icons/library";
import Tag from "@lucide/solid/icons/tag";
import { dynamic } from "@solidjs/web";
import type { EntityCover, EntityCoverRequest } from "@solid-imager/core/media";
import type {
	ManagerCrudEntityType,
	ManagerEntity,
} from "../../hooks/use-manager-page";
import { uuidSchema } from "@solid-imager/core/primitives";
import { t } from "@solid-imager/i18n";
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import type { EntityCoverActions } from "../../hooks/use-manager-screen-adapter";
import { ManagedThumbnailImage } from "../../media/managed-thumbnail-image";
import { Button } from "../../primitives/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "../../primitives/dialog";
import { sessionKey } from "../../shared/ui-storage";
import { toast } from "../../primitives/toast";

const key = (kind: ManagerCrudEntityType, id: string) =>
	sessionKey(
		kind === "characters"
			? "solid-imager:character-portrait:" + id
			: "solid-imager:cover:" + kind + ":" + id,
	);
export function coverTarget(kind: ManagerCrudEntityType, id: string) {
	try {
		const preferredMediaId = localStorage.getItem(key(kind, id));
		if (preferredMediaId && uuidSchema.allows(preferredMediaId))
			return { id, preferredMediaId };
	} catch {
		// Automatic selection works without browser storage.
	}
	return { id };
}

export function createCovers(
	actions: () => EntityCoverActions,
	request: () => EntityCoverRequest,
) {
	const [images, setImages] = createSignal<EntityCover[]>([]);
	const [pending, setPending] = createSignal(true);
	const [failed, setFailed] = createSignal(false);
	const [version, refresh] = createSignal(0);
	createEffect(
		() => ({ input: request(), revision: version() }),
		({ input }) => {
			let stale = false;
			setFailed(false);
			setPending(true);
			setImages([]);
			const response = input.targets.length
				? actions().covers(input)
				: Promise.resolve([]);
			void response.then(
				(rows) => {
					if (stale) return;
					setImages(rows);
					setPending(false);
				},
				() => {
					if (stale) return;
					setFailed(true);
					setPending(false);
				},
			);
			return () => {
				stale = true;
			};
		},
	);
	return { images, pending, failed, reload: () => refresh((v) => v + 1) };
}

// Scale a normalized region to a square without stretching the source image.
function cropStyle(crop: EntityCover["crop"]) {
	if (!crop || !crop.sourceHeight || !crop.sourceWidth)
		return { width: "100%", height: "100%", left: "0%", top: "0%" };
	const w = crop.sourceWidth,
		h = crop.sourceHeight;
	const side = Math.min(w, h, Math.max(crop.width * w, crop.height * h) * 1.1);
	const left = Math.min(
		w - side,
		Math.max(0, (crop.x + crop.width / 2) * w - side / 2),
	);
	const top = Math.min(
		h - side,
		Math.max(0, (crop.y + crop.height / 2) * h - side / 2),
	);
	return {
		width: (w / side) * 100 + "%",
		height: (h / side) * 100 + "%",
		left: (-left / side) * 100 + "%",
		top: (-top / side) * 100 + "%",
	};
}

const icons = {
	characters: UserRound,
	ips: Library,
	tags: Tag,
	projects: Folder,
};
export function EntityImage(props: {
	kind: ManagerCrudEntityType;
	image?: EntityCover;
	actions: EntityCoverActions;
	class: string;
}) {
	const Icon = dynamic(() => icons[props.kind]);
	return (
		<span
			class={
				"relative grid shrink-0 place-items-center overflow-hidden bg-muted text-muted-foreground " +
				props.class
			}
		>
			<Show
				when={props.image}
				keyed
				fallback={<Icon size={28} aria-hidden="true" />}
			>
				{(image) => {
					const crop = cropStyle(image.crop);
					return (
						<span
							class="absolute top-(--portrait-top) left-(--portrait-left) w-(--portrait-width) h-(--portrait-height)"
							style={{
								"--portrait-left": crop.left,
								"--portrait-top": crop.top,
								"--portrait-width": crop.width,
								"--portrait-height": crop.height,
							}}
						>
							<ManagedThumbnailImage
								src={props.actions.thumbnailUrl(image)}
								releaseUrl={props.actions.releaseThumbnailUrl}
								alt=""
								loading="lazy"
								class="size-full object-cover object-center"
							/>
						</span>
					);
				}}
			</Show>
		</span>
	);
}

const PAGE_SIZE = 24;
export function CoverDialog(props: {
	item: ManagerEntity;
	kind: ManagerCrudEntityType;
	actions: EntityCoverActions;
	onClose: () => void;
	onSave: () => void;
}) {
	const [offset, setOffset] = createSignal(0);
	const choice = createMemo(
		() => coverTarget(props.kind, props.item.id).preferredMediaId,
	);
	const candidates = createCovers(
		() => props.actions,
		() => ({
			kind: props.kind,
			targets: [{ id: props.item.id }],
			offset: offset(),
		}),
	);
	function choose(mediaId?: string) {
		try {
			if (mediaId)
				localStorage.setItem(key(props.kind, props.item.id), mediaId);
			else localStorage.removeItem(key(props.kind, props.item.id));
		} catch {
			toast.error(t("entityPanel.saveError"));
			return;
		}
		props.onSave();
		props.onClose();
	}
	return (
		<Dialog
			open
			onOpenChange={(open) => {
				if (!open) props.onClose();
			}}
		>
			<DialogContent class="max-w-2xl">
				<DialogHeader>
					<DialogTitle>{t("entityPanel.choose")}</DialogTitle>
					<DialogDescription class="wrap-anywhere">
						{t("entityPanel.hint", { name: props.item.name })}
					</DialogDescription>
				</DialogHeader>
				<div class="grid min-h-0 grid-cols-3 gap-2 overflow-y-auto p-1 sm:grid-cols-6">
					<For
						each={candidates.images().slice(0, PAGE_SIZE)}
						fallback={
							<output class="col-span-full p-4 text-muted-foreground text-sm">
								<Show
									when={!candidates.failed()}
									fallback={
										<Button variant="outline" onClick={candidates.reload}>
											{t("actions.retry")}
										</Button>
									}
								>
									{candidates.pending()
										? t("status.loading")
										: t("entityPanel.empty")}
								</Show>
							</output>
						}
					>
						{(image) => (
							<button
								type="button"
								aria-label={image.fileName}
								title={image.fileName}
								aria-pressed={choice() === image.mediaId ? "true" : "false"}
								class="relative rounded-md hover:ring-2 focus-visible:ring-2 ring-ring"
								onClick={() => choose(image.mediaId)}
							>
								<EntityImage
									kind={props.kind}
									image={image}
									actions={props.actions}
									class="w-full aspect-square rounded-md"
								/>
								<Show when={choice() === image.mediaId}>
									<Check class="absolute right-1 top-1 bg-primary text-primary-foreground rounded-full p-1" />
								</Show>
							</button>
						)}
					</For>
				</div>
				<div class="flex flex-wrap items-center gap-2">
					<Button
						variant="outline"
						class="mr-auto"
						disabled={!choice()}
						onClick={() => choose()}
					>
						{t("entityPanel.reset")}
					</Button>
					<Show when={offset() || candidates.images().length > PAGE_SIZE}>
						<Button
							variant="ghost"
							disabled={offset() === 0}
							onClick={() => setOffset((v) => v - PAGE_SIZE)}
						>
							{t("jobsScreen.previousPage")}
						</Button>
						<Button
							variant="ghost"
							disabled={candidates.images().length <= PAGE_SIZE}
							onClick={() => setOffset((v) => v + PAGE_SIZE)}
						>
							{t("jobsScreen.nextPage")}
						</Button>
					</Show>
				</div>
			</DialogContent>
		</Dialog>
	);
}
