import Check from "@lucide/solid/icons/check";
import type { JSX } from "@solidjs/web";
import { EntityVirtualList } from "./entity-virtual-list";
import { t } from "@solid-imager/i18n";
import { createMemo, mapArray, Show } from "solid-js";
import {
	Checkbox,
	CheckboxControl,
	CheckboxLabel,
} from "../primitives/checkbox";
import { Button } from "../primitives/button";
import { Input } from "../primitives/input";
import { Plus, Search } from "../workspace/icons";
import {
	entityDetail,
	entitySearchFields,
	entityMatcher,
	sameEntityName,
	type EntityOption,
} from "./entity-options";

function CandidateLabel(props: { item: EntityOption; inline?: boolean }) {
	return (
		<span
			class={
				props.inline
					? "flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-2"
					: "block min-w-0 flex-1"
			}
		>
			<span class="block font-medium leading-5 wrap-anywhere">
				{props.item.name}
			</span>
			<Show when={entityDetail(props.item)}>
				{(detail) => (
					<span class="block text-xs leading-4 text-muted-foreground wrap-anywhere">
						{detail()}
					</span>
				)}
			</Show>
		</span>
	);
}

export function EntityChecklist<T extends EntityOption>(props: {
	label: string;
	placeholder: string;
	query: string;
	onQuery: (value: string) => void;
	searchRef?: (input: HTMLInputElement) => void;
	items: readonly T[];
	include?: (item: T) => boolean;
	checked: (item: T) => boolean;
	toggle: (item: T, checked: boolean) => void;
	extra?: (item: T) => string | undefined;
	disabled?: boolean;
	createLabel?: string;
	onCreate?: () => void;
	empty: string;
	retry?: () => void;
	toolbar?: JSX.Element;
	single?: boolean;
	onDismiss?: () => void;
}) {
	let input: HTMLInputElement | undefined;
	let list: HTMLDivElement | undefined;
	// Each row owns its store reads. Filtering depends on these small records,
	// not every field of every related IP, and typing reuses normalized strings.
	const entries = mapArray(
		() => props.items,
		(item) => {
			const fields = createMemo(() => entitySearchFields(item));
			return createMemo(() =>
				props.include?.(item) === false
					? undefined
					: { item, fields: fields() },
			);
		},
	);
	const matches = createMemo(() => {
		const score = entityMatcher(props.query);
		const hits: { item: T; score: number }[] = [];
		for (const read of entries()) {
			const entry = read();
			if (!entry) continue;
			const rank = score(entry.fields);
			if (rank) hits.push({ item: entry.item, score: rank });
		}
		if (props.query.trim()) hits.sort((a, b) => b.score - a.score);
		return hits.map((hit) => hit.item);
	});
	function dismiss(event: KeyboardEvent) {
		if (event.key === "Escape" && !event.isComposing && props.onDismiss) {
			event.preventDefault();
			event.stopPropagation();
			props.onDismiss();
		}
	}
	function choose() {
		if (!props.query.trim() || props.disabled) return;
		const [first, second] = matches();
		if (!first) {
			if (props.createLabel) props.onCreate?.();
			return;
		}
		// Leave ambiguous matches (including identical names) for explicit selection.
		if (
			second &&
			(!sameEntityName(first.name, props.query) ||
				sameEntityName(second.name, props.query))
		)
			return;
		props.toggle(first, props.single || !props.checked(first));
	}
	return (
		<>
			<div class="flex shrink-0 flex-wrap items-center gap-2">
				<div class="relative min-w-32 flex-1">
					<Search
						aria-hidden="true"
						class="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
						size={16}
					/>
					<Input
						ref={(element) => {
							input = element;
							props.searchRef?.(element);
						}}
						type="search"
						class="min-h-11 bg-background pl-9 shadow-none sm:min-h-9"
						aria-label={props.label}
						placeholder={props.placeholder}
						value={props.query}
						disabled={props.disabled}
						onInput={(event) => {
							props.onQuery(event.currentTarget.value);

							list?.scrollTo(0, 0);
						}}
						onKeyDown={(event) => {
							if (event.isComposing) return;
							dismiss(event);
							if (event.key === "Enter") {
								event.preventDefault();
								choose();
							}
							if (event.key === "ArrowDown" && list) {
								if (!matches().length) return;
								event.preventDefault();
								list.scrollTo(0, 0);
								const focusFirst = () =>
									list
										?.querySelector<HTMLElement>(
											'[aria-posinset="1"] :is([role="checkbox"],input[type="checkbox"],button)',
										)
										?.focus();
								if (list.querySelector('[aria-posinset="1"]')) focusFirst();
								else requestAnimationFrame(focusFirst);
							}
						}}
					/>
				</div>
				<span
					aria-live="polite"
					class="shrink-0 text-xs tabular-nums text-muted-foreground"
				>
					{matches().length === props.items.length
						? t("relationsEditor.candidateCount", {
								count: String(props.items.length),
							})
						: t("relationsEditor.matchCount", {
								count: String(matches().length),
								total: String(props.items.length),
							})}
				</span>
				{props.toolbar}
			</div>
			<Show when={props.createLabel}>
				<Button
					type="button"
					size="sm"
					variant="outline"
					class="h-auto min-h-11 max-h-24 shrink-0 justify-start overflow-y-auto whitespace-normal text-start sm:min-h-9"
					disabled={props.disabled}
					onClick={() => {
						input?.focus({ preventScroll: true });
						props.onCreate?.();
					}}
				>
					<Plus size={16} />
					<span class="min-w-0 wrap-anywhere">{props.createLabel}</span>
				</Button>
			</Show>
			<Show
				when={props.retry}
				fallback={
					<Show
						when={matches().length}
						fallback={
							<p class="p-3 text-sm text-muted-foreground" aria-live="polite">
								{!props.createLabel && props.empty}
							</p>
						}
					>
						<EntityVirtualList
							items={matches()}
							label={props.label}
							resetKey={props.query}
							listRef={(el) => {
								list = el;
							}}
						>
							{(item) => (
								<Show
									when={props.single}
									fallback={
										<Checkbox
											class="flex h-full min-h-11 min-w-0 items-center gap-2.5 px-2.5 hover:bg-muted data-[checked]:bg-accent data-[checked]:text-accent-foreground sm:pointer-fine:min-h-9"
											checked={props.checked(item)}
											disabled={props.disabled}
											onChange={(checked) => props.toggle(item, checked)}
										>
											<CheckboxControl class="border-muted-foreground/60" />
											<CheckboxLabel class="flex min-w-0 flex-1 cursor-pointer items-center self-stretch py-1 text-sm">
												<CandidateLabel item={item} />
											</CheckboxLabel>
											<Show when={props.extra?.(item)}>
												{(text) => (
													<span class="shrink-0 text-xs">{text()}</span>
												)}
											</Show>
										</Checkbox>
									}
								>
									<Button
										type="button"
										variant="ghost"
										class="h-auto min-h-11 w-full justify-between whitespace-normal rounded-none px-2 py-1 text-start focus-visible:ring-inset aria-pressed:bg-accent sm:pointer-fine:min-h-9"
										aria-pressed={props.checked(item)}
										disabled={props.disabled}
										onKeyDown={dismiss}
										onClick={() => props.toggle(item, true)}
									>
										<CandidateLabel item={item} inline />
										<Show when={props.checked(item)}>
											<Check aria-hidden="true" class="text-primary" />
										</Show>
									</Button>
								</Show>
							)}
						</EntityVirtualList>
					</Show>
				}
			>
				<Button type="button" variant="outline" onClick={() => props.retry?.()}>
					{t("actions.retry")}
				</Button>
			</Show>
		</>
	);
}
