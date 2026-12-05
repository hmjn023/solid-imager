import { t } from "@solid-imager/i18n";
import type { SearchPageFilterData } from "../hooks/use-search-page";
import { createMemo, createSignal } from "solid-js";
import { SearchComposerField } from "./search-composer-field";
import { SearchTokenChip } from "./search-token-chip";
import {
	SearchTokenList,
	VISIBLE_SEARCH_TOKEN_COUNT,
} from "./search-token-list";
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
	const hiddenTokens = () => props.tokens.slice(VISIBLE_SEARCH_TOKEN_COUNT);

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
			<SearchTokenList
				tokens={props.tokens}
				renderToken={(token) => (
					<ActiveSearchTokenChip onRemove={props.onRemoveToken} token={token} />
				)}
			/>
			<output class="sr-only" aria-live="polite">
				{removedAnnouncement()}
			</output>
		</SearchComposerField>
	);
}

import { createEffect } from "solid-js";
