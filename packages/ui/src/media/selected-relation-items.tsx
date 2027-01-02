import ChevronUp from "@lucide/solid/icons/chevron-up";
import type { JSX } from "@solidjs/web";
import { t } from "@solid-imager/i18n";
import X from "@lucide/solid/icons/x";
import { createMemo, createSignal, For, Show } from "solid-js";
import { Button } from "../primitives/button";
import { cn } from "../utils/cn";
import type { EntityOption } from "../entities/entity-options";

export function EntityAssignment(props: {
	children: JSX.Element;
	selection: JSX.Element;
}) {
	return (
		<div class="flex min-h-0 min-w-0 flex-1 flex-col @min-[46rem]/editor:flex-row">
			<section class="flex min-h-48 min-w-0 flex-1 flex-col gap-2 px-3 py-3 sm:px-5">
				{props.children}
			</section>
			{props.selection}
		</div>
	);
}

export function SelectedRelationChip(props: {
	removeLabel?: string;
	row?: boolean;
	name: string;
	detail?: string;
	staged?: boolean;
	disabled?: boolean;
	onRemove: () => void;
}) {
	return (
		<li
			class={cn(
				"min-w-0 max-w-full",
				props.row && "shrink-0 @min-[46rem]/editor:w-full",
			)}
		>
			<Button
				type="button"
				size="sm"
				variant="outline"
				class={cn(
					"h-auto min-h-11 max-w-full gap-2 whitespace-normal px-2.5 py-1.5 text-start pointer-fine:min-h-8",
					props.row &&
						"@min-[46rem]/editor:w-full @min-[46rem]/editor:justify-between @min-[46rem]/editor:rounded-none @min-[46rem]/editor:border-0 @min-[46rem]/editor:border-b @min-[46rem]/editor:border-border @min-[46rem]/editor:bg-transparent @min-[46rem]/editor:text-foreground @min-[46rem]/editor:text-sm @min-[46rem]/editor:hover:bg-accent",
					!props.staged &&
						"border-primary/20 bg-accent text-accent-foreground hover:bg-muted",
				)}
				aria-label={
					props.removeLabel ??
					t("relationsEditor.removeSelection", { name: props.name })
				}
				aria-description={props.detail || undefined}
				disabled={props.disabled}
				onClick={props.onRemove}
			>
				<span class="min-w-0 wrap-anywhere">
					{props.staged
						? t("relationsEditor.valueNew", { value0: props.name })
						: props.name}
					<Show when={props.detail}>
						<span class="block text-xs text-muted-foreground">
							{props.detail}
						</span>
					</Show>
				</span>
				<X aria-hidden="true" size={14} />
			</Button>
		</li>
	);
}

export function SelectedRelationItems(props: {
	compact?: boolean;
	items: (EntityOption & { category?: string })[];
	staged?: { names: string[]; onRemove: (name: string) => void };
	disabled?: boolean;
	onRemove: (id: string) => void;
}) {
	let heading: HTMLHeadingElement | undefined;
	const count = () => props.items.length + (props.staged?.names.length ?? 0);
	const [expanded, setExpanded] = createSignal(false);
	const duplicateNames = createMemo(() => {
		const seen = new Set<string>();
		const duplicates = new Set<string>();
		for (const { name } of props.items) {
			if (seen.has(name)) duplicates.add(name);
			seen.add(name);
		}
		return duplicates;
	});

	return (
		<section
			class={cn(
				"min-w-0",
				!props.compact &&
					"flex shrink-0 items-center gap-2 border-t bg-muted/30 px-3 py-1.5 @min-[46rem]/editor:w-64 @min-[46rem]/editor:flex-col @min-[46rem]/editor:items-stretch @min-[46rem]/editor:gap-0 @min-[46rem]/editor:border-t-0 @min-[46rem]/editor:border-l @min-[46rem]/editor:px-4 @min-[46rem]/editor:py-3",
				!props.compact &&
					expanded() &&
					count() > 0 &&
					"@max-[46rem]/editor:max-h-1/2 @max-[46rem]/editor:flex-col @max-[46rem]/editor:items-stretch",
			)}
		>
			<div
				class={cn(
					"flex shrink-0 items-center justify-between",
					!props.compact &&
						"@min-[46rem]/editor:min-h-9 @min-[46rem]/editor:border-b @min-[46rem]/editor:pb-2",
				)}
			>
				<h3
					class={
						props.compact || !count()
							? "sr-only"
							: "flex shrink-0 items-center gap-1.5 text-xs font-semibold @min-[46rem]/editor:text-sm"
					}
					ref={(element) => {
						heading = element;
					}}
					tabindex={-1}
				>
					{t("relationsEditor.selectedItems")}
					<Show when={!props.compact}>
						<span
							aria-hidden="true"
							class="rounded-full bg-accent px-2 py-0.5 text-xs tabular-nums text-accent-foreground"
						>
							{count()}
						</span>
					</Show>
				</h3>
				<Show when={!props.compact && count() > 0}>
					<Button
						type="button"
						size="icon"
						variant="ghost"
						class="hidden size-11 @max-[46rem]/editor:inline-flex"
						aria-expanded={expanded()}
						aria-label={t(
							expanded()
								? "relationsEditor.collapseSelected"
								: "relationsEditor.expandSelected",
						)}
						onClick={() => setExpanded((value) => !value)}
					>
						<ChevronUp
							aria-hidden="true"
							class={expanded() ? "rotate-180" : ""}
						/>
					</Button>
				</Show>
			</div>
			<Show
				when={count()}
				fallback={
					<p class="py-2 text-xs text-muted-foreground">
						{t("relationsEditor.noneSelected")}
					</p>
				}
			>
				<ul
					class={cn(
						"flex min-w-0 gap-1.5",
						props.compact
							? "mt-2 flex-wrap"
							: "min-h-0 flex-1 overflow-x-auto overscroll-contain p-1 @min-[46rem]/editor:flex-col @min-[46rem]/editor:gap-0 @min-[46rem]/editor:overflow-y-auto @min-[46rem]/editor:px-0",
						!props.compact &&
							expanded() &&
							"@max-[46rem]/editor:flex-wrap @max-[46rem]/editor:overflow-y-auto",
					)}
				>
					<For each={props.items}>
						{(item) => (
							<SelectedRelationChip
								row={!props.compact}
								name={item.name}
								detail={[
									item.category,
									(props.compact || duplicateNames().has(item.name)) &&
										item.ips?.map((ip) => ip.name).join(" / "),
									item.accountId,
								]
									.filter(Boolean)
									.join(" · ")}
								disabled={props.disabled}
								onRemove={() => {
									heading?.focus({ preventScroll: true });
									props.onRemove(item.id);
								}}
							/>
						)}
					</For>
					<For each={props.staged?.names}>
						{(name) => (
							<SelectedRelationChip
								row={!props.compact}
								staged
								name={name}
								disabled={props.disabled}
								onRemove={() => {
									heading?.focus({ preventScroll: true });
									props.staged?.onRemove(name);
								}}
							/>
						)}
					</For>
				</ul>
			</Show>
		</section>
	);
}
