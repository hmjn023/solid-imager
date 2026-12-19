import {
	createEffect,
	createSignal,
	createUniqueId,
	For,
	Show,
} from "solid-js";
import { Link } from "@tanstack/solid-router";
import { t } from "@solid-imager/i18n";
import type {
	SimilarityModel,
	SimilarityScope,
} from "@solid-imager/core/search";
import type {
	RegionRef,
	SimilarRegionsResult,
} from "@solid-imager/core/tagging";
import type { MediaRuntimeValue } from "./media-runtime-context";
import {
	Checkbox,
	CheckboxControl,
	CheckboxLabel,
} from "../primitives/checkbox";
import {
	Dialog,
	DialogContent,
	DialogTitle,
	DialogDescription,
} from "../primitives/dialog";
import { Label } from "../primitives/label";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "../primitives/select";
import { boxStyle } from "./region-box-editor";

function scopeLabel(scope: string): string {
	if (scope === "crop") return t("embeddingSearchControls.similarityScopeCrop");
	if (scope === "media")
		return t("embeddingSearchControls.similarityScopeMedia");
	return t("embeddingSearchControls.similarityScopeAll");
}

function modelLabel(model: string): string {
	return model === "embeddinggemma2"
		? t("embeddingSearchControls.embeddingGemma2Visual")
		: t("embeddingSearchControls.cCIPCharacters");
}

function parseScope(value: string | null): SimilarityScope {
	if (value === "crop" || value === "media") return value;
	return "all";
}

function parseModel(value: string | null): SimilarityModel {
	return value === "embeddinggemma2" ? "embeddinggemma2" : "ccip";
}

export function SimilarRegionsDialog(props: {
	runtime: MediaRuntimeValue;
	anchor: RegionRef;
	onClose: () => void;
}) {
	const [model, setModel] = createSignal<SimilarityModel>("ccip");
	const [scope, setScope] = createSignal<SimilarityScope>("all");
	const [allSources, setAllSources] = createSignal(true);
	const [result, setResult] = createSignal<SimilarRegionsResult>();
	const [failed, setFailed] = createSignal(false);
	const id = createUniqueId();

	createEffect(
		() => ({
			anchor: props.anchor,
			api: props.runtime.client.ai,
			model: model(),
			scope: scope(),
			allSources: allSources(),
		}),
		({
			anchor,
			api,
			model: activeModel,
			scope: activeScope,
			allSources: cross,
		}) => {
			let closed = false;
			setResult(undefined);
			setFailed(false);
			void api
				.similarRegions({
					...anchor,
					topK: 24,
					model: activeModel,
					scope: activeScope,
					allSources: cross,
				})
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
		if (response.status === "unavailable") {
			return model() === "embeddinggemma2"
				? t("regions.similarGemmaUnavailable")
				: t("regions.similarUnavailable");
		}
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
				<div class="grid gap-3 rounded-lg border border-border bg-surface-subtle p-3 sm:grid-cols-3 sm:items-end">
					<div class="space-y-1.5">
						<Label for={`${id}-scope`}>
							{t("embeddingSearchControls.similarityScope")}
						</Label>
						<Select
							options={["all", "crop", "media"]}
							value={scope()}
							onChange={(value) => setScope(parseScope(value))}
							itemComponent={(item) => (
								<SelectItem item={item.item}>
									{scopeLabel(item.item.rawValue)}
								</SelectItem>
							)}
						>
							<SelectTrigger
								id={`${id}-scope`}
								aria-label={t("embeddingSearchControls.similarityScope")}
							>
								<SelectValue<string>>
									{(state) => scopeLabel(state.selectedOption())}
								</SelectValue>
							</SelectTrigger>
							<SelectContent />
						</Select>
					</div>
					<div class="space-y-1.5">
						<Label for={`${id}-model`}>
							{t("embeddingSearchControls.similaritySearchModel")}
						</Label>
						<Select
							options={["ccip", "embeddinggemma2"]}
							value={model()}
							onChange={(value) => setModel(parseModel(value))}
							itemComponent={(item) => (
								<SelectItem item={item.item}>
									{modelLabel(item.item.rawValue)}
								</SelectItem>
							)}
						>
							<SelectTrigger
								id={`${id}-model`}
								aria-label={t("embeddingSearchControls.similaritySearchModel")}
							>
								<SelectValue<string>>
									{(state) => modelLabel(state.selectedOption())}
								</SelectValue>
							</SelectTrigger>
							<SelectContent />
						</Select>
					</div>
					<Checkbox
						checked={allSources()}
						onChange={setAllSources}
						class="flex min-h-11 items-center gap-2 sm:min-h-9"
					>
						<CheckboxControl />
						<CheckboxLabel>{t("regions.similarAllSources")}</CheckboxLabel>
					</Checkbox>
				</div>
				<div class="region-body min-w-0 space-y-3 overflow-y-auto overscroll-contain">
					<output aria-live="polite" class="block text-sm">
						{status()}
					</output>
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
									hash={row.kind === "full" ? undefined : `region-${row.id}`}
									onClick={props.onClose}
								>
									<div class="flex h-48 items-center justify-center overflow-hidden rounded-md bg-muted">
										<div class="relative">
											<img
												loading="lazy"
												class="block max-h-48 max-w-full"
												src={
													row.mediaType === "video"
														? (props.runtime.thumbnailUrl?.(
																row.mediaSourceId,
																row.mediaId,
															) ??
															props.runtime.contentUrl(
																row.mediaSourceId,
																row.mediaId,
															))
														: props.runtime.contentUrl(
																row.mediaSourceId,
																row.mediaId,
															)
												}
												alt=""
											/>
											<Show when={row.kind !== "full" ? row.box : null}>
												{(box) => (
													<span
														class="region-box absolute border-2 border-primary bg-primary/10 ring-1 ring-white"
														style={{ "--region-box": boxStyle(box()) }}
													/>
												)}
											</Show>
										</div>
									</div>
									<div class="flex min-w-0 items-center gap-1.5">
										<span class="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-xs">
											{row.kind === "full"
												? t("configScreen.media")
												: t("regions.title")}
										</span>
										<span class="truncate">
											{row.label ||
												t("regions.region", { number: String(index() + 1) })}
										</span>
									</div>
									<span class="text-xs text-muted-foreground tabular-nums">
										{t("regions.distance", {
											distance: row.cosineDistance.toFixed(4),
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
