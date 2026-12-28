import type { Layer, Psd } from "ag-psd";
import Layers from "@lucide/solid/icons/layers";
import Folder from "@lucide/solid/icons/folder";
import { t } from "@solid-imager/i18n";
import { createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import { Button } from "../primitives/button";
import {
	Checkbox,
	CheckboxControl,
	CheckboxLabel,
} from "../primitives/checkbox";
import { compositePsd, hasApproximateAppearance } from "./psd-composite";

const INDENT = ["ps-0", "ps-4", "ps-8", "ps-12", "ps-16", "ps-20", "ps-24"];

function layerRows(layers: Layer[], depth = 0) {
	const rows: { layer: Layer; depth: number }[] = [];
	for (const layer of layers.toReversed()) {
		rows.push({ layer, depth });
		if (layer.children) rows.push(...layerRows(layer.children, depth + 1));
	}
	return rows;
}

export function PsdLayers(props: {
	load: (signal: AbortSignal) => Promise<Response>;
	onPreview: (url?: string) => void;
}) {
	const [open, setOpen] = createSignal(false);
	const [psdFile, setPsdFile] = createSignal<Psd>();
	const [busy, setBusy] = createSignal(false);
	const [error, setError] = createSignal(false);
	const [changed, setChanged] = createSignal(new Set<Layer>());
	const rows = createMemo(() => layerRows(psdFile()?.children ?? []));
	const approximate = createMemo(() =>
		rows().some(({ layer }) => hasApproximateAppearance(layer)),
	);
	const controller = new AbortController();
	let preview: string | undefined;
	let revision = 0;
	onCleanup(() => {
		controller.abort();
		revision++;
		if (preview) URL.revokeObjectURL(preview);
	});

	async function load() {
		setBusy(true);
		setError(false);
		try {
			const [{ readPsd }, response] = await Promise.all([
				import("ag-psd"),
				props.load(controller.signal),
			]);
			if (!response.ok) throw new Error(t("mediaViewer.layerError"));
			const data = await response.arrayBuffer();
			if (controller.signal.aborted) return;
			const psd = readPsd(data, {
				skipCompositeImageData: true,
				skipThumbnail: true,
				skipLinkedFilesData: true,
				imageResourcesWhitelist: [],
				totalMemoryLimit: 512 * 1024 * 1024,
			});
			if (psd.width * psd.height > 100000000)
				throw new Error(t("mediaViewer.layerError"));
			setPsdFile(psd);
		} catch {
			if (!controller.signal.aborted) setError(true);
		} finally {
			if (!controller.signal.aborted) setBusy(false);
		}
	}

	async function update(next: Set<Layer>) {
		const psd = psdFile();
		if (!psd) return;
		const request = ++revision;
		setChanged(next);
		setError(false);
		setBusy(next.size > 0);
		try {
			const blob = next.size ? await compositePsd(psd, next) : undefined;
			if (request !== revision) return;
			if (preview) URL.revokeObjectURL(preview);
			preview = blob && URL.createObjectURL(blob);
			props.onPreview(preview);
		} catch {
			if (request === revision) setError(true);
		} finally {
			if (request === revision) setBusy(false);
		}
	}

	return (
		<div class="absolute top-0 left-0 z-20 flex max-h-full max-w-full p-2 cursor-default flex-col items-start gap-1">
			<Button
				type="button"
				variant="outline"
				size="sm"
				class="shrink-0 bg-card shadow-sm"
				aria-expanded={open()}
				onClick={() => {
					if (!open() && !psdFile() && !busy()) void load();
					setOpen(!open());
				}}
			>
				<Layers class="size-4" />
				{t("mediaViewer.layers")}
			</Button>
			<Show when={open()}>
				<div class="flex min-h-0 w-64 max-w-full flex-col gap-1 rounded-lg border bg-card p-2 text-sm text-card-foreground shadow-lg">
					<Show when={busy()}>
						<output class={psdFile() ? "sr-only" : undefined}>
							{t("mediaViewer.loadingPreview")}
						</output>
					</Show>
					<Show when={error()}>
						<p role="alert">{t("mediaViewer.layerError")}</p>
						<Show when={!psdFile()}>
							<Button
								type="button"
								variant="outline"
								size="sm"
								onClick={() => void load()}
							>
								{t("actions.retry")}
							</Button>
						</Show>
					</Show>
					<Show when={psdFile() && !rows().length}>
						<p>{t("mediaViewer.noLayers")}</p>
					</Show>
					<Show when={rows().length}>
						<div class="min-h-0 overflow-y-auto overscroll-contain">
							<Show when={approximate()}>
								<p class="px-2 py-1 text-xs text-muted-foreground">
									{t("mediaViewer.approximateLayers")}
								</p>
							</Show>
							<For each={rows()}>
								{({ layer, depth }, index) => (
									<div class={INDENT[Math.min(depth, INDENT.length - 1)]}>
										<Checkbox
											class="flex min-h-11 items-center gap-2 rounded-md px-2 hover:bg-muted sm:min-h-9"
											checked={Boolean(layer.hidden) === changed().has(layer)}
											onChange={() => {
												const next = new Set(changed());
												if (!next.delete(layer)) next.add(layer);
												void update(next);
											}}
										>
											<CheckboxControl class="shrink-0" />
											<CheckboxLabel class="flex min-w-0 flex-1 cursor-pointer items-center gap-1">
												<Show when={layer.children}>
													<Folder class="size-4 shrink-0" />
												</Show>
												<span class="truncate" title={layer.name}>
													{layer.name ||
														t("mediaViewer.layerNumber", {
															number: String(index() + 1),
														})}
												</span>
											</CheckboxLabel>
										</Checkbox>
									</div>
								)}
							</For>
						</div>
						<Button
							type="button"
							size="sm"
							variant="ghost"
							class="shrink-0"
							disabled={!changed().size}
							onClick={() => void update(new Set())}
						>
							{t("mediaViewer.resetLayers")}
						</Button>
					</Show>
				</div>
			</Show>
		</div>
	);
}
