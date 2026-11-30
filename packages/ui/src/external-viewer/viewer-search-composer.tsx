import type { ViewerTag } from "@solid-imager/core/external-viewer";
import { t } from "@solid-imager/i18n";
import { useQuery, useQueryClient } from "@tanstack/solid-query";
import {
	createEffect,
	createMemo,
	createSignal,
	createUniqueId,
} from "solid-js";
import type { JSX } from "@solidjs/web";
import { Button } from "../button";
import { Popover, PopoverContent, PopoverTrigger } from "../popover";
import { createAppShortcut } from "../shortcuts/create-app-shortcut";
import { createDebouncedSignal } from "../utils/debounce";
import { CircleHelp } from "../workspace/icons";
import { SearchComposerField } from "../workspace/search-composer-field";
import { SearchTokenChip } from "../workspace/search-token-chip";
import { SearchTokenList } from "../workspace/search-token-list";
import {
	danbooruTagCategoryLabels,
	getDanbooruCompletion,
	selectDanbooruTag,
} from "../danbooru/completion";

export function ViewerSearchComposer(props: {
	actions?: JSX.Element;
	provider: "Danbooru" | "pixiv";
	tags: readonly string[];
	draft: string;
	onDraftChange: (value: string) => void;
	onSubmit: () => void;
	onSelectTag: (tag: string) => void;
	onRemoveTag: (index: number) => void;
	suggestTags: (query: string) => Promise<ViewerTag[]>;
}) {
	let input: HTMLInputElement | undefined;
	createAppShortcut("focusSearch", () => input?.focus());
	const [caret, setCaret] = createSignal<number>();
	const currentCaret = () =>
		Math.min(caret() ?? props.draft.length, props.draft.length);
	const [debouncedQuery, setDebouncedQuery] = createDebouncedSignal("", 150);
	const token = createMemo(() =>
		getDanbooruCompletion(props.draft, currentCaret()),
	);
	const word = createMemo(() => token().query.toLowerCase());
	createEffect(word, setDebouncedQuery);
	const queryClient = useQueryClient();
	const suggestionKey = () =>
		["external-viewer", props.provider, "tags", word()] as const;
	const suggestions = useQuery(() => {
		const query = word();
		return {
			queryKey: suggestionKey(),
			queryFn: () => props.suggestTags(query),
			enabled: query.length > 0 && query === debouncedQuery(),
			staleTime: 300_000,
			retry: false,
		};
	});
	const latest = createMemo(
		(previous?: {
			provider: typeof props.provider;
			query: string;
			tags: ViewerTag[];
		}) => {
			// Read the cache so a pending suggestion request cannot suspend the input.
			void suggestions.dataUpdatedAt;
			const key = suggestionKey();
			const tags = queryClient.getQueryData<ViewerTag[]>(key);
			if (tags) return { provider: key[1], query: key[3], tags };
			return previous?.provider === key[1] ? previous : undefined;
		},
	);
	const options = createMemo(() => {
		const query = word();
		const result = latest();
		if (!query || !result || !query.startsWith(result.query)) return [];
		const selected = new Set(props.tags);
		const matchingTags = result.tags.filter(
			(tag) =>
				(query === result.query || tag.name.startsWith(query)) &&
				!selected.has(token().prefix + tag.name),
		);
		return matchingTags.map((tag) => ({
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
	const searchHelp = () => t("searchComposer.searchHelp");
	const helpDescriptionId = createUniqueId();
	return (
		<div class="flex min-w-0 flex-wrap items-start gap-2">
			<SearchComposerField
				id="external-search-composer"
				label={props.provider + t("searchComposer.search")}
				draft={props.draft}
				inputRef={(element) => {
					input = element;
				}}
				onDraftChange={props.onDraftChange}
				onCaretChange={setCaret}
				onSelect={(option) => {
					const { tag, ...selection } = selectDanbooruTag(
						props.draft,
						currentCaret(),
						option.value,
					);
					props.onSelectTag(tag);
					return selection;
				}}
				onEmptyBackspace={() => {
					if (props.tags.length) props.onRemoveTag(props.tags.length - 1);
				}}
				onSubmit={props.onSubmit}
				options={options()}
				placeholder={t("searchComposer.enterTags")}
				submitLabel={t("actions.search")}
				virtualized
				status={
					suggestions.isError
						? t("searchComposer.couldNotLoadTagSuggestionsYouCanStillEnter")
						: undefined
				}
			>
				<SearchTokenList
					tokens={props.tags}
					renderToken={(tag, index) => (
						<SearchTokenChip
							destructive={tag.startsWith("-")}
							label={tag}
							onRemove={() => props.onRemoveTag(index())}
							removeLabel={t("searchComposer.removeTag", { tag })}
						/>
					)}
				/>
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
