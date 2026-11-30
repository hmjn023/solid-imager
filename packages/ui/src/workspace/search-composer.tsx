import { t } from "@solid-imager/i18n";
import type { SearchPageFilterData } from "../hooks/use-search-page";
import { createMemo, createSignal, For, Show } from "solid-js";
import { Button } from "../button";
import { Popover, PopoverContent, PopoverTrigger } from "../popover";
import { SearchComposerField } from "./search-composer-field";
import { SearchTokenChip } from "./search-token-chip";
import { createDebouncedSignal } from "../utils/debounce";

export type {
	SearchArrayKey,
	SearchSuggestion,
	SearchToken,
} from "./search-composer-utils";
export {
	getSearchComposerTokens,
	parseSimilarityAnchor,
	parseSimilarityTopK,
} from "./search-composer-utils";

import {
	getSearchComposerSuggestions,
	removeActiveSearchToken,
	type SearchSuggestion,
	type SearchToken,
} from "./search-composer-utils";

export type SearchComposerProps = {
	draft: string;
	filterData: SearchPageFilterData;
	onDraftChange: (value: string) => void;
	onRemoveToken: (token: SearchToken) => void;
	onSelectSuggestion: (suggestion: SearchSuggestion) => void;
	onSubmit: () => void;
	inputRef?: (element: HTMLInputElement) => void;
	tokens: SearchToken[];
};

function ActiveSearchTokenChip(props: {
	token: SearchToken;
	onRemove: (token: SearchToken) => void;
}) {
	return (
		<SearchTokenChip
			destructive={props.token.destructive}
			label={`${props.token.prefix}:${props.token.value}`}
			onRemove={() => props.onRemove(props.token)}
			removable={props.token.removable}
			removeLabel={t("searchComposer.removeValueValue", {
				value0: String(props.token.prefix),
				value1: String(props.token.value),
			})}
		/>
	);
}

export function SearchComposer(props: SearchComposerProps) {
	const [suggestionDraft, setSuggestionDraft] = createDebouncedSignal("", 150);
	const [removedAnnouncement, setRemovedAnnouncement] = createSignal("");
	createEffect(
		() => props.draft,
		(draft) => {
			setSuggestionDraft(draft);
		},
	);
	const suggestions = createMemo(() => {
		if (!props.draft.trim() || suggestionDraft() !== props.draft) return [];
		return getSearchComposerSuggestions(
			suggestionDraft(),
			props.filterData,
			props.tokens,
		);
	});
	const visibleTokens = createMemo(() => props.tokens.slice(0, 4));
	const hiddenTokens = createMemo(() => props.tokens.slice(4));

	return (
		<SearchComposerField
			draft={props.draft}
			id="search-composer"
			label={t("searchComposer.searchMedia")}
			inputRef={props.inputRef}
			onDraftChange={props.onDraftChange}
			onEmptyBackspace={() => {
				const last = props.tokens.findLast(
					(token) => token.removable !== false,
				);
				if (!last) return;
				const wasHidden = hiddenTokens().includes(last);
				props.onRemoveToken(last);
				if (wasHidden) {
					setRemovedAnnouncement(
						t("searchComposer.removedFilterValueValue", {
							value0: String(last.prefix),
							value1: String(last.value),
						}),
					);
				}
			}}
			onSelect={(suggestion) => {
				props.onSelectSuggestion(suggestion);
				return { draft: removeActiveSearchToken(props.draft) };
			}}
			onSubmit={props.onSubmit}
			options={suggestions()}
			optionValue={(option) => `${option.key}:${option.value}`}
			placeholder={t("searchComposer.searchOrTextTagAuthorSimilarLimit100")}
			virtualized
		>
			<For each={visibleTokens()}>
				{(token) => (
					<ActiveSearchTokenChip onRemove={props.onRemoveToken} token={token} />
				)}
			</For>
			<Show when={hiddenTokens().length > 0}>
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
							value0: String(hiddenTokens().length),
						})}
					</PopoverTrigger>
					<PopoverContent class="w-72 p-3">
						<div class="space-y-2">
							<p class="font-medium text-xs text-foreground">
								{t("searchComposer.moreActiveFilters")}
							</p>
							<div class="flex flex-wrap gap-1.5">
								<For each={hiddenTokens()}>
									{(token) => (
										<ActiveSearchTokenChip
											onRemove={props.onRemoveToken}
											token={token}
										/>
									)}
								</For>
							</div>
						</div>
					</PopoverContent>
				</Popover>
			</Show>
			<output class="sr-only" aria-live="polite">
				{removedAnnouncement()}
			</output>
		</SearchComposerField>
	);
}

import { createEffect } from "solid-js";
