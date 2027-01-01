import { t } from "@solid-imager/i18n";
import { BulkRelationDialog } from "../media/bulk-relation-dialog";
import { createSignal, Show } from "solid-js";
import { Button } from "../primitives/button";

export function CollectionBulkActions(props: {
	loadedCount: number;
	selectedCount: number;
	selectedIds?: () => ReadonlySet<string>;
	testId: string;
	onSelectAll?: () => void;
	onMerge?: () => void;
	onBulkAction?: () => void;
	onClearSelection?: () => void;
}) {
	const [selection, setSelection] = createSignal<string[]>();
	return (
		<div
			class="flex shrink-0 flex-wrap items-center justify-center gap-2 border-t border-border bg-card px-3 py-2 sm:gap-3 sm:px-4"
			data-testid={props.testId}
		>
			<output class="w-full text-center font-medium text-sm sm:w-auto">
				{t("searchScreen.valueSelected", {
					value0: String(props.selectedCount),
				})}
			</output>
			<Show when={props.selectedCount === 0}>
				<p class="w-full text-center text-muted-foreground text-xs sm:w-auto">
					{t("collectionBulkActions.selectHint")}
				</p>
			</Show>
			<Show when={props.onSelectAll}>
				<Button
					class="min-h-11 sm:min-h-9"
					disabled={
						props.loadedCount === 0 || props.selectedCount === props.loadedCount
					}
					onClick={props.onSelectAll}
					size="sm"
					variant="outline"
				>
					{t("searchScreen.selectAllLoadedItems")}
				</Button>
			</Show>
			<Show when={props.selectedIds && props.selectedCount > 0}>
				<Button
					size="sm"
					variant="outline"
					class="min-h-11 sm:min-h-9"
					onClick={() => setSelection([...(props.selectedIds?.() ?? [])])}
				>
					{t("relations.open")}
				</Button>
			</Show>
			<Show when={selection()} keyed>
				{(mediaIds) => (
					<BulkRelationDialog
						selection={{ mediaIds }}
						onClose={() => setSelection(undefined)}
						onSuccess={props.onClearSelection}
					/>
				)}
			</Show>
			<Show when={props.onMerge}>
				<Button size="sm" variant="outline" onClick={() => props.onMerge?.()}>
					{t("merge.title")}
				</Button>
			</Show>
			<Show when={props.onBulkAction}>
				<Button
					class="min-h-11 disabled:opacity-50 sm:min-h-9"
					disabled={props.selectedCount === 0}
					onClick={props.onBulkAction}
					size="sm"
					title={
						props.selectedCount === 0
							? t("collectionBulkActions.selectHint")
							: undefined
					}
				>
					{t("searchScreen.runBulkAction")}
				</Button>
			</Show>
			<Show when={props.onClearSelection}>
				<Button
					class="min-h-11 sm:min-h-9"
					onClick={props.onClearSelection}
					size="sm"
					variant="outline"
				>
					{t("actions.clearSelection")}
				</Button>
			</Show>
		</div>
	);
}
