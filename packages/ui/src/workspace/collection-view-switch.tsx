import Grid3X3 from "@lucide/solid/icons/grid-3x3";
import List from "@lucide/solid/icons/list";
import LayoutDashboard from "@lucide/solid/icons/layout-dashboard";
import { ToggleGroup, ToggleGroupItem } from "../primitives/toggle-group";
import { Show } from "solid-js";
import { t } from "@solid-imager/i18n";
import {
	isSourceMediaViewMode,
	type SourceMediaViewMode,
} from "../media/source-media-grid/types";

const itemClass =
	"size-11 p-0 data-[pressed]:bg-primary data-[pressed]:text-primary-foreground data-[pressed]:hover:bg-primary data-[pressed]:hover:text-primary-foreground sm:size-8";

export function CollectionViewSwitch(props: {
	value: SourceMediaViewMode;
	includeFit?: boolean;
	onChange?: (value: SourceMediaViewMode) => void;
}) {
	return (
		<ToggleGroup
			aria-label={t("shortcuts.group.view")}
			class="gap-0 rounded-md border border-input bg-card p-0.5"
			onChange={(next) => {
				if (isSourceMediaViewMode(next)) {
					props.onChange?.(next);
				}
			}}
			disallowEmptySelection
			value={props.value}
		>
			<ToggleGroupItem
				title={t("actions.gridView")}
				aria-label={t("actions.gridView")}
				class={itemClass}
				value="grid"
			>
				<Grid3X3 aria-hidden="true" size={15} />
			</ToggleGroupItem>
			<Show when={props.includeFit}>
				<ToggleGroupItem
					aria-label={t("searchToolbar.fitGrid")}
					class={itemClass}
					title={t("searchToolbar.fitGrid")}
					value="fit"
				>
					<LayoutDashboard aria-hidden="true" size={15} />
				</ToggleGroupItem>
			</Show>
			<ToggleGroupItem
				title={t("actions.listView")}
				aria-label={t("actions.listView")}
				class={itemClass}
				value="list"
			>
				<List aria-hidden="true" size={15} />
			</ToggleGroupItem>
		</ToggleGroup>
	);
}
