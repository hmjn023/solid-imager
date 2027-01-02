import { createMediaQuery } from "@solid-primitives/media";
import { t } from "@solid-imager/i18n";
import ChevronDown from "@lucide/solid/icons/chevron-down";
import X from "@lucide/solid/icons/x";
import { createMemo, createSignal, Show } from "solid-js";
import { Button } from "../primitives/button";
import { EntityChecklist } from "./entity-checklist";
import { EntityLabel } from "./entity-label";
import { entityDetail, type EntityOption } from "./entity-options";

export function EntityChoice(props: {
	label: string;
	placeholder: string;
	items: readonly EntityOption[];
	value: string;
	onChange: (id: string) => void;
	disabled?: boolean;
	panel?: boolean;
}) {
	const wide = createMediaQuery("(min-width: 48rem)");
	const pinned = () => props.panel && wide();
	const [open, setOpen] = createSignal(false);
	const [query, setQuery] = createSignal("");
	let trigger: HTMLButtonElement | undefined;
	let search: HTMLInputElement | undefined;
	const selected = createMemo(() =>
		props.value
			? props.items.find((item) => item.id === props.value)
			: undefined,
	);
	function close() {
		setOpen(false);
		setQuery("");
		trigger?.focus({ preventScroll: true });
	}
	function choose(id: string) {
		props.onChange(id);
		if (!pinned()) close();
		else if (!id) search?.focus({ preventScroll: true });
	}
	const current = () => (
		<span class="min-w-0">
			<Show when={selected()} fallback={props.value || t("generation.none")}>
				{(item) => (
					<EntityLabel name={item().name} detail={entityDetail(item())} />
				)}
			</Show>
		</span>
	);
	return (
		<div
			class={
				pinned()
					? "flex min-h-0 min-w-0 flex-1 flex-col gap-2"
					: "grid min-w-0 gap-1.5"
			}
		>
			<div class="text-sm font-medium">{props.label}</div>
			<div class="flex min-w-0 items-center gap-1">
				<Show
					when={pinned()}
					fallback={
						<Button
							ref={(el: HTMLButtonElement) => {
								trigger = el;
							}}
							type="button"
							variant="outline"
							class="h-auto min-h-11 min-w-0 flex-1 justify-between whitespace-normal text-start sm:min-h-9"
							aria-expanded={open()}
							disabled={props.disabled}
							onClick={() => (open() ? close() : setOpen(true))}
						>
							<span class="sr-only">{props.label}</span>
							{current()}
							<ChevronDown
								class={open() ? "rotate-180" : ""}
								aria-hidden="true"
							/>
						</Button>
					}
				>
					<output
						class="flex min-h-11 min-w-0 flex-1 items-center rounded-md bg-muted px-3 py-1 text-sm"
						aria-label={t("relationsEditor.selectedItems")}
					>
						{current()}
					</output>
				</Show>
				<Show when={props.value}>
					<Button
						type="button"
						variant="ghost"
						size="icon"
						disabled={props.disabled}
						aria-label={t("actions.clearSelection")}
						onClick={() => choose("")}
					>
						<X aria-hidden="true" />
					</Button>
				</Show>
			</div>
			<Show when={pinned() || open()}>
				<div
					class={
						pinned()
							? "flex min-h-0 flex-1 flex-col gap-2"
							: "flex h-72 min-w-0 flex-col gap-1.5 py-1"
					}
				>
					<EntityChecklist
						single
						onDismiss={pinned() ? undefined : close}
						label={props.label}
						placeholder={props.placeholder}
						query={query()}
						onQuery={setQuery}
						items={props.items}
						checked={(item) => item.id === props.value}
						toggle={(item) => choose(item.id)}
						disabled={props.disabled}
						searchRef={(input) => {
							search = input;
							if (pinned()) return;
							requestAnimationFrame(() => {
								if (
									input.isConnected &&
									!window.matchMedia("(pointer: coarse)").matches
								)
									input.focus();
							});
						}}
						empty={t(
							query().trim() ? "relationsEditor.noMatches" : "relations.empty",
						)}
					/>
				</div>
			</Show>
		</div>
	);
}
