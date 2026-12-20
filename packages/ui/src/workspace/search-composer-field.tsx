import Search from "@lucide/solid/icons/search";
import { t } from "@solid-imager/i18n";
import { createSignal, Show } from "solid-js";
import type { JSX } from "@solidjs/web";
import { Button } from "../primitives/button";
import {
	Combobox,
	ComboboxContent,
	ComboboxControl,
	ComboboxInput,
	ComboboxItem,
	ComboboxItemLabel,
	VirtualComboboxContent,
} from "../primitives/combobox";
import { Label } from "../primitives/label";
import { ShortcutHint } from "../shortcuts/shortcut-kbd";

type ComposerOption = {
	value: string;
	label: string;
	description?: string;
	badge?: string;
	count?: number;
};

type ComposerInputProps = {
	draft: string;
	id: string;
	placeholder: string;
	describedBy?: string;
	inputRef?: (element: HTMLInputElement) => void;
	onDraftChange: (value: string) => void;
	onCaretChange?: (position: number) => void;
	onFocus: () => void;
	onKeyDown: JSX.EventHandler<HTMLInputElement, KeyboardEvent>;
};

function ComposerInput(props: ComposerInputProps) {
	const updateCaret = (event: Event & { currentTarget: HTMLInputElement }) => {
		const element = event.currentTarget;
		props.onCaretChange?.(element.selectionStart ?? element.value.length);
	};

	return (
		<ComboboxInput
			aria-describedby={props.describedBy}
			class="h-7 min-h-7 min-w-0 flex-1 basis-32 border-0 bg-transparent px-1 py-0 text-sm shadow-none focus-visible:ring-0 focus-visible:ring-offset-0"
			enterkeyhint="search"
			id={props.id}
			onKeyDown={(event) => {
				// Keep IME confirmation separate from submitting the search.
				if (
					event.isComposing ||
					// oxlint-disable-next-line typescript/no-deprecated -- Safari can report IME confirmation only through keyCode 229.
					(event.key === "Enter" && event.keyCode === 229)
				) {
					event.stopPropagation();
					return;
				}
				props.onKeyDown(event);
			}}
			onFocus={props.onFocus}
			onInput={(event: InputEvent & { currentTarget: HTMLInputElement }) => {
				updateCaret(event);
				props.onDraftChange(event.currentTarget.value);
			}}
			onClick={updateCaret}
			onKeyUp={updateCaret}
			placeholder={props.placeholder}
			ref={props.inputRef}
		/>
	);
}

/** Editable query field shared by the library and external tag search. */
export function SearchComposerField<T extends ComposerOption>(props: {
	id: string;
	label: string;
	draft: string;
	placeholder: string;
	options: T[];
	optionValue?: (item: T) => string;
	onSelect: (item: T) => { draft: string; caret?: number };
	onDraftChange: (value: string) => void;
	onSubmit: () => void;
	onCaretChange?: (position: number) => void;
	onEmptyBackspace?: () => void;
	inputRef?: (element: HTMLInputElement) => void;
	children?: JSX.Element;
	hint?: string;
	status?: string;
	submitLabel?: string;
	virtualized?: boolean;
}) {
	let input: HTMLInputElement | undefined;
	const [open, setOpen] = createSignal(false);
	const menuVisible = () => open() && props.options.length > 0;
	const submit = () => {
		setOpen(false);
		props.onSubmit();
	};
	const handleKeyDown: JSX.EventHandler<HTMLInputElement, KeyboardEvent> = (
		event,
	) => {
		if (event.isComposing) return;
		if (event.key === "Backspace" && !props.draft && props.onEmptyBackspace) {
			event.preventDefault();
			props.onEmptyBackspace();
		} else if (
			event.key === "Enter" &&
			!event.currentTarget.getAttribute("aria-activedescendant")
		) {
			event.preventDefault();
			submit();
		} else if (event.key === "Escape" && !menuVisible()) {
			props.onDraftChange("");
		}
	};
	const handleSelect = (option: T | null) => {
		if (!option) return;
		const { draft, caret } = props.onSelect(option);
		setOpen(false);
		props.onDraftChange(draft);
		if (caret !== undefined) {
			props.onCaretChange?.(caret);
			// The combobox focuses the input and moves its caret after selection.
			queueMicrotask(() => {
				if (input?.value === draft) input.setSelectionRange(caret, caret);
			});
		}
	};
	return (
		<form
			autocomplete="off"
			class="min-w-popover-input flex-1"
			onSubmit={(event) => {
				event.preventDefault();
				submit();
			}}
		>
			<div class="flex min-w-0 items-start gap-2">
				<div class="relative min-w-0 flex-1">
					<Label class="sr-only" for={props.id}>
						{props.label}
					</Label>
					<Combobox<T>
						actionSelection
						noResetInputOnBlur
						defaultFilter={() => true}
						disallowEmptySelection={false}
						itemComponent={(item) => (
							<ComboboxItem item={item.item} class="gap-2">
								<div class="flex min-w-0 flex-1 items-center gap-2">
									<ComboboxItemLabel class="min-w-0 truncate">
										{item.item.rawValue.label}
									</ComboboxItemLabel>
									<Show when={item.item.rawValue.description}>
										{(description) => (
											<span class="min-w-0 truncate text-muted-foreground text-xs">
												{description()}
											</span>
										)}
									</Show>
								</div>
								<div class="flex shrink-0 items-center gap-1.5">
									<Show when={item.item.rawValue.badge}>
										{(badge) => (
											<span class="rounded bg-muted px-1.5 py-0.5 font-medium text-label-xs text-muted-foreground">
												{badge()}
											</span>
										)}
									</Show>
									<Show when={item.item.rawValue.count !== undefined}>
										<span class="text-muted-foreground text-xs tabular-nums">
											{t("searchComposer.tagPostCount", {
												count: String(
													item.item.rawValue.count?.toLocaleString(),
												),
											})}
										</span>
									</Show>
								</div>
							</ComboboxItem>
						)}
						onChange={handleSelect}
						onOpenChange={(next, details) => {
							setOpen(next);
							if (next && !props.options.length) details.cancel();
						}}
						open={menuVisible()}
						query={props.draft}
						optionLabel="label"
						optionTextValue="label"
						optionValue={(item) => props.optionValue?.(item) ?? item.value}
						options={props.options}
						triggerMode="input"
						value={null}
					>
						<ComboboxControl class="flex h-auto min-h-11 items-center gap-2 rounded-md border border-input bg-card px-3 py-1 focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-1 sm:min-h-9">
							<Search
								aria-hidden="true"
								class="shrink-0 text-muted-foreground"
								size={16}
							/>
							<div class="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
								{props.children}
								<ComposerInput
									draft={props.draft}
									id={props.id}
									describedBy={props.hint ? props.id + "-hint" : undefined}
									inputRef={(el) => {
										input = el;
										props.inputRef?.(el);
									}}
									onCaretChange={props.onCaretChange}
									onDraftChange={(value) => {
										props.onDraftChange(value);
										setOpen(true);
									}}
									onFocus={() => setOpen(true)}
									onKeyDown={handleKeyDown}
									placeholder={props.placeholder}
								/>
							</div>
							<ShortcutHint
								class="pointer-events-none hidden shrink-0 select-none border-border px-1.5 py-0.5 text-label-xs leading-none text-muted-foreground shadow-none sm:inline-flex"
								shortcutId="focusSearch"
							/>
						</ComboboxControl>
						<Show
							when={props.virtualized}
							fallback={
								<ComboboxContent
									align="start"
									class="workspace-theme w-(--anchor-width) min-w-popover-input max-w-md! border border-border bg-popover text-popover-foreground shadow-md animate-none!"
									collisionPadding={16}
								/>
							}
						>
							<VirtualComboboxContent
								align="start"
								class="workspace-theme w-(--anchor-width) min-w-popover-input max-w-md! border border-border bg-popover p-1 text-popover-foreground shadow-md animate-none!"
								collisionPadding={16}
							/>
						</Show>
					</Combobox>
				</div>
				<Show when={props.submitLabel}>
					{(label) => (
						<Button
							class="min-h-11 shrink-0 sm:min-h-9"
							size="sm"
							type="submit"
						>
							{label()}
						</Button>
					)}
				</Show>
			</div>
			<Show when={props.hint}>
				{(hint) => (
					<p class="mt-1 text-muted-foreground text-xs" id={props.id + "-hint"}>
						{hint()}
					</p>
				)}
			</Show>
			<Show when={props.status}>
				{(status) => (
					<output class="text-muted-foreground text-xs">{status()}</output>
				)}
			</Show>
		</form>
	);
}
