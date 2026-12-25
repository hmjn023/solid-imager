import { t } from "@solid-imager/i18n";
import { getSearchExecutionKind } from "../search/search-execution";
import { mediaIdSchema } from "@solid-imager/core/media";
import { type } from "arktype";
import type {
	SearchCriterion,
	SearchGroup,
	SearchState,
} from "@solid-imager/core/search";
import type { SearchPageFilterData } from "../hooks/use-search-page";

export type SearchArrayKey =
	| "excludeTags"
	| "selectedAuthors"
	| "selectedCharacters"
	| "selectedIps"
	| "selectedProjects"
	| "selectedTags";

export type SearchToken = {
	destructive?: boolean;
	key:
		| SearchArrayKey
		| "searchQuery"
		| "semanticQuery"
		| "similarityAnchorMediaId"
		| "similarityAnchorRegionId"
		| "similarityTopK";
	prefix: string;
	value: string;
	removable?: boolean;
};

export type SearchSuggestion = {
	key: SearchArrayKey;
	label: string;
	prefix: string;
	value: string;
	description?: string;
	badge?: string;
	count?: number;
};

export type AdvancedConditionChip = {
	id: string;
	label: string;
	destructive?: boolean;
};

function formatCriterionOperator(
	operator: SearchCriterion["operator"],
): string {
	switch (operator) {
		case "equals":
			return "=";
		case "contains":
			return ":";
		case "startsWith":
			return "^=";
		case "endsWith":
			return "$=";
		case "gt":
			return ">";
		case "gte":
			return ">=";
		case "lt":
			return "<";
		case "lte":
			return "<=";
		case "in":
			return ":";
		case "notIn":
			return "!=";
		case "isEmpty":
			return ":∅";
		case "isNotEmpty":
			return ":*";
	}
}

function formatCriterionValue(value: SearchCriterion["value"]): string {
	if (value === null) return "";
	if (Array.isArray(value)) return value.join(", ");
	return String(value);
}

/** Flattens leaf criteria from a pro-mode search tree into compact readable chip labels. */
export function getAdvancedConditionChips(
	group: SearchGroup | null | undefined,
): AdvancedConditionChip[] {
	if (!group) return [];
	const chips: AdvancedConditionChip[] = [];
	const visit = (
		node: SearchGroup | SearchCriterion,
		negated: boolean,
		path: string,
	) => {
		const isNegated = negated !== Boolean(node.negate);
		if (node.type === "group") {
			for (let i = 0; i < node.children.length; i += 1) {
				visit(node.children[i], isNegated, `${path}.${i}`);
			}
			return;
		}
		const prefix = isNegated ? `-${node.target}` : node.target;
		const op = formatCriterionOperator(node.operator);
		const formattedValue =
			node.operator === "isEmpty" || node.operator === "isNotEmpty"
				? ""
				: formatCriterionValue(node.value);
		const label = formattedValue
			? `${prefix}${op}${formattedValue}`
			: `${prefix}${op}`;
		chips.push({
			id: `${path}:${prefix}:${formattedValue}`,
			label,
			destructive: isNegated || node.operator === "notIn",
		});
	};
	visit(group, false, "0");
	return chips;
}

/** Returns the active tag query string when the composer caret is inside a tag:/-tag: token. */
export function getActiveTagSuggestionQuery(draft: string): string | undefined {
	const active = getActiveToken(draft);
	if (!active || active.config.source !== "tags") return undefined;
	return active.query.trim();
}

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A text: prefix (or its localized equivalent) consumes the remainder as one natural-language query. */
export const SEARCH_APPLY_DEBOUNCE_MS = 250;

export function parseSemanticSearchDraft(draft: string): string | undefined {
	const localizedPrefix = t("searchComposerUtils.text").trim();
	const prefixPattern = localizedPrefix
		? `(?:text|${escapeRegExp(localizedPrefix)})`
		: "text";
	const match = draft.match(
		new RegExp(`^\\s*${prefixPattern}[:：](.*)$`, "is"),
	);
	if (!match) return undefined;
	const value = match[1].trim();
	const unquoted =
		value.length >= 2 && value.startsWith('"') && value.endsWith('"')
			? value.slice(1, -1).trim()
			: value;
	return unquoted.slice(0, 2000);
}

/** Builds display tokens from search state; a semantic query takes precedence over other filters. */
export function getSearchComposerTokens(state: SearchState): SearchToken[] {
	if (getSearchExecutionKind(state) === "semantic")
		return [
			{
				key: "semanticQuery",
				prefix: t("searchComposerUtils.text"),
				value: state.semanticQuery.trim(),
			},
		];
	const similarityTokens: SearchToken[] = state.similarityAnchorRegionId
		? [
				{
					key: "similarityAnchorRegionId",
					prefix: "similar-region",
					value: state.similarityAnchorRegionId,
				},
				{
					key: "similarityTopK",
					prefix: "limit",
					value: String(state.similarityTopK),
					removable: false,
				},
			]
		: state.similarityAnchorMediaId
			? [
					{
						key: "similarityAnchorMediaId",
						prefix: "similar",
						value: state.similarityAnchorMediaId,
					},
					{
						key: "similarityTopK",
						prefix: "limit",
						value: String(state.similarityTopK),
						removable: false,
					},
				]
			: [];
	if (getSearchExecutionKind(state) === "similarity") return similarityTokens;
	// Pro conditions are edited in their expression tree; stale simple fields are not applied.
	if (state.mode === "pro") return [];
	const normalTokens: SearchToken[] = [
		...(state.searchQuery
			? [
					{
						key: "searchQuery" as const,
						prefix: "name",
						value: state.searchQuery,
					},
				]
			: []),
		...state.selectedTags.map((value) => ({
			key: "selectedTags" as const,
			prefix: "tag",
			value,
		})),
		...state.excludeTags.map((value) => ({
			destructive: true,
			key: "excludeTags" as const,
			prefix: "-tag",
			value,
		})),
		...state.selectedCharacters.map((value) => ({
			key: "selectedCharacters" as const,
			prefix: "character",
			value,
		})),
		...state.selectedIps.map((value) => ({
			key: "selectedIps" as const,
			prefix: "ip",
			value,
		})),
		...state.selectedAuthors.map((value) => ({
			key: "selectedAuthors" as const,
			prefix: "author",
			value,
		})),
		...state.selectedProjects.map((value) => ({
			key: "selectedProjects" as const,
			prefix: "project",
			value,
		})),
	];
	return [...similarityTokens, ...normalTokens];
}

/** Parses a positive, safely representable result cap from a search token. */
export function parseSimilarityTopK(value: string): number | undefined {
	const parsed = Number(value);
	return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : undefined;
}

/** Validates a similarity anchor as a media ID, returning undefined when invalid. */
export function parseSimilarityAnchor(value: string): string | undefined {
	const parsed = mediaIdSchema(value);
	return parsed instanceof type.errors ? undefined : parsed;
}

type SuggestionSource = Exclude<
	keyof SearchPageFilterData,
	"requestTags" | "requestFilters"
>;

type SuggestionConfig = {
	key: SearchArrayKey;
	prefix: string;
	source: SuggestionSource;
};

const SUGGESTION_CONFIGS: Record<string, SuggestionConfig> = {
	author: { key: "selectedAuthors", prefix: "author", source: "authors" },
	character: {
		key: "selectedCharacters",
		prefix: "character",
		source: "characters",
	},
	"-tag": { key: "excludeTags", prefix: "-tag", source: "tags" },
	ip: { key: "selectedIps", prefix: "ip", source: "ips" },
	project: { key: "selectedProjects", prefix: "project", source: "projects" },
	tag: { key: "selectedTags", prefix: "tag", source: "tags" },
};

type ActiveToken = {
	config: SuggestionConfig;
	query: string;
};

function getActiveToken(value: string): ActiveToken | undefined {
	const match = value.match(/(?:^|\s)([^\s]*)$/);
	if (!match) return undefined;

	const rawToken = match[1];
	const separatorIndex = rawToken.indexOf(":");
	if (separatorIndex < 1) return undefined;

	const config =
		SUGGESTION_CONFIGS[rawToken.slice(0, separatorIndex).toLowerCase()];
	if (!config) return undefined;

	const rawValue = rawToken.slice(separatorIndex + 1);
	if (rawValue.includes(",")) return undefined;

	return {
		config,
		query: rawValue.replace(/^"|"$/g, ""),
	};
}

/** Removes the final whitespace-delimited draft token while preserving a separator after preceding text. */
export function removeActiveSearchToken(value: string): string {
	const match = value.match(/(?:^|\s)([^\s]*)$/);
	if (!match) return value;
	const tokenStart = (match.index ?? 0) + match[0].length - match[1].length;
	const remaining = value.slice(0, tokenStart).trimEnd();
	return remaining.length > 0 ? `${remaining} ` : "";
}

function getSourceValues(
	filterData: SearchPageFilterData,
	source: SuggestionSource,
): Array<{ label: string; value: string }> {
	switch (source) {
		case "authors":
			return (filterData.authors ?? []).map((author) => ({
				label: author.accountId
					? t("searchComposerUtils.valueValue", {
							value0: String(author.name),
							value1: String(author.accountId),
						})
					: author.name,
				value: author.name,
			}));
		case "characters":
			return (filterData.characters ?? []).map((character) => ({
				label: character.name,
				value: character.name,
			}));
		case "ips":
			return (filterData.ips ?? []).map((ip) => ({
				label: ip.name,
				value: ip.name,
			}));
		case "projects":
			return (filterData.projects ?? []).map((project) => ({
				label: project.name,
				value: project.name,
			}));
		case "tags":
			return (filterData.tags ?? []).map((tag) => ({
				label: tag.name,
				value: tag.name,
			}));
	}
}

/**
 * Suggests up to 100 matching values for the final recognized prefix, excluding
 * selected and duplicate values. Matching ignores case.
 *
 * @param draft - Current text, whose final token determines the suggestion category.
 * @param filterData - Available values for each search category.
 * @param tokens - Existing tokens excluded from suggestions of the same category.
 * @returns Matching suggestions in source order, or an empty list for an unrecognized prefix.
 */
export function getSearchComposerSuggestions(
	draft: string,
	filterData: SearchPageFilterData,
	tokens: SearchToken[],
): SearchSuggestion[] {
	const active = getActiveToken(draft);
	if (!active) return [];

	const selectedValues = new Set(
		tokens
			.filter((token) => token.key === active.config.key)
			.map((token) => token.value),
	);
	const query = active.query.toLowerCase();
	const seen = new Set<string>();

	return getSourceValues(filterData, active.config.source)
		.filter(({ value }) => {
			const normalized = value.toLowerCase();
			if (selectedValues.has(value) || seen.has(value)) return false;
			if (!normalized.includes(query)) return false;
			seen.add(value);
			return true;
		})
		.slice(0, 100)
		.map(({ label, value }) => ({
			key: active.config.key,
			label,
			prefix: active.config.prefix,
			value,
		}));
}
