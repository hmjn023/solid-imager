import { differs, oracleProperty, pass } from "@tanstack/oracles";
import * as fc from "fast-check";
import type { SearchCriterion, SearchGroup } from "./criteria";
import { getSearchConditionFromState } from "./logic";
import { defaultState } from "./schema";

const law = {
	statement:
		"Building a condition from an advanced-search draft succeeds and omits unfinished numeric criteria and groups with no remaining children. It preserves every other criterion, group operator, negation, and child order without editing the draft.",
	authority:
		"The advanced-search contract in logic.ts, criteria.ts, and logic.test.ts.",
	limits:
		"Only builds the advanced condition. Query execution is outside this law.",
};

type DraftCriterion = Omit<SearchCriterion, "type" | "negate"> & {
	negate: boolean | undefined;
	status: "complete" | "unfinished";
};

type DraftGroup = {
	operator: SearchGroup["operator"];
	negate: boolean | undefined;
	children: (DraftGroup | DraftCriterion)[];
};

function renderGroup(
	group: DraftGroup,
	view: "draft" | "submitted",
): SearchGroup | undefined {
	const children = group.children.flatMap((child): SearchGroup["children"] => {
		if ("children" in child) {
			const nested = renderGroup(child, view);
			return nested ? [nested] : [];
		}
		// The generator marks unfinished fields before rendering any search data.
		const { status, ...fields } = child;
		return view === "draft" || status === "complete"
			? [{ type: "criterion", ...fields }]
			: [];
	});
	if (view === "submitted" && children.length === 0) return undefined;
	return {
		type: "group",
		operator: group.operator,
		negate: group.negate,
		children,
	};
}

const numericTarget = fc.constantFrom(
	"rating",
	"viewCount",
	"fileSize",
	"width",
	"height",
);
const comparison = fc.constantFrom("equals", "gt", "gte", "lt", "lte");
const negation = fc.option(fc.boolean(), { nil: undefined });
const criteria: fc.Arbitrary<DraftCriterion> = fc.oneof(
	fc.record({
		status: fc.constant("unfinished"),
		target: numericTarget,
		operator: comparison,
		value: fc.constantFrom(null, ""),
		negate: negation,
	}),
	fc.record({
		status: fc.constant("complete"),
		target: numericTarget,
		operator: comparison,
		value: fc.oneof(fc.constant(0), fc.nat()),
		negate: negation,
	}),
	fc.record({
		status: fc.constant("complete"),
		target: numericTarget,
		operator: fc.constantFrom("isEmpty", "isNotEmpty"),
		value: fc.constantFrom(null, ""),
		negate: negation,
	}),
	fc.record({
		status: fc.constant("complete"),
		target: fc.constantFrom("keyword", "fileName", "description"),
		operator: fc.constant("contains"),
		value: fc.string(),
		negate: negation,
	}),
);

function groups(depth: number): fc.Arbitrary<DraftGroup> {
	const child = depth === 0 ? criteria : fc.oneof(criteria, groups(depth - 1));
	return fc.record({
		operator: fc.constantFrom("and", "or"),
		negate: negation,
		children: fc.array(child, { maxLength: 5 }),
	});
}

const blankWidth: DraftCriterion = {
	status: "unfinished",
	target: "width",
	operator: "gte",
	value: "",
	negate: undefined,
};
const zeroRating: DraftCriterion = {
	status: "complete",
	target: "rating",
	operator: "equals",
	value: 0,
	negate: undefined,
};
const emptyHeight: DraftCriterion = {
	status: "complete",
	target: "height",
	operator: "isEmpty",
	value: null,
	negate: true,
};
const emptyBranch: DraftGroup = {
	operator: "or",
	negate: true,
	children: [blankWidth],
};
const mixedDraft: DraftGroup = {
	operator: "and",
	negate: false,
	children: [
		emptyBranch,
		{
			operator: "or",
			negate: true,
			children: [zeroRating, blankWidth, emptyHeight],
		},
	],
};
const lawId = "advanced-search-condition";

oracleProperty({
	id: lawId,
	law,
	owns: ["src/domain/search/logic.ts#omitEmptyNumericCriteria"],
	histories: {
		arbitrary: fc.oneof(groups(3), fc.constant(null)),
		runs: 200,
		fixedSeeds: [13421],
		fixed: [
			{ name: "prune only the unfinished branches", history: mixedDraft },
			{
				name: "prune an entirely unfinished tree",
				history: {
					operator: "and",
					negate: undefined,
					children: [emptyBranch],
				},
			},
			{ name: "no advanced condition", history: null },
		],
	},
	model: (history) => ({
		condition: history ? renderGroup(history, "submitted") : undefined,
		draft: history ? renderGroup(history, "draft") : null,
	}),
	driver: (history, observe) => {
		const state = {
			...defaultState,
			mode: "pro" as const,
			advancedCondition: history
				? (renderGroup(history, "draft") ?? null)
				: null,
		};
		let outcome: { result: SearchGroup | undefined } | { error: string };
		try {
			outcome = { result: getSearchConditionFromState(state) };
		} catch (error) {
			outcome = { error: String(error) };
		}
		observe("condition", outcome);
		observe("draft", state.advancedCondition);
	},
	check: (_history, trace, expected) =>
		differs("condition", lawId, trace[0], {
			checkpoint: "condition",
			value: { result: expected.condition },
		}) ??
		differs("draft", lawId, trace[1], {
			checkpoint: "draft",
			value: expected.draft,
		}) ??
		pass,
	calibrations: [
		{
			name: "reject a dropped branch containing zero and an explicit empty check",
			law: lawId,
			history: { fixed: "prune only the unfinished branches" },
			corrupt: (trace) =>
				trace.map((entry) =>
					entry.checkpoint === "condition"
						? { ...entry, value: { result: undefined } }
						: entry,
				),
		},
	],
});
