import ArrowDown from "@lucide/solid/icons/arrow-down";
import ArrowUp from "@lucide/solid/icons/arrow-up";
import Check from "@lucide/solid/icons/check";
import { t } from "@solid-imager/i18n";
import { getSearchExecutionKind } from "./search-execution";
import {
	createEffect,
	createSignal,
	For,
	onCleanup,
	Show,
	untrack,
} from "solid-js";
import { Button } from "../primitives/button";
import { Input } from "../primitives/input";
import { Label } from "../primitives/label";
import { cn } from "../utils/cn";

import { getSortLabel, SORT_OPTIONS, type SortOption } from "./sort-options";

type SortControlsProps = {
	sortBy: SortOption;
	sortOrder: "asc" | "desc";
	onSortByChange: (value: SortOption) => void;
	onSortOrderChange: (value: "asc" | "desc") => void;
	similarityAnchorMediaId?: string | null;
	similarityAnchorRegionId?: string | null;
	semanticQuery?: string;
	similarityTopK?: number;
	onSimilarityTopKChange?: (value: number) => void;
	onClearSimilarity?: () => void;
	similarityLimitId?: string;
	className?: string;
};

export function SortControls(props: SortControlsProps) {
	const initialTopK = untrack(() => props.similarityTopK);
	const [topKDraft, setTopKDraft] = createSignal(
		initialTopK !== undefined ? String(initialTopK) : "",
	);
	let topKTimer: ReturnType<typeof setTimeout> | undefined;
	createEffect(
		() => props.similarityTopK,
		(topK) => {
			if (topK !== undefined) {
				setTopKDraft(String(topK));
			}
		},
	);
	onCleanup(() => {
		if (topKTimer) clearTimeout(topKTimer);
	});
	const commitTopK = (raw: string) => {
		const value = Number(raw);
		if (Number.isSafeInteger(value) && value >= 1) {
			props.onSimilarityTopKChange?.(value);
			return true;
		}
		return false;
	};
	const isOrdinary = () => getSearchExecutionKind(props) === "ordinary";
	const toggleOrder = () => {
		props.onSortOrderChange(props.sortOrder === "asc" ? "desc" : "asc");
	};

	return (
		<div class={cn("min-w-0", props.className)}>
			<div class="space-y-2">
				<div class="flex items-center justify-between gap-2 px-1">
					<Label class="font-medium text-xs text-muted-foreground">
						{t("sortControls.sort")}
					</Label>
					<fieldset
						aria-label={t("sortControls.order")}
						class="m-0 inline-flex rounded-md border border-border bg-muted/40 p-0.5"
					>
						<button
							aria-label={t("sortControls.sortAscending")}
							aria-pressed={props.sortOrder === "asc" ? "true" : "false"}
							class={cn(
								"inline-flex h-6 items-center gap-1 rounded px-1.5 text-label-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50",
								props.sortOrder === "asc"
									? "bg-card text-primary shadow-2xs"
									: "text-muted-foreground hover:text-foreground",
							)}
							disabled={!isOrdinary()}
							onClick={() => props.onSortOrderChange("asc")}
							title={t("sortControls.sortAscending")}
							type="button"
						>
							<ArrowUp aria-hidden="true" size={12} />
							<span>{t("searchToolbar.ascending")}</span>
						</button>
						<button
							aria-label={t("sortControls.sortDescending")}
							aria-pressed={props.sortOrder === "desc" ? "true" : "false"}
							class={cn(
								"inline-flex h-6 items-center gap-1 rounded px-1.5 text-label-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50",
								props.sortOrder === "desc"
									? "bg-card text-primary shadow-2xs"
									: "text-muted-foreground hover:text-foreground",
							)}
							disabled={!isOrdinary()}
							onClick={() => props.onSortOrderChange("desc")}
							title={t("sortControls.sortDescending")}
							type="button"
						>
							<ArrowDown aria-hidden="true" size={12} />
							<span>{t("searchToolbar.descending")}</span>
						</button>
					</fieldset>
				</div>

				<fieldset
					aria-label={t("sortControls.field")}
					class="m-0 space-y-0.5 border-0 p-0"
				>
					<For each={SORT_OPTIONS}>
						{(option) => {
							const active = () => props.sortBy === option;
							return (
								<button
									aria-label={getSortLabel(option)}
									aria-pressed={active() ? "true" : "false"}
									class={cn(
										"flex min-h-10 w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 sm:min-h-8",
										active()
											? "bg-accent font-medium text-primary"
											: "text-foreground hover:bg-muted",
									)}
									disabled={!isOrdinary()}
									onClick={() => {
										if (active()) toggleOrder();
										else props.onSortByChange(option);
									}}
									title={
										active() ? t("sortControls.clickToToggleOrder") : undefined
									}
									type="button"
								>
									<span class="flex min-w-0 items-center gap-2">
										<span class="flex size-4 shrink-0 items-center justify-center">
											<Show when={active()}>
												<Check aria-hidden="true" size={14} />
											</Show>
										</span>
										<span class="truncate">{getSortLabel(option)}</span>
									</span>
									<Show when={active()}>
										<span class="flex shrink-0 items-center text-primary">
											<Show
												fallback={<ArrowDown aria-hidden="true" size={13} />}
												when={props.sortOrder === "asc"}
											>
												<ArrowUp aria-hidden="true" size={13} />
											</Show>
										</span>
									</Show>
								</button>
							);
						}}
					</For>
				</fieldset>
			</div>
			<Show
				when={
					!isOrdinary() &&
					props.similarityTopK !== undefined &&
					props.onSimilarityTopKChange
				}
			>
				<div class="mt-3 space-y-2 border-border border-t px-1 pt-3">
					<div class="flex items-center justify-between gap-2">
						<Label for={props.similarityLimitId ?? "similarity-limit"}>
							{getSearchExecutionKind(props) === "semantic"
								? t("sortControls.textSearch")
								: t("sortControls.similarity")}
						</Label>
						<Show when={props.onClearSimilarity}>
							<Button
								class="min-h-11 px-2 text-xs sm:h-7 sm:min-h-7"
								onClick={props.onClearSimilarity}
								size="sm"
								variant="ghost"
							>
								{t("actions.clear")}
							</Button>
						</Show>
					</div>
					<p class="truncate text-muted-foreground text-xs">
						{getSearchExecutionKind(props) === "semantic"
							? t("sortControls.searchTextValue", {
									value0: String(props.semanticQuery),
								})
							: props.similarityAnchorRegionId
								? t("sortControls.referenceRegionValue", {
										value0: String(props.similarityAnchorRegionId),
									})
								: t("sortControls.referenceMediaValue", {
										value0: String(props.similarityAnchorMediaId),
									})}
					</p>
					<div class="flex items-center gap-2">
						<Input
							aria-describedby={`${props.similarityLimitId ?? "similarity-limit"}-help`}
							class="min-h-11 sm:min-h-9"
							id={props.similarityLimitId ?? "similarity-limit"}
							inputmode="numeric"
							min={1}
							name={props.similarityLimitId ?? "similarity-limit"}
							onBlur={() => {
								if (topKTimer) {
									clearTimeout(topKTimer);
									topKTimer = undefined;
								}
								if (
									!commitTopK(topKDraft()) &&
									props.similarityTopK !== undefined
								) {
									setTopKDraft(String(props.similarityTopK));
								}
							}}
							onInput={(event) => {
								const raw = event.currentTarget.value;
								setTopKDraft(raw);
								if (topKTimer) clearTimeout(topKTimer);
								topKTimer = setTimeout(() => {
									topKTimer = undefined;
									commitTopK(raw);
								}, 300);
							}}
							onKeyDown={(event) => {
								if (event.key === "Enter") {
									if (topKTimer) {
										clearTimeout(topKTimer);
										topKTimer = undefined;
									}
									commitTopK(event.currentTarget.value);
								}
							}}
							step={1}
							type="number"
							value={topKDraft()}
						/>
						<span class="shrink-0 text-muted-foreground text-xs">
							{t("charts.items")}
						</span>
					</div>
					<p
						class="text-muted-foreground text-xs"
						id={`${props.similarityLimitId ?? "similarity-limit"}-help`}
					>
						{t("sortControls.enterAnIntegerOf1OrGreater")}
					</p>
				</div>
			</Show>
		</div>
	);
}
