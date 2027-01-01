import type { Media } from "@solid-imager/core/media";
import { t } from "@solid-imager/i18n";
import { BulkRelationDialog } from "../media/bulk-relation-dialog";
import { createSignal, Show } from "solid-js";
import { Button } from "../primitives/button";

type BulkActionProps = {
	active: boolean;
	media: () => ReadonlyArray<Pick<Media, "id" | "mediaSourceId">>;
	loadedCount: number;
	selectedCount: number;
	selectedIds?: () => ReadonlySet<string>;
	testId: string;
	onSelectAll?: () => void;
	onMerge?: () => void;
	onBulkAction?: () => void;
	onClearSelection?: () => void;
};
export function CollectionBulkActions(props: BulkActionProps) {
	const [selection, setSelection] = createSignal<{
		ids: string[];
		sources: Map<string, string>;
	}>();
	function openRelations() {
		const selected = props.selectedIds?.();
		if (!selected?.size) return;
		const sources = new Map<string, string>();
		for (const item of props.media())
			if (selected.has(item.id)) sources.set(item.id, item.mediaSourceId);
		setSelection({ ids: [...selected], sources });
	}
	// A successful edit may empty the filtered list while another edit needs a retry.
	return (
		<>
			<Show when={props.active && props.loadedCount > 0}>
				<BulkActionBar {...props} openRelations={openRelations} />
			</Show>
			<Show when={selection()} keyed>
				{(selection) => (
					<BulkRelationDialog
						mediaIds={selection.ids}
						sources={selection.sources}
						onClose={() => setSelection(undefined)}
						onSuccess={props.onClearSelection}
					/>
				)}
			</Show>
		</>
	);
}
function BulkActionBar(props: BulkActionProps & { openRelations: () => void }) {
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
					onClick={props.openRelations}
				>
					{t("relations.open")}
				</Button>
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
