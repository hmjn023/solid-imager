import { differs, oracleProperty, pass } from "@tanstack/oracles";
import * as fc from "fast-check";
import type { SearchCriterion, SearchGroup } from "./criteria";
import {
	calculateNextModeState,
	getSearchConditionFromState,
	preparePresetState,
	restoreFromSearchGroup,
} from "./logic";
import { defaultState, type SearchState } from "./schema";

const relationFilters = {
	selectedTags: { target: "tag", negate: false },
	excludeTags: { target: "tag", negate: true },
	selectedProjects: { target: "project", negate: false },
	selectedIps: { target: "ip", negate: false },
	selectedCharacters: { target: "character", negate: false },
	selectedAuthors: { target: "author", negate: false },
} as const;

type SimpleFilters = Pick<
	SearchState,
	keyof typeof relationFilters | "searchQuery" | "tagMode"
>;

function simpleFilters(searchQuery = ""): SimpleFilters {
	return {
		searchQuery,
		selectedTags: [],
		excludeTags: [],
		selectedProjects: [],
		selectedIps: [],
		selectedCharacters: [],
		selectedAuthors: [],
		tagMode: "and",
	};
}

function keyword(value: SearchCriterion["value"]): SearchCriterion {
	return { type: "criterion", target: "keyword", operator: "contains", value };
}

const name = fc.constantFrom("cat", "dog", "星 雲", "night sky", "sea");
const histories = fc.record({
	type: fc.constantFrom(
		"simple",
		"root-not",
		"root-or",
		"nested",
		"distinct-keywords",
		"padded-keyword",
		"negated-keyword",
		"numeric-keyword",
		"negated-project",
		"partial-project",
	),
	query: fc.option(name, { nil: "" }),
	duplicateKeyword: fc.boolean(),
	emptyKeyword: fc.boolean(),
	relations: fc.array(
		fc.tuple(
			fc.constantFrom(
				"selectedTags",
				"excludeTags",
				"selectedProjects",
				"selectedIps",
				"selectedCharacters",
				"selectedAuthors",
			),
			name,
		),
	),
	fallbackMode: fc.constantFrom("simple", "pro"),
	savedMode: fc.constantFrom("simple", "pro", undefined),
	sort: fc.constantFrom("name", "rating", undefined),
	order: fc.constantFrom("asc", "desc", undefined),
});
type History = typeof histories extends fc.Arbitrary<infer T> ? T : never;

function buildPlan({
	type,
	query,
	duplicateKeyword,
	emptyKeyword,
	relations,
	...options
}: History) {
	const filters = simpleFilters(query);
	const children: SearchCriterion[] = [];
	if (query) children.push(keyword(query));
	for (const [field, value] of relations) {
		filters[field].push(value);
		children.push({
			type: "criterion",
			operator: "equals",
			value,
			...relationFilters[field],
		});
	}
	if (duplicateKeyword && query) children.push(keyword(query));
	if (emptyKeyword) children.push(keyword(""));

	const group: SearchGroup = { type: "group", operator: "and", children };
	if (type === "simple") return { ...options, condition: group, filters };

	const value = query || "cat";
	const unsupported = (nodes: SearchGroup["children"]): SearchGroup => ({
		...group,
		children: [...children, ...nodes],
	});
	const conditions = {
		"root-not": { ...group, negate: true },
		"root-or": { ...group, operator: "or" as const },
		nested: { ...group, children: [group] },
		"distinct-keywords": unsupported([
			...(query ? [] : [keyword(value)]),
			keyword(value === "cat" ? "dog" : "cat"),
		]),
		"padded-keyword": unsupported([keyword(` ${value} `)]),
		"negated-keyword": unsupported([{ ...keyword(value), negate: true }]),
		"numeric-keyword": unsupported([keyword(42)]),
		"negated-project": unsupported([
			{
				type: "criterion",
				target: "project",
				operator: "equals",
				value,
				negate: true,
			},
		]),
		"partial-project": unsupported([
			{ type: "criterion", target: "project", operator: "contains", value },
		]),
	};
	return { ...options, condition: conditions[type], filters: null };
}

const presetId = 23;
const groupedNot: History = {
	type: "root-not",
	query: "",
	duplicateKeyword: false,
	emptyKeyword: false,
	relations: [["selectedTags", "cat"]],
	fallbackMode: "simple",
	savedMode: "simple",
	sort: "name",
	order: "asc",
};
const multipleKeywords: History = {
	...groupedNot,
	type: "distinct-keywords",
	query: "cat",
	relations: [],
	savedMode: undefined,
};
const paddedKeyword: History = {
	...multipleKeywords,
	type: "padded-keyword",
};

const staleSimpleFilters: SimpleFilters = {
	searchQuery: "stale",
	selectedTags: ["stale"],
	excludeTags: ["stale"],
	selectedProjects: ["stale"],
	selectedIps: ["stale"],
	selectedCharacters: ["stale"],
	selectedAuthors: ["stale"],
	tagMode: "and",
};

const staleCondition: SearchGroup = {
	type: "group",
	operator: "and",
	children: [keyword("stale")],
};

function readSimpleFilters(state: SearchState): SimpleFilters {
	return {
		searchQuery: state.searchQuery,
		selectedTags: state.selectedTags,
		excludeTags: state.excludeTags,
		selectedProjects: state.selectedProjects,
		selectedIps: state.selectedIps,
		selectedCharacters: state.selectedCharacters,
		selectedAuthors: state.selectedAuthors,
		tagMode: state.tagMode,
	};
}

function canonicalConjunction(group: SearchGroup | undefined) {
	if (!group) return [];
	if (group.operator !== "and" || group.negate) return { unexpected: group };
	const clauses = new Set<string>();
	for (const child of group.children) {
		if (child.type !== "criterion") return { unexpected: group };
		const { target, operator, value, negate } = child;
		if (
			target === "keyword" &&
			operator === "contains" &&
			value === "" &&
			!negate
		)
			continue;
		clauses.add(JSON.stringify([target, operator, value, Boolean(negate)]));
	}
	return [...clauses].sort();
}

function outcome(run: () => unknown) {
	try {
		return { result: run() };
	} catch (error) {
		return { error: String(error) };
	}
}

const lawId = "search-condition-conversion";

oracleProperty({
	id: lawId,
	law: {
		statement:
			"For every generated condition, conversion to simple search keeps all represented filters or rejects the conversion. Switching to simple clears unrepresentable filters. Restoring a saved condition preserves it in pro mode whenever simple cannot represent it.",
		authority: "The mode conversion and saved-condition contracts in logic.ts.",
		limits:
			"The model covers the simple editor's keyword and relation filters and explicit unsupported condition shapes.",
	},
	owns: [
		"src/domain/search/logic.ts#restoreFromSearchGroup",
		"src/domain/search/logic.ts#preparePresetState",
	],
	histories: {
		arbitrary: histories,
		runs: 180,
		fixedSeeds: [7351],
		fixed: [
			{
				name: "a root NOT must not become a positive filter",
				history: groupedNot,
			},
			{
				name: "two distinct keywords must not become one",
				history: multipleKeywords,
			},
			{
				name: "keyword whitespace is significant in pro mode",
				history: paddedKeyword,
			},
			{
				name: "identical and empty keyword clauses do not lose a filter",
				history: {
					...multipleKeywords,
					type: "simple",
					duplicateKeyword: true,
					emptyKeyword: true,
					fallbackMode: "pro",
					savedMode: "simple",
				},
			},
		],
	},
	resolve: buildPlan,
	model: (history) => {
		const { condition, filters, fallbackMode, savedMode, order, sort } =
			history;
		const useSimple =
			filters !== null && (savedMode ?? fallbackMode) === "simple";
		const presetFilters =
			savedMode === undefined ? staleSimpleFilters : simpleFilters();
		return {
			conversion: filters,
			switch: {
				mode: "simple",
				filters: filters ?? simpleFilters(),
				condition: canonicalConjunction(filters ? condition : undefined),
			},
			preset: {
				activePresetId: presetId,
				advancedCondition: useSimple ? null : condition,
				mode: useSimple ? "simple" : "pro",
				filters: useSimple ? filters : presetFilters,
				simpleCondition: useSimple
					? canonicalConjunction(condition)
					: undefined,
				sortBy: sort ?? "date",
				sortOrder: order ?? "desc",
			},
		};
	},
	driver: (history, observe) => {
		const { condition, fallbackMode, savedMode, sort, order } = history;
		observe(
			"conversion",
			outcome(() => restoreFromSearchGroup(condition)),
		);

		const current = {
			...defaultState,
			...staleSimpleFilters,
			mode: "pro" as const,
			advancedCondition: condition,
		};
		observe(
			"switch",
			outcome(() => {
				const switched = {
					...current,
					...calculateNextModeState(current, "simple"),
				};
				return {
					mode: switched.mode,
					filters: readSimpleFilters(switched),
					condition: canonicalConjunction(
						getSearchConditionFromState(switched),
					),
				};
			}),
		);

		observe(
			"preset",
			outcome(() => {
				const presetState = {
					...current,
					mode: fallbackMode,
					advancedCondition: staleCondition,
				};
				const preset = {
					...presetState,
					...preparePresetState(
						{
							id: presetId,
							name: "Saved search",
							createdAt: new Date(0),
							value: condition,
							mode: savedMode,
							sort,
							order,
						},
						presetState,
					),
				};
				return {
					activePresetId: preset.activePresetId,
					advancedCondition: preset.advancedCondition,
					mode: preset.mode,
					filters: readSimpleFilters(preset),
					simpleCondition:
						preset.mode === "simple"
							? canonicalConjunction(getSearchConditionFromState(preset))
							: undefined,
					sortBy: preset.sortBy,
					sortOrder: preset.sortOrder,
				};
			}),
		);
	},
	check: (_history, trace, expected) =>
		differs("conversion", lawId, trace[0], {
			checkpoint: "conversion",
			value: { result: expected.conversion },
		}) ??
		differs("switch", lawId, trace[1], {
			checkpoint: "switch",
			value: { result: expected.switch },
		}) ??
		differs("preset", lawId, trace[2], {
			checkpoint: "preset",
			value: { result: expected.preset },
		}) ??
		pass,
	calibrations: [
		{
			name: "reject a lost root NOT",
			law: lawId,
			history: { fixed: "a root NOT must not become a positive filter" },
			corrupt: (trace) =>
				trace.map((entry) =>
					entry.checkpoint === "conversion"
						? {
								...entry,
								value: {
									result: { ...simpleFilters(), selectedTags: ["cat"] },
								},
							}
						: entry,
				),
		},
	],
});
