import type { ViewerTag } from "@solid-imager/core/external-viewer";
import { t } from "@solid-imager/i18n";
import { useQuery } from "@tanstack/solid-query";
import {
	createEffect,
	createMemo,
	createSignal,
	createUniqueId,
	For,
	Show,
} from "solid-js";
import type { JSX } from "@solidjs/web";
import { Button } from "../button";
import { Popover, PopoverContent, PopoverTrigger } from "../popover";
import { readQueryData } from "../query-state";
import { createAppShortcut } from "../shortcuts/create-app-shortcut";
import { createDebouncedSignal } from "../utils/debounce";
import { CircleHelp } from "../workspace/icons";
import { SearchComposerField } from "../workspace/search-composer-field";
import { SearchTokenChip } from "../workspace/search-token-chip";
import {
	completeDanbooruTag,
	danbooruTagCategoryLabels,
	getDanbooruCompletion,
} from "./completion";

export function DanbooruSearchComposer(props: {
	actions?: JSX.Element;
	provider?: "Danbooru" | "pixiv";
	draft: string;
	onDraftChange: (value: string) => void;
	onSubmit: (draft: string) => void;
	suggestTags: (query: string) => Promise<ViewerTag[]>;
}) {
	let input: HTMLInputElement | undefined;
	createAppShortcut("focusSearch", () => input?.focus());
	const [caret, setCaret] = createSignal<number>();
	const currentCaret = () => caret() ?? props.draft.length;
	const parts = createMemo(() => {
		if (props.provider !== "pixiv")
			return { prefix: "", active: props.draft, tags: [] as string[] };
		const split = props.draft.match(/^(.*\s)(\S*)$/s);
		return {
			prefix: split?.[1] ?? "",
			active: split?.[2] ?? props.draft,
			tags: (split?.[1] ?? "").trim().split(/\s+/).filter(Boolean),
		};
	});
	const remove = (index: number) => {
		const tags = parts().tags.filter((_, i) => i !== index);
		const next = [...tags, parts().active].filter(Boolean).join(" ");
		setCaret(next.length + 1);
		props.onSubmit(next);
	};
	const submit = () => props.onSubmit(props.draft);
	const [query, setQuery] = createDebouncedSignal("", 250);
	const token = createMemo(() =>
		getDanbooruCompletion(props.draft, currentCaret()),
	);
	createEffect(
		() => token().query,
		(query) => {
			setQuery(query);
		},
	);
	const suggestions = useQuery(() => {
		const word = query();
		return {
			queryKey: ["external-viewer", props.provider ?? "Danbooru", "tags", word],
			queryFn: () => props.suggestTags(word),
			enabled: word.length > 0,
			staleTime: 300_000,
			retry: false,
		};
	});
	const options = createMemo(() => {
		// Reading pending query data suspends the route and detaches the focused input.
		if (!suggestions.isSuccess || query() !== token().query) return [];
		return (readQueryData(suggestions) ?? []).map((tag) => ({
			label: tag.name,
			value: tag.name,
			description: [
				danbooruTagCategoryLabels[tag.category ?? -1] ??
					t("pixivArtworkDetail.tags"),
				tag.postCount?.toLocaleString(),
			]
				.filter(Boolean)
				.join(" · "),
		}));
	});
	const visibleTags = createMemo(() => parts().tags.slice(0, 4));
	const hiddenTags = createMemo(() => parts().tags.slice(4));
	const searchHelp = () => t("searchComposer.searchHelp");
	const helpDescriptionId = createUniqueId();
	return (
		<div class="flex min-w-0 flex-wrap items-start gap-2">
			<SearchComposerField
				id="external-search-composer"
				label={
					(props.provider ?? t("sidebar.danbooru")) + t("searchComposer.search")
				}
				draft={parts().active}
				inputRef={(element) => {
					input = element;
				}}
				onDraftChange={(value) => props.onDraftChange(parts().prefix + value)}
				onCaretChange={(value) => setCaret(parts().prefix.length + value)}
				onSelect={(option) => {
					const full = completeDanbooruTag(
						props.draft,
						currentCaret(),
						option.value,
					);
					if (props.provider === "pixiv") {
						props.onDraftChange(full);
						setCaret(full.length);
						return { draft: "", caret: 0 };
					}
					return {
						draft: full,
						caret:
							token().start + token().prefix.length + option.value.length + 1,
					};
				}}
				onEmptyBackspace={() => {
					if (parts().tags.length) remove(parts().tags.length - 1);
				}}
				onSubmit={submit}
				options={options()}
				placeholder={t("searchComposer.enterTags")}
				submitLabel={t("actions.search")}
				status={
					suggestions.isError && query() === token().query
						? t("searchComposer.couldNotLoadTagSuggestionsYouCanStillEnter")
						: undefined
				}
			>
				<For each={visibleTags()}>
					{(tag, index) => (
						<SearchTokenChip
							label={tag}
							onRemove={() => remove(index())}
							removeLabel={t("pixivScreen.removeTag", { tag })}
						/>
					)}
				</For>
				<Show when={hiddenTags().length > 0}>
					<Popover placement="bottom-start">
						<PopoverTrigger
							aria-label={t("searchComposer.inspectMoreFilters")}
							as={Button}
							class="min-h-11 px-2 font-medium text-label-sm text-muted-foreground sm:h-6 sm:min-h-6"
							size="sm"
							type="button"
							variant="secondary"
						>
							{t("searchComposer.valueMore", {
								value0: String(hiddenTags().length),
							})}
						</PopoverTrigger>
						<PopoverContent class="w-72 p-3">
							<div class="space-y-2">
								<p class="font-medium text-xs text-foreground">
									{t("searchComposer.moreActiveFilters")}
								</p>
								<div class="flex flex-wrap gap-1.5">
									<For each={hiddenTags()}>
										{(tag, index) => (
											<SearchTokenChip
												label={tag}
												onRemove={() => remove(index() + 4)}
												removeLabel={t("pixivScreen.removeTag", { tag })}
											/>
										)}
									</For>
								</div>
							</div>
						</PopoverContent>
					</Popover>
				</Show>
			</SearchComposerField>
			<div class="flex min-w-0 shrink-0 flex-wrap items-center gap-2">
				{props.actions}
				<Popover placement="bottom-end">
					<PopoverTrigger
						aria-label={searchHelp()}
						as={Button}
						class="size-11 shrink-0 bg-card sm:size-9"
						size="icon"
						title={searchHelp()}
						type="button"
						variant="outline"
					>
						<CircleHelp aria-hidden="true" />
					</PopoverTrigger>
					<PopoverContent
						aria-describedby={helpDescriptionId}
						aria-label={searchHelp()}
						class="workspace-theme"
					>
						<h2 class="font-semibold text-sm">{searchHelp()}</h2>
						<p
							class="mt-1 text-muted-foreground text-sm"
							id={helpDescriptionId}
						>
							{t(
								props.provider === "pixiv"
									? "searchComposer.pixivHint"
									: "searchComposer.danbooruHint",
							)}
						</p>
					</PopoverContent>
				</Popover>
			</div>
		</div>
	);
}
