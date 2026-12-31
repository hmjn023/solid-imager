import { makeResizeObserver } from "@solid-primitives/resize-observer";
import {
	canonicalTagName,
	type TagDictionaryEntry,
} from "@solid-imager/core/tags";
import { t, type StaticMessageKey } from "@solid-imager/i18n";
import { isServer } from "@solidjs/web";
import {
	createEffect,
	createMemo,
	createSignal,
	Show,
	useContext,
} from "solid-js";
import type { SearchPageFilterData } from "../hooks/use-search-page";
import { MediaRuntimeContext } from "../media/media-runtime-context";
import { createDebouncedSignal } from "../utils/debounce";
import { SearchComposerField } from "./search-composer-field";
import { SearchTokenChip } from "./search-token-chip";
import {
	SearchTokenList,
	VISIBLE_SEARCH_TOKEN_COUNT,
} from "./search-token-list";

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
	getActiveTagSuggestionQuery,
	getSearchComposerSuggestions,
	removeActiveSearchToken,
	type SearchSuggestion,
	type SearchToken,
} from "./search-composer-utils";

const TAG_CATEGORY_LABELS = {
	0: "labels.general",
	1: "tagDictionary.artist",
	3: "tagDictionary.copyright",
	4: "labels.character",
	5: "tagDictionary.meta",
} satisfies Record<TagDictionaryEntry["category"], StaticMessageKey>;

const tagDictionaryCache = new Map<string, TagDictionaryEntry[]>();
const MAX_DICTIONARY_CACHE_ENTRIES = 64;

function useOptionalTagDictionarySearch() {
	try {
		return useContext(MediaRuntimeContext)?.client.tags.dictionarySearch;
	} catch {
		return undefined;
	}
}

export type SearchComposerProps = {
	draft: string;
	filterData: SearchPageFilterData;
	onDraftChange: (value: string) => void;
	onRemoveToken: (token: SearchToken) => void;
	onSelectSuggestion: (suggestion: SearchSuggestion) => void;
	onSubmit: () => void;
	inputRef?: (element: HTMLInputElement) => void;
	showTokens?: boolean;
	tokens: SearchToken[];
};

function ActiveSearchTokenChip(props: {
	token: SearchToken;
	onRemove: (token: SearchToken) => void;
}) {
	return (
		<SearchTokenChip
			destructive={props.token.destructive}
			filename={props.token.key === "searchQuery"}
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
	const dictionarySearch = useOptionalTagDictionarySearch();
	// Tokens and toolbar controls change the space left for the input independently of the viewport.
	const [placeholder, setPlaceholder] = createSignal<StaticMessageKey>(
		"searchComposer.shortPlaceholder",
	);
	const inputObserver =
		typeof ResizeObserver === "undefined"
			? undefined
			: makeResizeObserver(([entry]) => {
					if (!entry) return;
					const widthEm =
						entry.contentRect.width /
						Number.parseFloat(getComputedStyle(entry.target).fontSize);
					setPlaceholder(
						widthEm >= 26
							? "searchComposer.searchOrTextTagAuthorSimilarLimit100"
							: widthEm >= 14
								? "searchComposer.shortPlaceholder"
								: "searchComposer.searchMedia",
					);
				});
	const [suggestionDraft, setSuggestionDraft] = createDebouncedSignal("", 150);
	const [removedAnnouncement, setRemovedAnnouncement] = createSignal("");
	const [dictionaryRevision, setDictionaryRevision] = createSignal(0);
	const dictionaryQuery = createMemo(() => {
		if (isServer || !dictionarySearch) return undefined;
		const query = getActiveTagSuggestionQuery(suggestionDraft());
		return query && query.length <= 200 ? query : undefined;
	});
	const dictionaryEntries = createMemo(() => {
		dictionaryRevision();
		const query = dictionaryQuery();
		const entries = query
			? tagDictionaryCache.get(query.toLowerCase())
			: undefined;
		return new Map(
			entries?.map((entry) => [canonicalTagName(entry.name), entry]),
		);
	});
	createEffect(
		() => props.draft,
		(draft) => {
			setSuggestionDraft(draft);
		},
	);
	createEffect(
		() => getActiveTagSuggestionQuery(suggestionDraft()) !== undefined,
		(active) => {
			if (active) props.filterData.requestTags?.();
		},
	);
	createEffect(dictionaryQuery, (tagQuery) => {
		if (!tagQuery || !dictionarySearch) return;
		const cacheKey = tagQuery.toLowerCase();
		if (tagDictionaryCache.has(cacheKey)) return;
		const controller = new AbortController();
		void dictionarySearch(
			{ query: tagQuery, offset: 0 },
			{ signal: controller.signal },
		)
			.then((result) => {
				if (controller.signal.aborted) return;
				if (tagDictionaryCache.size >= MAX_DICTIONARY_CACHE_ENTRIES) {
					const oldestKey = tagDictionaryCache.keys().next().value;
					if (oldestKey !== undefined) tagDictionaryCache.delete(oldestKey);
				}
				tagDictionaryCache.set(cacheKey, result.items);
				setDictionaryRevision((revision) => revision + 1);
			})
			.catch(() => {
				// Dictionary enrichment is optional; base tag suggestions remain usable.
			});
		return () => controller.abort();
	});
	const suggestions = createMemo(() => {
		if (!props.draft.trim() || suggestionDraft() !== props.draft) return [];
		const baseSuggestions = getSearchComposerSuggestions(
			suggestionDraft(),
			props.filterData,
			props.tokens,
		);
		const dictionary = dictionaryEntries();
		if (dictionary.size === 0) return baseSuggestions;
		return baseSuggestions.map((suggestion) => {
			if (
				suggestion.key !== "selectedTags" &&
				suggestion.key !== "excludeTags"
			) {
				return suggestion;
			}
			const entry = dictionary.get(canonicalTagName(suggestion.value));
			if (!entry) return suggestion;
			return {
				...suggestion,
				description: entry.japanese ?? undefined,
				badge: t(TAG_CATEGORY_LABELS[entry.category]),
				count: entry.postCount,
			};
		});
	});
	const hiddenTokens = () => props.tokens.slice(VISIBLE_SEARCH_TOKEN_COUNT);

	return (
		<SearchComposerField
			draft={props.draft}
			id="search-composer"
			label={t("searchComposer.searchMedia")}
			inputRef={(input) => {
				inputObserver?.observe(input);
				props.inputRef?.(input);
			}}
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
			placeholder={t(placeholder())}
			virtualized
		>
			<Show when={props.showTokens !== false}>
				<SearchTokenList
					tokens={props.tokens}
					renderToken={(token) => (
						<ActiveSearchTokenChip
							onRemove={props.onRemoveToken}
							token={token}
						/>
					)}
				/>
			</Show>
			<output class="sr-only" aria-live="polite">
				{removedAnnouncement()}
			</output>
		</SearchComposerField>
	);
}
