import ArrowLeft from "@lucide/solid/icons/arrow-left";
import ArrowRight from "@lucide/solid/icons/arrow-right";
import X from "@lucide/solid/icons/x";
import Plus from "@lucide/solid/icons/plus";
import Columns from "@lucide/solid/icons/columns-2";
import Rows from "@lucide/solid/icons/rows-2";
import Grid from "@lucide/solid/icons/grid-2x2";
import type { SafeMediaSource } from "@solid-imager/core/sources";
import {
	MediaDestinationField,
	useMediaDestinationSources,
} from "./media-destination-field";
import type { Media } from "@solid-imager/core/media";
import { mediaThumbnailPath } from "@solid-imager/core/http";
import { t } from "@solid-imager/i18n";
import {
	createEffect,
	createMemo,
	createSignal,
	For,
	Show,
	useContext,
} from "solid-js";
import { toast } from "../primitives/toast";
import { Button } from "../primitives/button";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "../primitives/dialog";
import { MediaContentAccessContext } from "./media-content-access";
import {
	drawMerge,
	exceedsInputLimit,
	exceedsMergeLimit,
	exportMerge,
	mergeGeometry,
	type MergeLayout,
} from "./image-merge";

const LAYOUTS = [
	{ value: "horizontal", icon: Columns, key: "merge.horizontal" },
	{ value: "vertical", icon: Rows, key: "merge.vertical" },
	{ value: "grid", icon: Grid, key: "merge.grid" },
] as const;

export function ImageMergeDialog(props: {
	images: Media[];
	available: Media[];
	listSources: () => Promise<SafeMediaSource[]>;
	onClose: () => void;
	onSave: (sourceId: string, file: File) => Promise<void>;
}) {
	const access = useContext(MediaContentAccessContext);
	const sources = useMediaDestinationSources(() => true, props.listSources);
	const [destinationId, setDestinationId] = createSignal(
		() => props.images[0].mediaSourceId,
	);
	const destination = createMemo(() =>
		sources.sources().find((source) => source.id === destinationId()),
	);
	const [items, setItems] = createSignal(() => props.images);
	const [layout, setLayout] = createSignal<MergeLayout>("horizontal");
	const [gap, setGap] = createSignal(0);
	const [columns, setColumns] = createSignal(2);
	const [background, setBackground] = createSignal("#ffffff");
	const [format, setFormat] = createSignal<"png" | "jpeg">("png");
	const [adding, setAdding] = createSignal(false);
	const [saving, setSaving] = createSignal(false);
	const [failed, setFailed] = createSignal(false);
	const [canvas, setCanvas] = createSignal<HTMLCanvasElement>();
	const [loaded, setLoaded] = createSignal(new Map<string, HTMLImageElement>());
	const [errors, setErrors] = createSignal(new Set<string>());
	let dragged: Media | undefined;
	const choices = createMemo(() =>
		props.available.filter(
			(item) =>
				item.mediaType === "image" && !items().some((i) => i.id === item.id),
		),
	);
	const images = createMemo(() =>
		items().flatMap((item) => loaded().get(item.id) ?? []),
	);
	const ready = () => images().length === items().length;
	const geometry = createMemo(() =>
		mergeGeometry(
			images().map((image) => ({
				width: image.naturalWidth,
				height: image.naturalHeight,
			})),
			layout(),
			gap(),
			columns(),
		),
	);
	const tooLarge = () => exceedsMergeLimit(geometry());
	const canSave = () =>
		ready() &&
		!saving() &&
		!tooLarge() &&
		!sources.loading() &&
		Boolean(destination());
	const loadError = () => items().some((item) => errors().has(item.id));
	const move = (from: number, to: number) => {
		if (from < 0 || to < 0 || to >= items().length || from === to) return;
		const next = items().slice();
		next.splice(to, 0, ...next.splice(from, 1));
		setItems(next);
	};
	createEffect(
		() => ({
			target: canvas(),
			images: images(),
			geometry: geometry(),
			color: background(),
			ready: ready(),
		}),
		(state) => {
			if (state.target && state.ready)
				drawMerge(
					state.target,
					state.images,
					state.geometry,
					state.color,
					true,
				);
		},
	);
	const save = async () => {
		const target = destination();
		if (!target || !canSave()) return;
		setSaving(true);
		setFailed(false);
		try {
			const file = await exportMerge(
				images(),
				geometry(),
				background(),
				format(),
			);
			await props.onSave(target.id, file);
		} catch {
			setFailed(true);
		} finally {
			setSaving(false);
		}
	};
	return (
		<Dialog
			open
			onOpenChange={(open) => {
				if (!open && !saving()) props.onClose();
			}}
		>
			<DialogContent
				class="max-w-4xl gap-0 overflow-hidden p-0"
				closeDisabled={saving()}
			>
				<div class="shrink-0 border-b px-4 py-3 pr-12 sm:px-6">
					<DialogTitle>{t("merge.title")}</DialogTitle>
					<DialogDescription class="mt-1 break-words">
						{t("merge.description")}
					</DialogDescription>
				</div>
				<div class="min-h-0 overflow-y-auto overscroll-contain">
					<fieldset
						disabled={saving()}
						class="min-w-0 space-y-2 p-3 sm:space-y-4 sm:p-6"
					>
						<div class="grid min-w-0 gap-2 md:grid-cols-3 md:gap-6">
							<div class="flex min-w-0 flex-col items-center justify-center gap-2 md:col-span-2 rounded-lg border bg-muted p-2 sm:p-5">
								<div class="flex h-32 w-full items-center justify-center sm:h-64">
									<canvas
										ref={setCanvas}
										class="max-h-full max-w-full shadow-sm"
										hidden={!ready()}
										aria-label={t("merge.preview")}
									/>
									<Show when={!ready()}>
										<output class="text-sm">
											{loadError() ? t("merge.loadError") : t("merge.loading")}
										</output>
									</Show>
								</div>
								<Show when={ready()}>
									<output class="text-xs text-muted-foreground tabular-nums">
										{t("merge.size", {
											width: String(geometry().width),
											height: String(geometry().height),
										})}
									</output>
								</Show>
							</div>
							<div class="flex min-w-0 flex-col justify-center gap-2 sm:gap-4 text-sm">
								<fieldset class="min-w-0 space-y-2">
									<legend class="font-medium">{t("merge.layout")}</legend>
									<div class="grid grid-cols-3 gap-1">
										<For each={LAYOUTS}>
											{(option) => (
												<Button
													class="h-auto min-w-0 flex-col gap-1 px-1 py-2 text-xs"
													variant={
														layout() === option.value ? "default" : "outline"
													}
													aria-pressed={layout() === option.value}
													onClick={() => setLayout(option.value)}
												>
													<option.icon aria-hidden="true" />
													{t(option.key)}
												</Button>
											)}
										</For>
									</div>
									<p class="text-xs text-muted-foreground">
										{layout() === "horizontal"
											? t("merge.height")
											: layout() === "vertical"
												? t("merge.width")
												: t("merge.fit")}
									</p>
								</fieldset>
								<Show when={layout() === "grid"}>
									<label class="flex items-center justify-between gap-3">
										{t("merge.columns")}
										<input
											class="min-w-0 flex-1 accent-primary"
											type="range"
											min="1"
											max={items().length}
											value={Math.min(columns(), items().length)}
											onInput={(e) => setColumns(e.currentTarget.valueAsNumber)}
										/>
										{Math.min(columns(), items().length)}
									</label>
								</Show>
								<label class="flex items-center justify-between gap-3">
									{t("merge.gap")}
									<input
										class="min-w-0 flex-1 accent-primary"
										type="range"
										min="0"
										max="128"
										value={gap()}
										onInput={(e) => setGap(e.currentTarget.valueAsNumber)}
									/>
									<span class="tabular-nums">
										{t("merge.pixels", { value: String(gap()) })}
									</span>
								</label>
								<label class="flex items-center justify-between">
									{t("merge.background")}
									<input
										type="color"
										class="h-9 w-16 cursor-pointer rounded-md border bg-card px-1"
										value={background()}
										onInput={(e) => setBackground(e.currentTarget.value)}
									/>
								</label>
								<fieldset class="flex min-w-0 flex-wrap items-center justify-between gap-2">
									<legend class="float-left">{t("merge.format")}</legend>
									<div class="flex gap-1">
										<For each={["png", "jpeg"] as const}>
											{(value) => (
												<Button
													size="sm"
													variant={format() === value ? "default" : "outline"}
													aria-pressed={format() === value}
													onClick={() => setFormat(value)}
												>
													{value.toUpperCase()}
												</Button>
											)}
										</For>
									</div>
								</fieldset>
								<MediaDestinationField
									options={sources.sources()}
									value={destination()}
									onChange={setDestinationId}
									disabled={saving()}
									loading={sources.loading()}
									failed={sources.failed()}
									onRetry={sources.retry}
								/>
							</div>
						</div>
						<div class="flex items-center justify-between gap-2">
							<h3 class="text-sm font-medium">
								{t("merge.order", { count: String(items().length) })}
							</h3>
							<Show when={choices().length}>
								<Button
									size="sm"
									variant="outline"
									aria-expanded={adding()}
									onClick={() => setAdding(!adding())}
								>
									<Plus aria-hidden="true" />
									{t("actions.add")}
								</Button>
							</Show>
						</div>
						<Show when={adding() && choices().length}>
							<div class="flex gap-2 overflow-x-auto rounded-md border bg-muted p-2">
								<For each={choices()}>
									{(item) => (
										<Button
											class="size-16 shrink-0 p-1"
											variant="outline"
											onClick={() => {
												const next = [...items(), item];
												if (exceedsInputLimit(next)) {
													toast.error(t("merge.large"));
													return;
												}
												setItems(next);
												setAdding(false);
											}}
										>
											<img
												loading="lazy"
												class="size-full object-contain"
												alt={item.fileName}
												src={mediaThumbnailPath(item.mediaSourceId, item.id)}
											/>
										</Button>
									)}
								</For>
							</div>
						</Show>
						<ol class="flex gap-3 overflow-x-auto p-1">
							<For each={items()}>
								{(item, index) => (
									// oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Dragging supplements the two keyboard-accessible move buttons.
									<li
										class="relative w-36 shrink-0 rounded-md border bg-muted"
										draggable={saving() ? "false" : "true"}
										onDragStart={(event) => {
											dragged = item;
											event.dataTransfer?.setData("text/plain", item.id);
										}}
										onDragEnd={() => {
											dragged = undefined;
										}}
										onDragOver={(e) => {
											if (dragged) e.preventDefault();
										}}
										onDrop={(e) => {
											e.preventDefault();
											if (dragged) move(items().indexOf(dragged), index());
										}}
									>
										<img
											draggable="false"
											class="h-16 sm:h-20 w-full cursor-grab rounded-t-md object-contain"
											alt={item.fileName}
											src={access.getUrl(item.mediaSourceId, item.id)}
											onLoad={(e) => {
												const image = e.currentTarget;
												setLoaded((prev) => new Map(prev).set(item.id, image));
												setErrors((prev) => {
													const next = new Set(prev);
													next.delete(item.id);
													return next;
												});
											}}
											onError={() =>
												setErrors((prev) => new Set(prev).add(item.id))
											}
										/>
										<span class="absolute top-1 left-1 rounded bg-card px-2 py-1 text-xs font-medium shadow-sm">
											{index() + 1}
										</span>
										<div class="flex justify-between rounded-b-md bg-card">
											<Button
												size="icon"
												variant="ghost"
												aria-label={t("merge.left", { name: item.fileName })}
												disabled={index() === 0}
												onClick={() => move(index(), index() - 1)}
											>
												<ArrowLeft />
											</Button>
											<Button
												size="icon"
												variant="ghost"
												aria-label={t("merge.right", { name: item.fileName })}
												disabled={index() === items().length - 1}
												onClick={() => move(index(), index() + 1)}
											>
												<ArrowRight />
											</Button>
											<Button
												size="icon"
												variant="ghost"
												aria-label={t("merge.remove", { name: item.fileName })}
												disabled={items().length <= 2}
												onClick={() => {
													setItems(items().filter((i) => i !== item));
													setLoaded((prev) => {
														const next = new Map(prev);
														next.delete(item.id);
														return next;
													});
												}}
											>
												<X />
											</Button>
										</div>
									</li>
								)}
							</For>
						</ol>
					</fieldset>
				</div>
				<Show when={failed() || (ready() && tooLarge())}>
					<p role="alert" class="px-4 pb-2 text-sm text-destructive">
						{tooLarge() ? t("merge.large") : t("merge.failed")}
					</p>
				</Show>
				<div class="flex shrink-0 flex-wrap justify-end gap-2 border-t px-4 py-3 sm:px-6">
					<Button variant="outline" disabled={saving()} onClick={props.onClose}>
						{t("actions.cancel")}
					</Button>
					<Button disabled={!canSave()} onClick={() => void save()}>
						{saving() ? t("merge.saving") : t("merge.save")}
					</Button>
				</div>
			</DialogContent>
		</Dialog>
	);
}
