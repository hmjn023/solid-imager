import { EntityLabel } from "./entity-label";
import { createMemo, createSignal, Show } from "solid-js";
import X from "@lucide/solid/icons/x";
import { t } from "@solid-imager/i18n";
import {
	Combobox,
	ComboboxClear,
	ComboboxControl,
	ComboboxInput,
	ComboboxItem,
	ComboboxItemIndicator,
	ComboboxItemLabel,
	ComboboxLabel,
	ComboboxTrigger,
	VirtualComboboxContent,
	useComboboxContext,
} from "../primitives/combobox";
import { SelectedRelationItems } from "../media/selected-relation-items";
import { entityDetail, entityScore, type EntityOption } from "./entity-options";

type PickerProps = {
	label: string;
	hideLabel?: boolean;
	placeholder: string;
	items: readonly EntityOption[];
	disabled?: boolean;
	// Search criteria use names, whereas assignments use stable entity IDs.
	byName?: boolean;
} & (
	| {
			multiple: true;
			value: string[];
			onChange: (values: string[]) => void;
	  }
	| {
			multiple?: false;
			value: string;
			onChange: (value: string) => void;
	  }
);

function PickerInput() {
	const context = useComboboxContext();
	return (
		<ComboboxInput
			class="min-w-0 flex-1 py-2 text-base sm:text-sm"
			autocomplete="off"
			spellcheck={false}
			onKeyDown={(event: KeyboardEvent) => {
				if (event.isComposing) {
					event.stopPropagation();
					return;
				}
				if (event.key === "Enter" && !context.isOpen()) event.preventDefault();
			}}
		/>
	);
}

export function EntityPicker(props: PickerProps) {
	const [anchor, setAnchor] = createSignal<HTMLFieldSetElement>();
	const [mount, setMount] = createSignal<HTMLDivElement>();
	const key = (item: EntityOption) => (props.byName ? item.name : item.id);
	const indexed = createMemo(() => {
		const index = new Map<string, EntityOption>();
		for (const item of props.items) {
			const id = key(item);
			const previous = index.get(id);
			// A name-based search includes every character with that name.
			if (previous && props.byName) {
				index.set(id, {
					...previous,
					ips: [...(previous.ips ?? []), ...(item.ips ?? [])],
					accountId: [previous.accountId, item.accountId]
						.filter(Boolean)
						.join(" / "),
				});
			} else index.set(id, item);
		}
		return index;
	});
	const options = createMemo(() => Array.from(indexed().values()));
	const selected = createMemo(() =>
		props.multiple
			? props.value.map((id) => indexed().get(id) ?? { id, name: id })
			: [],
	);
	const chips = createMemo(() =>
		selected().map((item) => ({ ...item, id: key(item) })),
	);
	const selection = () =>
		props.multiple
			? {
					multiple: true as const,
					value: selected(),
					onChange: (items: EntityOption[]) => {
						if (props.multiple) props.onChange(items.map(key));
					},
				}
			: {
					multiple: false as const,
					value: props.value
						? (indexed().get(props.value) ?? {
								id: props.value,
								name: props.value,
							})
						: null,
					onChange: (item: EntityOption | null) => {
						if (!props.multiple) props.onChange(item ? key(item) : "");
					},
				};
	return (
		<div class="min-w-0 space-y-2" ref={setMount}>
			<Combobox<EntityOption>
				{...selection()}
				class="grid min-w-0 gap-1.5"
				disabled={props.disabled}
				options={options()}
				match={entityScore}
				autoHighlight
				optionLabel="name"
				optionValue={key}
				placeholder={props.placeholder}
				triggerMode="focus"
				itemComponent={({ item }) => (
					<ComboboxItem
						item={item}
						class="min-h-11 gap-2 data-[selected]:bg-accent sm:min-h-11"
					>
						<ComboboxItemLabel class="min-w-0 flex-1 whitespace-normal">
							<EntityLabel
								name={item.rawValue.name}
								detail={entityDetail(item.rawValue)}
							/>
						</ComboboxItemLabel>
						<ComboboxItemIndicator />
					</ComboboxItem>
				)}
			>
				<ComboboxLabel class={props.hideLabel ? "sr-only" : ""}>
					{props.label}
				</ComboboxLabel>
				<ComboboxControl ref={setAnchor} class="gap-1 pr-0">
					<PickerInput />
					<Show when={!props.multiple}>
						<ComboboxClear
							aria-label={t("actions.clearSelection")}
							class="grid size-11 shrink-0 place-items-center rounded-md hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring sm:size-9"
						>
							<X aria-hidden="true" size={16} />
						</ComboboxClear>
					</Show>
					<ComboboxTrigger class="shrink-0 sm:min-h-9 sm:min-w-9" />
				</ComboboxControl>
				<VirtualComboboxContent
					portalMount={mount()}
					anchor={anchor()}
					align="start"
					class="w-72 min-w-(--anchor-width)"
					measureRows
					emptyMessage={t("relationsEditor.noMatches")}
				/>
			</Combobox>
			<Show when={chips().length}>
				<SelectedRelationItems
					compact
					items={chips()}
					disabled={props.disabled}
					onRemove={(id) => {
						if (props.multiple)
							props.onChange(props.value.filter((value) => value !== id));
					}}
				/>
			</Show>
		</div>
	);
}
